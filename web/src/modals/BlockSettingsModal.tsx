import "../styles/08-settings.css";
import { createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import {
  encodeFlatDcf,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  TrackrClient,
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
import { IconLock, IconZap, IconX } from "../Icons";
import { NO_VALUE_OPS } from "../filterEval";

type CollectionSettingsTab = "data" | "permissions" | "forms_actions";

const BLOCK_KIND_LABELS: Record<string, string> = {
  collection: "Collection",
  collection_view: "Collection",
  button: "Action Button",
  metric: "Metric Card",
  query: "Saved Query",
  tasks: "Tasks Rollup",
  form: "Form",
  page: "Page Tile",
  doc: "Page Tile",
};

export function formatBlockKindLabel(kind: string): string {
  const key = (kind || "").trim().toLowerCase();
  if (BLOCK_KIND_LABELS[key]) return BLOCK_KIND_LABELS[key];
  if (!key) return "Block";
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function parseChipList(csv: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of csv.split(",")) {
    const item = raw.trim();
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function addChipItems(csv: string, rawInput: string): string {
  const existing = parseChipList(csv);
  const seen = new Set(existing.map((x) => x.toLowerCase()));
  let changed = false;
  for (const part of rawInput.split(",")) {
    const item = part.trim();
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    existing.push(item);
    changed = true;
  }
  return changed ? existing.join(", ") : csv;
}

export function removeChipItem(csv: string, target: string): string {
  const key = target.trim().toLowerCase();
  return parseChipList(csv)
    .filter((x) => x.toLowerCase() !== key)
    .join(", ");
}

function ChipListInput(props: {
  value: string;
  onChange: (nextCsv: string) => void;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = createSignal("");
  let inputRef: HTMLInputElement | undefined;
  const chips = createMemo(() => parseChipList(props.value));

  function commitDraft() {
    const raw = draft().trim();
    if (!raw) return;
    const next = addChipItems(props.value, raw);
    if (next !== props.value) props.onChange(next);
    setDraft("");
  }

  return (
    <div
      class={`chip-input-box ${props.disabled ? "disabled" : ""}`}
      onClick={() => {
        if (!props.disabled) inputRef?.focus();
      }}
    >
      <For each={chips()}>
        {(item) => (
          <span class="chip-input-tag">
            <span>{item}</span>
            <Show when={!props.disabled}>
              <button
                type="button"
                class="chip-input-remove"
                aria-label={`Remove ${item}`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onChange(removeChipItem(props.value, item));
                }}
              >
                ×
              </button>
            </Show>
          </span>
        )}
      </For>
      <input
        ref={inputRef}
        type="text"
        class="chip-input-field"
        aria-label={props.ariaLabel}
        disabled={props.disabled}
        value={draft()}
        placeholder={chips().length === 0 ? (props.placeholder ?? "Type and press Enter…") : "Add…"}
        onInput={(e) => {
          const val = e.currentTarget.value;
          if (val.includes(",")) {
            const parts = val.split(",");
            const tail = parts.pop() ?? "";
            const head = parts.join(",");
            if (head.trim()) {
              const next = addChipItems(props.value, head);
              if (next !== props.value) props.onChange(next);
            }
            setDraft(tail);
          } else {
            setDraft(val);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            commitDraft();
            return;
          }
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            commitDraft();
            return;
          }
          if (e.key === "Backspace" && !draft() && chips().length > 0 && !props.disabled) {
            e.preventDefault();
            const last = chips()[chips().length - 1];
            if (last) props.onChange(removeChipItem(props.value, last));
          }
        }}
        onBlur={commitDraft}
      />
    </div>
  );
}

export function BlockSettingsModal(props: {
  block: PageBlock;
  workspaceId?: number | null;
  apiBaseUrl?: string;
  client?: () => TrackrClient;
  onNotify?: (msg: string) => void;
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
    isCustomInit
      ? "custom"
      : initial.scope || (props.block.kind === "tasks" ? "subtree" : "local"),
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
  const [colTab, setColTab] = createSignal<CollectionSettingsTab>("data");

  // Public Intake Form (/f/:token) state for collection blocks
  const [pubFormBusy, setPubFormBusy] = createSignal(false);
  const [pubFormLoaded, setPubFormLoaded] = createSignal(false);
  const [pubFormToken, setPubFormToken] = createSignal("");
  const [pubFormPath, setPubFormPath] = createSignal("");
  const [pubFormEnabled, setPubFormEnabled] = createSignal(false);
  const [pubFormTitle, setPubFormTitle] = createSignal(initial.title || "");
  const [pubFormDesc, setPubFormDesc] = createSignal("");
  const [pubFormSubmitLabel, setPubFormSubmitLabel] = createSignal("Submit");
  const [pubFormSuccessMsg, setPubFormSuccessMsg] = createSignal(
    "Thank you — your response has been recorded.",
  );
  const [pubFormCount, setPubFormCount] = createSignal(0);

  const pubFormClient = () =>
    props.client ? props.client() : props.apiBaseUrl ? new TrackrClient(props.apiBaseUrl) : null;

  const pubFormFullUrl = () => {
    const p = pubFormPath();
    if (!p) return "";
    const base = (props.apiBaseUrl || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/+$/, "");
    return `${base}${p}`;
  };

  async function loadPublicFormConfig() {
    const wsId = props.workspaceId;
    const c = pubFormClient();
    if (!wsId || !c || props.block.kind !== "collection") return;
    setPubFormBusy(true);
    try {
      const res = await c.getBlockPublicForm(wsId, props.block.id);
      if (res.form) {
        setPubFormToken(res.form.token);
        setPubFormPath(res.form.path);
        setPubFormEnabled(res.form.enabled);
        setPubFormTitle(res.form.title || title() || "Submit Response");
        setPubFormDesc(res.form.description || "");
        setPubFormSubmitLabel(res.form.submit_label || "Submit");
        setPubFormSuccessMsg(res.form.success_message || "Thank you — your response has been recorded.");
        setPubFormCount(res.form.submissions_count ?? 0);
      } else {
        setPubFormToken("");
        setPubFormPath("");
        setPubFormEnabled(false);
      }
      setPubFormLoaded(true);
    } catch {
      // ignore if offline or unsupported
    } finally {
      setPubFormBusy(false);
    }
  }

  async function savePublicFormConfig(nextEnabled?: boolean) {
    const wsId = props.workspaceId;
    const c = pubFormClient();
    if (!wsId || !c) return;
    setPubFormBusy(true);
    try {
      const enabled = nextEnabled !== undefined ? nextEnabled : pubFormEnabled();
      const res = await c.upsertBlockPublicForm(wsId, props.block.id, {
        title: pubFormTitle().trim() || title().trim() || "Submit Response",
        description: pubFormDesc().trim(),
        submit_label: pubFormSubmitLabel().trim() || "Submit",
        success_message: pubFormSuccessMsg().trim() || "Thank you — your response has been recorded.",
        enabled,
      });
      setPubFormToken(res.form.token);
      setPubFormPath(res.form.path);
      setPubFormEnabled(res.form.enabled);
      setPubFormLoaded(true);
      props.onNotify?.(enabled ? "Public form saved" : "Public form paused");
    } catch (e) {
      props.onNotify?.(e instanceof Error ? e.message : "Failed to save public form");
    } finally {
      setPubFormBusy(false);
    }
  }

  async function revokePublicForm() {
    const wsId = props.workspaceId;
    const c = pubFormClient();
    if (!wsId || !c) return;
    setPubFormBusy(true);
    try {
      await c.deleteBlockPublicForm(wsId, props.block.id);
      setPubFormToken("");
      setPubFormPath("");
      setPubFormEnabled(false);
      setPubFormCount(0);
      props.onNotify?.("Public form revoked");
    } catch (e) {
      props.onNotify?.(e instanceof Error ? e.message : "Failed to revoke public form");
    } finally {
      setPubFormBusy(false);
    }
  }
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

  // Dashboard widget fields (metric + query + tasks)
  const [widgetMetric, setWidgetMetric] = createSignal(initial.metric || "count");
  const [widgetField, setWidgetField] = createSignal(initial.field || "");
  const [widgetColTag, setWidgetColTag] = createSignal(initial.collection_tag || "");
  const [widgetSrcColId, setWidgetSrcColId] = createSignal(
    initSrcCols[0] ? String(initSrcCols[0]) : "",
  );
  const [widgetModel, setWidgetModel] = createSignal(initial.model || "");
  const [widgetFilterField, setWidgetFilterField] = createSignal(initial.filter_field || "");
  const [widgetFilterOp, setWidgetFilterOp] = createSignal(initial.filter_op || "is");
  const [widgetFilterValue, setWidgetFilterValue] = createSignal(initial.filter_value || "");
  const [widgetPrefix, setWidgetPrefix] = createSignal(initial.prefix || "");
  const [widgetSuffix, setWidgetSuffix] = createSignal(initial.suffix || "");
  const [widgetSubtitle, setWidgetSubtitle] = createSignal(initial.subtitle || "");
  const [widgetTarget, setWidgetTarget] = createSignal(initial.target || "");
  const [widgetTrendField, setWidgetTrendField] = createSignal(initial.trend_field || "");
  const [widgetTrendWindow, setWidgetTrendWindow] = createSignal(initial.trend_window || "7d");
  const [widgetAccent, setWidgetAccent] = createSignal(initial.accent || "accent");
  const [widgetQuery, setWidgetQuery] = createSignal(initial.query || "");
  const [widgetSort, setWidgetSort] = createSignal(initial.sort || "updated_desc");
  const [widgetLimit, setWidgetLimit] = createSignal(initial.limit || "8");
  const [tasksIncludeSelf, setTasksIncludeSelf] = createSignal(initial.include_self === "true");
  const [tasksGroupBy, setTasksGroupBy] = createSignal<"page" | "flat">(
    initial.group_by === "flat" ? "flat" : "page",
  );
  const [tasksShowCompleted, setTasksShowCompleted] = createSignal(initial.show_completed === "true");
  const [tasksQuickAddNodeId, setTasksQuickAddNodeId] = createSignal(initial.quick_add_node_id || "");
  const [tasksDueFilter, setTasksDueFilter] = createSignal(initial.task_due || "");
  const [tasksPriorityFilter, setTasksPriorityFilter] = createSignal(initial.task_priority || "");
  const [tasksTagFilter, setTasksTagFilter] = createSignal(initial.task_tag || "");
  const [tasksSort, setTasksSort] = createSignal(initial.task_sort || "");
  // Embedded Form block fields
  const [formTargetKind, setFormTargetKind] = createSignal<"collection" | "automation">(
    initial.target_kind === "automation" ? "automation" : "collection",
  );
  const [formColBlockId, setFormColBlockId] = createSignal(
    initial.collection_block_id ||
      (props.otherCollections[0] ? String(props.otherCollections[0].block.id) : ""),
  );
  const [formAutoId, setFormAutoId] = createSignal(
    initial.automation_id ||
      (props.automations[0] ? String(props.automations[0].id) : ""),
  );
  const [formIncludeFields, setFormIncludeFields] = createSignal(initial.include_fields || "");
  const [formIncludeBody, setFormIncludeBody] = createSignal(initial.include_body === "true");
  const [formSubmitLabel, setFormSubmitLabel] = createSignal(initial.submit_label || "");
  const [formResetAfter, setFormResetAfter] = createSignal(initial.reset_after !== "false");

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
      cfg.source_collections = widgetSrcColId().trim();
      cfg.collection_tag = widgetSrcColId().trim() ? "" : widgetColTag().trim();
      cfg.model = widgetModel().trim();
      cfg.filter_field = widgetFilterField().trim();
      cfg.filter_op = widgetFilterField().trim() ? widgetFilterOp() : "";
      cfg.filter_value =
        widgetFilterField().trim() && !NO_VALUE_OPS.has(widgetFilterOp()) ? widgetFilterValue() : "";
      cfg.prefix = widgetPrefix();
      cfg.suffix = widgetSuffix();
      cfg.subtitle = widgetSubtitle().trim();
      cfg.target = widgetTarget().trim();
      cfg.trend_field = widgetTrendField().trim();
      cfg.trend_window = widgetTrendField().trim() ? widgetTrendWindow() : "";
      cfg.accent = widgetAccent();
    }

    if (props.block.kind === "query") {
      cfg.query = widgetQuery().trim();
      cfg.source_collections = widgetSrcColId().trim();
      cfg.collection_tag = widgetSrcColId().trim() ? "" : widgetColTag().trim();
      cfg.model = widgetModel().trim();
      cfg.filter_field = widgetFilterField().trim();
      cfg.filter_op = widgetFilterField().trim() ? widgetFilterOp() : "";
      cfg.filter_value =
        widgetFilterField().trim() && !NO_VALUE_OPS.has(widgetFilterOp()) ? widgetFilterValue() : "";
      cfg.sort = widgetSort();
      cfg.limit = widgetLimit().trim() || "8";
    }

    if (props.block.kind === "tasks") {
      const useCustom = scope() === "custom";
      cfg.scope = scope();
      cfg.source_collections = useCustom ? sourceCollections().join(",") : "";
      cfg.source_containers = useCustom ? sourceContainers().join(",") : "";
      cfg.include_subtrees = useCustom && includeSubtrees() ? "true" : "";
      cfg.include_self = tasksIncludeSelf() ? "true" : "";
      cfg.model = widgetModel().trim();
      cfg.filter_field = widgetFilterField().trim();
      cfg.filter_op = widgetFilterField().trim() ? widgetFilterOp() : "";
      cfg.filter_value =
        widgetFilterField().trim() && !NO_VALUE_OPS.has(widgetFilterOp()) ? widgetFilterValue() : "";
      cfg.query = widgetQuery().trim();
      cfg.group_by = tasksGroupBy();
      cfg.show_completed = tasksShowCompleted() ? "true" : "false";
      cfg.quick_add_node_id = tasksQuickAddNodeId().trim();
      cfg.task_due = tasksDueFilter().trim();
      cfg.task_priority = tasksPriorityFilter().trim();
      cfg.task_tag = tasksTagFilter().trim();
      cfg.task_sort = tasksSort().trim();
    }

    if (props.block.kind === "form") {
      cfg.target_kind = formTargetKind();
      cfg.collection_block_id = formTargetKind() === "collection" ? formColBlockId().trim() : "";
      cfg.automation_id = formTargetKind() === "automation" ? formAutoId().trim() : "";
      cfg.include_fields = formTargetKind() === "collection" ? formIncludeFields().trim() : "";
      cfg.include_body = formTargetKind() === "collection" && formIncludeBody() ? "true" : "false";
      cfg.submit_label = formSubmitLabel().trim();
      cfg.subtitle = widgetSubtitle().trim();
      cfg.reset_after = formResetAfter() ? "true" : "false";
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
          <h3 id={titleId}>{formatBlockKindLabel(props.block.kind)} Settings</h3>
          <button type="button" class="icon-btn" aria-label="Close" onClick={() => void requestClose()}><IconX size={14} /></button>
        </div>

        <Show when={props.block.kind === "collection"}>
          <div class="block-settings-tabs" role="tablist" aria-label="Collection settings sections">
            <button
              type="button"
              role="tab"
              aria-selected={colTab() === "data" ? "true" : "false"}
              class={`block-settings-tab ${colTab() === "data" ? "active" : ""}`}
              data-tab="data"
              onClick={() => setColTab("data")}
            >
              Data &amp; Display
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={colTab() === "permissions" ? "true" : "false"}
              class={`block-settings-tab ${colTab() === "permissions" ? "active" : ""}`}
              data-tab="permissions"
              onClick={() => setColTab("permissions")}
            >
              Permissions
              <Show when={permMode() === "custom"}>
                <span class="block-tab-badge">Custom</span>
              </Show>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={colTab() === "forms_actions" ? "true" : "false"}
              class={`block-settings-tab ${colTab() === "forms_actions" ? "active" : ""}`}
              data-tab="forms_actions"
              onClick={() => {
                setColTab("forms_actions");
                if (!pubFormLoaded()) void loadPublicFormConfig();
              }}
            >
              Forms &amp; Actions
              <Show when={selectedRowActions().length > 0 || (pubFormEnabled() && pubFormToken())}>
                <span class="block-tab-badge">
                  {selectedRowActions().length + (pubFormEnabled() && pubFormToken() ? 1 : 0)}
                </span>
              </Show>
            </button>
          </div>
        </Show>

        <Show when={props.block.kind !== "collection" || colTab() === "data"}>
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
        </Show>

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
          <Show when={colTab() === "data"}>
          <div class="field">
            <label>
              <span>Open entries in</span>
              <span>
                {openIn() === "full"
                  ? "Full document"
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
            <label><span>Extra Collection Fields</span><span>press Enter or comma to add</span></label>
            <ChipListInput
              value={extraFields()}
              onChange={setExtraFields}
              placeholder="e.g. mood, owner, aisle, estimate"
              ariaLabel="Extra Collection Fields"
            />
          </div>

          <div class="muted" style="font-size: 12.5px">
            Tip: Add and customize Table, Cards, Board, List, Calendar, and Chart views directly from the view selector inside this collection.
          </div>
          </Show>

          <Show when={colTab() === "permissions"}>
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
                    <label><span>Matches values</span><span>press Enter or comma</span></label>
                    <ChipListInput
                      value={lockValues()}
                      disabled={!isVaultOwner() || !lockField().trim()}
                      onChange={setLockValues}
                      placeholder="e.g. Submitted, Approved"
                      ariaLabel="Lock matching values"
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
          </Show>

          <Show when={colTab() === "forms_actions"}>
          <Show when={props.workspaceId && pubFormClient()}>
            <div class="sources-box">
              <div class="perm-collapsible-head">
                <div>
                  <div class="row" style="gap: 6px; flex-wrap: wrap">
                    <strong style="font-size: 12.5px">Public Intake Form</strong>
                    <span class={pubFormEnabled() && pubFormToken() ? "npill npill-purple" : "subtle-tag"}>
                      {pubFormEnabled() && pubFormToken()
                        ? `Live · ${pubFormCount()} ${pubFormCount() === 1 ? "submission" : "submissions"}`
                        : pubFormToken()
                          ? "Paused"
                          : "Off"}
                    </span>
                  </div>
                  <div class="muted" style="font-size: 11.5px; margin-top: 2px">
                    Share a public link so anyone can submit rows into this collection without signing in.
                  </div>
                </div>
              </div>
              <div style="margin-top: 10px; display: flex; flex-direction: column; gap: 8px">
                  <Show
                    when={pubFormToken()}
                    fallback={
                      <button
                        type="button"
                        class="btn primary compact"
                        disabled={pubFormBusy()}
                        onClick={() => void savePublicFormConfig(true)}
                      >
                        {pubFormBusy() ? "Enabling…" : "Enable Public Form Link"}
                      </button>
                    }
                  >
                    <div class="row" style="gap: 6px; align-items: center; flex-wrap: wrap">
                      <input
                        class="input"
                        style="flex: 1; min-width: 180px; font-size: 12px"
                        readonly
                        value={pubFormFullUrl()}
                        onClick={(e) => e.currentTarget.select()}
                      />
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => {
                          void navigator.clipboard?.writeText(pubFormFullUrl());
                          props.onNotify?.("Copied public form link");
                        }}
                      >
                        Copy URL
                      </button>
                      <a
                        class="btn compact"
                        href={pubFormFullUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open ↗
                      </a>
                    </div>
                    <div class="field-grid">
                      <div class="field">
                        <label><span>Form title</span></label>
                        <input
                          class="input"
                          value={pubFormTitle()}
                          onInput={(e) => setPubFormTitle(e.currentTarget.value)}
                          placeholder="Submit Response"
                        />
                      </div>
                      <div class="field">
                        <label><span>Submit button</span></label>
                        <input
                          class="input"
                          value={pubFormSubmitLabel()}
                          onInput={(e) => setPubFormSubmitLabel(e.currentTarget.value)}
                          placeholder="Submit"
                        />
                      </div>
                    </div>
                    <div class="field">
                      <label><span>Description</span></label>
                      <input
                        class="input"
                        value={pubFormDesc()}
                        onInput={(e) => setPubFormDesc(e.currentTarget.value)}
                        placeholder="Optional instructions shown above the form"
                      />
                    </div>
                    <div class="field">
                      <label><span>Confirmation message</span></label>
                      <input
                        class="input"
                        value={pubFormSuccessMsg()}
                        onInput={(e) => setPubFormSuccessMsg(e.currentTarget.value)}
                        placeholder="Thank you — your response has been recorded."
                      />
                    </div>
                    <div class="row" style="gap: 6px; justify-content: space-between; flex-wrap: wrap">
                      <div class="row" style="gap: 6px">
                        <button
                          type="button"
                          class="btn primary compact"
                          disabled={pubFormBusy()}
                          onClick={() => void savePublicFormConfig()}
                        >
                          Save Form
                        </button>
                        <button
                          type="button"
                          class="btn compact"
                          disabled={pubFormBusy()}
                          onClick={() => void savePublicFormConfig(!pubFormEnabled())}
                        >
                          {pubFormEnabled() ? "Pause" : "Resume"}
                        </button>
                      </div>
                      <button
                        type="button"
                        class="btn danger compact"
                        disabled={pubFormBusy()}
                        onClick={() => void revokePublicForm()}
                      >
                        Revoke Link
                      </button>
                    </div>
                  </Show>
              </div>
            </div>
          </Show>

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
            </div>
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
          </div>
          </Show>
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
                value={widgetSrcColId() ? `id:${widgetSrcColId()}` : widgetColTag() ? `tag:${widgetColTag()}` : ""}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  if (v.startsWith("id:")) {
                    setWidgetSrcColId(v.slice(3));
                    setWidgetColTag("");
                  } else if (v.startsWith("tag:")) {
                    setWidgetSrcColId("");
                    setWidgetColTag(v.slice(4));
                  } else {
                    setWidgetSrcColId("");
                    setWidgetColTag("");
                  }
                }}
              >
                <option value="">All collections</option>
                <For each={props.otherCollections}>
                  {(c) => (
                    <option value={`id:${c.block.id}`}>
                      {c.title} ({c.containerTitle})
                    </option>
                  )}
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
                  <option value="is_any_of">is any of</option>
                  <option value="is_none_of">is none of</option>
                  <option value="contains">contains</option>
                  <option value="gt">&gt;</option>
                  <option value="lt">&lt;</option>
                  <option value="is_today">today</option>
                  <option value="is_today_or_overdue">today or overdue</option>
                  <option value="this_week">this week</option>
                  <option value="this_month">this month</option>
                  <option value="last_week">last week</option>
                  <option value="last_month">last month</option>
                  <option value="is_overdue">overdue</option>
                  <option value="is_empty">empty</option>
                  <option value="is_not_empty">filled</option>
                </select>
                <Show when={!NO_VALUE_OPS.has(widgetFilterOp())}>
                  <input
                    class="input"
                    value={widgetFilterValue()}
                    onInput={(e) => setWidgetFilterValue(e.currentTarget.value)}
                    placeholder={
                      widgetFilterOp() === "is_any_of" || widgetFilterOp() === "is_none_of"
                        ? "a, b, c"
                        : "value, {{self}}, {{user}}"
                    }
                  />
                </Show>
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
                placeholder="e.g. this week"
              />
            </div>
          </div>

          <div class="field-grid">
            <div class="field">
              <label><span>Target (optional)</span><span>progress bar</span></label>
              <input
                class="input"
                value={widgetTarget()}
                onInput={(e) => setWidgetTarget(e.currentTarget.value)}
                placeholder="e.g. 40, 100, 12"
              />
            </div>
            <div class="field">
              <label><span>Trend Date Field (optional)</span><span>sparkline</span></label>
              <div class="row" style="gap: 4px">
                <input
                  class="input"
                  value={widgetTrendField()}
                  onInput={(e) => setWidgetTrendField(e.currentTarget.value)}
                  placeholder="e.g. Date, updated_at"
                />
                <select
                  class="input"
                  style="width: 82px"
                  value={widgetTrendWindow()}
                  onChange={(e) => setWidgetTrendWindow(e.currentTarget.value)}
                  disabled={!widgetTrendField().trim()}
                >
                  <option value="7d">7 days</option>
                  <option value="14d">14 days</option>
                  <option value="30d">30 days</option>
                  <option value="12w">12 wks</option>
                </select>
              </div>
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
                value={widgetSrcColId() ? `id:${widgetSrcColId()}` : widgetColTag() ? `tag:${widgetColTag()}` : ""}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  if (v.startsWith("id:")) {
                    setWidgetSrcColId(v.slice(3));
                    setWidgetColTag("");
                  } else if (v.startsWith("tag:")) {
                    setWidgetSrcColId("");
                    setWidgetColTag(v.slice(4));
                  } else {
                    setWidgetSrcColId("");
                    setWidgetColTag("");
                  }
                }}
              >
                <option value="">Entire workspace</option>
                <For each={props.otherCollections}>
                  {(c) => (
                    <option value={`id:${c.block.id}`}>
                      {c.title} ({c.containerTitle})
                    </option>
                  )}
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
          <div class="field-grid">
            <div class="field">
              <label><span>Filter Field (optional)</span></label>
              <input
                class="input"
                value={widgetFilterField()}
                onInput={(e) => setWidgetFilterField(e.currentTarget.value)}
                placeholder="e.g. Date, Status"
              />
            </div>
            <div class="field">
              <label><span>Condition</span></label>
              <div class="row" style="gap: 4px">
                <select
                  class="input"
                  style="width: 112px"
                  value={widgetFilterOp()}
                  onChange={(e) => setWidgetFilterOp(e.currentTarget.value)}
                >
                  <option value="is">is</option>
                  <option value="is_not">is not</option>
                  <option value="is_any_of">is any of</option>
                  <option value="is_none_of">is none of</option>
                  <option value="contains">contains</option>
                  <option value="is_today">is today</option>
                  <option value="is_today_or_overdue">today or overdue</option>
                  <option value="this_week">this week</option>
                  <option value="this_month">this month</option>
                  <option value="last_week">last week</option>
                  <option value="last_month">last month</option>
                  <option value="is_overdue">overdue</option>
                  <option value="before">before</option>
                  <option value="after">after</option>
                  <option value="is_empty">empty</option>
                  <option value="is_not_empty">filled</option>
                </select>
                <Show when={!NO_VALUE_OPS.has(widgetFilterOp())}>
                  <input
                    class="input"
                    value={widgetFilterValue()}
                    onInput={(e) => setWidgetFilterValue(e.currentTarget.value)}
                    placeholder={
                      widgetFilterOp() === "is_any_of" || widgetFilterOp() === "is_none_of"
                        ? "a, b, c"
                        : "value, {{self}}, {{user}}"
                    }
                  />
                </Show>
              </div>
            </div>
          </div>
        </Show>

        <Show when={props.block.kind === "tasks"}>
          <div class="field-grid">
            <div class="field">
              <label><span>Task Source Scope</span></label>
              <select
                class="input"
                value={scope()}
                onChange={(e) => setScope(e.currentTarget.value)}
              >
                <option value="subtree">Subtree (nested pages)</option>
                <option value="self">This page only</option>
                <option value="global">Global (whole vault)</option>
                <option value="custom">Custom (collections / pages)</option>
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

          <Show when={scope() === "custom"}>
            <div class="sources-box">
              <Show when={props.otherCollections.length > 0}>
                <div class="field">
                  <label><span>Pull Tasks from Collections</span><span>includes hidden</span></label>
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
                <label><span>Pull Tasks from Specific Pages</span><span>optional</span></label>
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
                    <span>Also include nested sub-pages</span>
                  </label>
                </Show>
              </div>
            </div>
          </Show>

          <div class="field-grid">
            <div class="field">
              <label><span>Source Page Filter (optional)</span></label>
              <input
                class="input"
                value={widgetFilterField()}
                onInput={(e) => setWidgetFilterField(e.currentTarget.value)}
                placeholder="e.g. Date, Status"
              />
            </div>
            <div class="field">
              <label><span>Condition</span></label>
              <div class="row" style="gap: 4px">
                <select
                  class="input"
                  style="width: 112px"
                  value={widgetFilterOp()}
                  onChange={(e) => setWidgetFilterOp(e.currentTarget.value)}
                >
                  <option value="is_today">is today</option>
                  <option value="is_today_or_overdue">today or overdue</option>
                  <option value="this_week">this week</option>
                  <option value="this_month">this month</option>
                  <option value="last_week">last week</option>
                  <option value="last_month">last month</option>
                  <option value="is_overdue">overdue</option>
                  <option value="is">is</option>
                  <option value="is_not">is not</option>
                  <option value="is_any_of">is any of</option>
                  <option value="is_none_of">is none of</option>
                  <option value="contains">contains</option>
                  <option value="before">before</option>
                  <option value="after">after</option>
                  <option value="is_empty">empty</option>
                  <option value="is_not_empty">filled</option>
                </select>
                <Show when={!NO_VALUE_OPS.has(widgetFilterOp())}>
                  <input
                    class="input"
                    value={widgetFilterValue()}
                    onInput={(e) => setWidgetFilterValue(e.currentTarget.value)}
                    placeholder={
                      widgetFilterOp() === "is_any_of" || widgetFilterOp() === "is_none_of"
                        ? "a, b, c"
                        : "value, {{self}}, {{user}}"
                    }
                  />
                </Show>
              </div>
            </div>
          </div>

          <div class="field-grid">
            <div class="field">
              <label><span>Layout</span></label>
              <select
                class="input"
                value={tasksGroupBy()}
                onChange={(e) => setTasksGroupBy(e.currentTarget.value as "page" | "flat")}
              >
                <option value="page">Grouped by source page</option>
                <option value="flat">Flat checklist</option>
              </select>
            </div>
            <div class="field">
              <label><span>Quick-Add Default Page</span></label>
              <select
                class="input"
                value={tasksQuickAddNodeId()}
                onChange={(e) => setTasksQuickAddNodeId(e.currentTarget.value)}
              >
                <option value="">This page</option>
                <For each={props.sourcePages}>
                  {(p) => <option value={String(p.id)}>{p.title}</option>}
                </For>
              </select>
            </div>
          </div>

          <div class="field-grid">
            <div class="field">
              <label><span>Task Due Filter (@YYYY-MM-DD)</span></label>
              <select
                class="input"
                value={tasksDueFilter()}
                onChange={(e) => setTasksDueFilter(e.currentTarget.value)}
              >
                <option value="">Any due date</option>
                <option value="today">Due today</option>
                <option value="today_or_overdue">Today or overdue</option>
                <option value="overdue">Overdue</option>
                <option value="this_week">Due this week</option>
                <option value="has_due">Has due date</option>
                <option value="no_due">No due date</option>
              </select>
            </div>
            <div class="field">
              <label><span>Task Priority (!high)</span></label>
              <select
                class="input"
                value={tasksPriorityFilter()}
                onChange={(e) => setTasksPriorityFilter(e.currentTarget.value)}
              >
                <option value="">Any priority</option>
                <option value="urgent">Urgent only</option>
                <option value="high_plus">High &amp; Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>

          <div class="field-grid">
            <div class="field">
              <label><span>Task Tag Filter (#tag)</span><span>Enter or comma</span></label>
              <ChipListInput
                value={tasksTagFilter()}
                onChange={setTasksTagFilter}
                placeholder="e.g. billing, ops"
                ariaLabel="Task Tag Filter"
              />
            </div>
            <div class="field">
              <label><span>Task Order</span></label>
              <select
                class="input"
                value={tasksSort()}
                onChange={(e) => setTasksSort(e.currentTarget.value)}
              >
                <option value="">Document order</option>
                <option value="due_asc">Soonest due first</option>
                <option value="priority_desc">Highest priority first</option>
              </select>
            </div>
          </div>

          <div class="field">
            <label><span>Task Text Filter (optional)</span></label>
            <input
              class="input"
              value={widgetQuery()}
              onInput={(e) => setWidgetQuery(e.currentTarget.value)}
              placeholder="e.g. @today !high #billing or keywords"
            />
          </div>

          <div style="display: flex; flex-direction: column; gap: 4px">
            <Show when={scope() !== "self"}>
              <label class="popover-check-row" style="padding: 2px">
                <input
                  type="checkbox"
                  checked={tasksIncludeSelf()}
                  onChange={(e) => setTasksIncludeSelf(e.currentTarget.checked)}
                />
                <span>Also include tasks from this page</span>
              </label>
            </Show>
            <label class="popover-check-row" style="padding: 2px">
              <input
                type="checkbox"
                checked={tasksShowCompleted()}
                onChange={(e) => setTasksShowCompleted(e.currentTarget.checked)}
              />
              <span>Show completed tasks by default</span>
            </label>
          </div>
        </Show>

        <Show when={props.block.kind === "form"}>
          <div class="field-grid">
            <div class="field">
              <label><span>Form Target</span></label>
              <select
                class="input"
                value={formTargetKind()}
                onChange={(e) => setFormTargetKind(e.currentTarget.value as "collection" | "automation")}
              >
                <option value="collection">Add row to a Collection</option>
                <option value="automation">Run an Automation</option>
              </select>
            </div>
            <Show
              when={formTargetKind() === "collection"}
              fallback={
                <div class="field">
                  <label><span>Automation</span></label>
                  <select
                    class="input"
                    value={formAutoId()}
                    onChange={(e) => setFormAutoId(e.currentTarget.value)}
                  >
                    <option value="">Choose an automation…</option>
                    <For each={props.automations}>
                      {(a) => <option value={String(a.id)}>{a.name}</option>}
                    </For>
                  </select>
                </div>
              }
            >
              <div class="field">
                <label><span>Target Collection</span></label>
                <select
                  class="input"
                  value={formColBlockId()}
                  onChange={(e) => setFormColBlockId(e.currentTarget.value)}
                >
                  <option value="">Choose a collection…</option>
                  <For each={props.otherCollections}>
                    {(c) => (
                      <option value={String(c.block.id)}>
                        {c.containerTitle} › {c.title}
                      </option>
                    )}
                  </For>
                </select>
              </div>
            </Show>
          </div>

          <Show when={formTargetKind() === "collection"}>
            <div class="field">
              <label><span>Fields to Show (optional)</span><span>press Enter or comma; blank = all</span></label>
              <ChipListInput
                value={formIncludeFields()}
                onChange={setFormIncludeFields}
                placeholder="e.g. Date, Category, Amount"
                ariaLabel="Fields to Show"
              />
            </div>
          </Show>

          <div class="field-grid">
            <div class="field">
              <label><span>Submit Button Label</span></label>
              <input
                class="input"
                value={formSubmitLabel()}
                onInput={(e) => setFormSubmitLabel(e.currentTarget.value)}
                placeholder={formTargetKind() === "automation" ? "Run" : "Add"}
              />
            </div>
            <div class="field">
              <label><span>Subtitle (optional)</span></label>
              <input
                class="input"
                value={widgetSubtitle()}
                onInput={(e) => setWidgetSubtitle(e.currentTarget.value)}
                placeholder="e.g. Quick entry"
              />
            </div>
          </div>

          <div style="display: flex; flex-direction: column; gap: 4px">
            <Show when={formTargetKind() === "collection"}>
              <label class="popover-check-row" style="padding: 2px">
                <input
                  type="checkbox"
                  checked={formIncludeBody()}
                  onChange={(e) => setFormIncludeBody(e.currentTarget.checked)}
                />
                <span>Include Markdown notes field</span>
              </label>
            </Show>
            <label class="popover-check-row" style="padding: 2px">
              <input
                type="checkbox"
                checked={formResetAfter()}
                onChange={(e) => setFormResetAfter(e.currentTarget.checked)}
              />
              <span>Clear inputs after submitting</span>
            </label>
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

/* --- Graphical + DCF Code Model Editor Modal (Visual Builder -> DCF 0.6!) --- */

