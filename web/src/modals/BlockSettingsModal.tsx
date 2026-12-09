import { createSignal, For, Show } from "solid-js";
import {
  encodeFlatDcf,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  type ContainerBlock,
  type Model,
  type TrackrNode,
} from "../api";
import type { Automation } from "../automations/model";
import { REPORT_KIND_META, reportIdOfButton, type ContainerReportDef } from "../reports";
import { focusInput } from "./dcfFields";

export function BlockSettingsModal(props: {
  block: ContainerBlock;
  models: Model[];
  docs: TrackrNode[];
  containers: TrackrNode[];
  allContainers: TrackrNode[];
  otherCollections: { block: ContainerBlock; containerTitle: string; title: string }[];
  automations: Automation[];
  reports?: ContainerReportDef[];
  onClose: () => void;
  onSave: (updated: ContainerBlock) => Promise<void>;
}) {
  const initial = parseFlatDcf(props.block.config_dcf);
  const initSrcCols = parseCsvIds(initial.source_collections);
  const initSrcConts = parseCsvIds(initial.source_containers);
  const isCustomInit = initSrcCols.length > 0 || initSrcConts.length > 0 || initial.scope === "none";

  const [title, setTitle] = createSignal(initial.title || initial.label || "");
  const [openIn, setOpenIn] = createSignal<"center" | "side" | "full">(
    initial.open_in === "side" || initial.open_in === "full" ? initial.open_in : "center",
  );
  const [itemWidth, setItemWidth] = createSignal<"standard" | "full">(
    initial.item_width === "full" ? "full" : "standard",
  );
  const [itemSurface, setItemSurface] = createSignal<"doc" | "grid">(
    initial.item_surface === "grid" || initial.item_surface === "doc"
      ? initial.item_surface
      : initial.item_kind === "container"
        ? "grid"
        : "doc",
  );
  const [scope, setScope] = createSignal(
    isCustomInit ? "custom" : initial.scope || (props.block.kind === "hoist" ? "subtree" : "local"),
  );
  const [itemKind] = createSignal(initial.item_kind || "all");
  const [selectedModels, setSelectedModels] = createSignal<string[]>(
    parseCsvStrings(initial.models || initial.model),
  );
  const [sourceContainers, setSourceContainers] = createSignal<number[]>(initSrcConts);
  const [includeSubtrees, setIncludeSubtrees] = createSignal(initial.include_subtrees === "true");
  const [sourceCollections, setSourceCollections] = createSignal<number[]>(initSrcCols);
  const [extraFields, setExtraFields] = createSignal(initial.extra_fields || "");
  const [buttonAction, setButtonAction] = createSignal<"create" | "automation" | "report">(
    initial.action === "automation"
      ? "automation"
      : reportIdOfButton(initial) > 0 || initial.action === "report" || initial.action === "output"
        ? "report"
        : "create",
  );
  const [buttonAutoId, setButtonAutoId] = createSignal(
    initial.automation_id || (props.automations[0] ? String(props.automations[0].id) : ""),
  );
  const [buttonReportId, setButtonReportId] = createSignal(
    initial.report_id || initial.output_id || (props.reports?.[0] ? String(props.reports[0].id) : ""),
  );
  const [buttonKind, setButtonKind] = createSignal(initial.kind || "item");
  const [docNodeId, setDocNodeId] = createSignal(initial.node_id || "");
  const [linkedContainerId, setLinkedContainerId] = createSignal(initial.container_id || "");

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
    const cfg: Record<string, string> = { ...initial };
    if (props.block.kind === "button") {
      cfg.label = title().trim() || "+ Action";
      cfg.action = buttonAction();
      if (buttonAction() === "automation") {
        cfg.automation_id = buttonAutoId();
        cfg.report_id = "";
        cfg.output_id = "";
        cfg.model = "";
        cfg.kind = "";
      } else if (buttonAction() === "report") {
        cfg.report_id = buttonReportId();
        cfg.output_id = "";
        cfg.automation_id = "";
        cfg.model = "";
        cfg.kind = "";
      } else {
        cfg.automation_id = "";
        cfg.report_id = "";
        cfg.output_id = "";
        cfg.model = selectedModels()[0] ?? "";
        cfg.kind = buttonKind();
      }
    } else {
      cfg.title = title().trim() || props.block.kind;
    }

    if (props.block.kind === "collection" || props.block.kind === "hoist") {
      const useCustom = scope() === "custom";
      const mList = itemKind() === "container" ? [] : selectedModels();
      cfg.open_in = openIn();
      cfg.item_width = itemWidth();
      cfg.item_surface = itemSurface();
      cfg.scope = useCustom ? "none" : scope();
      cfg.source_containers = useCustom ? sourceContainers().join(",") : "";
      cfg.include_subtrees = useCustom && includeSubtrees() ? "true" : "";
      cfg.source_collections = useCustom ? sourceCollections().join(",") : "";
      cfg.include_own =
        useCustom && sourceContainers().length === 0 && sourceCollections().length > 0
          ? "false"
          : "";
      cfg.item_kind = itemKind() === "all" ? "" : itemKind();
      cfg.model = mList[0] ?? "";
      cfg.models = mList.join(",");
      cfg.extra_fields = extraFields().trim();
    }

    if (props.block.kind === "doc" && docNodeId()) {
      cfg.node_id = docNodeId();
    }

    if (props.block.kind === "container" && linkedContainerId()) {
      cfg.container_id = linkedContainerId();
    }

    await props.onSave({
      ...props.block,
      config_dcf: encodeFlatDcf(cfg),
    });
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form
        class="modal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }
        }}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <h3>Block Settings · {props.block.kind}</h3>
          <button type="button" class="icon-btn" onClick={props.onClose}>×</button>
        </div>

        <div class="field">
          <label><span>{props.block.kind === "button" ? "Button Label" : "Block Title"}</span></label>
          <input
            class="input"
            ref={(el) => focusInput(el, true)}
            autofocus
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
          />
        </div>

        <Show when={props.block.kind === "doc" && props.docs.length > 0}>
          <div class="field">
            <label><span>Linked Item / Page</span></label>
            <select
              class="input"
              value={docNodeId()}
              onChange={(e) => setDocNodeId(e.currentTarget.value)}
            >
              <For each={props.docs}>
                {(d) => <option value={String(d.id)}>#{d.id} · {d.title}</option>}
              </For>
            </select>
          </div>
        </Show>

        <Show when={props.block.kind === "container" && props.containers.length > 0}>
          <div class="field">
            <label><span>Target Container</span></label>
            <select
              class="input"
              value={linkedContainerId()}
              onChange={(e) => setLinkedContainerId(e.currentTarget.value)}
            >
              <For each={props.containers}>
                {(c) => <option value={String(c.id)}>{c.title}</option>}
              </For>
            </select>
          </div>
        </Show>

        <Show when={props.block.kind === "collection" || props.block.kind === "hoist"}>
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
          <div class="field">
            <label>
              <span>Page width</span>
              <span>
                {itemWidth() === "full"
                  ? "Full width for all entries & cards"
                  : "Standard centered reading width"}
              </span>
            </label>
            <div class="segmented" style="width: 100%">
              <button
                type="button"
                style="flex: 1"
                class={itemWidth() === "standard" ? "active" : ""}
                onClick={() => setItemWidth("standard")}
              >
                Standard
              </button>
              <button
                type="button"
                style="flex: 1"
                class={itemWidth() === "full" ? "active" : ""}
                onClick={() => setItemWidth("full")}
              >
                Full
              </button>
            </div>
          </div>
          <div class="field">
            <label>
              <span>Default view</span>
              <span>
                {itemSurface() === "grid"
                  ? "Container / Layout canvas for all entries"
                  : "Text-first Page view for all entries"}
              </span>
            </label>
            <div class="segmented" style="width: 100%">
              <button
                type="button"
                style="flex: 1"
                class={itemSurface() === "doc" ? "active" : ""}
                onClick={() => setItemSurface("doc")}
              >
                ¶ Page
              </button>
              <button
                type="button"
                style="flex: 1"
                class={itemSurface() === "grid" ? "active" : ""}
                onClick={() => setItemSurface("grid")}
              >
                ▣ Layout
              </button>
            </div>
          </div>
          <div class="field">
            <label><span>Source Scope</span></label>
            <select class="input" value={scope()} onChange={(e) => setScope(e.currentTarget.value)}>
              <option value="local">Local (this container)</option>
              <option value="subtree">Subtree (nested containers)</option>
              <option value="global">Global (workspace-wide)</option>
              <option value="custom">Custom (tie in collections / containers)</option>
            </select>
          </div>

          <Show when={scope() === "custom"}>
            <div class="sources-box">
              <Show when={props.otherCollections.length > 0}>
                <div class="field">
                  <label><span>Tie in Other Collections</span><span>live union</span></label>
                  <div class="source-chip-list">
                    <For each={props.otherCollections}>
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
                <label><span>Gather from Specific Containers</span></label>
                <div class="source-chip-list">
                  <For each={props.allContainers}>
                    {(c) => (
                      <button
                        type="button"
                        class={
                          sourceContainers().includes(c.id) ? "source-toggle active" : "source-toggle"
                        }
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
                    <span>Also include nested containers</span>
                  </label>
                </Show>
              </div>
            </div>
          </Show>

          <Show when={itemKind() !== "container" && props.models.length > 0}>
            <div class="field">
              <label>
                <span>Models (pick one or more)</span>
                <span>{selectedModels().length === 0 ? "Freeform" : `${selectedModels().length} selected`}</span>
              </label>
              <div class="source-chip-list">
                <For each={props.models}>
                  {(m) => (
                    <button
                      type="button"
                      class={
                        selectedModels().includes(m.name) ? "source-toggle active" : "source-toggle"
                      }
                      onClick={() => toggleModel(m.name)}
                    >
                      <span>{selectedModels().includes(m.name) ? "✓" : "+"}</span>
                      <span>{m.name}</span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <div class="field">
            <label><span>Extra Collection Fields (comma-separated, beyond Model)</span></label>
            <input
              class="input"
              value={extraFields()}
              onInput={(e) => setExtraFields(e.currentTarget.value)}
              placeholder="e.g. mood, owner, aisle, estimate"
            />
          </div>

          <div class="muted" style="font-size: 12.5px">
            Tip: Add and customize Table, Cards, Board, List, Calendar, and Chart views directly from the view selector inside this collection.
          </div>
        </Show>

        <Show when={props.block.kind === "button"}>
          <div class="field">
            <label><span>When Clicked</span></label>
            <select
              class="input"
              value={buttonAction()}
              onChange={(e) =>
                setButtonAction(e.currentTarget.value as "create" | "automation" | "report")
              }
            >
              <option value="create">Create Entry / Container</option>
              <option value="report">↓ Run a report</option>
              <option value="automation">▷ Fire Automation Workflow</option>
            </select>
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

          <Show when={buttonAction() === "create"}>
            <div class="field-grid">
              <div class="field">
                <label><span>Creates</span></label>
                <select
                  class="input"
                  value={buttonKind()}
                  onChange={(e) => setButtonKind(e.currentTarget.value)}
                >
                  <option value="item">Item</option>
                  <option value="doc">Doc</option>
                  <option value="container">Container</option>
                </select>
              </div>
              <div class="field">
                <label><span>Using Model</span></label>
                <select
                  class="input"
                  value={selectedModels()[0] ?? ""}
                  onChange={(e) =>
                    setSelectedModels(e.currentTarget.value ? [e.currentTarget.value] : [])
                  }
                >
                  <option value="">None (freeform)</option>
                  <For each={props.models}>{(m) => <option value={m.name}>{m.name}</option>}</For>
                </select>
              </div>
            </div>
          </Show>

          <Show when={buttonAction() === "automation"}>
            <div class="field">
              <label><span>Automation Workflow</span></label>
              <Show
                when={props.automations.length > 0}
                fallback={
                  <div class="muted">
                    No automations yet — create one in the <strong>Automations</strong> tab.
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

        <div class="modal-footer">
          <button type="button" class="btn" onClick={props.onClose}>Cancel</button>
          <button type="submit" class="btn primary">Save Options</button>
        </div>
      </form>
    </div>
  );
}

/* --- Graphical + DCF Code Model Editor Modal (Notion-style Builder -> DCF 0.6!) --- */

