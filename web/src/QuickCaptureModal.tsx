import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { backdropCloser, useDialogA11y } from "./modals/backdropCloser";
import { isNarrowViewport } from "./app/mobile";
import {
  choiceColorsOf,
  formatMultiValue,
  isComputedField,
  isMultiSelectField,
  isTemplateNode,
  isTrashedNode,
  multiSelectChoicesOf,
  notionColorForValue,
  parseCheckboxValue,
  parseMultiValue,
  relationTargetOf,
  templatesInContext,
  type Attachment,
  type FormField,
  type PageTemplate,
  type PropValue,
  type TrackrNode,
} from "./api";
import { isCanvasPageNode } from "./canvasDiagram";
import { TemplatePicker } from "./modals/TemplatePicker";
import { IconCamera, IconCheckSquare, IconChevronDown, IconClock, IconPencil, IconSquare } from "./Icons";
import { pageIcon, pageViewOf, viewIcon, VIEW_NAMES, type PageView } from "./pageView";
import { createPointerHoverGuard } from "./pointerHoverGuard";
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
  { kind: "canvas", view: "canvas" },
  { kind: "collection", view: "collection" },
];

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
  return viewIcon(pageViewOf(n));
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
  defaultPageId: number | null;
  defaultCollectionBlockId?: number | null;
  initialTitle?: string;
  initialBody?: string;
  workspaceName?: string;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onClose: () => void;
  onOpenNode?: (n: TrackrNode) => void;
  onMoveNode?: (n: TrackrNode) => void;
  onUploadFile?: (file: File) => Promise<Attachment | null>;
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
    view: PageView | null;
    containerId: number | null;
    collectionBlockId: number | null;
    props: Record<string, PropValue>;
    models?: string[];
    templateId?: string | null;
    openAfter: boolean;
  }) => Promise<TrackrNode | null>;
}) {
  const [input, setInput] = createSignal(props.initialTitle ?? "");
  const [notes, setNotes] = createSignal(props.initialBody ?? "");
  const [uploadingPhoto, setUploadingPhoto] = createSignal(false);
  const [captureError, setCaptureError] = createSignal("");
  let photoInputEl: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;

  useDialogA11y(() => dialogRef);

  const isDirty = () =>
    input().trim() !== (props.initialTitle ?? "").trim() ||
    notes().trim() !== (props.initialBody ?? "").trim();

  async function requestClose() {
    if (isDirty() && props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Discard draft?",
        message: "You have unsaved text in Quick Capture. Discard it and close?",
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
      if (destPickerOpen()) {
        setDestPickerOpen(false);
        titleInputEl?.focus();
      } else {
        void requestClose();
      }
    };
    window.addEventListener("keydown", onWinKey);
    return () => window.removeEventListener("keydown", onWinKey);
  });

  async function handleAttachFile(file: File) {
    if (!props.onUploadFile || uploadingPhoto()) return;
    setUploadingPhoto(true);
    setCaptureError("");
    try {
      const att = await props.onUploadFile(file);
      if (!att) return;
      const isImg = att.mime_type.startsWith("image/");
      const md = isImg ? `![${att.filename}](${att.url})` : `[${att.filename}](${att.url})`;
      setNotes((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${md}` : md));
      if (!input().trim()) {
        const stem = att.filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
        if (stem) setInput(stem);
      }
    } catch (e) {
      setCaptureError(e instanceof Error ? e.message : "Failed to attach file");
    } finally {
      setUploadingPhoto(false);
    }
  }
  const [createKind, setCreateKind] = createSignal<CaptureCreateKind>(
    props.defaultCollectionBlockId ? "item" : "page",
  );
  const [createMore, setCreateMoreRaw] = createSignal(loadCreateMorePref());
  const setCreateMore = (next: boolean) => {
    setCreateMoreRaw(next);
    saveCreateMorePref(next);
  };

  // Destination state: a Collection block, a parent page, or Workspace Root (null)
  const [chosenColId, setChosenColId] = createSignal<number | null>(
    props.defaultCollectionBlockId ?? null,
  );
  const [chosenParentId, setChosenParentId] = createSignal<number | null>(
    props.defaultPageId ?? props.containers[0]?.id ?? null,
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
  const destHoverGuard = createPointerHoverGuard();

  const [savingTpl, setSavingTpl] = createSignal(false);

  // Live @mention autocomplete inside title
  const [atActiveIdx, setAtActiveIdx] = createSignal(0);
  const atHoverGuard = createPointerHoverGuard();

  // Inline property overrides for targeted Collection's real fields
  const [fieldOverrides, setFieldOverrides] = createSignal<Record<string, PropValue>>({});
  const [showAllFields, setShowAllFields] = createSignal(false);
  const [addingCustomProp, setAddingCustomProp] = createSignal(false);
  const [customPropKey, setCustomPropKey] = createSignal("");
  const [customPropVal, setCustomPropVal] = createSignal("");
  const [customProps, setCustomProps] = createSignal<Record<string, string>>({});

  const [saving, setSaving] = createSignal(false);
  const [createdBurst, setCreatedBurst] = createSignal<TrackrNode[]>([]);
  let titleInputEl: HTMLInputElement | undefined;
  let bodyInputEl: HTMLTextAreaElement | undefined;
  let destSearchEl: HTMLInputElement | undefined;
  let tplSelectEl: HTMLSelectElement | undefined;

  // Every page a capture can go under, by title.
  const allParentNodes = createMemo<TrackrNode[]>(() => {
    const src = props.nodes && props.nodes.length > 0 ? props.nodes : props.containers;
    return src
      .filter((n) => !isTrashedNode(n) && !isTemplateNode(n))
      .sort((a, b) => a.title.localeCompare(b.title));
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
    const pid = parsed().targetPageId;
    if (pid === null) return null;
    return nodesById().get(pid) ?? null;
  };

  const collectionTitle = (id: number): string => props.collections.find((c) => c.block.id === id)?.title || "a collection";

  // The one template list, in this capture's collection if it goes into one.
  const availableTemplates = createMemo(() =>
    templatesInContext(props.pageTemplates ?? [], activeCollection()?.block.id ?? null),
  );

  // Resolve effective template (respects explicit selection, or inherits collection default)
  const activeTemplate = createMemo<PageTemplate | null>(() => {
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
        setCreateKind("item");
      } else if (createKind() === "item") {
        setCreateKind("page");
      }
    },
  );

  const allEditableCollectionFields = (): FormField[] => {
    const col = activeCollection();
    if (!col?.fields || col.fields.length === 0) return [];
    return col.fields.filter((f) => !isComputedField(f));
  };
  const editableCollectionFields = (): FormField[] => {
    const all = allEditableCollectionFields();
    return showAllFields() ? all : all.slice(0, 4);
  };
  const hiddenFieldCount = (): number => {
    const all = allEditableCollectionFields();
    return showAllFields() ? 0 : Math.max(0, all.length - 4);
  };
  const relationCandidatesFor = (targetModel: string): TrackrNode[] => {
    const src = (props.nodes && props.nodes.length > 0 ? props.nodes : props.containers).filter(
      (n) => !isTrashedNode(n) && !isTemplateNode(n),
    );
    const t = targetModel.trim().toLowerCase();
    const hasPref = Boolean(t && t !== "any" && t !== "page" && t !== "*");
    return [...src]
      .sort((a, b) => {
        if (hasPref) {
          const am = a.models.some((m) => m.toLowerCase() === t) ? 0 : 1;
          const bm = b.models.some((m) => m.toLowerCase() === t) ? 0 : 1;
          if (am !== bm) return am - bm;
        }
        return (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" });
      })
      .slice(0, 80);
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
    const p = n.parent_id !== null ? nodesById().get(n.parent_id) : undefined;
    return p ? p.title : "Top level";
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
      const hay = `${n.title} ${pName} ${VIEW_NAMES[pageViewOf(n)]} page`.toLowerCase();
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
      if (activeTemplate()?.collectionBlockId) setSelectedTemplateId(null);
    } else {
      setChosenColId(null);
      setChosenParentId(opt.node.id);
      setFieldOverrides({});
      if (activeTemplate()?.collectionBlockId) setSelectedTemplateId(null);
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
    setDestQuery("");
    setDestIdx(0);
    setDestPickerOpen(true);
    queueMicrotask(() => destSearchEl?.focus());
  }

  function selectTemplate(tpl: PageTemplate | null) {
    setSelectedTemplateId(tpl ? tpl.id : null);
    setTemplateBodyLoaded(false);
    if (tpl && createKind() === "canvas") {
      setCreateKind("page");
    }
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
    setFieldOverrides((prev) => {
      const next = { ...prev };
      if (val === "" || val === null || val === undefined) delete next[name];
      else next[name] = val;
      return next;
    });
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
      const dueKey = findFieldName(["due", "due date", "date"]) ?? "Date";
      nextProps[dueKey] = p.due;
    }
    if (p.time) {
      const timeKey = findFieldName(["time", "start time", "starts"]) ?? "Time";
      nextProps[timeKey] = p.time;
    }
    if (p.recurrence) {
      const recKey = findFieldName(["recurrence", "repeat", "frequency"]) ?? "Recurrence";
      nextProps[recKey] = p.recurrence;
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
    for (const [k, v] of Object.entries(customProps())) {
      const ck = k.trim();
      if (ck && v !== "") nextProps[ck] = v;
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
    setCaptureError("");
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
        queueMicrotask(() => titleInputEl?.focus());
      }
    } catch (e) {
      setCaptureError(e instanceof Error ? e.message : "Failed to save template");
    } finally {
      setSavingTpl(false);
    }
  }

  async function submitCapture(openAfter: boolean) {
    const p = parsed();
    if (!p.title || saving()) return;
    setSaving(true);
    setCaptureError("");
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
      delete mergedProps._template_collection;
      delete mergedProps._page_template;
      delete mergedProps._collection;

      const mode = createKind();
      const created = await props.onCapture({
        title: p.title,
        body_md: finalBody,
        view: mode === "canvas" || mode === "collection" ? mode : null,
        containerId: col ? col.containerId : p.targetPageId,
        collectionBlockId: col ? col.block.id : null,
        props: mergedProps,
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
        setCustomProps({});
        setAddingCustomProp(false);
        if (bodyInputEl) bodyInputEl.style.height = "auto";
        queueMicrotask(() => titleInputEl?.focus());
      }
    } catch (e) {
      setCaptureError(e instanceof Error ? e.message : "Failed to save capture");
    } finally {
      setSaving(false);
    }
  }

  const placeholderText = () => {
    const col = activeCollection();
    if (col) return `New entry in ${col.title}… (type @ for destination, #tag, !high)`;
    const mode = createKind();
    if (mode === "collection") return "New collection page title… (type @ to nest)";
    if (mode === "canvas") return "New canvas diagram title… (type @ to nest)";
    return "New page title… (type @ for parent or collection, #tag, today)";
  };

  return (
    <div class="modal-backdrop quick-capture-backdrop" {...backdropCloser(() => void requestClose())}>
      <div
        ref={dialogRef}
        class="quick-capture-card qc-revamp"
        role="dialog"
        aria-modal="true"
        aria-label="Quick capture"
        onClick={(e) => {
          e.stopPropagation();
          if (destPickerOpen() && !(e.target as HTMLElement).closest(".qc-dest-wrap")) {
            setDestPickerOpen(false);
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
            if (document.activeElement === tplSelectEl) titleInputEl?.focus();
            else tplSelectEl?.focus();
            return;
          }
          if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "k") {
            e.preventDefault();
            cycleCreateKind();
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (destPickerOpen()) {
              setDestPickerOpen(false);
              titleInputEl?.focus();
            } else {
              void requestClose();
            }
          }
        }}
      >
        <Show when={captureError()}>
          {(err) => (
            <div class="error-banner" role="alert" style="margin: 10px 14px 0">
              {err()}
            </div>
          )}
        </Show>
        {/* Row 1: Page-First Header (Destination + Template + Create Kind + Close) */}
        <div class="qc-head">
          {/* Destination Picker */}
          <div class="qc-dest-wrap">
            <button
              type="button"
              class={destPickerOpen() ? "qc-dest-pill open" : "qc-dest-pill"}
              title="Choose destination Collection or Page (Alt+L or type @)"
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
              <IconChevronDown size={11} class="qc-dest-chev" />
            </button>

            <Show when={destPickerOpen()}>
              <div class="qc-dest-popover">
                <input
                  ref={destSearchEl}
                  class="qc-dest-search"
                  value={destQuery()}
                  onInput={(e) => {
                    destHoverGuard.lock();
                    setDestQuery(e.currentTarget.value);
                    setDestIdx(0);
                  }}
                  onKeyDown={(e) => {
                    const list = destPickerOptions();
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      destHoverGuard.lock();
                      if (list.length > 0) setDestIdx((destIdx() + 1) % list.length);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      destHoverGuard.lock();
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
                          onMouseMove={(e) => destHoverGuard.onMove(e, () => setDestIdx(idx()))}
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

          {/* The one template picker (Alt+T), and saving the draft as a template */}
          <Show when={createKind() !== "canvas"}>
            <div class="qc-tpl-wrap" title="Template (Alt+T)">
              <TemplatePicker
                templates={availableTemplates()}
                collectionBlockId={activeCollection()?.block.id ?? null}
                collectionTitle={collectionTitle}
                value={activeTemplate()?.id ?? ""}
                defaultId={activeCollection()?.defaultTemplateId}
                blankLabel="Blank"
                ref={(el) => (tplSelectEl = el)}
                onChange={(id) => selectTemplate(availableTemplates().find((t) => t.id === id) ?? null)}
              />
              <Show when={props.onSaveAsTemplate}>
                <button
                  type="button"
                  class="qc-tpl-action-btn"
                  disabled={savingTpl()}
                  onClick={() => void handleSaveTemplateClick(false)}
                  title={
                    parsed().title || notes().trim()
                      ? `Save "${parsed().title || "draft"}" as a template`
                      : "Save the current draft as a template"
                  }
                >
                  ＋
                </button>
                <button
                  type="button"
                  class="qc-tpl-action-btn"
                  disabled={savingTpl()}
                  onClick={() => void handleSaveTemplateClick(true)}
                  title="Make a new template and open it in the full editor"
                >
                  <IconPencil size={12} />
                </button>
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

          <div class="row" style="gap: 6px; margin-left: auto; flex-shrink: 0">
            <button
              type="button"
              class="icon-btn qc-close-btn"
              title="Close (Esc)"
              aria-label="Close"
              onClick={() => void requestClose()}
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
              if (!isNarrowViewport()) {
                queueMicrotask(() => {
                  el.focus();
                  requestAnimationFrame(() => el.focus());
                });
              }
            }}
            autofocus={!isNarrowViewport()}
            value={input()}
            onInput={(e) => {
              atHoverGuard.lock();
              setInput(e.currentTarget.value);
              setAtActiveIdx(0);
            }}
            onKeyDown={(e) => {
              const opts = atOptions();
              if (opts.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  atHoverGuard.lock();
                  setAtActiveIdx((atActiveIdx() + 1) % opts.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  atHoverGuard.lock();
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
                    onMouseMove={(e) => atHoverGuard.onMove(e, () => setAtActiveIdx(idx()))}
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

        {/* Row 4: Collection Property Pills (all types: multi-select, relation, select, date, checkbox, text/num), Custom + Property & Live Parsed Token Chips */}
        <div class="qc-props-strip">
          <For each={editableCollectionFields()}>
            {(f) => {
              const curVal = () => fieldOverrides()[f.name];
              if (f.widget === "checkbox") {
                const checked = () => parseCheckboxValue(curVal());
                return (
                  <button
                    type="button"
                    class={checked() ? "qc-prop-pill filled" : "qc-prop-pill"}
                    onClick={() => setFieldVal(f.name, !checked())}
                  >
                    <span>{checked() ? <IconCheckSquare size={12} /> : <IconSquare size={12} />}</span>
                    <span>{f.name}</span>
                  </button>
                );
              }
              if (isMultiSelectField(f)) {
                const opts = multiSelectChoicesOf(f);
                const colMap = choiceColorsOf(f);
                const selected = () => parseMultiValue(curVal());
                return (
                  <div class="qc-multi-group" data-qc-multi={f.name}>
                    <span class="qc-prop-k">{f.name}</span>
                    <div class="qc-multi-chips">
                      <For each={opts}>
                        {(opt) => {
                          const on = () => selected().includes(opt);
                          const color = notionColorForValue(opt, colMap);
                          return (
                            <button
                              type="button"
                              class={
                                on()
                                  ? `npill npill-${color} clickable qc-multi-chip active`
                                  : `npill npill-${color} clickable qc-multi-chip`
                              }
                              onClick={() => {
                                const prev = selected();
                                const next = prev.includes(opt)
                                  ? prev.filter((x) => x !== opt)
                                  : [...prev, opt];
                                setFieldVal(f.name, formatMultiValue(next));
                              }}
                            >
                              {on() ? `✓ ${opt}` : `+ ${opt}`}
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                );
              }
              const relTarget = relationTargetOf(f);
              if (relTarget) {
                const cands = () => relationCandidatesFor(relTarget);
                return (
                  <label class={curVal() ? "qc-prop-pill filled" : "qc-prop-pill"}>
                    <span class="qc-prop-k">⇄ {f.name}</span>
                    <select
                      class="qc-prop-select"
                      value={String(curVal() ?? "")}
                      onChange={(e) => {
                        const raw = e.currentTarget.value;
                        setFieldVal(f.name, raw ? Number(raw) : "");
                      }}
                    >
                      <option value="">—</option>
                      <For each={cands()}>
                        {(cand) => <option value={String(cand.id)}>{cand.title}</option>}
                      </For>
                    </select>
                  </label>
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

          <Show when={hiddenFieldCount() > 0}>
            <button
              type="button"
              class="qc-prop-pill qc-more-fields-btn"
              onClick={() => setShowAllFields(true)}
            >
              + {hiddenFieldCount()} more fields
            </button>
          </Show>
          <Show when={showAllFields() && allEditableCollectionFields().length > 4}>
            <button
              type="button"
              class="qc-prop-pill"
              onClick={() => setShowAllFields(false)}
            >
              Show fewer
            </button>
          </Show>

          <For each={Object.entries(customProps())}>
            {([ck, cv]) => (
              <span class="qc-prop-pill filled">
                <span class="qc-prop-k">{ck}:</span>
                <span>{cv}</span>
                <button
                  type="button"
                  class="qc-tpl-mini-btn"
                  aria-label={`Remove ${ck}`}
                  onClick={() =>
                    setCustomProps((prev) => {
                      const next = { ...prev };
                      delete next[ck];
                      return next;
                    })
                  }
                >
                  ×
                </button>
              </span>
            )}
          </For>

          <button
            type="button"
            class={addingCustomProp() ? "qc-prop-pill filled qc-add-prop-btn" : "qc-prop-pill qc-add-prop-btn"}
            onClick={() => setAddingCustomProp(!addingCustomProp())}
          >
            + Property
          </button>

          <Show when={parsed().due}>
            {(d) => <span class="npill npill-blue">◷ {d()}</span>}
          </Show>
          <Show when={parsed().time}>
            {(tm) => <span class="npill npill-blue" style="display: inline-flex; align-items: center; gap: 3px"><IconClock size={11} /> {tm()}</span>}
          </Show>
          <Show when={parsed().recurrence}>
            {(rc) => <span class="npill npill-green">↻ {rc()}</span>}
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
        <Show when={addingCustomProp()}>
          <form
            class="qc-custom-prop-form"
            onSubmit={(e) => {
              e.preventDefault();
              const k = customPropKey().trim();
              const v = customPropVal().trim();
              if (!k || !v) return;
              setCustomProps((prev) => ({ ...prev, [k]: v }));
              setCustomPropKey("");
              setCustomPropVal("");
              setAddingCustomProp(false);
            }}
          >
            <input
              class="input compact"
              placeholder="Property name…"
              value={customPropKey()}
              onInput={(e) => setCustomPropKey(e.currentTarget.value)}
            />
            <input
              class="input compact"
              placeholder="Value…"
              value={customPropVal()}
              onInput={(e) => setCustomPropVal(e.currentTarget.value)}
            />
            <button
              type="submit"
              class="btn compact primary"
              disabled={!customPropKey().trim() || !customPropVal().trim()}
            >
              Add
            </button>
          </form>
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
            <Show when={props.onUploadFile && createKind() !== "canvas"}>
              <input
                ref={photoInputEl}
                type="file"
                accept="image/*,*/*"
                style="display: none"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (f) void handleAttachFile(f);
                }}
              />
              <button
                type="button"
                class="btn compact"
                disabled={uploadingPhoto()}
                title="Attach photo or file"
                onClick={() => photoInputEl?.click()}
              >
                {uploadingPhoto() ? "Uploading…" : <><IconCamera size={13} /> Attach</>}
              </button>
            </Show>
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
            <button
              type="button"
              class="btn compact"
              onClick={props.onClose}
            >
              Cancel
            </button>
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
  const hoverGuard = createPointerHoverGuard();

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
      hoverGuard.lock();
      if (list.length > 0) setActiveIdx((activeIdx() + 1) % list.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      hoverGuard.lock();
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
    <div class="modal-backdrop cmd-backdrop" {...backdropCloser(props.onClose)}>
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
              hoverGuard.lock();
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
                  onMouseMove={(e) => hoverGuard.onMove(e, () => setActiveIdx(idx()))}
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
