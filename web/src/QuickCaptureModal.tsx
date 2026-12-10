import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  isComputedField,
  type FormField,
  type PageTemplate,
  type PropValue,
  type TrackrNode,
} from "./api";
import { isLayoutNode } from "./app/nodeInheritance";
import { isCanvasPageNode } from "./canvasDiagram";
import { pageIcon, viewIcon, VIEW_NAMES, type PageView } from "./pageView";
import {
  parseQuickCaptureInput,
  type CaptureCollectionTarget,
  type CaptureCreateKind,
  type ParsedCapture,
} from "./paletteHelpers";

export {
  parseQuickCaptureInput,
  type CaptureCollectionTarget,
  type CaptureCreateKind,
  type ParsedCapture,
};

// The views Quick Capture can make, in picker order.
const CAPTURE_VIEWS: { kind: CaptureCreateKind; view: PageView }[] = [
  { kind: "page", view: "text" },
  { kind: "layout", view: "layout" },
  { kind: "canvas", view: "canvas" },
  { kind: "collection", view: "collection" },
];

interface CaptureTemplateOption {
  id: string;
  name: string;
  icon: string;
  scope: "collection" | "page";
  body_md: string;
  props?: Record<string, PropValue>;
  models?: string[];
  builtin?: boolean;
  nodeId?: number;
}

const CREATE_MORE_STORAGE_KEY = "trackr.quickAdd.createMore.v1";

function loadCreateMorePref(): boolean {
  try {
    const raw = localStorage.getItem(CREATE_MORE_STORAGE_KEY);
    if (raw === "0") return false;
    if (raw === "1") return true;
  } catch {
    // ignore
  }
  return false; // default OFF for Page-first capture (toggle on for rapid bursts)
}

function saveCreateMorePref(val: boolean) {
  try {
    localStorage.setItem(CREATE_MORE_STORAGE_KEY, val ? "1" : "0");
  } catch {
    // ignore
  }
}

function nodeSurfaceGlyph(n: TrackrNode): string {
  if (isCanvasPageNode(n)) return "❖";
  if (isLayoutNode(n)) return "▣";
  return "¶";
}

type DestOption =
  | { kind: "collection"; key: string; col: CaptureCollectionTarget }
  | { kind: "node"; key: string; node: TrackrNode }
  | { kind: "root"; key: string };

export function QuickCaptureModal(props: {
  containers: TrackrNode[];
  nodes?: TrackrNode[];
  collections: CaptureCollectionTarget[];
  pageTemplates?: PageTemplate[];
  defaultContainerId: number | null;
  defaultCollectionBlockId?: number | null;
  workspaceName?: string;
  onClose: () => void;
  onOpenNode?: (n: TrackrNode) => void;
  onMoveNode?: (n: TrackrNode) => void;
  onSaveAsTemplate?: (opts: {
    name: string;
    body_md: string;
    props: Record<string, PropValue>;
    collectionBlockId: number | null;
    openInEditor: boolean;
  }) => Promise<string | null>;
  onCapture: (opts: {
    title: string;
    body_md: string;
    kind: "item" | "doc" | "container";
    createKind?: CaptureCreateKind;
    containerId: number | null;
    collectionBlockId: number | null;
    props: Record<string, PropValue>;
    models?: string[];
    templateId?: string | null;
    openAfter: boolean;
  }) => Promise<TrackrNode | null>;
}) {
  const [input, setInput] = createSignal("");
  const [notes, setNotes] = createSignal("");
  const [createKind, setCreateKind] = createSignal<CaptureCreateKind>(
    props.defaultCollectionBlockId ? "item" : "page",
  );
  const [createMore, setCreateMoreRaw] = createSignal(loadCreateMorePref());
  const setCreateMore = (next: boolean) => {
    setCreateMoreRaw(next);
    saveCreateMorePref(next);
  };

  // Destination state: a Collection block, a Parent Page/Hub, or Workspace Root (null)
  const [chosenColId, setChosenColId] = createSignal<number | null>(
    props.defaultCollectionBlockId ?? null,
  );
  const [chosenParentId, setChosenParentId] = createSignal<number | null>(
    props.defaultContainerId ?? props.containers[0]?.id ?? null,
  );

  // Selected template (null = Blank; undefined = inherit collection default if any)
  const [selectedTemplateId, setSelectedTemplateId] = createSignal<string | null | undefined>(
    undefined,
  );
  const [templateBodyLoaded, setTemplateBodyLoaded] = createSignal(false);

  // Popovers
  const [destPickerOpen, setDestPickerOpen] = createSignal(false);
  const [destQuery, setDestQuery] = createSignal("");
  const [destIdx, setDestIdx] = createSignal(0);

  const [tplPickerOpen, setTplPickerOpen] = createSignal(false);
  const [tplQuery, setTplQuery] = createSignal("");
  const [tplIdx, setTplIdx] = createSignal(0);
  const [savingTpl, setSavingTpl] = createSignal(false);

  // Live @mention autocomplete inside title
  const [atActiveIdx, setAtActiveIdx] = createSignal(0);

  // Inline property overrides for targeted Collection's real fields
  const [fieldOverrides, setFieldOverrides] = createSignal<Record<string, PropValue>>({});

  const [saving, setSaving] = createSignal(false);
  const [createdBurst, setCreatedBurst] = createSignal<TrackrNode[]>([]);
  let titleInputEl: HTMLInputElement | undefined;
  let bodyInputEl: HTMLTextAreaElement | undefined;
  let destSearchEl: HTMLInputElement | undefined;
  let tplSearchEl: HTMLInputElement | undefined;

  // All valid parent pages/hubs (containers first, then non-trashed pages)
  const allParentNodes = createMemo<TrackrNode[]>(() => {
    const src = props.nodes && props.nodes.length > 0 ? props.nodes : props.containers;
    return src
      .filter((n) => !n.props?._trashed && !n.props?._page_template && !n.props?._collection_template)
      .sort((a, b) => {
        const aLay = isLayoutNode(a) ? 0 : 1;
        const bLay = isLayoutNode(b) ? 0 : 1;
        if (aLay !== bLay) return aLay - bLay;
        return a.title.localeCompare(b.title);
      });
  });

  const nodesById = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of allParentNodes()) m.set(n.id, n);
    for (const c of props.containers) m.set(c.id, c);
    return m;
  });

  const parsed = () =>
    parseQuickCaptureInput(
      input(),
      allParentNodes(),
      props.collections,
      chosenParentId(),
      chosenColId(),
    );

  const activeCollection = (): CaptureCollectionTarget | null => {
    const cid = parsed().targetCollectionBlockId;
    if (cid === null) return null;
    return props.collections.find((c) => c.block.id === cid) ?? null;
  };

  const activeParentNode = (): TrackrNode | null => {
    const pid = parsed().targetContainerId;
    if (pid === null) return null;
    return nodesById().get(pid) ?? null;
  };

  // All available templates for the current destination
  const availableTemplates = createMemo<CaptureTemplateOption[]>(() => {
    const col = activeCollection();
    const out: CaptureTemplateOption[] = [];
    if (col?.templates && col.templates.length > 0) {
      for (const t of col.templates) {
        out.push({
          id: t.id,
          name: t.name,
          icon: t.icon || "⊞",
          scope: "collection",
          body_md: t.body_md || "",
          props: t.props,
          nodeId: t.nodeId,
        });
      }
    }
    for (const pt of props.pageTemplates ?? []) {
      out.push({
        id: pt.id,
        name: pt.name,
        icon: pt.icon || "¶",
        scope: "page",
        body_md: pt.body_md || "",
        builtin: pt.builtin,
        nodeId: pt.nodeId,
      });
    }
    return out;
  });

  // Resolve effective template (respects explicit selection, or inherits collection default)
  const activeTemplate = createMemo<CaptureTemplateOption | null>(() => {
    const sel = selectedTemplateId();
    if (sel === null) return null;
    const list = availableTemplates();
    if (typeof sel === "string") {
      return list.find((t) => t.id === sel) ?? null;
    }
    const col = activeCollection();
    if (col?.defaultTemplateId) {
      return list.find((t) => t.id === col.defaultTemplateId) ?? null;
    }
    return null;
  });

  // When destination switches to/from a different collection, adapt createKind cleanly
  let lastQuickColId: number | null = activeCollection()?.block.id ?? null;
  createEffect(
    () => activeCollection()?.block.id ?? null,
    (colId) => {
      if (colId === lastQuickColId) return;
      lastQuickColId = colId;
      const col = activeCollection();
      if (col) {
        setCreateKind(col.itemKind === "doc" ? "page" : "item");
      } else if (createKind() === "item") {
        setCreateKind("page");
      }
    },
  );

  const editableCollectionFields = (): FormField[] => {
    const col = activeCollection();
    if (!col?.fields || col.fields.length === 0) return [];
    return col.fields.filter((f) => !isComputedField(f)).slice(0, 6);
  };

  // Detect active trailing `@query` token for live autocomplete
  const activeAtMatch = (): { start: number; end: number; query: string } | null => {
    const val = input();
    const m = val.match(/(?:^|\s)@([A-Za-z0-9_-]*)$/);
    if (!m) return null;
    const atPos = val.lastIndexOf("@");
    return { start: atPos, end: val.length, query: m[1].toLowerCase() };
  };

  const parentBreadcrumb = (n: TrackrNode): string => {
    if (n.parent_id === null) return isLayoutNode(n) ? "Layout Page" : "Page";
    const p = nodesById().get(n.parent_id);
    return p ? p.title : isLayoutNode(n) ? "Layout Page" : "Page";
  };

  const filterDestOptions = (rawQ: string): DestOption[] => {
    const q = rawQ.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const out: DestOption[] = [];
    for (const col of props.collections) {
      const hay = `${col.title} ${col.containerTitle} ${col.models.join(" ")} collection base`.toLowerCase();
      if (terms.length === 0 || terms.every((t) => hay.includes(t))) {
        out.push({ kind: "collection", key: `col:${col.block.id}`, col });
      }
    }
    const wsLabel = props.workspaceName || "Workspace";
    if (terms.length === 0 || terms.every((t) => `${wsLabel} workspace root top`.toLowerCase().includes(t))) {
      out.push({ kind: "root", key: "root" });
    }
    for (const n of allParentNodes()) {
      const pName = parentBreadcrumb(n);
      const hay = `${n.title} ${pName} ${isLayoutNode(n) ? "layout hub container" : "page doc"}`.toLowerCase();
      if (terms.length === 0 || terms.every((t) => hay.includes(t))) {
        out.push({ kind: "node", key: `node:${n.id}`, node: n });
        if (out.length >= 30) break;
      }
    }
    return out;
  };

  const atOptions = () => {
    const m = activeAtMatch();
    if (!m) return [];
    return filterDestOptions(m.query).slice(0, 7);
  };

  const destPickerOptions = () => filterDestOptions(destQuery());

  const filteredTemplates = createMemo(() => {
    const q = tplQuery().trim().toLowerCase();
    const list = availableTemplates();
    if (!q) return list;
    const terms = q.split(/\s+/).filter(Boolean);
    return list.filter((t) =>
      terms.every((term) => `${t.name} ${t.scope}`.toLowerCase().includes(term)),
    );
  });

  function selectDestination(opt: DestOption, stripAtToken = false) {
    if (opt.kind === "collection") {
      setChosenColId(opt.col.block.id);
      setChosenParentId(opt.col.containerId);
      setFieldOverrides({});
      setSelectedTemplateId(undefined); // inherit collection's default template if set
      setTemplateBodyLoaded(false);
    } else if (opt.kind === "root") {
      setChosenColId(null);
      setChosenParentId(null);
      setFieldOverrides({});
      if (activeTemplate()?.scope === "collection") setSelectedTemplateId(null);
    } else {
      setChosenColId(null);
      setChosenParentId(opt.node.id);
      setFieldOverrides({});
      if (activeTemplate()?.scope === "collection") setSelectedTemplateId(null);
    }
    if (stripAtToken) {
      const m = activeAtMatch();
      if (m) {
        const before = input().slice(0, m.start).trimEnd();
        setInput(before ? `${before} ` : "");
      }
    }
    setDestPickerOpen(false);
    setDestQuery("");
    queueMicrotask(() => titleInputEl?.focus());
  }

  function openDestPicker() {
    setTplPickerOpen(false);
    setDestQuery("");
    setDestIdx(0);
    setDestPickerOpen(true);
    queueMicrotask(() => destSearchEl?.focus());
  }

  function openTplPicker() {
    setDestPickerOpen(false);
    setTplQuery("");
    setTplIdx(0);
    setTplPickerOpen(true);
    queueMicrotask(() => tplSearchEl?.focus());
  }

  function selectTemplate(tpl: CaptureTemplateOption | null) {
    setSelectedTemplateId(tpl ? tpl.id : null);
    setTemplateBodyLoaded(false);
    if (tpl && createKind() === "canvas") {
      setCreateKind("page");
    }
    setTplPickerOpen(false);
    setTplQuery("");
    queueMicrotask(() => titleInputEl?.focus());
  }

  function loadTemplateBodyIntoEditor() {
    const tpl = activeTemplate();
    if (!tpl) return;
    const cur = notes().trim();
    const body = tpl.body_md.trim();
    if (!body) return;
    setNotes(cur ? `${cur}\n\n${body}` : body);
    setTemplateBodyLoaded(true);
    queueMicrotask(() => {
      if (bodyInputEl) {
        bodyInputEl.style.height = "auto";
        bodyInputEl.style.height = `${Math.min(bodyInputEl.scrollHeight, 220)}px`;
        bodyInputEl.focus();
      }
    });
  }

  function cycleCreateKind() {
    if (activeCollection()) return;
    const order = CAPTURE_VIEWS.map((v) => v.kind);
    const idx = order.indexOf(createKind());
    const next = order[(idx + 1) % order.length];
    setCreateKind(next);
    if (next === "canvas") setSelectedTemplateId(null);
  }

  function setFieldVal(name: string, val: PropValue) {
    const next = { ...fieldOverrides() };
    if (val === "" || val === null || val === undefined) {
      delete next[name];
    } else {
      next[name] = val;
    }
    setFieldOverrides(next);
  }

  function buildCapturedProps(p: ParsedCapture): Record<string, PropValue> {
    const col = activeCollection();
    const fields = col?.fields ?? [];
    const findFieldName = (candidates: string[]) => {
      for (const cand of candidates) {
        const hit = fields.find((f) => f.name.toLowerCase() === cand);
        if (hit) return hit.name;
      }
      return null;
    };

    const nextProps: Record<string, PropValue> = {};
    if (p.due) {
      const dueKey = findFieldName(["due", "due date", "date"]) ?? "due";
      nextProps[dueKey] = p.due;
    }
    if (p.priority) {
      const prioKey = findFieldName(["priority", "prio"]) ?? "priority";
      const prioField = fields.find((f) => f.name === prioKey);
      const matchedChoice = prioField?.choices?.find(
        (c) => c.toLowerCase() === p.priority,
      );
      nextProps[prioKey] = matchedChoice ?? p.priority;
    }
    if (p.tags.length > 0) {
      const tagKey = findFieldName(["tags", "tag", "labels"]) ?? "tags";
      nextProps[tagKey] = p.tags.join(", ");
    }
    for (const [k, v] of Object.entries(fieldOverrides())) {
      nextProps[k] = v;
    }
    return nextProps;
  }

  async function handleSaveTemplateClick(openInEditor: boolean) {
    if (!props.onSaveAsTemplate || savingTpl()) return;
    const p = parsed();
    const col = activeCollection();
    const draftName =
      p.title ||
      (col ? `${col.title} Template` : "New Page Template");
    setSavingTpl(true);
    try {
      const createdTplId = await props.onSaveAsTemplate({
        name: draftName,
        body_md: notes().trim(),
        props: buildCapturedProps(p),
        collectionBlockId: col ? col.block.id : null,
        openInEditor,
      });
      if (openInEditor) {
        props.onClose();
      } else {
        if (createdTplId) {
          setSelectedTemplateId(createdTplId);
        }
        setTplPickerOpen(false);
        queueMicrotask(() => titleInputEl?.focus());
      }
    } finally {
      setSavingTpl(false);
    }
  }

  async function submitCapture(openAfter: boolean) {
    const p = parsed();
    if (!p.title || saving()) return;
    setSaving(true);
    try {
      const col = activeCollection();
      const tpl = activeTemplate();
      const nextProps = buildCapturedProps(p);

      // Merge template body cleanly unless user already loaded it into the notes textarea
      const typedNotes = notes().trim();
      let finalBody = typedNotes;
      if (tpl && tpl.body_md.trim() && !templateBodyLoaded()) {
        finalBody = typedNotes ? `${typedNotes}\n\n${tpl.body_md.trim()}` : tpl.body_md.trim();
      }

      // Merge template props (user overrides win)
      const mergedProps: Record<string, PropValue> = {
        ...(tpl?.props ?? {}),
        ...(tpl?.icon && !tpl.props?.icon ? { icon: tpl.icon } : {}),
        ...nextProps,
      };
      delete mergedProps._collection_template;
      delete mergedProps._page_template;
      delete mergedProps._collection;

      const mode = createKind();
      const nodeKind: "item" | "doc" | "container" =
        mode === "layout" || mode === "collection" ? "container" : mode === "item" ? "item" : "doc";

      const created = await props.onCapture({
        title: p.title,
        body_md: finalBody,
        kind: nodeKind,
        createKind: mode,
        containerId: col ? col.containerId : p.targetContainerId,
        collectionBlockId: col ? col.block.id : null,
        props: mergedProps,
        models: tpl?.models,
        templateId: tpl ? tpl.id : null,
        openAfter,
      });

      if (openAfter || !createMore()) {
        props.onClose();
      } else {
        if (created) {
          setCreatedBurst([created, ...createdBurst()].slice(0, 8));
        }
        setInput("");
        setNotes("");
        setTemplateBodyLoaded(false);
        setFieldOverrides({});
        if (bodyInputEl) bodyInputEl.style.height = "auto";
        queueMicrotask(() => titleInputEl?.focus());
      }
    } finally {
      setSaving(false);
    }
  }

  const placeholderText = () => {
    const col = activeCollection();
    if (col) return `New entry in ${col.title}… (type @ for destination, #tag, !high)`;
    const mode = createKind();
    if (mode === "layout") return "New layout page title… (type @ to nest)";
    if (mode === "collection") return "New collection page title… (type @ to nest)";
    if (mode === "canvas") return "New canvas diagram title… (type @ to nest)";
    return "New page title… (type @ for parent or base, #tag, today)";
  };

  return (
    <div class="modal-backdrop quick-capture-backdrop" onClick={props.onClose}>
      <div
        class="quick-capture-card qc-revamp"
        onClick={(e) => {
          e.stopPropagation();
          if (destPickerOpen() && !(e.target as HTMLElement).closest(".qc-dest-wrap")) {
            setDestPickerOpen(false);
          }
          if (tplPickerOpen() && !(e.target as HTMLElement).closest(".qc-tpl-wrap")) {
            setTplPickerOpen(false);
          }
        }}
        onKeyDown={(e) => {
          if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "l") {
            e.preventDefault();
            if (destPickerOpen()) {
              setDestPickerOpen(false);
              titleInputEl?.focus();
            } else {
              openDestPicker();
            }
            return;
          }
          if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "t") {
            e.preventDefault();
            if (tplPickerOpen()) {
              setTplPickerOpen(false);
              titleInputEl?.focus();
            } else {
              openTplPicker();
            }
            return;
          }
          if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "k") {
            e.preventDefault();
            cycleCreateKind();
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            if (destPickerOpen()) {
              setDestPickerOpen(false);
              titleInputEl?.focus();
            } else if (tplPickerOpen()) {
              setTplPickerOpen(false);
              titleInputEl?.focus();
            } else {
              props.onClose();
            }
          }
        }}
      >
        {/* Row 1: Page-First Header (Destination + Template + Create Kind + Close) */}
        <div class="qc-head">
          {/* Destination Picker */}
          <div class="qc-dest-wrap">
            <button
              type="button"
              class={destPickerOpen() ? "qc-dest-pill open" : "qc-dest-pill"}
              title="Choose destination Base or Page (Alt+L or type @)"
              onClick={() => (destPickerOpen() ? setDestPickerOpen(false) : openDestPicker())}
            >
              <Show
                when={activeCollection()}
                fallback={
                  <Show
                    when={activeParentNode()}
                    fallback={
                      <>
                        <span class="qc-dest-icon">⌂</span>
                        <span class="qc-dest-name">{props.workspaceName || "Workspace"}</span>
                        <span class="qc-dest-sub">Root</span>
                      </>
                    }
                  >
                    {(parent) => (
                      <>
                        <span class="qc-dest-icon">{nodeSurfaceGlyph(parent())}</span>
                        <span class="qc-dest-name">{parent().title}</span>
                      </>
                    )}
                  </Show>
                }
              >
                {(col) => (
                  <>
                    <span class="qc-dest-icon">⊞</span>
                    <span class="qc-dest-name">{col().title}</span>
                    <span class="qc-dest-sub">{col().containerTitle}</span>
                  </>
                )}
              </Show>
              <span class="qc-dest-chev">▾</span>
            </button>

            <Show when={destPickerOpen()}>
              <div class="qc-dest-popover">
                <input
                  ref={destSearchEl}
                  class="qc-dest-search"
                  value={destQuery()}
                  onInput={(e) => {
                    setDestQuery(e.currentTarget.value);
                    setDestIdx(0);
                  }}
                  onKeyDown={(e) => {
                    const list = destPickerOptions();
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      if (list.length > 0) setDestIdx((destIdx() + 1) % list.length);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      if (list.length > 0) setDestIdx((destIdx() - 1 + list.length) % list.length);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const hit = list[destIdx()] ?? list[0];
                      if (hit) selectDestination(hit);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setDestPickerOpen(false);
                      titleInputEl?.focus();
                    }
                  }}
                  placeholder="Filter collections or pages…"
                />
                <div class="qc-dest-list">
                  <Show
                    when={destPickerOptions().length > 0}
                    fallback={<div class="muted qc-dest-empty">No matches</div>}
                  >
                    <For each={destPickerOptions()}>
                      {(opt, idx) => (
                        <button
                          type="button"
                          class={destIdx() === idx() ? "qc-dest-item active" : "qc-dest-item"}
                          onMouseEnter={() => setDestIdx(idx())}
                          onClick={() => selectDestination(opt)}
                        >
                          <span class="qc-dest-icon">
                            {opt.kind === "collection"
                              ? "⊞"
                              : opt.kind === "root"
                                ? "⌂"
                                : nodeSurfaceGlyph(opt.node)}
                          </span>
                          <span class="qc-dest-item-label">
                            {opt.kind === "collection"
                              ? opt.col.title
                              : opt.kind === "root"
                                ? props.workspaceName || "Workspace"
                                : opt.node.title}
                          </span>
                          <span class="qc-dest-item-hint">
                            {opt.kind === "collection"
                              ? opt.col.containerTitle
                              : opt.kind === "root"
                                ? "Root"
                                : parentBreadcrumb(opt.node)}
                          </span>
                        </button>
                      )}
                    </For>
                  </Show>
                </div>
              </div>
            </Show>
          </div>

          {/* Template Picker & Creator (Alt+T) */}
          <Show when={createKind() !== "canvas"}>
            <div class="qc-tpl-wrap">
              <button
                type="button"
                class={
                  tplPickerOpen()
                    ? "qc-dest-pill qc-tpl-pill open"
                    : activeTemplate()
                      ? "qc-dest-pill qc-tpl-pill active-tpl"
                      : "qc-dest-pill qc-tpl-pill"
                }
                title="Choose or create a template (Alt+T)"
                onClick={() => (tplPickerOpen() ? setTplPickerOpen(false) : openTplPicker())}
              >
                <span class="qc-dest-icon">{activeTemplate()?.icon ?? "◫"}</span>
                <span class="qc-dest-name">{activeTemplate()?.name ?? "Blank"}</span>
                <span class="qc-dest-chev">▾</span>
              </button>

              <Show when={tplPickerOpen()}>
                <div class="qc-dest-popover qc-tpl-popover">
                  <input
                    ref={tplSearchEl}
                    class="qc-dest-search"
                    value={tplQuery()}
                    onInput={(e) => {
                      setTplQuery(e.currentTarget.value);
                      setTplIdx(0);
                    }}
                    onKeyDown={(e) => {
                      const list = filteredTemplates();
                      const total = list.length + 1; // +1 for Blank at index 0
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setTplIdx((tplIdx() + 1) % total);
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setTplIdx((tplIdx() - 1 + total) % total);
                      } else if (e.key === "Enter") {
                        e.preventDefault();
                        if (tplIdx() === 0) selectTemplate(null);
                        else {
                          const hit = list[tplIdx() - 1];
                          if (hit) selectTemplate(hit);
                        }
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setTplPickerOpen(false);
                        titleInputEl?.focus();
                      }
                    }}
                    placeholder="Filter templates…"
                  />
                  <div class="qc-dest-list">
                    <button
                      type="button"
                      class={tplIdx() === 0 ? "qc-dest-item active" : "qc-dest-item"}
                      onMouseEnter={() => setTplIdx(0)}
                      onClick={() => selectTemplate(null)}
                    >
                      <span class="qc-dest-icon">○</span>
                      <span class="qc-dest-item-label">Blank</span>
                      <span class="qc-dest-item-hint">No template</span>
                    </button>

                    <For each={filteredTemplates()}>
                      {(tpl, idx) => (
                        <button
                          type="button"
                          class={tplIdx() === idx() + 1 ? "qc-dest-item active" : "qc-dest-item"}
                          onMouseEnter={() => setTplIdx(idx() + 1)}
                          onClick={() => selectTemplate(tpl)}
                        >
                          <span class="qc-dest-icon">{tpl.icon}</span>
                          <span class="qc-dest-item-label">{tpl.name}</span>
                          <span class="qc-dest-item-hint">
                            {tpl.scope === "collection"
                              ? "Collection"
                              : tpl.builtin
                                ? "Built-in"
                                : "Custom"}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>

                  <Show when={props.onSaveAsTemplate}>
                    <div class="qc-tpl-actions">
                      <button
                        type="button"
                        class="qc-tpl-action-btn"
                        disabled={savingTpl()}
                        onClick={() => void handleSaveTemplateClick(false)}
                        title="Save your current title, notes, and properties as a reusable template"
                      >
                        <span>+</span>
                        <span>
                          {parsed().title || notes().trim()
                            ? `Save "${parsed().title || "draft"}" as template`
                            : "Save current draft as template"}
                        </span>
                      </button>
                      <button
                        type="button"
                        class="qc-tpl-action-btn"
                        disabled={savingTpl()}
                        onClick={() => void handleSaveTemplateClick(true)}
                        title="Create a new template and open it in the full editor"
                      >
                        <span>✎</span>
                        <span>New template in editor…</span>
                      </button>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* The new page's view, when it is not going into a collection */}
          <Show when={!activeCollection()}>
            <div class="qc-view-tabs" role="group" aria-label="View" title="Switch view (Alt+K)">
              <For each={CAPTURE_VIEWS}>
                {(v) => (
                  <button
                    type="button"
                    class={createKind() === v.kind ? "qc-view-tab active" : "qc-view-tab"}
                    data-view={v.view}
                    onClick={() => {
                      setCreateKind(v.kind);
                      if (v.kind === "canvas") setSelectedTemplateId(null);
                    }}
                  >
                    {viewIcon(v.view)} {VIEW_NAMES[v.view]}
                  </button>
                )}
              </For>
            </div>
          </Show>

          <div class="row" style="gap: 6px; margin-left: auto">
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              onClick={props.onClose}
            >
              ×
            </button>
          </div>
        </div>

        {/* Row 2: Hero Title Input + Live @ Autocomplete */}
        <div class="qc-title-wrap">
          <input
            class="qc-title-input"
            ref={(el) => {
              titleInputEl = el;
              queueMicrotask(() => {
                el.focus();
                requestAnimationFrame(() => el.focus());
              });
            }}
            autofocus
            value={input()}
            onInput={(e) => {
              setInput(e.currentTarget.value);
              setAtActiveIdx(0);
            }}
            onKeyDown={(e) => {
              const opts = atOptions();
              if (opts.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setAtActiveIdx((atActiveIdx() + 1) % opts.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setAtActiveIdx((atActiveIdx() - 1 + opts.length) % opts.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  const hit = opts[atActiveIdx()] ?? opts[0];
                  if (hit) selectDestination(hit, true);
                  return;
                }
              }
              if (e.key === "ArrowDown" && !e.altKey && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                bodyInputEl?.focus();
                return;
              }
              if (e.key === "Enter" && !e.isComposing) {
                e.preventDefault();
                void submitCapture(e.shiftKey || e.metaKey || e.ctrlKey);
              }
            }}
            placeholder={placeholderText()}
          />

          <Show when={atOptions().length > 0}>
            <div class="qc-at-popover">
              <For each={atOptions()}>
                {(opt, idx) => (
                  <button
                    type="button"
                    class={atActiveIdx() === idx() ? "qc-dest-item active" : "qc-dest-item"}
                    onMouseEnter={() => setAtActiveIdx(idx())}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectDestination(opt, true);
                    }}
                  >
                    <span class="qc-dest-icon">
                      {opt.kind === "collection"
                        ? "⊞"
                        : opt.kind === "root"
                          ? "⌂"
                          : nodeSurfaceGlyph(opt.node)}
                    </span>
                    <span class="qc-dest-item-label">
                      {opt.kind === "collection"
                        ? opt.col.title
                        : opt.kind === "root"
                          ? props.workspaceName || "Workspace"
                          : opt.node.title}
                    </span>
                    <span class="qc-dest-item-hint">
                      {opt.kind === "collection"
                        ? opt.col.containerTitle
                        : opt.kind === "root"
                          ? "Root"
                          : parentBreadcrumb(opt.node)}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>

        {/* Active Template Preview Banner */}
        <Show when={createKind() !== "canvas" ? activeTemplate() : null}>
          {(tpl) => (
            <div class="qc-tpl-banner">
              <span class="qc-tpl-banner-text">
                <span>{tpl().icon}</span>
                <span>Template: <strong>{tpl().name}</strong></span>
                <Show when={tpl().body_md.trim() && !templateBodyLoaded()}>
                  <span class="muted">· body will be applied on create</span>
                </Show>
              </span>
              <div class="row" style="gap: 4px">
                <Show when={tpl().body_md.trim() && !templateBodyLoaded()}>
                  <button
                    type="button"
                    class="qc-tpl-mini-btn"
                    onClick={loadTemplateBodyIntoEditor}
                    title="Insert template text into notes so you can edit it before creating"
                  >
                    Edit body
                  </button>
                </Show>
                <button
                  type="button"
                  class="qc-tpl-mini-btn"
                  onClick={() => selectTemplate(null)}
                  title="Clear template"
                >
                  ×
                </button>
              </div>
            </div>
          )}
        </Show>

        {/* Row 3: Borderless Auto-Growing Description / Notes */}
        <Show when={createKind() !== "canvas"}>
          <textarea
            ref={bodyInputEl}
            class="qc-body-input"
            rows={2}
            value={notes()}
            onInput={(e) => {
              setNotes(e.currentTarget.value);
              e.currentTarget.style.height = "auto";
              e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 200)}px`;
            }}
            onKeyDown={(e) => {
              if (
                e.key === "ArrowUp" &&
                e.currentTarget.selectionStart === 0 &&
                e.currentTarget.selectionEnd === 0
              ) {
                e.preventDefault();
                titleInputEl?.focus();
                return;
              }
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submitCapture(e.shiftKey);
              }
            }}
            placeholder={
              activeTemplate()
                ? `Optional notes above "${activeTemplate()!.name}" template…`
                : "Write Markdown, [[wikilinks]], or - [ ] checklists…"
            }
          />
        </Show>

        {/* Row 4: Collection Property Pills & Live Parsed Token Chips */}
        <Show
          when={
            editableCollectionFields().length > 0 ||
            parsed().due ||
            parsed().priority ||
            parsed().tags.length > 0
          }
        >
          <div class="qc-props-strip">
            <For each={editableCollectionFields()}>
              {(f) => {
                const curVal = () => fieldOverrides()[f.name];
                if (f.widget === "checkbox") {
                  const checked = () => curVal() === true;
                  return (
                    <button
                      type="button"
                      class={checked() ? "qc-prop-pill filled" : "qc-prop-pill"}
                      onClick={() => setFieldVal(f.name, !checked())}
                    >
                      <span>{checked() ? "☑" : "☐"}</span>
                      <span>{f.name}</span>
                    </button>
                  );
                }
                if (f.widget === "select" && f.choices.length > 0) {
                  return (
                    <label class={curVal() ? "qc-prop-pill filled" : "qc-prop-pill"}>
                      <span class="qc-prop-k">{f.name}</span>
                      <select
                        class="qc-prop-select"
                        value={String(curVal() ?? "")}
                        onChange={(e) => setFieldVal(f.name, e.currentTarget.value)}
                      >
                        <option value="">—</option>
                        <For each={f.choices}>
                          {(ch) => <option value={ch}>{ch}</option>}
                        </For>
                      </select>
                    </label>
                  );
                }
                if (f.widget === "date") {
                  return (
                    <label class={curVal() ? "qc-prop-pill filled" : "qc-prop-pill"}>
                      <span class="qc-prop-k">{f.name}</span>
                      <input
                        type="date"
                        class="qc-prop-input"
                        value={String(curVal() ?? "")}
                        onInput={(e) => setFieldVal(f.name, e.currentTarget.value)}
                      />
                    </label>
                  );
                }
                return (
                  <label class={curVal() !== undefined ? "qc-prop-pill filled" : "qc-prop-pill"}>
                    <span class="qc-prop-k">{f.name}</span>
                    <input
                      type={f.widget === "number" ? "number" : "text"}
                      class="qc-prop-input"
                      style={f.widget === "number" ? "width: 64px" : "width: 96px"}
                      placeholder="—"
                      value={String(curVal() ?? "")}
                      onInput={(e) => {
                        const raw = e.currentTarget.value;
                        setFieldVal(
                          f.name,
                          f.widget === "number" && raw !== "" ? Number(raw) : raw,
                        );
                      }}
                    />
                  </label>
                );
              }}
            </For>

            <Show when={parsed().due}>
              {(d) => <span class="npill npill-blue">◷ {d()}</span>}
            </Show>
            <Show when={parsed().priority}>
              {(pr) => (
                <span
                  class={`npill npill-${pr() === "high" ? "red" : pr() === "medium" ? "yellow" : "green"}`}
                >
                  ! {pr()}
                </span>
              )}
            </Show>
            <For each={parsed().tags}>
              {(tag) => <span class="npill npill-purple">#{tag}</span>}
            </For>
          </div>
        </Show>

        {/* Row 5: Rapid-Fire Session Strip (only shown after adding 1+ pages) */}
        <Show when={createdBurst().length > 0}>
          <div class="quick-capture-burst">
            <span class="muted" style="font-size: 11px; flex-shrink: 0">
              ✓ {createdBurst().length} created
            </span>
            <For each={createdBurst()}>
              {(item) => (
                <span class="quick-capture-burst-chip">
                  <button
                    type="button"
                    class="quick-capture-burst-open"
                    title="Open now"
                    onClick={() => {
                      props.onClose();
                      props.onOpenNode?.(item);
                    }}
                  >
                    {nodeSurfaceGlyph(item)} {item.title}
                  </button>
                  <Show when={props.onMoveNode}>
                    <button
                      type="button"
                      class="quick-capture-burst-move"
                      title="Move / assign to a Collection"
                      onClick={() => {
                        props.onClose();
                        props.onMoveNode?.(item);
                      }}
                    >
                      ⊞
                    </button>
                  </Show>
                </span>
              )}
            </For>
          </div>
        </Show>

        {/* Row 6: Clean Action Footer */}
        <div class="qc-footer">
          <div class="row" style="gap: 10px; flex-wrap: wrap">
            <label class="qc-more-toggle" title="Keep open to rapidly create multiple pages">
              <input
                type="checkbox"
                checked={createMore()}
                onChange={(e) => setCreateMore(e.currentTarget.checked)}
              />
              <span>Create more</span>
            </label>
            <span class="qc-hint">Alt+L dest · Alt+T template · ⇧↵ open</span>
          </div>

          <div class="row" style="gap: 6px">
            <Show when={!createMore()}>
              <button
                type="button"
                class="btn compact"
                disabled={!parsed().title || saving()}
                onClick={() => void submitCapture(true)}
                title="Create and open immediately (Shift+Enter)"
              >
                Create & Open
              </button>
            </Show>
            <button
              type="button"
              class="btn primary compact"
              disabled={!parsed().title || saving()}
              onClick={() => void submitCapture(false)}
            >
              {saving()
                ? "Saving…"
                : createMore()
                  ? "Create & Next ↵"
                  : "Create Page ↵"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * Move a page (Alt+M): under another page, to the top level, or into a collection
 * ============================================================================ */

type MoveTargetOption =
  | { kind: "collection"; id: string; col: CaptureCollectionTarget; isCurrent: boolean }
  | { kind: "page"; id: string; page: TrackrNode | null; hint: string; isCurrent: boolean };

export function MovePageModal(props: {
  node: TrackrNode;
  /** The pages it can go under (not itself or its own child pages). */
  pages: TrackrNode[];
  collections: CaptureCollectionTarget[];
  currentCollectionBlockIds: number[];
  onClose: () => void;
  onSelectCollection: (col: CaptureCollectionTarget) => Promise<void>;
  /** Moves it under the page, or to the top level for null. */
  onSelectPage: (page: TrackrNode | null) => Promise<void>;
}) {
  const [query, setQuery] = createSignal("");
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [busy, setBusy] = createSignal(false);

  const titleById = createMemo(() => new Map(props.pages.map((n) => [n.id, n.title])));

  const options = (): MoveTargetOption[] => {
    const q = query().trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const matches = (hay: string) => terms.length === 0 || terms.every((t) => hay.toLowerCase().includes(t));
    const curColSet = new Set(props.currentCollectionBlockIds);
    const out: MoveTargetOption[] = [];

    if (matches("top level root")) {
      out.push({
        kind: "page",
        id: "page:root",
        page: null,
        hint: "Top of the sidebar",
        isCurrent: curColSet.size === 0 && props.node.parent_id === null,
      });
    }
    for (const col of props.collections) {
      if (matches(`${col.title} ${col.containerTitle} ${col.models.join(" ")} collection`)) {
        out.push({
          kind: "collection",
          id: `col:${col.block.id}`,
          col,
          isCurrent: curColSet.has(col.block.id),
        });
      }
    }
    let pageCount = 0;
    for (const p of props.pages) {
      const parentTitle = p.parent_id !== null ? (titleById().get(p.parent_id) ?? "") : "";
      if (!matches(`${p.title} ${parentTitle} page`)) continue;
      out.push({
        kind: "page",
        id: `page:${p.id}`,
        page: p,
        hint: parentTitle ? `Page · in ${parentTitle}` : "Page",
        isCurrent: curColSet.size === 0 && props.node.parent_id === p.id,
      });
      if (++pageCount >= 60) break;
    }
    return out;
  };

  async function pick(opt: MoveTargetOption) {
    if (busy()) return;
    setBusy(true);
    try {
      if (opt.kind === "collection") {
        await props.onSelectCollection(opt.col);
      } else {
        await props.onSelectPage(opt.page);
      }
      props.onClose();
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    const list = options();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (list.length > 0) setActiveIdx((activeIdx() + 1) % list.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (list.length > 0) setActiveIdx((activeIdx() - 1 + list.length) % list.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const target = list[activeIdx()] ?? list[0];
      if (target) void pick(target);
    }
  }

  return (
    <div class="modal-backdrop cmd-backdrop" onClick={props.onClose}>
      <div
        class="cmd-palette cmd-minimal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div class="cmd-input-row">
          <span class="cmd-search-icon">⊞</span>
          <input
            class="cmd-input"
            ref={(el) => {
              queueMicrotask(() => {
                el.focus();
                requestAnimationFrame(() => el.focus());
              });
            }}
            autofocus
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActiveIdx(0);
            }}
            placeholder={`Move "${props.node.title}" under a page or into a collection…`}
          />
          <span class="subtle-tag" style="flex-shrink: 0">Alt+M</span>
        </div>

        <div class="cmd-results">
          <Show
            when={options().length > 0}
            fallback={
              <div class="muted" style="padding: 20px; text-align: center; font-size: 13px">
                No matching pages or collections.
              </div>
            }
          >
            <For each={options()}>
              {(opt, idx) => (
                <button
                  type="button"
                  class={activeIdx() === idx() ? "cmd-item active" : "cmd-item"}
                  onMouseEnter={() => setActiveIdx(idx())}
                  onClick={() => void pick(opt)}
                >
                  <span class="cmd-item-icon">
                    {opt.kind === "collection" ? "⊞" : opt.page ? pageIcon(opt.page) : "⌂"}
                  </span>
                  <span class="cmd-item-main">
                    <span class="cmd-item-label">
                      {opt.kind === "collection" ? opt.col.title : (opt.page?.title ?? "Top level")}
                    </span>
                  </span>
                  <span class="cmd-item-hint">
                    {opt.kind === "collection"
                      ? `${opt.col.containerTitle}${opt.col.models.length > 0 ? ` · ${opt.col.models[0]}` : ""}`
                      : opt.hint}
                  </span>
                  <Show when={opt.isCurrent}>
                    <span class="subtle-tag">✓ Current</span>
                  </Show>
                </button>
              )}
            </For>
          </Show>
        </div>

        <div class="cmd-footer">
          <span>↵ Move</span>
          <span>↑↓ Navigate</span>
          <span>Esc Cancel</span>
        </div>
      </div>
    </div>
  );
}
