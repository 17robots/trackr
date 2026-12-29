import "../styles/07-modals-lazy.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseFlatDcf,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "../api";
import { canEdit } from "../app/access";
import { isCanvasPageNode } from "../canvasDiagram";
import { isCollectionPage, isRow, pageIcon } from "../pageView";
import {
  extractVaultUnresolvedLinks,
  resolveSafeStubParentId,
  type UnresolvedLinkReport,
} from "../vaultGraph";
import { IconX } from "../Icons";
import { backdropCloser, useDialogA11y } from "./backdropCloser";

export interface UnresolvedLinksModalProps {
  nodes: TrackrNode[];
  allBlocks: PageBlock[];
  activeNode?: TrackrNode | null;
  onClose: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onCreateStubs: (
    items: { title: string; parentId: number | null; props?: Record<string, PropValue> }[],
  ) => Promise<TrackrNode[]>;
}

interface CollectionDest {
  id: string;
  parentId: number;
  tag: string;
  label: string;
  defaultType: string;
  defaultWorld: string;
}

export function UnresolvedLinksModal(props: UnresolvedLinksModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  let inputEl: HTMLInputElement | undefined;

  const [query, setQuery] = createSignal("");
  const [scope, setScope] = createSignal<"all" | "page">("all");
  const [dest, setDest] = createSignal<string>("auto");
  const [selected, setSelected] = createSignal<Set<string>>(new Set());
  const [busyKey, setBusyKey] = createSignal<string | null>(null);

  useDialogA11y(() => dialogRef, { initialFocus: () => inputEl });

  const nodesById = createMemo(() => new Map(props.nodes.map((n) => [n.id, n])));

  const allUnresolved = createMemo(() => extractVaultUnresolvedLinks(props.nodes));

  const pageUnresolved = createMemo(() => {
    const cur = props.activeNode;
    if (!cur) return [] as UnresolvedLinkReport[];
    return allUnresolved().filter((u) => u.sources.some((s) => s.nodeId === cur.id));
  });

  const scopedLinks = createMemo(() =>
    scope() === "page" && props.activeNode ? pageUnresolved() : allUnresolved(),
  );

  const filteredLinks = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return scopedLinks();
    const terms = q.split(/\s+/).filter(Boolean);
    return scopedLinks().filter((u) => {
      const hay = `${u.target} ${u.sources.map((s) => s.title).join(" ")}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  });

  const standardPages = createMemo(() =>
    props.nodes
      .filter(
        (n) =>
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          !isBackingList(n) &&
          !isCollectionPage(n) &&
          !isRow(n) &&
          !isCanvasPageNode(n),
      )
      .sort((a, b) => (a.title || "").localeCompare(b.title || "")),
  );

  const targetCollections = createMemo<CollectionDest[]>(() => {
    const byId = nodesById();
    return props.allBlocks
      .filter((b) => {
        if (b.kind !== "collection") return false;
        const cfg = parseFlatDcf(b.config_dcf);
        return cfg.scope !== "none" && cfg.include_own !== "false" && Boolean(cfg.collection_tag);
      })
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const host = byId.get(b.container_id);
        let defaultType = "";
        let defaultWorld = "";
        try {
          const fields = JSON.parse(cfg.fields_json || "[]") as {
            name: string;
            defaultValue?: string;
          }[];
          defaultType = fields.find((f) => f.name === "type")?.defaultValue || "";
          defaultWorld = fields.find((f) => f.name === "world")?.defaultValue || "";
        } catch {
          // ignore malformed config
        }
        return {
          id: `col:${b.id}`,
          parentId: b.container_id,
          tag: cfg.collection_tag || "",
          label: `${host?.title || "Page"} › ${cfg.title || "Collection"}`,
          defaultType,
          defaultWorld,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  function resolveDestination(u: UnresolvedLinkReport): {
    parentId: number | null;
    props?: Record<string, PropValue>;
  } {
    const d = dest();
    if (d === "root") return { parentId: null };
    if (d.startsWith("page:")) {
      const pid = Number(d.slice(5));
      return { parentId: Number.isFinite(pid) && pid > 0 ? pid : null };
    }
    if (d.startsWith("col:")) {
      const col = targetCollections().find((c) => c.id === d);
      if (col) {
        const nextProps: Record<string, PropValue> = { _collection: col.tag };
        if (col.defaultType) nextProps.type = col.defaultType;
        if (col.defaultWorld) nextProps.world = col.defaultWorld;
        return { parentId: col.parentId, props: nextProps };
      }
    }
    // "auto": safe parent of active page (when scoped to page) or first referencing page
    const firstSource =
      scope() === "page" && props.activeNode
        ? props.activeNode
        : u.sources[0]
          ? nodesById().get(u.sources[0].nodeId)
          : null;
    return { parentId: resolveSafeStubParentId(firstSource, props.nodes) };
  }

  function toggleTarget(target: string) {
    const key = target.toLowerCase();
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const selectedItems = createMemo(() => {
    const sel = selected();
    return filteredLinks().filter((u) => sel.has(u.target.toLowerCase()));
  });

  const allShownSelected = createMemo(() => {
    const shown = filteredLinks();
    if (shown.length === 0) return false;
    const sel = selected();
    return shown.every((u) => sel.has(u.target.toLowerCase()));
  });

  function toggleSelectAllShown() {
    const shown = filteredLinks();
    if (allShownSelected()) {
      setSelected((prev) => {
        const next = new Set(prev);
        for (const u of shown) next.delete(u.target.toLowerCase());
        return next;
      });
    } else {
      setSelected((prev) => {
        const next = new Set(prev);
        for (const u of shown) next.add(u.target.toLowerCase());
        return next;
      });
    }
  }

  async function handleCreateSingle(u: UnresolvedLinkReport) {
    if (!canEdit() || busyKey()) return;
    setBusyKey(u.target.toLowerCase());
    try {
      const resolved = resolveDestination(u);
      await props.onCreateStubs([{ title: u.target, ...resolved }]);
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(u.target.toLowerCase());
        return next;
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBatchCreate() {
    const items = selectedItems();
    if (!canEdit() || busyKey() || items.length === 0) return;
    setBusyKey("__batch__");
    try {
      await props.onCreateStubs(
        items.map((u) => ({ title: u.target, ...resolveDestination(u) })),
      );
      setSelected((prev) => {
        const next = new Set(prev);
        for (const u of items) next.delete(u.target.toLowerCase());
        return next;
      });
    } finally {
      setBusyKey(null);
    }
  }

  const backdrop = backdropCloser(props.onClose);

  return (
    <div
      class="modal-backdrop"
      onPointerDown={backdrop.onPointerDown}
      onClick={backdrop.onClick}
    >
      <div
        ref={(el) => {
          dialogRef = el;
        }}
        class="modal unresolved-links-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Unresolved Links Across Vault"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      >
        <div class="modal-head">
          <div>
            <h3 style="margin: 0">
              Unresolved Links
              <span class="muted" style="font-size: 13px; font-weight: 500; margin-left: 8px">
                {filteredLinks().length}
                {query().trim() || scope() === "page" ? ` / ${allUnresolved().length}` : ""}
              </span>
            </h3>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              Phantom <code>[[wikilinks]]</code> with no page yet. Create single stubs or batch-create selected notes.
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
            <IconX size={14} />
          </button>
        </div>

        <div class="modal-body" style="display: flex; flex-direction: column; gap: 10px">
          <div class="unresolved-toolbar">
            <Show when={props.activeNode}>
              <div class="unresolved-scope-pills" role="tablist" aria-label="Scope">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope() === "all" ? "true" : "false"}
                  class={scope() === "all" ? "unresolved-scope-pill active" : "unresolved-scope-pill"}
                  onClick={() => setScope("all")}
                >
                  All vault ({allUnresolved().length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope() === "page" ? "true" : "false"}
                  class={scope() === "page" ? "unresolved-scope-pill active" : "unresolved-scope-pill"}
                  onClick={() => setScope("page")}
                >
                  Current page ({pageUnresolved().length})
                </button>
              </div>
            </Show>
            <input
              ref={(el) => {
                inputEl = el;
              }}
              type="text"
              class="input"
              style="flex: 1; min-width: 160px"
              placeholder="Filter [[links]] or referencing pages…"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
          </div>

          <div class="unresolved-controls-row">
            <label class="unresolved-dest-label">
              <span class="muted" style="font-size: 12px; white-space: nowrap">
                Create in:
              </span>
              <select
                class="input compact"
                style="flex: 1; min-width: 0"
                value={dest()}
                disabled={!canEdit() || busyKey() !== null}
                onChange={(e) => setDest(e.currentTarget.value)}
              >
                <option value="auto">Same parent as referencing page (safe)</option>
                <option value="root">Workspace root (top-level)</option>
                <Show when={standardPages().length > 0}>
                  <optgroup label="Under page">
                    <For each={standardPages()}>
                      {(p) => <option value={`page:${p.id}`}>{p.title || "Untitled"}</option>}
                    </For>
                  </optgroup>
                </Show>
                <Show when={targetCollections().length > 0}>
                  <optgroup label="Into collection">
                    <For each={targetCollections()}>
                      {(c) => <option value={c.id}>{c.label}</option>}
                    </For>
                  </optgroup>
                </Show>
              </select>
            </label>

            <Show when={filteredLinks().length > 0 && canEdit()}>
              <button
                type="button"
                class="btn compact"
                disabled={busyKey() !== null}
                onClick={toggleSelectAllShown}
              >
                {allShownSelected() ? "Clear shown" : `Select all (${filteredLinks().length})`}
              </button>
            </Show>
          </div>

          <div class="unresolved-links-list">
            <Show
              when={filteredLinks().length > 0}
              fallback={
                <div class="muted" style="padding: 22px 8px; text-align: center; font-size: 13px">
                  {allUnresolved().length === 0
                    ? "No unresolved [[wikilinks]] in this vault."
                    : scope() === "page" && pageUnresolved().length === 0
                      ? "No unresolved [[wikilinks]] on the current page."
                      : "No unresolved links match your filter."}
                </div>
              }
            >
              <For each={filteredLinks()}>
                {(u) => {
                  const key = () => u.target.toLowerCase();
                  const isChecked = () => selected().has(key());
                  const isRowBusy = () => busyKey() === key() || busyKey() === "__batch__";
                  return (
                    <div class={isChecked() ? "unresolved-link-row selected" : "unresolved-link-row"}>
                      <input
                        type="checkbox"
                        class="open-task-check"
                        checked={isChecked()}
                        disabled={!canEdit() || busyKey() !== null}
                        aria-label={`Select ${u.target}`}
                        onChange={() => toggleTarget(u.target)}
                      />
                      <div class="unresolved-link-main">
                        <div class="unresolved-link-head">
                          <span class="unresolved-link-target">[[{u.target}]]</span>
                          <span class="unresolved-ref-pill">
                            {u.count} {u.count === 1 ? "ref" : "refs"}
                          </span>
                        </div>
                        <div class="unresolved-sources">
                          <For each={u.sources.slice(0, 4)}>
                            {(src) => {
                              const node = () => nodesById().get(src.nodeId);
                              return (
                                <button
                                  type="button"
                                  class="unresolved-source-chip"
                                  title={`Open "${src.title}" · Ctrl/⌘-click for new tab`}
                                  onClick={(e) => {
                                    const n = node();
                                    if (!n) return;
                                    if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                                      props.onOpenNodeNewTab(n);
                                    } else {
                                      props.onOpenNode(n);
                                    }
                                    props.onClose();
                                  }}
                                >
                                  <Show when={node()}>
                                    {(n) => <span class="base-view-icon">{pageIcon(n())}</span>}
                                  </Show>
                                  <span>{src.title}</span>
                                </button>
                              );
                            }}
                          </For>
                          <Show when={u.sources.length > 4}>
                            <span class="muted" style="font-size: 11px">
                              +{u.sources.length - 4} more
                            </span>
                          </Show>
                        </div>
                        <Show when={u.sources[0]?.snippet}>
                          <div class="unresolved-snippet">{u.sources[0].snippet}</div>
                        </Show>
                      </div>
                      <Show when={canEdit()}>
                        <button
                          type="button"
                          class="btn compact"
                          disabled={isRowBusy()}
                          title={`Create stub page "${u.target}"`}
                          onClick={() => void handleCreateSingle(u)}
                        >
                          {busyKey() === key() ? "Creating…" : "+ Stub"}
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
        </div>

        <div class="modal-footer" style="justify-content: space-between; align-items: center">
          <span class="muted" style="font-size: 12px">
            {selectedItems().length > 0
              ? `${selectedItems().length} selected for batch creation`
              : `${filteredLinks().length} unresolved`}
          </span>
          <div class="row" style="gap: 8px">
            <button type="button" class="btn" onClick={props.onClose}>
              Close
            </button>
            <Show when={canEdit()}>
              <button
                type="button"
                class="btn primary"
                disabled={selectedItems().length === 0 || busyKey() !== null}
                onClick={() => void handleBatchCreate()}
              >
                {busyKey() === "__batch__"
                  ? "Creating stubs…"
                  : selectedItems().length > 0
                    ? `Create ${selectedItems().length} stub${selectedItems().length === 1 ? "" : "s"}`
                    : "Select links to create"}
              </button>
            </Show>
          </div>
        </div>
      </div>
    </div>
  );
}
