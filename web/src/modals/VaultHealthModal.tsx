import "../styles/07-modals.css";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import {
  formatFileSize,
  isImageMime,
  parseFlatDcf,
  resolveBlobUrl,
  type Attachment,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "../api";
import { analyzeVaultHealth } from "../vaultGraph";
import { IconPaperclip, IconX } from "../Icons";

export interface VaultHealthModalProps {
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  blobBaseUrl?: string;
  onListAllAttachments?: () => Promise<Attachment[]>;
  onDeleteAttachment?: (attachmentId: number) => Promise<boolean>;
  backLabel?: string;
  paneActive?: boolean;
  onClose: () => void;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenInSplit?: () => void;
  onOpenInNewTab?: () => void;
  onCreateStub: (opts: {
    title: string;
    parentId: number;
    props: Record<string, PropValue>;
  }) => Promise<void>;
}

export function VaultHealthModal(props: VaultHealthModalProps) {
  const [tab, setTab] = createSignal<"unresolved" | "orphans" | "progress" | "media">("unresolved");
  const [query, setQuery] = createSignal("");
  const [creatingKey, setCreatingKey] = createSignal<string | null>(null);
  const [attachments, setAttachments] = createSignal<Attachment[]>([]);
  const [mediaLoaded, setMediaLoaded] = createSignal(false);
  const [mediaLoading, setMediaLoading] = createSignal(false);

  const report = createMemo(() => analyzeVaultHealth(props.allNodes));
  const nodesById = createMemo(() => new Map(props.allNodes.map((n) => [n.id, n])));

  createEffect(
    () => tab(),
    (t) => {
      if (t !== "media" || mediaLoaded() || mediaLoading() || !props.onListAllAttachments) return;
      setMediaLoading(true);
      void props.onListAllAttachments().then((list) => {
        setAttachments(list);
        setMediaLoaded(true);
      }).finally(() => setMediaLoading(false));
    },
  );

  const filteredMedia = createMemo(() => {
    const q = query().trim().toLowerCase();
    return attachments().filter((att) => {
      if (!q) return true;
      const host = att.node_id ? nodesById().get(att.node_id)?.title ?? "" : "";
      return (
        att.filename.toLowerCase().includes(q) ||
        att.mime_type.toLowerCase().includes(q) ||
        host.toLowerCase().includes(q)
      );
    });
  });

  const totalMediaBytes = createMemo(() =>
    attachments().reduce((sum, a) => sum + (a.size_bytes || 0), 0),
  );

  // Target collections that accept new local items (sorted nicely by host + title)
  const targetCollections = createMemo(() => {
    const byId = new Map(props.allNodes.map((n) => [n.id, n]));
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
          const fields = JSON.parse(cfg.fields_json || "[]") as { name: string; defaultValue?: string }[];
          defaultType = fields.find((f) => f.name === "type")?.defaultValue || "";
          defaultWorld = fields.find((f) => f.name === "world")?.defaultValue || "";
        } catch {
          // ignore
        }
        return {
          blockId: b.id,
          parentId: b.container_id,
          tag: cfg.collection_tag || "",
          label: `${host?.title || "Page"} › ${cfg.title || "Collection"}`,
          defaultType,
          defaultWorld,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  const [selectedColId, setSelectedColId] = createSignal<number>(
    targetCollections()[0]?.blockId ?? 0,
  );

  const filteredUnresolved = createMemo(() => {
    const q = query().trim().toLowerCase();
    return report().unresolvedLinks.filter(
      (u) => !q || u.target.toLowerCase().includes(q) || u.sources.some((s) => s.title.toLowerCase().includes(q)),
    );
  });

  const filteredOrphans = createMemo(() => {
    const q = query().trim().toLowerCase();
    return report().orphans.filter((n) => !q || n.title.toLowerCase().includes(q));
  });

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (props.paneActive === false) return;
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      const typing = Boolean(
        t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable),
      );
      if (e.key === "Escape" && !typing) {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      } else if (e.key === "Backspace" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function handleQuickCreateStub(title: string) {
    const col =
      targetCollections().find((c) => c.blockId === selectedColId()) ?? targetCollections()[0];
    if (!col) return;
    setCreatingKey(title);
    try {
      const nextProps: Record<string, PropValue> = {
        _collection: col.tag,
        status: "stub",
      };
      if (col.defaultType) nextProps.type = col.defaultType;
      if (col.defaultWorld) nextProps.world = col.defaultWorld;
      await props.onCreateStub({
        title,
        parentId: col.parentId,
        props: nextProps,
      });
    } finally {
      setCreatingKey(null);
    }
  }

  return (
    <div class="health-view" role="region" aria-label="Vault Health">
      <div class="health-view-bar">
        <div class="row" style="gap: 10px; min-width: 0">
          <button
            type="button"
            class="ghost-tool"
            title="Back (Esc / Backspace)"
            onClick={props.onClose}
          >
            ← {props.backLabel || "Back"}
          </button>
          <span class="health-view-title">✚ Vault Health</span>
          <span class="subtle-tag">{report().totalArticles} articles</span>
        </div>
        <div class="row" style="gap: 4px; flex-shrink: 0">
          <Show when={props.onOpenInSplit}>
            <button
              type="button"
              class="ghost-tool"
              title="Open Vault Health in Split View"
              onClick={() => props.onOpenInSplit?.()}
            >
              ◫ Split
            </button>
          </Show>
          <Show when={props.onOpenInNewTab}>
            <button
              type="button"
              class="ghost-tool"
              title="Open Vault Health in a new tab"
              onClick={() => props.onOpenInNewTab?.()}
            >
              ↗ Tab
            </button>
          </Show>
          <button type="button" class="icon-btn" title="Close (Esc)" aria-label="Close" onClick={props.onClose}>
            <IconX size={14} />
          </button>
        </div>
      </div>

      <div class="health-view-inner">
        <div class="health-tabs">
          <button
            type="button"
            class={tab() === "unresolved" ? "health-tab active" : "health-tab"}
            onClick={() => setTab("unresolved")}
          >
            Missing Articles ({report().unresolvedLinks.length})
          </button>
          <button
            type="button"
            class={tab() === "orphans" ? "health-tab active" : "health-tab"}
            onClick={() => setTab("orphans")}
          >
            Orphans ({report().orphans.length})
          </button>
          <button
            type="button"
            class={tab() === "progress" ? "health-tab active" : "health-tab"}
            onClick={() => setTab("progress")}
          >
            Writing Progress
          </button>
          <Show when={props.onListAllAttachments}>
            <button
              type="button"
              class={tab() === "media" ? "health-tab active" : "health-tab"}
              onClick={() => setTab("media")}
            >
              Media &amp; Files{mediaLoaded() ? ` (${attachments().length})` : ""}
            </button>
          </Show>
          <div style="margin-left: auto; display: flex; gap: 8px; align-items: center">
            <Show when={tab() === "unresolved" && targetCollections().length > 0}>
              <select
                class="input compact"
                style="max-width: 240px"
                title="Target collection for 1-click stub creation"
                value={String(selectedColId())}
                onChange={(e) => setSelectedColId(Number(e.currentTarget.value))}
              >
                <For each={targetCollections()}>
                  {(c) => <option value={String(c.blockId)}>Create in: {c.label}</option>}
                </For>
              </select>
            </Show>
            <Show when={tab() !== "progress"}>
              <input
                class="input compact"
                style="width: 170px"
                placeholder="Filter..."
                value={query()}
                onInput={(e) => setQuery(e.currentTarget.value)}
              />
            </Show>
          </div>
        </div>

        <div class="health-body">
          <Show when={tab() === "unresolved"}>
            <Show
              when={filteredUnresolved().length > 0}
              fallback={<div class="muted" style="padding: 20px; text-align: center">No unresolved links found.</div>}
            >
              <div class="health-list">
                <For each={filteredUnresolved()}>
                  {(u) => (
                    <div class="health-row">
                      <div class="health-row-main">
                        <div class="row" style="gap: 8px">
                          <span class="health-link-title">[[{u.target}]]</span>
                          <span class="subtle-tag">
                            {u.count} {u.count === 1 ? "mention" : "mentions"}
                          </span>
                        </div>
                        <div class="health-sources">
                          <For each={u.sources.slice(0, 4)}>
                            {(src) => (
                              <button
                                type="button"
                                class="health-source-chip"
                                title={src.snippet}
                                onClick={(e) => {
                                  const hit = props.allNodes.find((n) => n.id === src.nodeId);
                                  if (hit) {
                                    props.onOpenNode(hit, e.ctrlKey || e.metaKey);
                                  }
                                }}
                              >
                                {src.title}
                              </button>
                            )}
                          </For>
                        </div>
                      </div>
                      <Show when={targetCollections().length > 0}>
                        <button
                          type="button"
                          class="ghost-tool"
                          disabled={creatingKey() === u.target}
                          onClick={() => void handleQuickCreateStub(u.target)}
                        >
                          {creatingKey() === u.target ? "Creating…" : "+ Create stub"}
                        </button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          <Show when={tab() === "orphans"}>
            <Show
              when={filteredOrphans().length > 0}
              fallback={<div class="muted" style="padding: 20px; text-align: center">Every article is linked!</div>}
            >
              <div class="health-list">
                <For each={filteredOrphans()}>
                  {(n) => (
                    <div class="health-row">
                      <div class="row" style="gap: 8px">
                        <button
                          type="button"
                          class="health-link-btn"
                          onClick={(e) => {
                            props.onOpenNode(n, e.ctrlKey || e.metaKey);
                          }}
                        >
                          {n.title}
                        </button>
                        <Show when={n.props.type}>
                          <span class="subtle-tag">{String(n.props.type)}</span>
                        </Show>
                        <Show when={n.props.status}>
                          <span class="muted" style="font-size: 11.5px">
                            {String(n.props.status)}
                          </span>
                        </Show>
                      </div>
                      <span class="muted" style="font-size: 11.5px">
                        0 links
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          <Show when={tab() === "progress"}>
            {(() => {
              const sc = report().statusCounts;
              const tracked = Math.max(1, sc.canon + sc.draft + sc.stub);
              const pct = (v: number) => `${Math.round((v / tracked) * 100)}%`;
              const types = Object.entries(report().typeCounts).sort((a, b) => b[1] - a[1]);
              return (
                <div class="health-progress-wrap">
                  <div class="health-progress-bar">
                    <div class="hp-seg hp-canon" style={`width: ${pct(sc.canon)}`} title={`Canon: ${sc.canon}`} />
                    <div class="hp-seg hp-draft" style={`width: ${pct(sc.draft)}`} title={`Draft: ${sc.draft}`} />
                    <div class="hp-seg hp-stub" style={`width: ${pct(sc.stub)}`} title={`Stub: ${sc.stub}`} />
                  </div>
                  <div class="health-stat-grid">
                    <div class="health-stat-card">
                      <span class="muted">Canon</span>
                      <strong>{sc.canon}</strong>
                    </div>
                    <div class="health-stat-card">
                      <span class="muted">Draft</span>
                      <strong>{sc.draft}</strong>
                    </div>
                    <div class="health-stat-card">
                      <span class="muted">Stub</span>
                      <strong>{sc.stub}</strong>
                    </div>
                    <div class="health-stat-card">
                      <span class="muted">Unset</span>
                      <strong>{sc.other}</strong>
                    </div>
                  </div>
                  <div class="health-types-grid">
                    <For each={types}>
                      {([t, cnt]) => (
                        <div class="health-type-pill">
                          <span>{t}</span>
                          <strong>{cnt}</strong>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              );
            })()}
          </Show>

          <Show when={tab() === "media"}>
            <div style="display: flex; flex-direction: column; gap: 10px">
              <div class="row muted" style="justify-content: space-between; font-size: 12px">
                <span>
                  {attachments().length} {attachments().length === 1 ? "file" : "files"} · {formatFileSize(totalMediaBytes())} total
                </span>
                <Show when={props.onListAllAttachments}>
                  <button
                    type="button"
                    class="ghost-tool"
                    disabled={mediaLoading()}
                    onClick={() => {
                      setMediaLoading(true);
                      void props.onListAllAttachments!().then((list) => {
                        setAttachments(list);
                        setMediaLoaded(true);
                      }).finally(() => setMediaLoading(false));
                    }}
                  >
                    {mediaLoading() ? "Refreshing…" : "↻ Refresh"}
                  </button>
                </Show>
              </div>
              <Show
                when={!mediaLoading() || mediaLoaded()}
                fallback={<div class="muted" style="padding: 20px; text-align: center">Loading vault files…</div>}
              >
                <Show
                  when={filteredMedia().length > 0}
                  fallback={<div class="muted" style="padding: 20px; text-align: center">No uploaded images or files in this workspace yet.</div>}
                >
                  <div class="attachments-grid" style="grid-template-columns: repeat(auto-fill, minmax(220px, 1fr))">
                    <For each={filteredMedia()}>
                      {(att) => {
                        const url = () => resolveBlobUrl(props.blobBaseUrl, att.url);
                        const img = () => isImageMime(att.mime_type, att.filename);
                        const hostNode = () => (att.node_id ? nodesById().get(att.node_id) ?? null : null);
                        return (
                          <div class="attachment-chip" style="align-items: center">
                            <Show
                              when={img()}
                              fallback={
                                <a
                                  class="attachment-icon-box"
                                  href={url()}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={`Open ${att.filename}`}
                                >
                                  <IconPaperclip size={15} />
                                </a>
                              }
                            >
                              <a
                                class="attachment-thumb-btn"
                                href={url()}
                                target="_blank"
                                rel="noreferrer"
                                title={`Open ${att.filename}`}
                              >
                                <img src={url()} alt={att.filename} loading="lazy" decoding="async" />
                              </a>
                            </Show>
                            <div class="attachment-meta" style="min-width: 0; flex: 1">
                              <a class="attachment-name" href={url()} target="_blank" rel="noreferrer" title={att.filename}>
                                {att.filename}
                              </a>
                              <span class="attachment-size">
                                {formatFileSize(att.size_bytes)}
                                <Show when={hostNode()}>
                                  {(hn) => (
                                    <>
                                      {" · "}
                                      <button
                                        type="button"
                                        style="background: none; border: none; padding: 0; color: var(--accent); cursor: pointer; font: inherit"
                                        onClick={(e) => props.onOpenNode(hn(), e.ctrlKey || e.metaKey)}
                                      >
                                        {hn().title}
                                      </button>
                                    </>
                                  )}
                                </Show>
                              </span>
                            </div>
                            <Show when={props.onDeleteAttachment}>
                              <button
                                type="button"
                                class="attachment-act-btn danger"
                                title="Delete attachment"
                                onClick={() => {
                                  void props.onDeleteAttachment!(att.id).then((ok) => {
                                    if (ok) setAttachments((prev) => prev.filter((x) => x.id !== att.id));
                                  });
                                }}
                              >
                                <IconX size={13} />
                              </button>
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </Show>
              </Show>
            </div>
          </Show>
        </div>
      </div>
    </div>
  );
}
