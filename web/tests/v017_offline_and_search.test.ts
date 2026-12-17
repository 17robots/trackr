import { beforeEach, describe, expect, test } from "bun:test";
import { createSignal, flush } from "solid-js";
import { HttpError, isAuthError, type PageBlock, type TrackrClient, type TrackrNode } from "../src/api";
import {
  countOfflineEditsFor,
  dropOfflineEdit,
  flushOfflineEditsFor,
  isNetworkLikeError,
  queueOfflineBodyEdit,
  type OfflineEditConflict,
} from "../src/app/offlineEdits";
import { createServerSync, nextReconnectDelayMs } from "../src/app/serverSync";
import { parseSavedSearches } from "../src/app/workspaceSettings";

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    key(i: number) {
      return [...store.keys()][i] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

describe("v0.17 offline conflict protection & saved searches", () => {
  beforeEach(() => {
    (globalThis as { localStorage?: Storage }).localStorage = makeMemoryStorage();
  });

  test("flushOfflineEditsFor pauses and surfaces conflict when server updated_at diverged", async () => {
    const url = "https://example.ts.net/v/personal";
    queueOfflineBodyEdit(url, 1, 42, "My offline edit", "2026-12-14T10:00:00Z");
    expect(countOfflineEditsFor(url, 1)).toBe(1);

    const serverNode: TrackrNode = {
      id: 42,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Session Notes",
      view_mode: "text",
      body_md: "Server edit made on desktop",
      models: [],
      props: {},
      updated_at: "2026-12-14T10:05:00Z",
    };

    let updateCalls = 0;
    const fakeClient = {
      getNode: async () => serverNode,
      updateNode: async () => {
        updateCalls += 1;
        return serverNode;
      },
    } as unknown as TrackrClient;

    const conflicts: OfflineEditConflict[] = [];
    const flushed = await flushOfflineEditsFor(
      url,
      1,
      fakeClient,
      () => {},
      undefined,
      (c) => conflicts.push(c),
    );

    expect(flushed).toBe(0);
    expect(updateCalls).toBe(0);
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].serverNode.body_md).toBe("Server edit made on desktop");
    expect(conflicts[0].localEdit.body_md).toBe("My offline edit");
    // Queued edit remains intact until explicitly resolved
    expect(countOfflineEditsFor(url, 1)).toBe(1);

    dropOfflineEdit(url, 1, 42);
    expect(countOfflineEditsFor(url, 1)).toBe(0);
  });

  test("flushOfflineEditsFor applies cleanly when server updated_at matches baseUpdatedAt", async () => {
    const url = "https://example.ts.net/v/personal";
    queueOfflineBodyEdit(url, 1, 42, "My clean offline edit", "2026-12-14T10:00:00Z");

    const serverNode: TrackrNode = {
      id: 42,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Session Notes",
      view_mode: "text",
      body_md: "Old text",
      models: [],
      props: {},
      updated_at: "2026-12-14T10:00:00Z",
    };

    let savedBody = "";
    const fakeClient = {
      getNode: async () => serverNode,
      updateNode: async (_ws: number, _id: number, patch: { body_md?: string }) => {
        savedBody = patch.body_md ?? "";
        return { ...serverNode, body_md: savedBody, updated_at: "2026-12-14T10:06:00Z" };
      },
    } as unknown as TrackrClient;

    const conflicts: OfflineEditConflict[] = [];
    const flushed = await flushOfflineEditsFor(
      url,
      1,
      fakeClient,
      () => {},
      undefined,
      (c) => conflicts.push(c),
    );

    expect(flushed).toBe(1);
    expect(conflicts.length).toBe(0);
    expect(savedBody).toBe("My clean offline edit");
    expect(countOfflineEditsFor(url, 1)).toBe(0);
  });

  test("parseSavedSearches filters invalid entries cleanly", () => {
    expect(parseSavedSearches("")).toEqual([]);
    expect(parseSavedSearches("{bad json")).toEqual([]);
    const raw = JSON.stringify([
      { id: "1", label: "Work Tasks", query: "#work model:Task" },
      { id: "2", label: "Empty", query: "   " },
      null,
    ]);
    expect(parseSavedSearches(raw)).toEqual([
      { id: "1", label: "Work Tasks", query: "#work model:Task" },
    ]);
  });

  test("401 HttpError is recognized as auth error and never as a network error", () => {
    const authErr = new HttpError("sign in to use this vault", 401, "account");
    expect(isAuthError(authErr)).toBe(true);
    expect(isNetworkLikeError(authErr)).toBe(false);

    const serverErr = new HttpError("Internal Server Error", 500);
    expect(isAuthError(serverErr)).toBe(false);
    expect(isNetworkLikeError(serverErr)).toBe(false);

    const netErr = new TypeError("Failed to fetch");
    expect(isAuthError(netErr)).toBe(false);
    expect(isNetworkLikeError(netErr)).toBe(true);
  });

  test("nextReconnectDelayMs backs off smoothly and caps at 15s", () => {
    expect(nextReconnectDelayMs(0)).toBe(3000);
    expect(nextReconnectDelayMs(1)).toBe(5000);
    expect(nextReconnectDelayMs(2)).toBe(10000);
    expect(nextReconnectDelayMs(3)).toBe(15000);
    expect(nextReconnectDelayMs(99)).toBe(15000);
    expect(nextReconnectDelayMs(-1)).toBe(3000);
  });

  test("effectiveSaveStatus hides Offline badge while initial connection is in flight", () => {
    const [activeUrl] = createSignal("http://127.0.0.1:7331/v/dev");
    const [workspace] = createSignal(null);
    const [connected, setConnected] = createSignal(false);
    const [connecting, setConnecting] = createSignal(true);
    const [, setRawNodes] = createSignal<TrackrNode[]>([]);
    const [, setAllBlocks] = createSignal<PageBlock[]>([]);

    const sync = createServerSync({
      activeUrl,
      workspace,
      connected,
      connecting,
      setRawNodes,
      setAllBlocks,
      isBodyDirty: () => false,
      onWorkspacePulled: () => {},
    });

    expect(sync.effectiveSaveStatus()).toBe("idle");
    setConnecting(false);
    flush();
    expect(sync.effectiveSaveStatus()).toBe("offline");
    setConnected(true);
    flush();
    expect(sync.effectiveSaveStatus()).toBe("idle");
  });
});
