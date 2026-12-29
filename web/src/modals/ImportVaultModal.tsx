import "../styles/08-settings.css";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { encodeFlatDcf, type TrackrClient, type TrackrNode } from "../api";
import { PAGE_TILE } from "../pageTile";
import { IconPaperclip, IconX } from "../Icons";
import {
  planNotionImport,
  planObsidianImport,
  rewriteLocalAssetLinks,
  type ImportPlan,
  type PlannedCollection,
  type RawImportFile,
} from "../importers";

export interface ImportVaultModalProps {
  initialSource?: "obsidian" | "notion";
  client: TrackrClient;
  workspaceId: number;
  currentPage: TrackrNode | null;
  onClose: () => void;
  onCompleted: (createdPageId: number | null, summary: string) => Promise<void> | void;
}

const TEXT_EXT_RE = /\.(md|markdown|csv|base|canvas|txt)$/i;

export function ImportVaultModal(props: ImportVaultModalProps) {
  const [source, setSource] = createSignal<"obsidian" | "notion">(
    props.initialSource ?? "obsidian",
  );
  const [rawFiles, setRawFiles] = createSignal<RawImportFile[]>([]);
  const [includeTemplates, setIncludeTemplates] = createSignal(false);
  const [uploadAssets, setUploadAssets] = createSignal(true);
  const [destMode, setDestMode] = createSignal<"new" | "current">(
    props.currentPage ? "new" : "new",
  );
  const [newPageTitle, setNewPageTitle] = createSignal("");
  const [plan, setPlan] = createSignal<ImportPlan | null>(null);
  const [readingFiles, setReadingFiles] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  const [progress, setProgress] = createSignal({ done: 0, total: 0, label: "" });
  const [error, setError] = createSignal("");

  let folderInputEl: HTMLInputElement | undefined;
  let filesInputEl: HTMLInputElement | undefined;

  function recomputePlan(files: RawImportFile[], src = source(), inclTpl = includeTemplates()) {
    if (files.length === 0) {
      setPlan(null);
      return;
    }
    const next =
      src === "obsidian"
        ? planObsidianImport(files, { includeTemplates: inclTpl })
        : planNotionImport(files);
    setPlan(next);
    if (!newPageTitle().trim()) {
      setNewPageTitle(next.rootName);
    }
  }

  async function handlePickedFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setError("");
    setReadingFiles(true);
    try {
      const arr = Array.from(fileList);
      const loaded: RawImportFile[] = [];
      for (const f of arr) {
        const relPath =
          (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        let text: string | undefined;
        if (TEXT_EXT_RE.test(f.name)) {
          text = await f.text();
        }
        loaded.push({ path: relPath, name: f.name, text, file: f });
      }
      setRawFiles(loaded);
      setNewPageTitle("");
      recomputePlan(loaded);
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e);
      if (/failed to fetch|networkerror|load failed/i.test(rawMsg)) {
        setError(
          `Cannot reach Trackr server at ${props.client.baseUrl} (${rawMsg}). Check that \`./build/trackr serve\` is running.`,
        );
      } else {
        setError(rawMsg);
      }
    } finally {
      setReadingFiles(false);
    }
  }

  async function runImport() {
    const p = plan();
    if (!p || importing()) return;
    setImporting(true);
    setError("");

    const totalWork =
      p.stats.docs + p.stats.collections + p.stats.items + (destMode() === "new" ? 1 : 0);
    let doneCount = 0;
    const step = (label: string) => {
      doneCount += 1;
      setProgress({ done: Math.min(doneCount, totalWork), total: Math.max(1, totalWork), label });
    };

    const uploadedAssetCache = new Map<
      string,
      { url: string; filename: string; mime_type: string } | null
    >();
    let failedAssets = 0;

    const uploadAsset = async (
      raw: RawImportFile,
      nodeId?: number,
    ): Promise<{ url: string; filename: string; mime_type: string } | null> => {
      if (!uploadAssets() || !raw.file) return null;
      const key = raw.path.toLowerCase();
      if (uploadedAssetCache.has(key)) return uploadedAssetCache.get(key) ?? null;
      try {
        const res = await props.client.uploadBlob(
          props.workspaceId,
          raw.file,
          raw.name,
          nodeId ?? null,
        );
        const info = {
          url: res.attachment.url,
          filename: res.attachment.filename,
          mime_type: res.attachment.mime_type,
        };
        uploadedAssetCache.set(key, info);
        return info;
      } catch {
        failedAssets += 1;
        uploadedAssetCache.set(key, null);
        return null;
      }
    };

    const createCollectionBlockAndItems = async (
      hostNodeId: number,
      col: PlannedCollection,
    ) => {
      const colTag = `imp_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
      const cfg: Record<string, string> = {
        title: col.title,
        scope: "local",
        collection_tag: colTag,
        views_json: JSON.stringify(col.views),
        active_view: col.views[0]?.id ?? "default",
      };
      if (col.fields.length > 0) {
        cfg.fields_json = JSON.stringify(col.fields);
      }
      step(`Creating collection "${col.title}"`);
      // At the end of the page's text (core add_block).
      const { block: colBlock } = await props.client.addBlock(props.workspaceId, hostNodeId, {
        kind: "collection",
        config_dcf: encodeFlatDcf(cfg),
      });

      for (const item of col.items) {
        step(`Importing "${item.title}"`);
        const body = await rewriteLocalAssetLinks(item.body_md, p.assetFiles, (a) =>
          uploadAsset(a),
        );
        const createdItem = await props.client.createNode(props.workspaceId, {
          title: item.title,
          parent_id: hostNodeId,
          body_md: body,
          ...(item.view ? { view_mode: item.view } : {}),
          props: item.props,
          // A row of the new collection (its tag, as the app's rows get it).
          collection_block: colBlock.id,
        });
        for (const emb of item.embeddedCollections ?? []) {
          await createCollectionBlockAndItems(createdItem.id, emb);
        }
      }
    };

    try {
      let targetPageId = props.currentPage?.id ?? null;
      let createdPageId: number | null = null;

      if (destMode() === "new" || targetPageId === null) {
        const cTitle = newPageTitle().trim() || p.rootName || "Imported Page";
        step(`Creating page "${cTitle}"`);
        const created = await props.client.createNode(props.workspaceId, {
          title: cTitle,
          parent_id: null,
        });
        targetPageId = created.id;
        createdPageId = created.id;
      }

      // 1. Standalone collections (Notion CSV databases or flat Obsidian article folders)
      for (const col of p.standaloneCollections) {
        await createCollectionBlockAndItems(targetPageId, col);
      }

      // 2. Pages (including index notes with embedded collections)
      for (const d of p.docs) {
        step(`Importing "${d.title}"`);
        const body = await rewriteLocalAssetLinks(d.body_md, p.assetFiles, (a) => uploadAsset(a));
        const createdDoc = await props.client.createNode(props.workspaceId, {
          title: d.title,
          parent_id: targetPageId,
          body_md: body,
          ...(d.view ? { view_mode: d.view } : {}),
          props: d.props,
        });

        // Add a page tile on the target page so index notes show right away.
        await props.client.addBlock(props.workspaceId, targetPageId, {
          kind: PAGE_TILE,
          config_dcf: encodeFlatDcf({ title: d.title, node_id: String(createdDoc.id) }),
        });

        // Create any embedded collections owned directly by this document!
        for (const emb of d.embeddedCollections ?? []) {
          await createCollectionBlockAndItems(createdDoc.id, emb);
        }
      }

      const failedNote =
        failedAssets > 0
          ? ` (${failedAssets} attachment${failedAssets === 1 ? "" : "s"} failed to upload)`
          : "";
      const summary = `Imported ${p.stats.docs + p.stats.items} pages and ${p.stats.collections} collections from ${p.source === "obsidian" ? "Obsidian" : "Notion"}${failedNote}`;
      await props.onCompleted(createdPageId, summary);
      props.onClose();
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e);
      if (/failed to fetch|networkerror|load failed/i.test(rawMsg)) {
        setError(
          `Cannot reach Trackr server at ${props.client.baseUrl} (${rawMsg}). Check that \`./build/trackr serve\` is running.`,
        );
      } else {
        setError(rawMsg);
      }
    } finally {
      setImporting(false);
    }
  }

  const titleId = createUniqueId();
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  return (
    <div
      class="modal-backdrop"
      {...backdropCloser(() => {
        if (!importing()) props.onClose();
      })}
    >
      <div
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style="width: min(560px, 94vw)"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <h3 id={titleId}>Import from Obsidian or Notion</h3>
          <button
            type="button"
            class="icon-btn"
            disabled={importing()}
            onClick={props.onClose}
            aria-label="Close"
          >
            <IconX size={14} />
          </button>
        </div>

        <div class="modal-body" style="gap: 14px">
          {/* Source Selector Tabs */}
          <div class="segmented" style="width: 100%">
            <button
              type="button"
              style="flex: 1"
              class={source() === "obsidian" ? "active" : ""}
              disabled={importing()}
              onClick={() => {
                setSource("obsidian");
                recomputePlan(rawFiles(), "obsidian", includeTemplates());
              }}
            >
              Obsidian Vault / Folder
            </button>
            <button
              type="button"
              style="flex: 1"
              class={source() === "notion" ? "active" : ""}
              disabled={importing()}
              onClick={() => {
                setSource("notion");
                recomputePlan(rawFiles(), "notion", includeTemplates());
              }}
            >
              Notion Export (MD &amp; CSV)
            </button>
          </div>

          <div class="muted" style="font-size: 12.5px; line-height: 1.45">
            <Show
              when={source() === "obsidian"}
              fallback={
                <>
                  Pick an unzipped Notion <strong>Markdown &amp; CSV</strong> export folder. Strips
                  Notion UUIDs, converts property headers &amp; date ranges, merges CSV databases
                  with their page bodies, rewrites internal links to <code>[[wikilinks]]</code>, and
                  uploads local images.
                </>
              }
            >
              Pick an Obsidian vault or subfolder (e.g. <code>Projects/Handbook</code> or{" "}
              <code>Notes/Wiki</code>). Preserves YAML frontmatter lists, converts{" "}
              <code>```base</code> blocks into Embedded Collections with saved views, converts{" "}
              <code>.canvas</code> boards, normalizes <code>[[wikilinks]]</code>, and uploads local
              attachments.
            </Show>
          </div>

          {/* Hidden native folder & file pickers */}
          <input
            ref={(el) => {
              folderInputEl = el;
              el.setAttribute("webkitdirectory", "");
              el.setAttribute("directory", "");
            }}
            type="file"
            multiple
            style="display: none"
            onChange={(e) => {
              void handlePickedFiles(e.currentTarget.files);
              e.currentTarget.value = "";
            }}
          />
          <input
            ref={(el) => {
              filesInputEl = el;
            }}
            type="file"
            multiple
            accept=".md,.markdown,.csv,.base,.canvas,image/*,.pdf"
            style="display: none"
            onChange={(e) => {
              void handlePickedFiles(e.currentTarget.files);
              e.currentTarget.value = "";
            }}
          />

          <div class="row" style="gap: 8px">
            <button
              type="button"
              class="btn primary"
              disabled={readingFiles() || importing()}
              onClick={() => folderInputEl?.click()}
            >
              {readingFiles() ? "Scanning folder…" : "Choose Folder…"}
            </button>
            <button
              type="button"
              class="btn"
              disabled={readingFiles() || importing()}
              onClick={() => filesInputEl?.click()}
            >
              Choose Files…
            </button>
            <Show when={rawFiles().length > 0}>
              <span class="muted" style="font-size: 12px">
                {rawFiles().length} files loaded
              </span>
            </Show>
          </div>

          {/* Import Options */}
          <div class="row" style="gap: 14px; flex-wrap: wrap">
            <label class="row" style="gap: 6px; font-size: 12.5px; cursor: pointer">
              <input
                type="checkbox"
                checked={uploadAssets()}
                disabled={importing()}
                onChange={(e) => setUploadAssets(e.currentTarget.checked)}
              />
              <span>Upload referenced local images &amp; files</span>
            </label>
            <Show when={source() === "obsidian"}>
              <label class="row" style="gap: 6px; font-size: 12.5px; cursor: pointer">
                <input
                  type="checkbox"
                  checked={includeTemplates()}
                  disabled={importing()}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    setIncludeTemplates(checked);
                    recomputePlan(rawFiles(), "obsidian", checked);
                  }}
                />
                <span>Include _templates folder</span>
              </label>
            </Show>
          </div>

          {/* Dry-Run Preview Card */}
          <Show when={plan()}>
            {(p) => (
              <div class="import-preview-card">
                <div class="import-preview-stats">
                  <span class="subtle-tag">¶ {p().stats.docs} docs</span>
                  <span class="subtle-tag">⊞ {p().stats.collections} collections</span>
                  <Show when={p().stats.views > 0}>
                    <span class="subtle-tag">◫ {p().stats.views} views</span>
                  </Show>
                  <span class="subtle-tag">• {p().stats.items} items</span>
                  <Show when={p().stats.assets > 0}>
                    <span class="subtle-tag" style="display: inline-flex; align-items: center; gap: 4px"><IconPaperclip size={11} /> {p().stats.assets} local assets</span>
                  </Show>
                </div>

                <div class="import-preview-list">
                  <For each={p().standaloneCollections}>
                    {(c) => {
                      const nestedCount = () =>
                        c.items.reduce(
                          (sum, it) =>
                            sum +
                            (it.embeddedCollections ?? []).reduce(
                              (s2, ec) => s2 + ec.items.length,
                              0,
                            ),
                          0,
                        );
                      return (
                        <div class="import-preview-row">
                          <span>⊞</span>
                          <span class="import-preview-name">{c.title}</span>
                          <span class="muted" style="font-size: 11px">
                            {c.items.length} {c.items.length === 1 ? "item" : "items"}
                            <Show when={nestedCount() > 0}>
                              {` (+${nestedCount()} inside)`}
                            </Show>
                            {` · ${c.views.length} ${c.views.length === 1 ? "view" : "views"}`}
                          </span>
                        </div>
                      );
                    }}
                  </For>
                  <For each={p().docs.slice(0, 6)}>
                    {(d) => (
                      <div class="import-preview-row">
                        <span>¶</span>
                        <span class="import-preview-name">{d.title}</span>
                        <Show when={(d.embeddedCollections?.length ?? 0) > 0}>
                          <span class="muted" style="font-size: 11px">
                            +{d.embeddedCollections![0].items.length} items ·{" "}
                            {d.embeddedCollections![0].views.length} views
                          </span>
                        </Show>
                      </div>
                    )}
                  </For>
                  <Show when={p().docs.length > 6}>
                    <div class="muted" style="font-size: 11.5px; padding: 2px 4px">
                      …and {p().docs.length - 6} more documents
                    </div>
                  </Show>
                </div>

                {/* Destination */}
                <div class="col" style="gap: 6px; padding-top: 6px; border-top: 1px solid var(--border)">
                  <div class="row" style="gap: 12px">
                    <label class="row" style="gap: 5px; font-size: 12.5px; cursor: pointer">
                      <input
                        type="radio"
                        name="import-dest"
                        checked={destMode() === "new"}
                        disabled={importing()}
                        onChange={() => setDestMode("new")}
                      />
                      <span>Create new page</span>
                    </label>
                    <Show when={props.currentPage}>
                      <label class="row" style="gap: 5px; font-size: 12.5px; cursor: pointer">
                        <input
                          type="radio"
                          name="import-dest"
                          checked={destMode() === "current"}
                          disabled={importing()}
                          onChange={() => setDestMode("current")}
                        />
                        <span>Into "{props.currentPage!.title}"</span>
                      </label>
                    </Show>
                  </div>
                  <Show when={destMode() === "new"}>
                    <input
                      class="input compact"
                      value={newPageTitle()}
                      disabled={importing()}
                      placeholder="New page name…"
                      onInput={(e) => setNewPageTitle(e.currentTarget.value)}
                    />
                  </Show>
                </div>
              </div>
            )}
          </Show>

          {/* Live Progress Bar */}
          <Show when={importing()}>
            <div class="col" style="gap: 5px">
              <div class="row" style="justify-content: space-between; font-size: 12px">
                <span class="muted">{progress().label || "Importing…"}</span>
                <span class="muted" style="font-variant-numeric: tabular-nums">
                  {progress().done} / {progress().total}
                </span>
              </div>
              <div class="card-checklist-track">
                <div
                  class="card-checklist-fill"
                  style={{
                    width: `${
                      progress().total > 0
                        ? Math.round((progress().done / progress().total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          </Show>

          <Show when={error()}>
            <div class="error-banner">{error()}</div>
          </Show>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn" disabled={importing()} onClick={props.onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="btn primary"
            disabled={!plan() || importing() || (plan()!.stats.docs === 0 && plan()!.stats.items === 0)}
            onClick={() => void runImport()}
          >
            {importing()
              ? "Importing…"
              : plan()
                ? `Import ${plan()!.stats.docs + plan()!.stats.items} notes`
                : "Import"}
          </button>
        </div>
      </div>
    </div>
  );
}
