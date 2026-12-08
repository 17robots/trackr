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

export function CreateNodeModal(props: {
  defaultKind: "doc" | "item";
  collectionModel?: string;
  collectionFields?: CollectionFieldSpec[];
  extraFields?: string[];
  initialProps?: Record<string, PropValue>;
  itemTemplates?: CollectionItemTemplate[];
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
    },
    opts?: { keepOpen?: boolean },
  ) => Promise<void>;
}) {
  const boundModel = props.collectionModel ?? "";
  let titleEl: HTMLInputElement | undefined;
  const [title, setTitle] = createSignal("");
  const [kind] = createSignal<"doc" | "item">(props.defaultKind);
  const [body, setBody] = createSignal("");
  const [activeTplId, setActiveTplId] = createSignal<string | null>(null);
  const [createdCount, setCreatedCount] = createSignal(0);
  const initialProps: Record<string, string | boolean> = {};
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const applyFieldDefault = (f: FormField) => {
    if (f.widget === "checkbox") {
      initialProps[f.name] = f.default === "true";
    } else if (f.default) {
      initialProps[f.name] =
        f.widget === "date" && f.default.trim().toLowerCase() === "today"
          ? todayIso
          : f.default;
    }
  };
  if (boundModel && props.formsByModel[boundModel]) {
    for (const f of props.formsByModel[boundModel].fields) {
      applyFieldDefault(f);
    }
  }
  for (const spec of props.collectionFields ?? []) {
    if (!spec.name || initialProps[spec.name] !== undefined) continue;
    applyFieldDefault(collectionFieldToFormField(spec));
  }
  for (const [k, v] of Object.entries(props.initialProps ?? {})) {
    if (k.startsWith("_") || v === undefined || v === null) continue;
    initialProps[k] = typeof v === "boolean" ? v : String(v);
  }
  const [propMap, setPropMap] = createSignal<Record<string, string | boolean>>(initialProps);
  const [customKey, setCustomKey] = createSignal("");
  const [customVal, setCustomVal] = createSignal("");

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
    return (props.extraFields ?? []).filter((name) => name && !mnames.has(name));
  };

  function applyTemplate(tpl: CollectionItemTemplate) {
    setActiveTplId(tpl.id);
    const nextMap: Record<string, string | boolean> = { ...propMap() };
    for (const [k, v] of Object.entries(tpl.props ?? {})) {
      if (k.startsWith("_") || v === undefined || v === null) continue;
      nextMap[k] = typeof v === "boolean" ? v : String(v);
    }
    setPropMap(nextMap);
    if (tpl.body_md) setBody(tpl.body_md);
    queueMicrotask(() => titleEl?.focus());
  }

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
      } else if (String(raw).trim() !== "") {
        out[k] = raw;
      }
    }
    if (customKey().trim() && customVal().trim()) {
      out[customKey().trim()] = customVal().trim();
    }
    await props.onSubmit(
      {
        title: title().trim(),
        kind: kind(),
        model: boundModel,
        props: out,
        body_md: body(),
      },
      { keepOpen },
    );
    if (keepOpen) {
      setTitle("");
      setCustomKey("");
      setCustomVal("");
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
          if (e.key === "Escape") {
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
            <h3>New {boundModel || "Item"} in {props.parentLabel}</h3>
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

        <Show when={(props.itemTemplates?.length ?? 0) > 0}>
          <div class="row" style="gap: 6px; flex-wrap: wrap">
            <span class="muted" style="font-size: 11.5px">Prefill template:</span>
            <For each={props.itemTemplates ?? []}>
              {(tpl) => (
                <button
                  type="button"
                  class={activeTplId() === tpl.id ? "ghost-tool active" : "ghost-tool"}
                  onClick={() => applyTemplate(tpl)}
                >
                  {tpl.icon || "⊞"} {tpl.name}
                </button>
              )}
            </For>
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
                <div class="field" title={cleanFieldDoc(f)}>
                  <label>
                    <span>{f.name}{f.required ? " *" : ""}</span>
                    <span>{relationTargetOf(f) ? `⇄ ${relationTargetOf(f)}` : f.format || f.dcf_type}</span>
                  </label>
                  {renderDcfField(
                    f,
                    () => propMap()[f.name],
                    (v) => setPropMap({ ...propMap(), [f.name]: v }),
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
                <div class="field">
                  <label><span>{name}</span><span>collection</span></label>
                  <input
                    class="input"
                    value={String(propMap()[name] ?? "")}
                    onInput={(e) => setPropMap({ ...propMap(), [name]: e.currentTarget.value })}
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
          onInput={(e) => setBody(e.currentTarget.value)}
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

