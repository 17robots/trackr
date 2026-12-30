import { createSignal, For, Show } from "solid-js";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  encodeFlatDcf,
  type BuiltinTemplate,
  type PageBlock,
  type Model,
  type TrackrNode,
} from "../api";
import {
  buildLinkedDatabaseBlockConfig,
  type LinkedDatabaseSelection,
} from "../app/collectionFields";
import type { AddBlockKind } from "../app/modalState";
import type { Automation } from "../automations/model";
import { consumePendingAddBlockLinkedMode } from "../editor/slashCommands";
import { PAGE_TILE } from "../pageTile";
import { REPORT_KIND_META, type ReportDef } from "../reports";
import { builtinCollectionConfig } from "../app/templateCloning";
import { focusInput } from "./dcfFields";
import { IconX } from "../Icons";

export { buildLinkedDatabaseBlockConfig, type LinkedDatabaseSelection };

export function AddBlockModal(props: {
  initialKind: AddBlockKind;
  /** A collection's starting scope (Shift+H: subtree). */
  initialScope?: "local" | "subtree" | "global";
  models: Model[];
  subPages: TrackrNode[];
  /** Pages a collection can gather rows from. */
  sourcePages: TrackrNode[];
  allCollections: { block: PageBlock; containerTitle: string; title: string }[];
  automations: Automation[];
  reports?: ReportDef[];
  /** The built-in collection templates a new collection can start from. */
  starters: BuiltinTemplate[];
  onClose: () => void;
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  onAdd: (block: {
    kind: string;
    title: string;
    config_dcf: string;
    existingPageId?: number;
    /** A collection made its own page at once (core promote). */
    ownPage?: boolean;
    /** The built-in template a collection started from, whose row templates it gets. */
    starter?: string;
  }) => Promise<void>;
}) {
  const kind = () => props.initialKind;
  let dialogRef: HTMLFormElement | undefined;
  const BLOCK_KIND_META: Record<
    AddBlockKind,
    { icon: string; heading: string; subtitle: string; submitLabel: string }
  > = {
    collection: {
      icon: "⊞",
      heading: "Add Collection",
      subtitle: "Table, Cards, Board, List, Calendar, Timeline, or Chart",
      submitLabel: "Add Collection",
    },
    page: {
      icon: "▣",
      heading: "Add Page Tile",
      subtitle: "Shows a new or existing page on this page",
      submitLabel: "Add Page Tile",
    },
    button: {
      icon: "▷",
      heading: "Add Button",
      subtitle: "Create a page or fire an Automation workflow in 1 click",
      submitLabel: "Add Button",
    },
  };
  const [title, setTitle] = createSignal("");
  const [collectionMode, setCollectionMode] = createSignal<"new" | "linked">(
    consumePendingAddBlockLinkedMode() && props.initialKind === "collection" && props.allCollections.length > 0
      ? "linked"
      : "new",
  );
  const [linkedSearch, setLinkedSearch] = createSignal("");
  const [linkedColId, setLinkedColId] = createSignal<number | null>(
    props.allCollections[0]?.block.id ?? null,
  );
  const filteredCollections = () => {
    const q = linkedSearch().trim().toLowerCase();
    if (!q) return props.allCollections;
    return props.allCollections.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.containerTitle.toLowerCase().includes(q),
    );
  };
  const [starterId, setStarterId] = createSignal("");
  const starter = () => props.starters.find((b) => b.id === starterId()) ?? null;
  const [openIn, setOpenIn] = createSignal<"center" | "side" | "full">("center");
  const [colDisplay, setColDisplay] = createSignal<"inline" | "page">("inline");
  const [advancedOpen, setAdvancedOpen] = createSignal(props.initialScope !== undefined && props.initialScope !== "local");
  const [scope, setScope] = createSignal<string>(props.initialScope ?? "local");
  const [selectedModels, setSelectedModels] = createSignal<string[]>([]);
  const [sourceContainers, setSourceContainers] = createSignal<number[]>([]);
  const [includeSubtrees, setIncludeSubtrees] = createSignal(false);
  const [sourceCollections, setSourceCollections] = createSignal<number[]>([]);
  const [extraFields, setExtraFields] = createSignal("");
  const [label, setLabel] = createSignal("+ New Page");
  const [buttonAction, setButtonAction] = createSignal<"create" | "automation" | "report">("create");
  const [buttonAutoId, setButtonAutoId] = createSignal<string>(
    props.automations[0] ? String(props.automations[0].id) : "",
  );
  const [buttonReportId, setButtonReportId] = createSignal<string>(
    props.reports?.[0] ? String(props.reports[0].id) : "",
  );
  const [existingPageId, setExistingPageId] = createSignal("");

  const isDirty = () =>
    title().trim().length > 0 ||
    starterId() !== "" ||
    scope() !== (props.initialScope ?? "local") ||
    selectedModels().length > 0 ||
    sourceContainers().length > 0 ||
    sourceCollections().length > 0 ||
    extraFields().trim().length > 0 ||
    existingPageId() !== "" ||
    (kind() === "button" && (label() !== "+ New Page" || buttonAction() !== "create")) ||
    (kind() === "collection" && colDisplay() !== "inline") ||
    (kind() === "collection" && collectionMode() === "linked" && linkedSearch().trim().length > 0);

  let closingPrompt = false;
  async function requestClose() {
    if (closingPrompt) return;
    if (isDirty() && props.askConfirm) {
      closingPrompt = true;
      try {
        const ok = await props.askConfirm({
          title: "Discard block draft?",
          message: "You have unsaved settings for this block. Discard them and close?",
          confirmLabel: "Discard",
          danger: true,
        });
        if (!ok) return;
      } finally {
        closingPrompt = false;
      }
    }
    props.onClose();
  }

  useDialogA11y(() => dialogRef, { onEscape: () => void requestClose() });

  function toggleModel(name: string) {
    const cur = selectedModels();
    setSelectedModels(cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name]);
  }

  function toggleSourceContainer(id: number) {
    const cur = sourceContainers();
    setSourceContainers(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }

  function toggleSourceCollection(id: number) {
    const cur = sourceCollections();
    setSourceCollections(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    const k = kind();
    let cfg: Record<string, string> = {};
    let blockTitle = title().trim();
    if (k === "collection" && collectionMode() === "linked") {
      const pickedCol =
        props.allCollections.find((c) => c.block.id === linkedColId()) ??
        filteredCollections()[0];
      if (!pickedCol) return;
      const sourcePage =
        props.sourcePages.find((p) => p.id === pickedCol.block.container_id) ?? null;
      const payload = buildLinkedDatabaseBlockConfig(pickedCol, sourcePage, title());
      await props.onAdd(payload);
      return;
    }
    if (k === "collection") {
      const mList = selectedModels();
      blockTitle =
        blockTitle ||
        (sourceCollections().length > 0
          ? "Combined Collection"
          : mList.length > 0
            ? `${mList[0]}s`
            : "Collection");
      const starterViews = [
        {
          id: "default",
          name: "Table",
          type: "table" as const,
          filters: [],
          sortField: "title",
          sortDir: "asc" as const,
        },
      ];
      const useCustom = scope() === "custom";
      const isolateLocal = scope() === "local";
      const collectionTag = isolateLocal
        ? `col_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
        : "";
      cfg = {
        title: blockTitle,
        scope: useCustom ? "none" : scope(),
        collection_tag: collectionTag,
        source_containers: useCustom ? sourceContainers().join(",") : "",
        include_subtrees: useCustom && includeSubtrees() ? "true" : "",
        source_collections: useCustom ? sourceCollections().join(",") : "",
        include_own: useCustom && sourceContainers().length === 0 && sourceCollections().length > 0 ? "false" : "",
        model: mList[0] ?? "",
        models: mList.join(","),
        view: starterViews[0].type,
        active_view: starterViews[0].id,
        open_in: openIn(),
        views_json: JSON.stringify(starterViews),
        extra_fields: extraFields().trim(),
      };
      // A built-in starting point brings its properties and views.
      const from = starter()?.collection;
      if (from) {
        const { view, active_view, views_json, fields_json } = builtinCollectionConfig(blockTitle, from);
        cfg = { ...cfg, view, active_view, views_json, fields_json: fields_json ?? "" };
      }
    } else if (k === "page") {
      const picked = Number(existingPageId() || 0);
      if (picked > 0) {
        const found = props.subPages.find((c) => c.id === picked);
        blockTitle = found?.title || blockTitle || "Page";
        cfg = { title: blockTitle, node_id: String(picked) };
      } else {
        blockTitle = blockTitle || "New Page";
        cfg = { title: blockTitle };
      }
      await props.onAdd({
        kind: PAGE_TILE,
        title: blockTitle,
        config_dcf: encodeFlatDcf(cfg),
        existingPageId: picked > 0 ? picked : undefined,
      });
      return;
    } else if (k === "button") {
      if (buttonAction() === "automation" && buttonAutoId()) {
        const auto = props.automations.find((a) => String(a.id) === buttonAutoId());
        blockTitle = label().trim() || (auto ? `▷ ${auto.name}` : "▷ Run Automation");
        cfg = {
          label: blockTitle,
          action: "automation",
          automation_id: buttonAutoId(),
        };
      } else if (buttonAction() === "report" && buttonReportId()) {
        const out = (props.reports ?? []).find((o) => String(o.id) === buttonReportId());
        blockTitle =
          label().trim() && label().trim() !== "+ New Page"
            ? label().trim()
            : out
              ? `↓ ${out.name}`
              : "↓ Run report";
        cfg = {
          label: blockTitle,
          action: "report",
          report_id: buttonReportId(),
        };
      } else {
        blockTitle = label().trim() || "+ New Page";
        cfg = { label: blockTitle, action: "create", model: selectedModels()[0] ?? "" };
      }
    }
    await props.onAdd({
      kind: k,
      title: blockTitle,
      config_dcf: encodeFlatDcf(cfg),
      ...(k === "collection" && starter() ? { starter: starterId() } : {}),
      ...(k === "collection" && colDisplay() === "page" ? { ownPage: true } : {}),
    });
  }

  return (
    <div class="modal-backdrop" {...backdropCloser(() => void requestClose())}>
      <form
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label={BLOCK_KIND_META[kind()].heading}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <div>
            <h3>
              <span style="margin-right: 6px; color: var(--accent)">
                {BLOCK_KIND_META[kind()].icon}
              </span>
              {BLOCK_KIND_META[kind()].heading}
            </h3>
            <div class="muted" style="margin-top: 2px">
              {BLOCK_KIND_META[kind()].subtitle}
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={() => void requestClose()}><IconX size={14} /></button>
        </div>

        <Show when={kind() === "collection" && props.allCollections.length > 0}>
          <div class="field">
            <div class="segmented" style="width: 100%">
              <button
                type="button"
                style="flex: 1"
                class={collectionMode() === "new" ? "active" : ""}
                onClick={() => setCollectionMode("new")}
              >
                ⊞ New collection
              </button>
              <button
                type="button"
                style="flex: 1"
                class={collectionMode() === "linked" ? "active" : ""}
                onClick={() => setCollectionMode("linked")}
              >
                ↗ Linked collection view
              </button>
            </div>
          </div>
        </Show>

        <Show when={kind() === "collection" && collectionMode() === "linked"}>
          <div class="field">
            <label>
              <span>Select source collection</span>
              <span>independent filters, sorts &amp; views</span>
            </label>
            <input
              class="input compact"
              ref={(el) => focusInput(el)}
              value={linkedSearch()}
              onInput={(e) => setLinkedSearch(e.currentTarget.value)}
              placeholder="Filter collections by name…"
            />
            <div class="popover-list" style="max-height: 220px; overflow-y: auto; border: 1px solid var(--border); border-radius: 6px; padding: 4px; margin-top: 4px">
              <For each={filteredCollections()}>
                {(col) => {
                  const selected = () => (linkedColId() ?? filteredCollections()[0]?.block.id) === col.block.id;
                  return (
                    <button
                      type="button"
                      class={selected() ? "popover-item active" : "popover-item"}
                      onClick={() => {
                        setLinkedColId(col.block.id);
                      }}
                    >
                      <span class="base-view-icon">⊞</span>
                      <span class="popover-item-label">{col.title}</span>
                      <Show when={col.containerTitle && col.containerTitle !== col.title}>
                        <span class="popover-item-meta">{col.containerTitle}</span>
                      </Show>
                      <Show when={selected()}>
                        <span class="popover-check">✓</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
              <Show when={filteredCollections().length === 0}>
                <div class="muted" style="padding: 8px; font-size: 12px">
                  No matching collections
                </div>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={kind() === "page" && props.subPages.length > 0}>
          <div class="field">
            <label><span>Page</span></label>
            <select
              class="input"
              value={existingPageId()}
              onChange={(e) => setExistingPageId(e.currentTarget.value)}
            >
              <option value="">Create a new page...</option>
              <For each={props.subPages}>
                {(c) => <option value={String(c.id)}>Link existing: {c.title}</option>}
              </For>
            </select>
          </div>
        </Show>

        <Show
          when={
            kind() !== "button" &&
            !(kind() === "page" && existingPageId() !== "") &&
            !(kind() === "collection" && collectionMode() === "linked")
          }
        >
          <div class="field">
            <label><span>{kind() === "page" ? "New Page Name" : "Title"}</span></label>
            <input
              class="input"
              ref={(el) => focusInput(el)}
              autofocus
              value={title()}
              onInput={(e) => setTitle(e.currentTarget.value)}
              placeholder={kind() === "page" ? "e.g. Meeting Notes" : "Title..."}
            />
          </div>
        </Show>

        <Show when={kind() === "collection" && collectionMode() === "new" && props.starters.length > 0}>
          <div class="field">
            <label>
              <span>Start from</span>
              <span>built-in properties, views and templates</span>
            </label>
            <select
              class="input add-block-starter"
              value={starterId()}
              onChange={(e) => {
                // Read from the event: the signal holds the new id only after this batch.
                const b = props.starters.find((x) => x.id === e.currentTarget.value) ?? null;
                setStarterId(e.currentTarget.value);
                if (b && !title().trim()) setTitle(b.name);
                setOpenIn(b?.collection?.openIn ?? "center");
              }}
            >
              <option value="">Blank</option>
              <For each={props.starters}>
                {(b) => (
                  <option value={b.id} title={b.description}>
                    {b.icon} {b.name}
                  </option>
                )}
              </For>
            </select>
          </div>
        </Show>

        <Show when={kind() === "collection" && collectionMode() === "new"}>
          <div class="field">
            <label>
              <span>Open items in</span>
              <span>
                {openIn() === "full"
                  ? "Full page"
                  : openIn() === "side"
                    ? "Side drawer"
                    : "Centered card"}
              </span>
            </label>
            <div class="segmented" style="width: 100%">
              <button
                type="button"
                style="flex: 1"
                class={openIn() === "center" ? "active" : ""}
                onClick={() => setOpenIn("center")}
              >
                ◫ Card
              </button>
              <button
                type="button"
                style="flex: 1"
                class={openIn() === "side" ? "active" : ""}
                onClick={() => setOpenIn("side")}
              >
                ◧ Side
              </button>
              <button
                type="button"
                style="flex: 1"
                class={openIn() === "full" ? "active" : ""}
                onClick={() => setOpenIn("full")}
              >
                ⤢ Full Page
              </button>
            </div>
          </div>
        </Show>

        <Show when={kind() === "button"}>
          <div class="field-grid">
            <div class="field">
              <label><span>Button Label</span></label>
              <input
                class="input"
                ref={(el) => focusInput(el, true)}
                autofocus
                value={label()}
                onInput={(e) => setLabel(e.currentTarget.value)}
              />
            </div>
            <div class="field">
              <label><span>When Clicked</span></label>
              <select
                class="input"
                value={buttonAction()}
                onChange={(e) =>
                  setButtonAction(e.currentTarget.value as "create" | "automation" | "report")
                }
              >
                <option value="create">Create Page</option>
                <option value="report">↓ Run a report</option>
                <option value="automation">▷ Fire Automation</option>
              </select>
            </div>
          </div>
          <Show when={buttonAction() === "report"}>
            <div class="field">
              <label><span>Report</span></label>
              <Show
                when={(props.reports ?? []).length > 0}
                fallback={
                  <div class="muted">
                    No reports yet. Create one in <strong>Settings → Reports</strong>.
                  </div>
                }
              >
                <select
                  class="input"
                  value={buttonReportId()}
                  onChange={(e) => setButtonReportId(e.currentTarget.value)}
                >
                  <For each={props.reports ?? []}>
                    {(o) => (
                      <option value={String(o.id)}>
                        {REPORT_KIND_META[o.kind].icon} {o.name} ({REPORT_KIND_META[o.kind].shortLabel})
                      </option>
                    )}
                  </For>
                </select>
              </Show>
            </div>
          </Show>
          <Show when={buttonAction() === "automation"}>
            <div class="field">
              <label><span>Automation Workflow</span></label>
              <Show
                when={props.automations.length > 0}
                fallback={
                  <div class="muted">
                    No automations created yet — open the <strong>Automations</strong> tab to create one first.
                  </div>
                }
              >
                <select
                  class="input"
                  value={buttonAutoId()}
                  onChange={(e) => setButtonAutoId(e.currentTarget.value)}
                >
                  <For each={props.automations}>
                    {(a) => <option value={String(a.id)}>▷ {a.name}</option>}
                  </For>
                </select>
              </Show>
            </div>
          </Show>
        </Show>

        <Show when={kind() === "collection" && collectionMode() === "new"}>
          <div class="field">
            <label>
              <span>Placement</span>
              <span>in this page, or its own page (a link stays here)</span>
            </label>
            <div class="segmented" style="width: 100%">
              <button
                type="button"
                style="flex: 1"
                class={colDisplay() === "inline" ? "active" : ""}
                onClick={() => setColDisplay("inline")}
              >
                ⊟ Inline
              </button>
              <button
                type="button"
                style="flex: 1"
                class={colDisplay() === "page" ? "active" : ""}
                onClick={() => setColDisplay("page")}
              >
                ⊞ Own page
              </button>
            </div>
          </div>
          <button
            type="button"
            class="ghost-tool"
            style="align-self: flex-start; font-size: 12px"
            onClick={() => setAdvancedOpen(!advancedOpen())}
          >
            {advancedOpen() ? "▾" : "▸"} Advanced: Source &amp; Models
          </button>

          <Show when={advancedOpen()}>
            <div class="field">
              <label><span>Source Scope</span></label>
              <select class="input" value={scope()} onChange={(e) => setScope(e.currentTarget.value)}>
                <option value="local">Local (this page — starts empty)</option>
                <option value="subtree">Subtree (nested pages)</option>
                <option value="global">Global (whole vault)</option>
                <option value="custom">Custom (tie in collections / pages)</option>
              </select>
            </div>
          </Show>
        </Show>

        {/* Multi-Source Picker (Collections + Containers) */}
        <Show when={kind() === "collection" && collectionMode() === "new" && advancedOpen() && scope() === "custom"}>
          <div class="sources-box">
            <Show when={props.allCollections.length > 0}>
              <div class="field">
                <label><span>Tie in Existing Collections</span><span>combine items</span></label>
                <div class="source-chip-list">
                  <For each={props.allCollections}>
                    {(col) => (
                      <button
                        type="button"
                        class={
                          sourceCollections().includes(col.block.id)
                            ? "source-toggle active"
                            : "source-toggle"
                        }
                        onClick={() => toggleSourceCollection(col.block.id)}
                      >
                        <span>{sourceCollections().includes(col.block.id) ? "✓" : "+"}</span>
                        <span>{col.containerTitle} › {col.title}</span>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            <div class="field">
              <label><span>Gather from Specific Pages</span><span>optional</span></label>
              <div class="source-chip-list">
                <For each={props.sourcePages}>
                  {(c) => (
                    <button
                      type="button"
                      class={sourceContainers().includes(c.id) ? "source-toggle active" : "source-toggle"}
                      onClick={() => toggleSourceContainer(c.id)}
                    >
                      <span>{sourceContainers().includes(c.id) ? "✓" : "+"}</span>
                      <span>▣ {c.title}</span>
                    </button>
                  )}
                </For>
              </div>
              <Show when={sourceContainers().length > 0}>
                <label class="popover-check-row" style="padding: 4px 2px">
                  <input
                    type="checkbox"
                    checked={includeSubtrees()}
                    onChange={(e) => setIncludeSubtrees(e.currentTarget.checked)}
                  />
                  <span>Also include nested pages</span>
                </label>
              </Show>
            </div>
          </div>
        </Show>

        {/* Multi-Model Picker */}
        <Show
          when={
            ((kind() === "collection" && collectionMode() === "new" && advancedOpen()) || kind() === "button") &&
            props.models.length > 0
          }
        >
          <div class="field">
            <label>
              <span>{kind() === "button" ? "Using Model" : "Models (optional — pick one or more)"}</span>
              <span>{selectedModels().length === 0 ? "Freeform" : `${selectedModels().length} selected`}</span>
            </label>
            <div class="source-chip-list">
              <For each={props.models}>
                {(m) => (
                  <button
                    type="button"
                    class={selectedModels().includes(m.name) ? "source-toggle active" : "source-toggle"}
                    onClick={() => {
                      if (kind() === "button") {
                        setSelectedModels(selectedModels().includes(m.name) ? [] : [m.name]);
                      } else {
                        toggleModel(m.name);
                      }
                    }}
                  >
                    <span>{selectedModels().includes(m.name) ? "✓" : "+"}</span>
                    <span>{m.name}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={kind() === "collection" && collectionMode() === "new"}>
          <div class="field">
            <label><span>Extra Collection Fields (comma-separated, optional)</span></label>
            <input
              class="input"
              value={extraFields()}
              onInput={(e) => setExtraFields(e.currentTarget.value)}
              placeholder="e.g. mood, owner, aisle"
            />
          </div>
        </Show>

        <div class="modal-footer">
          <button type="button" class="btn" onClick={() => void requestClose()}>Cancel</button>
          <button
            type="submit"
            class="btn primary"
            disabled={kind() === "collection" && collectionMode() === "linked" && filteredCollections().length === 0}
          >
            {kind() === "collection" && collectionMode() === "linked"
              ? "Insert Linked View"
              : BLOCK_KIND_META[kind()].submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

/* --- Block Settings Modal --- */

