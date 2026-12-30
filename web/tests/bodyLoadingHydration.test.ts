import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEffect, createRoot, flush } from "solid-js";
import type { TrackrNode } from "../src/api";
import {
  clearNodeBodyStore,
  isNodeBodyOmitted,
  resolveNodeBody,
  setNodeBodyEntry,
  syncNodeBodyStoreWithMap,
} from "../src/app/nodeBodyStore";
import { createBatchedBodyHydrator } from "../src/app/workspaceData";

const srcDir = join(import.meta.dir, "..", "src");

function makeNode(id: number, overrides: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: `Page ${id}`,
    body_md: "",
    body_omitted: true,
    view_mode: "text",
    models: [],
    props: {},
    updated_at: "2026-12-30T00:00:00Z",
    ...overrides,
  };
}

describe("body hydration and loading-state regressions", () => {
  test("clearNodeBodyStore preserves live SolidJS subscriptions so subsequent hydration wakes up mounted views", () => {
    clearNodeBodyStore();
    const node = makeNode(42, { title: "Worlds", body_md: "", body_omitted: true });
    const observed: Array<{ omitted: boolean; body: string }> = [];

    const dispose = createRoot((d) => {
      createEffect(
        () => ({ omitted: isNodeBodyOmitted(node), body: resolveNodeBody(node) }),
        (next) => {
          observed.push(next);
        },
      );
      return d;
    });

    try {
      flush();
      expect(observed.at(-1)).toEqual({ omitted: true, body: "" });

      // Simulate App.tsx initial wsId (null -> 1) or workspace switch clearing the store
      // after PageBody has already subscribed to node 42.
      clearNodeBodyStore();
      flush();

      // Now POST /nodes/bodies resolves for node 42.
      setNodeBodyEntry(node.id, "Hydrated world body", false, node.updated_at, {
        targetNode: node,
        bumpVersion: true,
      });
      flush();

      expect(observed.at(-1)).toEqual({ omitted: false, body: "Hydrated world body" });
    } finally {
      dispose();
      clearNodeBodyStore();
    }
  });

  test("clearNodeBodyStore also wakes up mounted views when an omitted page hydrates to an empty body", () => {
    clearNodeBodyStore();
    const node = makeNode(43, { title: "Worlds", body_md: "", body_omitted: true });
    const observedOmitted: boolean[] = [];

    const dispose = createRoot((d) => {
      createEffect(
        () => isNodeBodyOmitted(node),
        (omitted) => {
          observedOmitted.push(omitted);
        },
      );
      return d;
    });

    try {
      flush();
      expect(observedOmitted.at(-1)).toBe(true);

      clearNodeBodyStore();
      flush();

      setNodeBodyEntry(node.id, "", false, node.updated_at, {
        targetNode: node,
        bumpVersion: true,
      });
      flush();

      expect(observedOmitted.at(-1)).toBe(false);
    } finally {
      dispose();
      clearNodeBodyStore();
    }
  });

  test("syncNodeBodyStoreWithMap rebinds nodeRef onto replaced TrackrNode instances", () => {
    clearNodeBodyStore();
    const oldNode = makeNode(10, { body_md: "", body_omitted: true, updated_at: "2026-12-30T00:00:00Z" });
    setNodeBodyEntry(10, "Loaded once", false, oldNode.updated_at, { targetNode: oldNode });

    const newNode = makeNode(10, { body_md: "", body_omitted: true, updated_at: "2026-12-30T00:00:00Z" });
    syncNodeBodyStoreWithMap(new Map([[10, newNode]]));

    expect(newNode.body_omitted).toBe(false);
    expect(newNode.body_md).toBe("Loaded once");

    const observed: string[] = [];
    const dispose = createRoot((d) => {
      createEffect(
        () => resolveNodeBody(newNode),
        (body) => {
          observed.push(body);
        },
      );
      return d;
    });

    try {
      flush();
      expect(observed.at(-1)).toBe("Loaded once");

      setNodeBodyEntry(10, "Edited later", false, "2026-12-30T00:01:00Z", { targetNode: newNode });
      flush();
      expect(observed.at(-1)).toBe("Edited later");
    } finally {
      dispose();
      clearNodeBodyStore();
    }
  });

  test("createBatchedBodyHydrator retries transient fetch failures so pages never stay stuck loading", async () => {
    clearNodeBodyStore();
    const node = makeNode(7, { title: "Transient Failure Page", body_md: "", body_omitted: true });
    let attempts = 0;

    const hydrator = createBatchedBodyHydrator({
      getWorkspaceId: () => 1,
      isConnected: () => true,
      getNodeById: (id) => (id === 7 ? node : undefined),
      retryDelaysMs: [15, 30],
      fetchBodies: async (_wsId, ids) => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("Simulated transient 502 during server restart");
        }
        return ids.map((id) => ({ id, body_md: "Recovered body", updated_at: node.updated_at }));
      },
      applyBatch: (_wsId, bodyMap) => {
        const item = bodyMap.get(7);
        if (item) {
          setNodeBodyEntry(7, item.body_md, false, item.updated_at, {
            targetNode: node,
            bumpVersion: true,
          });
        }
      },
    });

    await hydrator.hydrate(7);
    // Allow scheduled retry timer to run.
    await new Promise((r) => setTimeout(r, 80));

    expect(attempts).toBe(2);
    expect(isNodeBodyOmitted(node)).toBe(false);
    expect(resolveNodeBody(node)).toBe("Recovered body");
    clearNodeBodyStore();
  });

  test("MarkdownEditor reconfigures placeholder via Compartment when props.placeholder changes", () => {
    const src = readFileSync(join(srcDir, "MarkdownEditor.tsx"), "utf8");
    expect(src).toContain("placeholderCompartment");
    expect(src).toContain("placeholderCompartment.of(");
    expect(src).toContain("placeholderCompartment.reconfigure(");
  });

  test("SplitView, FeedView, NodePreviewPane, PageHoverPreview, and CanvasDiagramView read omitted/body reactively via nodeBodyStore", () => {
    for (const file of [
      "SplitView.tsx",
      "FeedView.tsx",
      "NodePreviewPane.tsx",
      "PageHoverPreview.tsx",
      "CanvasDiagramView.tsx",
    ]) {
      const src = readFileSync(join(srcDir, file), "utf8");
      expect(src).toContain("isNodeBodyOmitted(");
      expect(src).toContain("resolveNodeBody(");
      expect(src).not.toMatch(/\.body_omitted\b/);
    }
  });

  test("TransclusionWidget snapshots omitted flag and App.tsx handles HYDRATE_TRANSCLUDED_NODE_EVENT", () => {
    const richSrc = readFileSync(join(srcDir, "editor", "richBlocks.ts"), "utf8");
    const appSrc = readFileSync(join(srcDir, "App.tsx"), "utf8");
    expect(richSrc).toContain("private readonly sourceOmitted: boolean");
    expect(richSrc).toContain("other.sourceOmitted === this.sourceOmitted");
    expect(appSrc).toContain("HYDRATE_TRANSCLUDED_NODE_EVENT");
  });
});
