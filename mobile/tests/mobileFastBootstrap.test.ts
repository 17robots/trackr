import { afterEach, describe, expect, test } from "bun:test";
import {
  clearBootstrapEtagCache,
  getLastBootstrapEtag,
  primeBootstrapEtagCache,
  trackrApi,
} from "../src/api";
import type { SavedServer, WorkspaceBootstrapResponse } from "../src/types";

const sampleServer: SavedServer = {
  id: "srv-1",
  name: "Home",
  urls: ["http://127.0.0.1:7331"],
  activeUrl: "http://127.0.0.1:7331",
  mode: "single",
  activeVault: "",
  activeVaultTitle: "Home",
  vaults: [],
  token: "",
  username: "",
  addedAt: 0,
};

const sampleBoot: WorkspaceBootstrapResponse = {
  name: "trackr",
  version: "0.32.1",
  protocol: "v1",
  auth: "none",
  bodies_included: false,
  workspaces: [{ id: 1, slug: "default", name: "Main", created_at: "2026-12-28T00:00:00Z" }],
  workspace_id: 1,
  event_seq: 12,
  models: [],
  forms_by_model_id: {},
  nodes: [],
  blocks: [],
};

const origFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = origFetch;
  clearBootstrapEtagCache();
});

describe("mobile fast bootstrap ETag / 304 caching", () => {
  test("sends If-None-Match and returns cached payload on 304 Not Modified", async () => {
    const seenHeaders: Array<string | null> = [];
    let callCount = 0;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      callCount += 1;
      const hdrs = new Headers(init?.headers);
      seenHeaders.push(hdrs.get("If-None-Match"));
      if (callCount === 1) {
        return new Response(JSON.stringify(sampleBoot), {
          status: 200,
          headers: { "Content-Type": "application/json", ETag: '"bs-etag-1"' },
        });
      }
      return new Response(null, { status: 304 });
    }) as typeof fetch;

    const first = await trackrApi.bootstrap(sampleServer, 1, "0");
    expect(first.workspace_id).toBe(1);
    expect(seenHeaders[0]).toBeNull();
    expect(getLastBootstrapEtag(sampleServer, 1, "0")).toBe('"bs-etag-1"');

    const second = await trackrApi.bootstrap(sampleServer, 1, "0");
    expect(second.event_seq).toBe(12);
    expect(seenHeaders[1]).toBe('"bs-etag-1"');
  });

  test("primeBootstrapEtagCache seeds cold-start If-None-Match immediately", async () => {
    primeBootstrapEtagCache(sampleServer, 1, "0", '"bs-cold-42"', sampleBoot);
    const sentHeaders: Array<string | null> = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sentHeaders.push(new Headers(init?.headers).get("If-None-Match"));
      return new Response(null, { status: 304 });
    }) as typeof fetch;

    const boot = await trackrApi.bootstrap(sampleServer, 1, "0");
    expect(sentHeaders[0]).toBe('"bs-cold-42"');
    expect(boot.workspace_id).toBe(1);
  });
});
