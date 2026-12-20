import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import {
  encodeFlatDcf,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  type PageBlock,
  type Model,
  type TrackrNode,
} from "../api";
import type { Automation } from "../automations/model";
import { isPageTile, pageTileTargetId } from "../pageTile";
import { collectionRowView, PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "../pageView";
import { REPORT_KIND_META, type ReportDef } from "../reports";
import {
  formatCollectionPermsSummary,
  isVaultOwner,
  parseCollectionPerms,
  resolvePagePolicy,
  rowPolicyToCollectionPerms,
  type CollectionLockScope,
  type CollectionPermLevel,
  type CollectionPermMode,
} from "../app/access";
import { focusInput } from "./dcfFields";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { IconLock, IconZap } from "../Icons";

export function BlockSettingsModal(props: {
  block: PageBlock;
  models: Model[];
  /** Pages a page tile can point at. */
  docs: TrackrNode[];
  /** All workspace nodes, for resolving inherited page permission policies. */
  allNodes?: TrackrNode[];
  /** Pages a collection can gather rows from. */
  sourcePages: TrackrNode[];
  otherCollections: { block: PageBlock; containerTitle: string; title: string }[];
  automations: Automation[];
  reports?: ReportDef[];
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onClose: () => void;
  onSave: (updated: PageBlock) => Promise<void>;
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
  const [rowView, setRowView] = createSignal<PageView>(collectionRowView(initial) ?? "text");
  const [scope, setScope] = createSignal(
    isCustomInit ? "custom" : initial.scope || "local",
  );
  const [selectedModels, setSelectedModels] = createSignal<string[]>(
    parseCsvStrings(initial.models || initial.model),
  );
  const [sourceContainers, setSourceContainers] = createSignal<number[]>(initSrcConts);
  const [includeSubtrees, setIncludeSubtrees] = createSignal(initial.include_subtrees === "true");
  const [sourceCollections, setSourceCollections] = createSignal<number[]>(initSrcCols);
  const [extraFields, setExtraFields] = createSignal(initial.extra_fields || "");
  const initPerms = parseCollectionPerms(initial);
  const inheritedPagePolicy = () => resolvePagePolicy(props.block.container_id, props.allNodes);
  const inheritedRowSummary = () => {
    const pol = inheritedPagePolicy();
    if (pol.policy?.row.enabled && pol.sourceNode) {
      return `Inherited from ${pol.sourceNode.title} · ${formatCollectionPermsSummary(rowPolicyToCollectionPerms(pol.policy.row))}`;
    }
    return "Inherited · Default (editors & owners)";
  };
  const [permMode, setPermMode] = createSignal<CollectionPermMode>(initPerms.mode);
  const [permCreate, setPermCreate] = createSignal<CollectionPermLevel>(initPerms.create);
  const [permEdit, setPermEdit] = createSignal<CollectionPermLevel>(initPerms.edit);
  const [ownerField, setOwnerField] = createSignal(initPerms.ownerField);
  const [lockField, setLockField] = createSignal(initPerms.lockField);
  const [lockValues, setLockValues] = createSignal(initPerms.lockValues.join(", "));
  const [lockScope, setLockScope] = createSignal<CollectionLockScope>(initPerms.lockScope);
  const [selectedRowActions, setSelectedRowActions] = createSignal<number[]>(
    parseCsvIds(initial.row_actions),
  );
  const [rowActionsOpen, setRowActionsOpen] = createSignal(parseCsvIds(initial.row_actions).length > 0);
  const rowActionChoices = () => {
    const picked = new Set(selectedRowActions());
    return props.automations.filter(
      (a) =>
        picked.has(a.id) ||
        (a.trigger.kind === "manual" && Boolean(a.trigger.pageContext)),
    );
  };
  function toggleRowAction(id: number) {
    const cur = selectedRowActions();
    setSelectedRowActions(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }
  const [buttonAction, setButtonAction] = createSignal<"create" | "automation" | "report">(
    initial.action === "automation"
      ? "automation"
      : initial.action === "report"
        ? "report"
        : "create",
  );
  const [buttonAutoId, setButtonAutoId] = createSignal(
    initial.automation_id || (props.automations[0] ? String(props.automations[0].id) : ""),
  );
  const [buttonReportId, setButtonReportId] = createSignal(
    initial.report_id || (props.reports?.[0] ? String(props.reports[0].id) : ""),
  );
  const initTarget = pageTileTargetId(initial);
  const [docNodeId, setDocNodeId] = createSignal(initTarget > 0 ? String(initTarget) : "");

  // Dashboard widget fields (metric + query)
  const [widgetMetric, setWidgetMetric] = createSignal(initial.metric || "count");
  const [widgetField, setWidgetField] = createSignal(initial.field || "");
  const [widgetColTag, setWidgetColTag] = createSignal(initial.collection_tag || "");
  const [widgetModel, setWidgetModel] = createSignal(initial.model || "");
  const [widgetFilterField, setWidgetFilterField] = createSignal(initial.filter_field || "");
  const [widgetFilterOp, setWidgetFilterOp] = createSignal(initial.filter_op || "is");
  const [widgetFilterValue, setWidgetFilterValue] = createSignal(initial.filter_value || "");
  const [widgetPrefix, setWidgetPrefix] = createSignal(initial.prefix || "");
  const [widgetSuffix, setWidgetSuffix] = createSignal(initial.suffix || "");
  const [widgetSubtitle, setWidgetSubtitle] = createSignal(initial.subtitle || "");
  const [widgetAccent, setWidgetAccent] = createSignal(initial.accent || "accent");
  const [widgetQuery, setWidgetQuery] = createSignal(initial.query || "");
  const [widgetSort, setWidgetSort] = createSignal(initial.sort || "updated_desc");
  const [widgetLimit, setWidgetLimit] = createSignal(initial.limit || "8");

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

  const titleId = createUniqueId();
  let dialogRef: HTMLFormElement | undefined;
  useDialogA11y(() => dialogRef);

  function buildNextConfigDcf(): string {
    const cfg: Record<string, string> = { ...initial };
    if (props.block.kind === "button") {
      cfg.label = title().trim() || "+ Action";
      cfg.action = buttonAction();
      if (buttonAction() === "automation") {
        cfg.automation_id = buttonAutoId();
        cfg.report_id = "";
        cfg.model = "";
      } else if (buttonAction() === "report") {
        cfg.report_id = buttonReportId();
        cfg.automation_id = "";
        cfg.model = "";
      } else {
        cfg.automation_id = "";
        cfg.report_id = "";
        cfg.model = selectedModels()[0] ?? "";
      }
    } else {
      cfg.title = title().trim() || props.block.kind;
    }

    if (props.block.kind === "collection") {
      const useCustom = scope() === "custom";
      const mList = selectedModels();
      cfg.open_in = openIn();
      cfg.item_width = itemWidth();
      cfg.item_surface = rowView();
      cfg.scope = useCustom ? "none" : scope();
      cfg.source_containers = useCustom ? sourceContainers().join(",") : "";
      cfg.include_subtrees = useCustom && includeSubtrees() ? "true" : "";
      cfg.source_collections = useCustom ? sourceCollections().join(",") : "";
      cfg.include_own =
        useCustom && sourceContainers().length === 0 && sourceCollections().length > 0
          ? "false"
          : "";
      cfg.model = mList[0] ?? "";
      cfg.models = mList.join(",");
      cfg.extra_fields = extraFields().trim();
      cfg.row_actions = selectedRowActions().join(",");
      if (isVaultOwner()) {
        if (permMode() === "inherit") {
          cfg.perm_mode = "";
          cfg.perm_create = "";
          cfg.perm_edit = "";
          cfg.owner_field = "";
          cfg.lock_field = "";
          cfg.lock_values = "";
          cfg.lock_scope = "";
        } else {
          cfg.perm_mode = "custom";
          cfg.perm_create = permCreate() === "editors" ? "" : permCreate();
          cfg.perm_edit = permEdit() === "editors" ? "" : permEdit();
          cfg.owner_field = ownerField().trim();
          cfg.lock_field = lockField().trim();
          cfg.lock_values = lockField().trim() ? lockValues().trim() : "";
          cfg.lock_scope = lockField().trim() && lockScope() === "all" ? "all" : "";
        }
      }
    }

    if (isPageTile(props.block) && docNodeId()) {
      cfg.node_id = docNodeId();
    }

    if (props.block.kind === "metric") {
      cfg.metric = widgetMetric();
      cfg.field = widgetField().trim();
      cfg.collection_tag = widgetColTag().trim();
      cfg.model = widgetModel().trim();
      cfg.filter_field = widgetFilterField().trim();
      cfg.filter_op = widgetFilterField().trim() ? widgetFilterOp() : "";
      cfg.filter_value = widgetFilterField().trim() ? widgetFilterValue() : "";
      cfg.prefix = widgetPrefix();
      cfg.suffix = widgetSuffix();
      cfg.subtitle = widgetSubtitle().trim();
      cfg.accent = widgetAccent();
    }

    if (props.block.kind === "query") {
      cfg.query = widgetQuery().trim();
      cfg.collection_tag = widgetColTag().trim();
      cfg.model = widgetModel().trim();
      cfg.filter_field = widgetFilterField().trim();
      cfg.filter_op = widgetFilterField().trim() ? widgetFilterOp() : "";
      cfg.filter_value = widgetFilterField().trim() ? widgetFilterValue() : "";
      cfg.sort = widgetSort();
      cfg.limit = widgetLimit().trim() || "8";
    }

    return encodeFlatDcf(cfg);
  }

  const baselineDcf = buildNextConfigDcf();

  async function requestClose() {
    if (buildNextConfigDcf() !== baselineDcf && props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Discard block changes?",
        message: "You have unsaved block settings. Discard them and close?",
        confirmLabel: "Discard",
        danger: true,
      });
      if (!ok) return;
    }
    props.onClose();
  }

  onSettled(() => {
    const onWinKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals.length > 0 && modals[modals.length - 1] !== dialogRef) return;
      e.preventDefault();
      e.stopPropagation();
      void requestClose();
    };
    window.addEventListener("keydown", onWinKey);
    return () => window.removeEventListener("keydown", onWinKey);
  });

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    await props.onSave({
      ...props.block,
      config_dcf: buildNextConfigDcf(),
    });
  }

  return (
    <div class="modal-backdrop" {...backdropCloser(() => void requestClose())}>
      <form
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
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
          <h3 id={titleId}>Block Settings · {props.block.kind}</h3>
          <button type="button" class="icon-btn" aria-label="Close" onClick={() => void requestClose()}>×</button>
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

        <Show when={isPageTile(props.block) && props.docs.length > 0}>
          <div class="field">
            <label><span>Page</span></label>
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

        <Show when={props.block.kind === "collection"}>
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
              <span>{VIEW_NAMES[rowView()]} view for all entries</span>
            </label>
            <div class="segmented" style="width: 100%">
              <For each={PAGE_VIEWS}>
                {(view) => (
                  <button
                    type="button"
                    style="flex: 1"
                    class={rowView() === view ? "active" : ""}
                    onClick={() => setRowView(view)}
                  >
                    {viewIcon(view)} {VIEW_NAMES[view]}
                  </button>
                )}
              </For>
            </div>
          </div>
          <div class="field">
            <label><span>Source Scope</span></label>
            <select class="input" value={scope()} onChange={(e) => setScope(e.currentTarget.value)}>
              <option value="local">Local (this page)</option>
              <option value="subtree">Subtree (nested pages)</option>
              <option value="global">Global (vault-wide)</option>
              <option value="custom">Custom (tie in collections / pages)</option>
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
                <label><span>Gather from Specific Pages</span></label>
                <div class="source-chip-list">
                  <For each={props.sourcePages}>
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
                    <span>Also include nested pages</span>
                  </label>
                </Show>
              </div>
            </div>
          </Show>

          <Show when={props.models.length > 0}>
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

          <div class="sources-box">
            <div class="perm-collapsible-head">
              <div>
                <div class="row" style="gap: 6px; flex-wrap: wrap">
                  <strong style="font-size: 12.5px; display: inline-flex; align-items: center; gap: 5px"><IconLock size={13} /> Permissions</strong>
                  <span class={permMode() === "custom" ? "npill npill-purple" : "subtle-tag"}>
                    {permMode() === "custom" ? "Custom override" : inheritedRowSummary()}
                  </span>
                </div>
                <div class="muted" style="font-size: 11.5px; margin-top: 2px">
                  {permMode() === "custom"
                    ? "Overrides this page’s permission policy for this collection."
                    : "Manage defaults in Page Settings → Permissions, or override just this collection."}
                </div>
              </div>
              <Show when={isVaultOwner()}>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => {
                    if (permMode() === "inherit") {
                      const pol = inheritedPagePolicy().policy;
                      if (pol?.row.enabled) {
                        setPermCreate(pol.row.create);
                        setPermEdit(pol.row.edit);
                        setOwnerField(pol.row.ownerField);
                        setLockField(pol.row.lockField);
                        setLockValues(pol.row.lockValues);
                        setLockScope(pol.row.lockScope);
                      }
                      setPermMode("custom");
                    } else {
                      setPermMode("inherit");
                    }
                  }}
                >
                  {permMode() === "custom" ? "Reset to inherit" : "Override…"}
                </button>
              </Show>
            </div>

            <Show when={permMode() === "custom"}>
              <div class="perm-section-body" style="margin-top: 10px">
                <div class="field-grid">
                  <div class="field">
                    <label><span>Who can add items</span></label>
                    <select
                      class="input"
                      value={permCreate()}
                      disabled={!isVaultOwner()}
                      onChange={(e) => setPermCreate(e.currentTarget.value as CollectionPermLevel)}
                    >
                      <option value="editors">Editors &amp; owners (default)</option>
                      <option value="owners">Owners only (and automations)</option>
                      <option value="automations">Automations only</option>
                    </select>
                  </div>
                  <div class="field">
                    <label><span>Who can edit &amp; delete</span></label>
                    <select
                      class="input"
                      value={permEdit()}
                      disabled={!isVaultOwner()}
                      onChange={(e) => setPermEdit(e.currentTarget.value as CollectionPermLevel)}
                    >
                      <option value="editors">Editors &amp; owners (default)</option>
                      <option value="owners">Owners only (and automations)</option>
                      <option value="automations">Automations only</option>
                    </select>
                  </div>
                </div>
                <div class="field" style="margin-top: 6px">
                  <label>
                    <span>Row owner field</span>
                    <span>optional · non-owners edit only their own rows</span>
                  </label>
                  <input
                    class="input"
                    value={ownerField()}
                    disabled={!isVaultOwner()}
                    onInput={(e) => setOwnerField(e.currentTarget.value)}
                    placeholder="e.g. Employee, Owner, Assignee"
                  />
                </div>
                <div class="field-grid" style="margin-top: 6px">
                  <div class="field">
                    <label><span>Lock rows when field</span><span>optional</span></label>
                    <input
                      class="input"
                      value={lockField()}
                      disabled={!isVaultOwner()}
                      onInput={(e) => setLockField(e.currentTarget.value)}
                      placeholder="e.g. Status"
                    />
                  </div>
                  <div class="field">
                    <label><span>Matches values</span><span>comma-separated</span></label>
                    <input
                      class="input"
                      value={lockValues()}
                      disabled={!isVaultOwner() || !lockField().trim()}
                      onInput={(e) => setLockValues(e.currentTarget.value)}
                      placeholder="e.g. Submitted, Approved"
                    />
                  </div>
                </div>
                <Show when={lockField().trim()}>
                  <div class="field" style="margin-top: 6px">
                    <label><span>Lock applies to</span></label>
                    <select
                      class="input"
                      value={lockScope()}
                      disabled={!isVaultOwner()}
                      onChange={(e) => setLockScope(e.currentTarget.value as CollectionLockScope)}
                    >
                      <option value="non_owners">Non-owners (owners &amp; automations can still edit)</option>
                      <option value="all">Everyone (only automations can edit)</option>
                    </select>
                  </div>
                </Show>
                <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                  Automations run server-side and can still create or update rows even in Automations-only collections.
                </div>
              </div>
            </Show>
          </div>

          <div class="sources-box">
            <div class="perm-collapsible-head">
              <div>
                <div class="row" style="gap: 6px; flex-wrap: wrap">
                  <strong style="font-size: 12.5px; display: inline-flex; align-items: center; gap: 5px"><IconZap size={13} /> Inline Row Actions</strong>
                  <span class="subtle-tag">
                    {selectedRowActions().length > 0
                      ? `${selectedRowActions().length} active`
                      : "None"}
                  </span>
                </div>
                <div class="muted" style="font-size: 11.5px; margin-top: 2px">
                  One-click automation buttons shown on rows &amp; cards.
                </div>
              </div>
              <button
                type="button"
                class="btn compact"
                onClick={() => setRowActionsOpen(!rowActionsOpen())}
              >
                {rowActionsOpen() ? "Hide" : "Configure…"}
              </button>
            </div>
            <Show when={rowActionsOpen()}>
              <div style="margin-top: 8px">
                <Show
                  when={rowActionChoices().length > 0}
                  fallback={
                    <div class="muted" style="font-size: 11.5px">
                      Create a manual automation with “Acts on the page its button lives on” enabled to add one-click row buttons (e.g. Approve, Deny, Check Out).
                    </div>
                  }
                >
                  <div class="source-chip-list">
                    <For each={rowActionChoices()}>
                      {(a) => (
                        <button
                          type="button"
                          class={
                            selectedRowActions().includes(a.id)
                              ? "source-toggle active"
                              : "source-toggle"
                          }
                          onClick={() => toggleRowAction(a.id)}
                        >
                          <span>{selectedRowActions().includes(a.id) ? "✓" : "+"}</span>
                          <span>{a.name}</span>
                        </button>
                      )}
                    </For>
                  </div>
                  <div class="muted" style="font-size: 11.5px; margin-top: 4px">
                    Each button respects its automation’s permissions and “Only if” filters per row.
                  </div>
                </Show>
              </div>
            </Show>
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
              <option value="create">Create Entry / Page</option>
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

        <Show when={props.block.kind === "metric"}>
          <div class="field-grid">
            <div class="field">
              <label><span>Metric</span></label>
              <select
                class="input"
                value={widgetMetric()}
                onChange={(e) => setWidgetMetric(e.currentTarget.value)}
              >
                <option value="count">Count of pages</option>
                <option value="pct_done">% Done</option>
                <option value="sum">Sum of field</option>
                <option value="avg">Average of field</option>
                <option value="min">Minimum</option>
                <option value="max">Maximum</option>
                <option value="filled">Filled count</option>
              </select>
            </div>
            <div class="field">
              <label><span>Accent</span></label>
              <select
                class="input"
                value={widgetAccent()}
                onChange={(e) => setWidgetAccent(e.currentTarget.value)}
              >
                <option value="accent">Default</option>
                <option value="green">Green</option>
                <option value="blue">Blue</option>
                <option value="amber">Amber</option>
                <option value="red">Red</option>
                <option value="purple">Purple</option>
              </select>
            </div>
          </div>

          <Show when={widgetMetric() !== "count"}>
            <div class="field">
              <label><span>Property Field</span></label>
              <input
                class="input"
                value={widgetField()}
                onInput={(e) => setWidgetField(e.currentTarget.value)}
                placeholder={widgetMetric() === "pct_done" ? "status (or leave blank for auto)" : "e.g. amount, hours, rating"}
              />
            </div>
          </Show>

          <div class="field-grid">
            <div class="field">
              <label><span>Collection Source</span></label>
              <select
                class="input"
                value={widgetColTag()}
                onChange={(e) => setWidgetColTag(e.currentTarget.value)}
              >
                <option value="">All collections</option>
                <For each={props.otherCollections}>
                  {(c) => {
                    const tag = parseFlatDcf(c.block.config_dcf).collection_tag || "";
                    return tag ? <option value={tag}>{c.title} ({c.containerTitle})</option> : null;
                  }}
                </For>
              </select>
            </div>
            <div class="field">
              <label><span>Model Scope</span></label>
              <select
                class="input"
                value={widgetModel()}
                onChange={(e) => setWidgetModel(e.currentTarget.value)}
              >
                <option value="">Any model</option>
                <For each={props.models}>
                  {(m) => <option value={m.name}>{m.name}</option>}
                </For>
              </select>
            </div>
          </div>

          <div class="field-grid">
            <div class="field">
              <label><span>Filter Field (optional)</span></label>
              <input
                class="input"
                value={widgetFilterField()}
                onInput={(e) => setWidgetFilterField(e.currentTarget.value)}
                placeholder="e.g. status, priority"
              />
            </div>
            <div class="field">
              <label><span>Condition</span></label>
              <div class="row" style="gap: 4px">
                <select
                  class="input"
                  style="width: 96px"
                  value={widgetFilterOp()}
                  onChange={(e) => setWidgetFilterOp(e.currentTarget.value)}
                >
                  <option value="is">is</option>
                  <option value="is_not">is not</option>
                  <option value="contains">contains</option>
                  <option value="gt">&gt;</option>
                  <option value="lt">&lt;</option>
                  <option value="is_overdue">overdue</option>
                  <option value="is_today">today</option>
                  <option value="is_empty">empty</option>
                  <option value="is_not_empty">filled</option>
                </select>
                <input
                  class="input"
                  value={widgetFilterValue()}
                  onInput={(e) => setWidgetFilterValue(e.currentTarget.value)}
                  placeholder="value"
                />
              </div>
            </div>
          </div>

          <div class="field-grid">
            <div class="field">
              <label><span>Prefix / Suffix</span></label>
              <div class="row" style="gap: 4px">
                <input
                  class="input"
                  value={widgetPrefix()}
                  onInput={(e) => setWidgetPrefix(e.currentTarget.value)}
                  placeholder="$"
                />
                <input
                  class="input"
                  value={widgetSuffix()}
                  onInput={(e) => setWidgetSuffix(e.currentTarget.value)}
                  placeholder="% / hrs"
                />
              </div>
            </div>
            <div class="field">
              <label><span>Subtitle (optional)</span></label>
              <input
                class="input"
                value={widgetSubtitle()}
                onInput={(e) => setWidgetSubtitle(e.currentTarget.value)}
                placeholder="e.g. this sprint"
              />
            </div>
          </div>
        </Show>

        <Show when={props.block.kind === "query"}>
          <div class="field">
            <label><span>Search Query</span></label>
            <input
              class="input"
              value={widgetQuery()}
              onInput={(e) => setWidgetQuery(e.currentTarget.value)}
              placeholder="e.g. status:open #urgent or keywords"
            />
          </div>
          <div class="field-grid">
            <div class="field">
              <label><span>Collection Source</span></label>
              <select
                class="input"
                value={widgetColTag()}
                onChange={(e) => setWidgetColTag(e.currentTarget.value)}
              >
                <option value="">Entire workspace</option>
                <For each={props.otherCollections}>
                  {(c) => {
                    const tag = parseFlatDcf(c.block.config_dcf).collection_tag || "";
                    return tag ? <option value={tag}>{c.title} ({c.containerTitle})</option> : null;
                  }}
                </For>
              </select>
            </div>
            <div class="field">
              <label><span>Model Scope</span></label>
              <select
                class="input"
                value={widgetModel()}
                onChange={(e) => setWidgetModel(e.currentTarget.value)}
              >
                <option value="">Any model</option>
                <For each={props.models}>
                  {(m) => <option value={m.name}>{m.name}</option>}
                </For>
              </select>
            </div>
          </div>
          <div class="field-grid">
            <div class="field">
              <label><span>Sort By</span></label>
              <select
                class="input"
                value={widgetSort()}
                onChange={(e) => setWidgetSort(e.currentTarget.value)}
              >
                <option value="updated_desc">Recently updated</option>
                <option value="title_asc">Title A → Z</option>
                <option value="title_desc">Title Z → A</option>
              </select>
            </div>
            <div class="field">
              <label><span>Max Items</span></label>
              <input
                type="number"
                min="1"
                max="100"
                class="input"
                value={widgetLimit()}
                onInput={(e) => setWidgetLimit(e.currentTarget.value)}
              />
            </div>
          </div>
        </Show>

        <div class="modal-footer">
          <button type="button" class="btn" onClick={() => void requestClose()}>Cancel</button>
          <button type="submit" class="btn primary">Save Options</button>
        </div>
      </form>
    </div>
  );
}

/* --- Graphical + DCF Code Model Editor Modal (Notion-style Builder -> DCF 0.6!) --- */

