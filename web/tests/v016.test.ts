import { beforeEach, describe, expect, it } from "bun:test";
import { encodeQrMatrix, qrSvgDataUri } from "../src/qr";
import {
  createLocalDeviceVault,
  getMobileOfflineMeta,
  isLocalVaultUrl,
  isMobileOfflineEnabled,
  loadLocalDeviceVaults,
  localVaultIdFromUrl,
  removeLocalDeviceVault,
  renameLocalDeviceVault,
  setMobileOfflineMeta,
} from "../src/app/localVaults";
import {
  applyOfflineOpsToNodes,
  countOfflineEditsFor,
  flushOfflineEditsFor,
  queueOfflineBodyEdit,
  queueOfflineCreate,
  queueOfflineDelete,
  queueOfflinePropEdit,
  queueOfflineTitleEdit,
} from "../src/app/offlineEdits";
import { oauthStartUrl, takeAuthFeedbackFromHash } from "../src/servers";
import type { TrackrClient, TrackrNode } from "../src/api";
import { makeMemoryStorage } from "./memoryStorage";

// Simple in-memory localStorage polyfill for Bun unit tests
if (typeof globalThis.localStorage === "undefined") {
  (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
}

beforeEach(() => {
  localStorage.clear();
});

describe("QR code generator (web/src/qr.ts)", () => {
  it("encodes short and long pairing URLs with valid finder patterns", () => {
    const m1 = encodeQrMatrix("https://example-host.tail000000.ts.net");
    expect(m1).not.toBeNull();
    expect(m1!.size).toBeGreaterThanOrEqual(25);
    // Top-left 7x7 finder outer border must be dark
    for (let i = 0; i < 7; i++) {
      expect(m1!.modules[0 * m1!.size + i]).toBe(1);
      expect(m1!.modules[6 * m1!.size + i]).toBe(1);
      expect(m1!.modules[i * m1!.size + 0]).toBe(1);
      expect(m1!.modules[i * m1!.size + 6]).toBe(1);
    }
    // Center 3x3 of top-left finder must be dark
    expect(m1!.modules[3 * m1!.size + 3]).toBe(1);

    const uri = qrSvgDataUri("https://cloud.trackr.app/#invite=abc1234567");
    expect(uri).not.toBeNull();
    expect(uri!.startsWith("data:image/svg+xml;utf8,")).toBe(true);
    expect(decodeURIComponent(uri!)).toContain("<svg");
  });

  it("places both copies of ISO/IEC 18004 format bits identically (including bottom-left)", () => {
    for (const payload of ["hello", "https://example-host.tail000000.ts.net", "https://cloud.trackr.app/#invite=abc1234567"]) {
      const m = encodeQrMatrix(payload);
      expect(m).not.toBeNull();
      const { size: n, modules } = m!;
      // Copy 1 (top-left): bits 14..0
      const copy1: number[] = [];
      for (let i = 0; i <= 5; i++) copy1.push(modules[8 * n + i]);
      copy1.push(modules[8 * n + 7]);
      copy1.push(modules[8 * n + 8]);
      copy1.push(modules[7 * n + 8]);
      for (let i = 5; i >= 0; i--) copy1.push(modules[i * n + 8]);
      // Copy 2 (bottom-left bits 14..8 from row n-1 upward, then top-right bits 7..0 from col n-8 rightward)
      const copy2: number[] = [];
      for (let i = 0; i < 7; i++) copy2.push(modules[(n - 1 - i) * n + 8]);
      for (let i = 7; i >= 0; i--) copy2.push(modules[8 * n + (n - 1 - i)]);
      expect(copy2).toEqual(copy1);
      // Dark module at (n - 8, 8)
      expect(modules[(n - 8) * n + 8]).toBe(1);
    }
  });

  it("returns null gracefully when payload exceeds Version 10 capacity", () => {
    expect(encodeQrMatrix("x".repeat(400))).toBeNull();
  });
});

describe("Local device vaults & mobile offline registry", () => {
  it("creates, renames, and removes local:// vaults", () => {
    const created = createLocalDeviceVault("Phone Notes");
    expect(isLocalVaultUrl(created.url)).toBe(true);
    expect(localVaultIdFromUrl(created.url)).toBe(created.id);
    expect(loadLocalDeviceVaults().length).toBe(1);

    renameLocalDeviceVault(created.id, "Field Journal");
    expect(loadLocalDeviceVaults()[0].title).toBe("Field Journal");

    removeLocalDeviceVault(created.id);
    expect(loadLocalDeviceVaults().length).toBe(0);
  });

  it("tracks Spotify-style Available Offline vaults per URL", () => {
    const url = "https://example-host.tail000000.ts.net/v/personal";
    expect(isMobileOfflineEnabled(url)).toBe(false);
    setMobileOfflineMeta(url, {
      url,
      title: "Personal",
      enabledAt: 1000,
      lastSyncedAt: 2000,
      nodeCount: 42,
    });
    expect(isMobileOfflineEnabled(url)).toBe(true);
    expect(getMobileOfflineMeta(url)?.nodeCount).toBe(42);

    setMobileOfflineMeta(url, null);
    expect(isMobileOfflineEnabled(url)).toBe(false);
  });
});

describe("Full offline mutations queue (create / edit / delete / flush)", () => {
  const url = "https://example.ts.net/v/personal";
  const wsId = 1;

  function sampleNode(id: number, title: string): TrackrNode {
    return {
      id,
      workspace_id: wsId,
      parent_id: null,
      kind: "page",
      title,
      view_mode: "text",
      body_md: "old body",
      models: [],
      props: {},
      updated_at: "2026-01-01T00:00:00Z",
    };
  }

  it("overlays queued creates, edits, and deletes onto a cached snapshot", () => {
    queueOfflineCreate(url, wsId, -101, {
      parent_id: null,
      title: "Flight Note",
      body_md: "Drafting at 35,000 ft",
    });
    queueOfflineTitleEdit(url, wsId, 10, { title: "Renamed Offline" });
    queueOfflineBodyEdit(url, wsId, 10, "Updated offline body");
    queueOfflinePropEdit(url, wsId, 10, "Status", "Done");
    queueOfflineDelete(url, wsId, 20);

    expect(countOfflineEditsFor(url, wsId)).toBe(3);

    const overlaid = applyOfflineOpsToNodes(url, wsId, [sampleNode(10, "Original"), sampleNode(20, "To Delete")]);
    expect(overlaid.map((n) => n.id)).toEqual([10, -101]);
    expect(overlaid[0].title).toBe("Renamed Offline");
    expect(overlaid[0].body_md).toBe("Updated offline body");
    expect(overlaid[0].props.Status).toBe("Done");
    expect(overlaid[1].title).toBe("Flight Note");
  });

  it("cancels an offline-created page cleanly when deleted before syncing", () => {
    queueOfflineCreate(url, wsId, -55, { parent_id: null, title: "Scratch" });
    queueOfflineBodyEdit(url, wsId, -55, "nevermind");
    queueOfflineDelete(url, wsId, -55);
    expect(countOfflineEditsFor(url, wsId)).toBe(0);
  });

  it("flushes creates (remapping tempId), updates, and deletes in order", async () => {
    queueOfflineCreate(url, wsId, -10, { parent_id: null, title: "Parent Offline" });
    queueOfflineBodyEdit(url, wsId, -10, "Edited before reconnect");
    queueOfflineCreate(url, wsId, -11, { parent_id: -10, title: "Child Offline" });
    queueOfflineTitleEdit(url, wsId, 5, { title: "Edited Server Page" });
    queueOfflineDelete(url, wsId, 9);

    const createdCalls: Array<{ title: string; parent_id: number | null; body_md?: string }> = [];
    const updatedCalls: Array<{ id: number; patch: Record<string, unknown> }> = [];
    const trashedCalls: number[][] = [];
    let nextId = 500;

    const fakeClient = {
      async createNode(_ws: number, input: { title: string; parent_id?: number | null; body_md?: string }) {
        createdCalls.push({ title: input.title, parent_id: input.parent_id ?? null, body_md: input.body_md });
        return sampleNode(nextId++, input.title);
      },
      async updateNode(_ws: number, id: number, patch: Record<string, unknown>) {
        updatedCalls.push({ id, patch });
        return sampleNode(id, String(patch.title ?? "Updated"));
      },
      async trashItems(_ws: number, req: { nodeIds?: number[] }) {
        trashedCalls.push(req.nodeIds ?? []);
        return { stamp: "s1", nodes: [], blocks: [], hosts: [] };
      },
    } as unknown as TrackrClient;

    const replaced: Array<[number, number]> = [];
    const count = await flushOfflineEditsFor(
      url,
      wsId,
      fakeClient,
      () => undefined,
      (tempId, created) => replaced.push([tempId, created.id]),
    );

    expect(count).toBe(4);
    expect(createdCalls[0]).toEqual({ title: "Parent Offline", parent_id: null, body_md: "Edited before reconnect" });
    expect(createdCalls[1]).toEqual({ title: "Child Offline", parent_id: 500, body_md: "" });
    expect(updatedCalls).toEqual([{ id: 5, patch: { title: "Edited Server Page" } }]);
    expect(trashedCalls).toEqual([[9]]);
    expect(replaced).toEqual([
      [-10, 500],
      [-11, 501],
    ]);
    expect(countOfflineEditsFor(url, wsId)).toBe(0);
  });
});

describe("OAuth & auth feedback hash helpers", () => {
  it("parses #linked and #auth-error fragments cleanly", () => {
    const fb1 = takeAuthFeedbackFromHash({ hash: "#linked=google&node=42", pathname: "/", search: "" });
    expect(fb1).toEqual({ error: "", linked: "google" });

    const fb2 = takeAuthFeedbackFromHash({ hash: "#auth-error=Access%20denied", pathname: "/", search: "" });
    expect(fb2).toEqual({ error: "Access denied", linked: "" });
  });

  it("builds OAuth start URLs with mode, invite, and return_to", () => {
    const u = oauthStartUrl("https://cloud.trackr.app", "trackr", {
      mode: "register",
      invite: "abc123",
      returnTo: "/",
    });
    expect(u).toBe(
      "https://cloud.trackr.app/api/v1/auth/oauth/trackr/start?mode=register&invite=abc123&return_to=%2F",
    );
  });
});
