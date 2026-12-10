import { createSignal, For, Show } from "solid-js";
import {
  COLLECTION_PRESETS,
  encodeFlatDcf,
  type ContainerBlock,
  type Model,
  type TrackrNode,
} from "../api";
import type { AddBlockKind } from "../app/modalState";
import type { Automation } from "../automations/model";
import { PAGE_TILE } from "../pageTile";
import { REPORT_KIND_META, type ContainerReportDef } from "../reports";
import { focusInput } from "./dcfFields";

export function AddBlockModal(props: {
  initialKind: AddBlockKind;
  models: Model[];
  subContainers: TrackrNode[];
  /** Pages a collection can gather rows from. */
  sourcePages: TrackrNode[];
  allCollections: { block: ContainerBlock; containerTitle: string; title: string }[];
  automations: Automation[];
  reports?: ContainerReportDef[];
  onClose: () => void;
  onAdd: (block: {
    kind: string;
    title: string;
    config_dcf: string;
    w: number;
    h: number;
    existingPageId?: number;
    view?: "text" | "layout";
  }) => Promise<void>;
}) {
  const kind = () => props.initialKind;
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
      subtitle: "Tile that shows a new or existing page on this layout",
      submitLabel: "Add Page Tile",
    },
    button: {
      icon: "▷",
      heading: "Add Button",
      subtitle: "Create a page or fire an Automation workflow in 1 click",
      submitLabel: "Add Button",
    },
    hoist: {
      icon: "⇪",
      heading: "Add Hoist",
      subtitle: "Roll up collection rows from nested pages",
      submitLabel: "Add Hoist",
    },
  };
  const [title, setTitle] = createSignal("");
  const [presetId, setPresetId] = createSignal("blank");
  const [openIn, setOpenIn] = createSignal<"center" | "side" | "full">("center");
  const [colDisplay, setColDisplay] = createSignal<"inline" | "page">("inline");
  const [advancedOpen, setAdvancedOpen] = createSignal(false);
  const [scope, setScope] = createSignal("local");
  const [itemKind] = createSignal("all");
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
  const [pageView, setPageView] = createSignal<"text" | "layout">("text");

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
    let w = 6;
    let h = 5;
    if (k === "collection") {
      const mList = itemKind() === "container" ? [] : selectedModels();
      blockTitle =
        blockTitle ||
        (sourceCollections().length > 0
          ? "Combined Collection"
          : itemKind() === "container"
            ? "Pages"
            : mList.length > 0
              ? `${mList[0]}s`
              : "Collection");
      const chosenPreset = COLLECTION_PRESETS.find((p) => p.id === presetId());
      const starterViews =
        chosenPreset?.views && chosenPreset.views.length > 0
          ? chosenPreset.views
          : [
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
      const isolateLocal = scope() === "local" && itemKind() !== "container";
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
        item_kind: itemKind() === "all" ? "" : itemKind(),
        model: mList[0] ?? "",
        models: mList.join(","),
        view: starterViews[0].type,
        active_view: starterViews[0].id,
        open_in: openIn(),
        display: colDisplay() === "page" ? "page" : "",
        views_json: JSON.stringify(starterViews),
        fields_json:
          chosenPreset && chosenPreset.fields.length > 0
            ? JSON.stringify(chosenPreset.fields)
            : "",
        item_templates_json:
          chosenPreset?.templates && chosenPreset.templates.length > 0
            ? JSON.stringify(chosenPreset.templates)
            : "",
        extra_fields: extraFields().trim(),
      };
      w = 12;
      h = 6;
    } else if (k === "hoist") {
      blockTitle = blockTitle || "Hoisted";
      const starterViews = [
        {
          id: "default",
          name: "Table",
          type: "table",
          filters: [],
          sortField: "title",
          sortDir: "asc",
        },
      ];
      cfg = {
        title: blockTitle,
        scope: "subtree",
        item_kind: itemKind() === "all" ? "" : itemKind(),
        model: selectedModels()[0] ?? "",
        models: selectedModels().join(","),
        view: "table",
        active_view: "default",
        views_json: JSON.stringify(starterViews),
        extra_fields: extraFields().trim(),
      };
      w = 6;
      h = 5;
    } else if (k === "page") {
      const picked = Number(existingPageId() || 0);
      if (picked > 0) {
        const found = props.subContainers.find((c) => c.id === picked);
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
        w: 12,
        h: 2,
        existingPageId: picked > 0 ? picked : undefined,
        view: picked > 0 ? undefined : pageView(),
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
        cfg = { label: blockTitle, action: "create", model: selectedModels()[0] ?? "", kind: "item" };
      }
      w = 3;
      h = 1;
    }
    await props.onAdd({ kind: k, title: blockTitle, config_dcf: encodeFlatDcf(cfg), w, h });
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form class="modal" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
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
          <button type="button" class="icon-btn" onClick={props.onClose}>×</button>
        </div>

        <Show when={kind() === "page" && props.subContainers.length > 0}>
          <div class="field">
            <label><span>Page</span></label>
            <select
              class="input"
              value={existingPageId()}
              onChange={(e) => setExistingPageId(e.currentTarget.value)}
            >
              <option value="">Create a new page...</option>
              <For each={props.subContainers}>
                {(c) => <option value={String(c.id)}>Link existing: {c.title}</option>}
              </For>
            </select>
          </div>
        </Show>

        <Show when={kind() !== "button" && !(kind() === "page" && existingPageId() !== "")}>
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

        <Show when={kind() === "page" && existingPageId() === ""}>
          <div class="field">
            <label><span>View</span></label>
            <div class="segmented" style="width: 100%">
              <button
                type="button"
                style="flex: 1"
                class={pageView() === "text" ? "active" : ""}
                onClick={() => setPageView("text")}
              >
                ¶ Text
              </button>
              <button
                type="button"
                style="flex: 1"
                class={pageView() === "layout" ? "active" : ""}
                onClick={() => setPageView("layout")}
              >
                ▣ Layout
              </button>
            </div>
          </div>
        </Show>

        <Show when={kind() === "collection"}>
          <div class="field">
            <label>
              <span>Starter Preset</span>
              <span>pre-configured properties & views</span>
            </label>
            <div class="preset-grid">
              <For each={COLLECTION_PRESETS}>
                {(p) => (
                  <button
                    type="button"
                    class={presetId() === p.id ? "preset-pill active" : "preset-pill"}
                    title={p.description}
                    onClick={() => {
                      setPresetId(p.id);
                      setOpenIn(p.defaultOpenIn ?? "center");
                      if (!title().trim() && p.id !== "blank") {
                        setTitle(p.label);
                      }
                    }}
                  >
                    <span>{p.icon}</span>
                    <span>{p.label}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
          <div class="field">
            <label>
              <span>Open entries in</span>
              <span>
                {openIn() === "full"
                  ? "Full Obsidian document"
                  : openIn() === "side"
                    ? "Side drawer"
                    : "Trello-style card"}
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

        <Show when={kind() === "collection"}>
          <div class="field">
            <label>
              <span>Placement</span>
              <span>inline on canvas or its own section</span>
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
                ⊞ Own Section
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
                <option value="global">Global (entire workspace)</option>
                <option value="custom">Custom (tie in collections / pages)</option>
              </select>
            </div>
          </Show>
        </Show>

        {/* Multi-Source Picker (Collections + Containers) */}
        <Show when={kind() === "collection" && advancedOpen() && scope() === "custom"}>
          <div class="sources-box">
            <Show when={props.allCollections.length > 0}>
              <div class="field">
                <label><span>Tie in Existing Collections</span><span>union rows</span></label>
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
            ((kind() === "collection" && advancedOpen()) ||
              kind() === "hoist" ||
              kind() === "button") &&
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

        <Show when={kind() === "collection" || kind() === "hoist"}>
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
          <button type="button" class="btn" onClick={props.onClose}>Cancel</button>
          <button type="submit" class="btn primary">{BLOCK_KIND_META[kind()].submitLabel}</button>
        </div>
      </form>
    </div>
  );
}

/* --- Block Settings Modal (Works even when NOT in Edit Layout mode!) --- */

