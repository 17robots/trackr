import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  cleanFieldDoc,
  collectionFieldToFormField,
  isComputedField,
  isInternalPropKey,
  relationTargetOf,
  type CollectionFieldSpec,
  type PageTemplate,
  type FormField,
  type ModelForm,
  type PropValue,
  type TrackrNode,
} from "../api";
import { coerceFieldValue, focusInput, renderDcfField } from "./dcfFields";
import { TemplatePicker } from "./TemplatePicker";
import { todayIso } from "../dates";
import { stripAllEmbedMarkers } from "../docEmbeds";
import { type PageView, viewIcon, VIEW_LABELS } from "../pageView";
import { IconX } from "../Icons";

const PICKABLE_VIEWS: PageView[] = ["text", "canvas", "collection"];

function isVisibleModalPropKey(k: string): boolean {
  return !isInternalPropKey(k);
}

export function CreateNodeModal(props: {
  collectionModel?: string;
  collectionFields?: CollectionFieldSpec[];
  extraFields?: string[];
  initialProps?: Record<string, PropValue>;
  /** From templatesInContext for this collection (or none). */
  itemTemplates?: PageTemplate[];
  /** The collection the new page is a row of. */
  collectionBlockId?: number | null;
  collectionTitle?: (blockId: number) => string;
  defaultTemplateId?: string;
  startBlank?: boolean;
  /** The view to start with; none means the template's or collection's own. */
  initialView?: PageView;
  templateBlockCounts?: Record<number, number>;
  onSetDefaultTemplate?: (tplId: string | null) => void;
  parentLabel: string;
  formsByModel: Record<string, ModelForm>;
  allNodes: TrackrNode[];
  error: string;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onClose: () => void;
  onSubmit: (
    data: {
      title: string;
      model: string;
      props: Record<string, PropValue>;
      body_md: string;
      template?: PageTemplate | null;
      /** The view the user picked here; null keeps the template's or collection's. */
      view?: PageView | null;
    },
    opts?: { keepOpen?: boolean },
  ) => Promise<void>;
}) {
  const boundModel = props.collectionModel ?? "";
  const titleId = createUniqueId();
  let dialogRef: HTMLFormElement | undefined;
  let titleEl: HTMLInputElement | undefined;
  const [title, setTitle] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [view, setView] = createSignal<PageView | null>(props.initialView ?? null);
  const [createdCount, setCreatedCount] = createSignal(0);

  useDialogA11y(() => dialogRef);

  const today = todayIso();

  const baseFieldDefaults: Record<string, string | boolean> = {};
  const applyFieldDefault = (f: FormField) => {
    if (f.widget === "checkbox") {
      baseFieldDefaults[f.name] = f.default === "true";
    } else if (f.default) {
      baseFieldDefaults[f.name] =
        f.widget === "date" && f.default.trim().toLowerCase() === "today"
          ? today
          : f.default;
    }
  };
  if (boundModel && props.formsByModel[boundModel]) {
    for (const f of props.formsByModel[boundModel].fields) {
      applyFieldDefault(f);
    }
  }
  for (const spec of props.collectionFields ?? []) {
    if (!spec.name || baseFieldDefaults[spec.name] !== undefined) continue;
    applyFieldDefault(collectionFieldToFormField(spec));
  }

  const viewInferredProps: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(props.initialProps ?? {})) {
    if (!isVisibleModalPropKey(k) || v === undefined || v === null) continue;
    viewInferredProps[k] = typeof v === "boolean" ? v : String(v);
  }

  const resolveTemplateById = (id: string | null): PageTemplate | null =>
    id ? (props.itemTemplates ?? []).find((t) => t.id === id) ?? null : null;

  const initialDefaultTpl = resolveTemplateById(props.defaultTemplateId ?? null);
  const initialSelectedTpl = props.startBlank ? null : initialDefaultTpl;
  const [localDefaultTplId, setLocalDefaultTplId] = createSignal<string | null>(
    initialDefaultTpl ? initialDefaultTpl.id : null,
  );
  const [activeTplId, setActiveTplId] = createSignal<string | null>(
    initialSelectedTpl ? initialSelectedTpl.id : null,
  );
  const activeTpl = () => resolveTemplateById(activeTplId());

  const dirtyKeys = new Set<string>();
  let bodyDirty = false;

  const buildPropsForTemplate = (
    tpl: PageTemplate | null,
    currentMap?: Record<string, string | boolean>,
  ): Record<string, string | boolean> => {
    const next: Record<string, string | boolean> = { ...baseFieldDefaults };
    if (tpl) {
      for (const [k, v] of Object.entries(tpl.props ?? {})) {
        if (!isVisibleModalPropKey(k) || v === undefined || v === null) continue;
        next[k] = typeof v === "boolean" ? v : String(v);
      }
    }
    for (const [k, v] of Object.entries(viewInferredProps)) {
      next[k] = v;
    }
    if (currentMap) {
      for (const k of dirtyKeys) {
        if (currentMap[k] !== undefined) next[k] = currentMap[k];
      }
    }
    return next;
  };

  const [propMap, setPropMap] = createSignal<Record<string, string | boolean>>(
    buildPropsForTemplate(initialSelectedTpl),
  );
  /** A template's text as the form shows it: its rows stay where they are when it is not edited. */
  const shownBody = (tpl: PageTemplate | null | undefined) => stripAllEmbedMarkers(tpl?.body_md ?? "").trimEnd();
  const [body, setBody] = createSignal(shownBody(initialSelectedTpl));
  const [customKey, setCustomKey] = createSignal("");
  const [customVal, setCustomVal] = createSignal("");

  const setPropField = (name: string, val: string | boolean) => {
    dirtyKeys.add(name);
    setPropMap((prev) => ({ ...prev, [name]: val }));
  };

  const fields = () => {
    const modelFields = boundModel
      ? (props.formsByModel[boundModel]?.fields ?? []).filter((f) => !isComputedField(f))
      : [];
    const seen = new Set(modelFields.map((f) => f.name));
    const localFields: FormField[] = [];
    for (const spec of props.collectionFields ?? []) {
      if (!spec.name || seen.has(spec.name)) continue;
      seen.add(spec.name);
      localFields.push(collectionFieldToFormField(spec));
    }
    return [...modelFields, ...localFields];
  };
  const extraOnly = () => {
    const mnames = new Set(fields().map((f) => f.name));
    const seen = new Set<string>();
    const out: string[] = [];
    const pushKey = (name: string) => {
      if (!isVisibleModalPropKey(name) || mnames.has(name) || seen.has(name)) return;
      seen.add(name);
      out.push(name);
    };
    for (const name of props.extraFields ?? []) pushKey(name);
    const tpl = activeTpl();
    if (tpl) {
      for (const name of Object.keys(tpl.props ?? {})) pushKey(name);
    }
    for (const name of Object.keys(viewInferredProps)) pushKey(name);
    return out;
  };

  function selectTemplate(tpl: PageTemplate | null, opts?: { keepFocus?: boolean }) {
    setActiveTplId(tpl ? tpl.id : null);
    setPropMap(buildPropsForTemplate(tpl, propMap()));
    if (!bodyDirty) {
      setBody(shownBody(tpl));
    }
    if (!opts?.keepFocus) queueMicrotask(() => titleEl?.focus());
  }

  // The picker's order: Blank first, then templates. Alt+0 Blank, Alt+1..9 templates, Alt+←/→ cycle.
  const pickerOptions = (): (PageTemplate | null)[] => [null, ...(props.itemTemplates ?? [])];

  function handleTemplateKey(e: KeyboardEvent): boolean {
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return false;
    if ((props.itemTemplates?.length ?? 0) === 0) return false;
    const opts = pickerOptions();
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const cur = opts.findIndex((t) => (t ? t.id : null) === activeTplId());
      const step = e.key === "ArrowRight" ? 1 : -1;
      const next = (Math.max(cur, 0) + step + opts.length) % opts.length;
      selectTemplate(opts[next], { keepFocus: true });
      return true;
    }
    const digit = /^Digit([0-9])$/.exec(e.code);
    if (digit) {
      const idx = Number(digit[1]);
      if (idx < opts.length) {
        selectTemplate(opts[idx], { keepFocus: true });
        return true;
      }
    }
    return false;
  }

  // Keys a template sets, shown in the summary line and marked on the fields
  const templateKeys = (): Set<string> => {
    const tpl = activeTpl();
    const out = new Set<string>();
    if (!tpl) return out;
    for (const [k, v] of Object.entries(tpl.props ?? {})) {
      if (!isVisibleModalPropKey(k) || v === undefined || v === null || String(v) === "") continue;
      out.add(k);
    }
    return out;
  };
  const isFromTemplate = (name: string): boolean => {
    if (!templateKeys().has(name)) return false;
    const tplVal = activeTpl()?.props?.[name];
    return String(propMap()[name] ?? "") === String(tplVal ?? "");
  };

  const templateSummary = (): string => {
    const tpl = activeTpl();
    if (!tpl) return "Starts empty, with only the collection's field defaults.";
    const parts: string[] = [];
    const keys = Array.from(templateKeys());
    if (keys.length > 0) parts.push(keys.join(", "));
    if ((tpl.body_md ?? "").trim()) parts.push("notes");
    const blocks = tpl.nodeId ? (props.templateBlockCounts?.[tpl.nodeId] ?? 0) : 0;
    if (blocks > 0) parts.push(`${blocks} block${blocks === 1 ? "" : "s"}`);
    if (parts.length === 0) return `"${tpl.name}" sets no fields.`;
    return `Fills ${parts.join(" · ")}`;
  };

  const isDirty = () =>
    title().trim().length > 0 ||
    bodyDirty ||
    dirtyKeys.size > 0 ||
    customKey().trim().length > 0 ||
    customVal().trim().length > 0;

  async function requestClose() {
    if (saving()) return;
    if (isDirty() && props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Discard draft?",
        message: "You have unsaved changes in this form. Discard them and close?",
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

  async function doSubmit(keepOpen: boolean) {
    if (saving()) return;
    if (!title().trim()) {
      titleEl?.focus();
      return;
    }
    setSaving(true);
    try {
      const out: Record<string, PropValue> = { ...(props.initialProps ?? {}) };
      const fieldMap = new Map(fields().map((f) => [f.name, f]));
      for (const [k, raw] of Object.entries(propMap())) {
        const f = fieldMap.get(k);
        if (f) {
          if (isComputedField(f)) continue;
          const v = coerceFieldValue(f, raw);
          if (v !== undefined) out[k] = v;
        } else if (typeof raw === "boolean") {
          out[k] = raw;
        } else if (String(raw).trim() !== "") {
          out[k] = raw;
        }
      }
      if (customKey().trim() && customVal().trim()) {
        out[customKey().trim()] = customVal().trim();
      }
      const selectedTpl = activeTpl();
      await props.onSubmit(
        {
          title: title().trim(),
          model: boundModel,
          props: out,
          // Unedited, the template's own text goes (its blocks' rows included); edited, core puts the rows the text lost at its end.
          body_md: !bodyDirty && selectedTpl ? (selectedTpl.body_md ?? "") : body(),
          template: selectedTpl,
          view: view(),
        },
        { keepOpen },
      );
      if (keepOpen) {
        dirtyKeys.clear();
        bodyDirty = false;
        setTitle("");
        setCustomKey("");
        setCustomVal("");
        setPropMap(buildPropsForTemplate(selectedTpl));
        setBody(shownBody(selectedTpl));
        setCreatedCount((c) => c + 1);
        queueMicrotask(() => titleEl?.focus());
      }
    } finally {
      setSaving(false);
    }
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    await doSubmit(false);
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
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          if (handleTemplateKey(e)) {
            e.preventDefault();
            e.stopPropagation();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            void requestClose();
          } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void doSubmit(e.shiftKey);
          }
        }}
      >
        <div class="modal-head">
          <div class="row">
            <h3 id={titleId}>New {boundModel || "Page"} in {props.parentLabel}</h3>
            <Show when={boundModel}>
              <span class="pill accent">model: {boundModel}</span>
            </Show>
            <Show when={createdCount() > 0}>
              <span class="subtle-tag">+{createdCount()} added</span>
            </Show>
          </div>
          <button type="button" class="icon-btn" aria-label="Close" onClick={() => void requestClose()}><IconX size={14} /></button>
        </div>
        <Show when={props.error}>{(e) => <div class="error-banner">{e()}</div>}</Show>

        <div class="create-modal-view" role="radiogroup" aria-label="View">
          <span class="create-modal-tpl-label">View</span>
          <For each={PICKABLE_VIEWS}>
            {(v) => (
              <button
                type="button"
                role="radio"
                aria-checked={view() === v ? "true" : "false"}
                class={view() === v ? "btn compact active" : "btn compact"}
                data-view={v}
                title={view() === v ? "Use the template's or collection's view" : `Make it a ${VIEW_LABELS[v].toLowerCase()}`}
                onClick={() => void setView(view() === v ? null : v)}
              >
                {viewIcon(v)} {VIEW_LABELS[v]}
              </button>
            )}
          </For>
        </div>

        <Show when={(props.itemTemplates?.length ?? 0) > 0}>
          <div class="create-modal-tpl">
            <div class="create-modal-tpl-head">
              <span class="create-modal-tpl-label">Template</span>
              <span class="create-modal-tpl-hint">
                Switch with <span class="kbd">Alt+0–9</span> or <span class="kbd">Alt+arrows</span>
              </span>
            </div>
            <TemplatePicker
              templates={props.itemTemplates ?? []}
              collectionBlockId={props.collectionBlockId}
              collectionTitle={props.collectionTitle}
              value={activeTplId() ?? ""}
              defaultId={localDefaultTplId() ?? undefined}
              blankLabel="Blank"
              onChange={(id) => selectTemplate(resolveTemplateById(id || null), { keepFocus: true })}
            />
            <div class="create-modal-tpl-summary">
              <span class="create-modal-tpl-fills">{templateSummary()}</span>
              <Show when={props.onSetDefaultTemplate && activeTpl()}>
                {(tpl) => {
                  const isDef = () => localDefaultTplId() === tpl().id;
                  return (
                    <button
                      type="button"
                      class="create-modal-tpl-default"
                      title={
                        isDef()
                          ? `Stop using "${tpl().name}" by default in ${props.parentLabel}`
                          : `Pre-select "${tpl().name}" every time you add to ${props.parentLabel}`
                      }
                      onClick={() => {
                        const nextId = isDef() ? null : tpl().id;
                        setLocalDefaultTplId(nextId);
                        props.onSetDefaultTemplate?.(nextId);
                      }}
                    >
                      {isDef() ? "★ Default here · unset" : "☆ Make default"}
                    </button>
                  );
                }}
              </Show>
            </div>
          </div>
        </Show>

        <div class="field">
          <input
            class="input"
            ref={(el) => {
              titleEl = el;
              focusInput(el);
            }}
            autofocus
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="Title... (Tab to prefill fields · ⌘Enter create · ⌘⇧Enter add another)"
          />
        </div>

        <Show when={fields().length > 0}>
          <div class="field-grid">
            <For each={fields()}>
              {(f) => (
                <div
                  class={isFromTemplate(f.name) ? "field from-template" : "field"}
                  title={cleanFieldDoc(f)}
                >
                  <label>
                    <span>{f.name}{f.required ? " *" : ""}</span>
                    <span>
                      {isFromTemplate(f.name)
                        ? "from template"
                        : relationTargetOf(f)
                          ? `⇄ ${relationTargetOf(f)}`
                          : f.format || f.dcf_type}
                    </span>
                  </label>
                  {renderDcfField(
                    f,
                    () => propMap()[f.name],
                    (v) => setPropField(f.name, v),
                    props.allNodes,
                  )}
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={extraOnly().length > 0}>
          <div class="muted">Collection fields</div>
          <div class="field-grid">
            <For each={extraOnly()}>
              {(name) => (
                <div class={isFromTemplate(name) ? "field from-template" : "field"}>
                  <label>
                    <span>{name}</span>
                    <span>{isFromTemplate(name) ? "from template" : "collection"}</span>
                  </label>
                  <input
                    class="input"
                    value={String(propMap()[name] ?? "")}
                    onInput={(e) => setPropField(name, e.currentTarget.value)}
                  />
                </div>
              )}
            </For>
          </div>
        </Show>

        <div class="row">
          <input
            class="input"
            style="flex: 1"
            placeholder="+ Ad-hoc field key"
            value={customKey()}
            onInput={(e) => setCustomKey(e.currentTarget.value)}
          />
          <input
            class="input"
            style="flex: 1"
            placeholder="value"
            value={customVal()}
            onInput={(e) => setCustomVal(e.currentTarget.value)}
          />
        </div>

        <textarea
          class="input"
          style={
            body().length > 0
              ? "min-height: 110px; font-family: ui-monospace, monospace"
              : "min-height: 62px; font-family: ui-monospace, monospace"
          }
          value={body()}
          onInput={(e) => {
            bodyDirty = true;
            setBody(e.currentTarget.value);
          }}
          placeholder="Optional Markdown notes..."
        />

        <div class="row modal-footer mobile-sticky-footer" style="justify-content: flex-end; gap: 8px">
          <button type="button" class="btn" disabled={saving()} onClick={() => void requestClose()}>Cancel</button>
          <button
            type="button"
            class="btn"
            disabled={saving()}
            title="Create and keep adding (⌘⇧Enter)"
            onClick={() => void doSubmit(true)}
          >
            {saving() ? "Creating…" : "Create & add another"}
          </button>
          <button type="submit" class="btn primary" disabled={saving()} title="Create (⌘Enter)">
            {saving() ? "Creating…" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* --- Add Grid Block Modal (triggered from Radial + Menu) --- */

