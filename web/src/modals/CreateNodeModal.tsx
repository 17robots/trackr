import { createSignal, For, Show } from "solid-js";
import {
  cleanFieldDoc,
  collectionFieldToFormField,
  isComputedField,
  relationTargetOf,
  type CollectionFieldSpec,
  type CollectionItemTemplate,
  type FormField,
  type ModelForm,
  type PropValue,
  type TrackrNode,
} from "../api";
import { coerceFieldValue, focusInput, renderDcfField } from "./dcfFields";
import { todayIso } from "../dates";
import { templateView, type PageView, viewIcon, VIEW_LABELS } from "../pageView";

const HIDDEN_MODAL_PROP_KEYS = new Set([
  "icon",
  "full_width",
  "page_view",
  "source_format",
]);

const PICKABLE_VIEWS: PageView[] = ["text", "layout", "canvas", "collection"];

function isVisibleModalPropKey(k: string): boolean {
  return Boolean(k) && !k.startsWith("_") && !HIDDEN_MODAL_PROP_KEYS.has(k);
}

export function CreateNodeModal(props: {
  defaultKind: "doc" | "item";
  collectionModel?: string;
  collectionFields?: CollectionFieldSpec[];
  extraFields?: string[];
  initialProps?: Record<string, PropValue>;
  itemTemplates?: CollectionItemTemplate[];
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
  onClose: () => void;
  onSubmit: (
    data: {
      title: string;
      kind: "doc" | "item";
      model: string;
      props: Record<string, PropValue>;
      body_md: string;
      template?: CollectionItemTemplate | null;
      /** The view the user picked here; null keeps the template's or collection's. */
      view?: PageView | null;
    },
    opts?: { keepOpen?: boolean },
  ) => Promise<void>;
}) {
  const boundModel = props.collectionModel ?? "";
  let titleEl: HTMLInputElement | undefined;
  const [title, setTitle] = createSignal("");
  const [kind] = createSignal<"doc" | "item">(props.defaultKind);
  const [view, setView] = createSignal<PageView | null>(props.initialView ?? null);
  const [createdCount, setCreatedCount] = createSignal(0);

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

  const resolveTemplateById = (id: string | null): CollectionItemTemplate | null =>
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
    tpl: CollectionItemTemplate | null,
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
  const [body, setBody] = createSignal(initialSelectedTpl?.body_md ?? "");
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

  const templateIsLayout = (tpl: CollectionItemTemplate): boolean => {
    if (templateView(tpl.props, tpl.view) === "layout") return true;
    if (tpl.nodeId && (props.templateBlockCounts?.[tpl.nodeId] ?? 0) > 0) return true;
    return false;
  };

  function selectTemplate(tpl: CollectionItemTemplate | null, opts?: { keepFocus?: boolean }) {
    setActiveTplId(tpl ? tpl.id : null);
    setPropMap(buildPropsForTemplate(tpl, propMap()));
    if (!bodyDirty) {
      setBody(tpl?.body_md ?? "");
    }
    if (!opts?.keepFocus) queueMicrotask(() => titleEl?.focus());
  }

  // Picker order: Blank first, then templates. Alt+0 Blank, Alt+1..9 templates, Alt+←/→ cycle.
  const pickerOptions = (): (CollectionItemTemplate | null)[] => [null, ...(props.itemTemplates ?? [])];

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
    if (blocks > 0) parts.push(`${blocks} layout block${blocks === 1 ? "" : "s"}`);
    if (parts.length === 0) return `"${tpl.name}" sets no fields.`;
    return `Fills ${parts.join(" · ")}`;
  };

  async function doSubmit(keepOpen: boolean) {
    if (!title().trim()) {
      titleEl?.focus();
      return;
    }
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
        kind: kind(),
        model: boundModel,
        props: out,
        body_md: body(),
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
      setBody(selectedTpl?.body_md ?? "");
      setCreatedCount((c) => c + 1);
      queueMicrotask(() => titleEl?.focus());
    }
  }

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    await doSubmit(false);
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form
        class="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          if (handleTemplateKey(e)) {
            e.preventDefault();
            e.stopPropagation();
          } else if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void doSubmit(e.shiftKey);
          }
        }}
      >
        <div class="modal-head">
          <div class="row">
            <h3>New {boundModel || "Page"} in {props.parentLabel}</h3>
            <Show when={boundModel}>
              <span class="pill accent">model: {boundModel}</span>
            </Show>
            <Show when={createdCount() > 0}>
              <span class="subtle-tag">+{createdCount()} added</span>
            </Show>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose}>×</button>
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
            <div class="create-modal-tpl-bar" role="radiogroup" aria-label="Template">
              <For each={pickerOptions()}>
                {(tpl, idx) => {
                  const id = tpl ? tpl.id : null;
                  const selected = () => activeTplId() === id;
                  const isDef = () => tpl !== null && localDefaultTplId() === tpl.id;
                  const blockCnt = () =>
                    tpl?.nodeId ? (props.templateBlockCounts?.[tpl.nodeId] ?? 0) : 0;
                  const icon = () =>
                    tpl === null ? "∅" : tpl.icon || (templateIsLayout(tpl) ? "▣" : "⊞");
                  return (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected() ? "true" : "false"}
                      class={selected() ? "tpl-choice active" : "tpl-choice"}
                      title={
                        tpl === null
                          ? "Start blank (Alt+0)"
                          : idx() <= 9
                            ? `Use "${tpl.name}" (Alt+${idx()})`
                            : `Use "${tpl.name}"`
                      }
                      onClick={() => selectTemplate(tpl)}
                    >
                      <Show when={idx() <= 9}>
                        <span class="tpl-choice-key">{idx()}</span>
                      </Show>
                      <span class="tpl-choice-icon">{icon()}</span>
                      <span class="tpl-choice-name">{tpl === null ? "Blank" : tpl.name}</span>
                      <Show when={isDef()}>
                        <span class="tpl-choice-badge">default</span>
                      </Show>
                      <Show when={blockCnt() > 0}>
                        <span class="tpl-choice-meta">
                          {blockCnt()} block{blockCnt() === 1 ? "" : "s"}
                        </span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>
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
            kind() === "doc" || body().length > 0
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

        <div class="row" style="justify-content: flex-end; gap: 8px">
          <button type="button" class="btn" onClick={props.onClose}>Cancel</button>
          <button
            type="button"
            class="btn"
            title="Create and keep adding (⌘⇧Enter)"
            onClick={() => void doSubmit(true)}
          >
            Create &amp; add another
          </button>
          <button type="submit" class="btn primary" title="Create (⌘Enter)">
            Create
          </button>
        </div>
      </form>
    </div>
  );
}

/* --- Add Grid Block Modal (triggered from Radial + Menu) --- */

