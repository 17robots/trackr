import "../styles/05-dashboard-blocks.css";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { ModelForm, PageBlock, PropValue, TrackrNode } from "../api";
import { canEdit } from "../app/access";
import type { Automation } from "../automations/model";
import { IconSettings } from "../Icons";
import {
  buildInitialFormDraft,
  resolveAutomationFormFields,
  resolveCollectionFormFields,
  serializeCollectionFormProps,
} from "./formBlockHelpers";

export interface FormBlockProps {
  block: PageBlock;
  cfg: Record<string, string>;
  hostNode: TrackrNode;
  allBlocks: PageBlock[];
  formsByModel: Record<string, ModelForm>;
  automations?: Automation[];
  onQuickCreate: (opts: {
    title: string;
    parentId?: number;
    model?: string;
    models?: string[];
    body_md?: string;
    props?: Record<string, PropValue>;
  }) => Promise<void>;
  onRunAutomationWithInputs?: (auto: Automation, inputs: Record<string, string>) => Promise<void> | void;
  onEditBlock: (block: PageBlock) => void;
  onOpenMenu: (block: PageBlock, el: HTMLElement) => void;
  onContextMenu: (block: PageBlock, e: MouseEvent) => void;
}

export function FormBlock(props: FormBlockProps) {
  const targetKind = () => (props.cfg.target_kind === "automation" ? "automation" : "collection");
  const title = () => (props.cfg.title || "Form").trim();
  const submitLabel = () =>
    (props.cfg.submit_label || (targetKind() === "automation" ? "Run" : "Add")).trim();
  const includeBody = () => props.cfg.include_body === "true";

  const targetCollection = createMemo(() => {
    const id = Number(props.cfg.collection_block_id || 0);
    if (!id) return undefined;
    return props.allBlocks.find((b) => b.id === id && b.kind === "collection");
  });

  const targetAutomation = createMemo(() => {
    const id = Number(props.cfg.automation_id || 0);
    if (!id) return undefined;
    return (props.automations ?? []).find((a) => a.id === id);
  });

  const collectionSpec = createMemo(() =>
    resolveCollectionFormFields(
      targetCollection(),
      props.formsByModel,
      props.cfg.include_fields || "",
    ),
  );

  const fields = createMemo(() =>
    targetKind() === "automation"
      ? resolveAutomationFormFields(targetAutomation())
      : collectionSpec().fields,
  );

  const [itemTitle, setItemTitle] = createSignal("");
  const [itemBody, setItemBody] = createSignal("");
  const [draft, setDraft] = createSignal<Record<string, string | boolean>>({});
  const [submitting, setSubmitting] = createSignal(false);
  const [statusMsg, setStatusMsg] = createSignal("");
  const [errorMsg, setErrorMsg] = createSignal("");

  createEffect(
    () => fields(),
    (list) => {
      const initial = buildInitialFormDraft(list, props.hostNode.title || "");
      setDraft((prev) => {
        const next: Record<string, string | boolean> = {};
        for (const f of list) {
          next[f.key] = prev[f.key] !== undefined ? prev[f.key] : initial[f.key];
        }
        return next;
      });
    },
  );

  const isConfigured = () =>
    targetKind() === "automation" ? Boolean(targetAutomation()) : Boolean(targetCollection());

  function setFieldValue(key: string, val: string | boolean) {
    setDraft((prev) => ({ ...prev, [key]: val }));
    if (errorMsg()) setErrorMsg("");
  }

  async function handleSubmit(ev: SubmitEvent) {
    ev.preventDefault();
    if (!canEdit() || submitting()) return;
    setErrorMsg("");
    setStatusMsg("");

    if (targetKind() === "automation") {
      const auto = targetAutomation();
      if (!auto) return;
      const inputs: Record<string, string> = {};
      for (const f of fields()) {
        const val = String(draft()[f.key] ?? "").trim();
        if (f.required && !val) {
          setErrorMsg(`${f.label} is required.`);
          return;
        }
        inputs[f.key] = val;
      }
      setSubmitting(true);
      try {
        await props.onRunAutomationWithInputs?.(auto, inputs);
        setStatusMsg(`Ran “${auto.name}”`);
        if (props.cfg.reset_after !== "false") {
          setDraft(buildInitialFormDraft(fields(), props.hostNode.title || ""));
        }
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const col = targetCollection();
    if (!col) return;
    const cleanTitle = itemTitle().trim();
    if (!cleanTitle) {
      setErrorMsg("Enter a title.");
      return;
    }
    const spec = collectionSpec();
    for (const f of spec.fields) {
      if (f.required && !String(draft()[f.key] ?? "").trim()) {
        setErrorMsg(`${f.label} is required.`);
        return;
      }
    }
    const propMap = serializeCollectionFormProps(spec.fields, draft(), spec.collectionTag);
    setSubmitting(true);
    try {
      await props.onQuickCreate({
        title: cleanTitle,
        parentId: spec.containerId || props.hostNode.id,
        model: spec.models[0],
        models: spec.models,
        body_md: includeBody() ? itemBody() : "",
        props: propMap,
      });
      setStatusMsg(`Added “${cleanTitle}”`);
      if (props.cfg.reset_after !== "false") {
        setItemTitle("");
        setItemBody("");
        setDraft(buildInitialFormDraft(spec.fields, props.hostNode.title || ""));
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      class="dash-form-card"
      onContextMenu={(e) => props.onContextMenu(props.block, e)}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div class="dash-query-head">
        <div class="dash-query-head-left">
          <span class="dash-query-glyph">▤</span>
          <span class="dash-query-heading">{title()}</span>
          <Show when={props.cfg.subtitle}>
            <span class="muted" style="font-size: 11.5px">{props.cfg.subtitle}</span>
          </Show>
        </div>
        <div class="dash-card-actions">
          <button
            type="button"
            class="icon-btn"
            title="Configure form block"
            onClick={(e) => {
              e.stopPropagation();
              props.onEditBlock(props.block);
            }}
          >
            <IconSettings size={14} />
          </button>
          <button
            type="button"
            class="icon-btn block-dots-btn"
            title="Block options"
            onClick={(e) => {
              e.stopPropagation();
              props.onOpenMenu(props.block, e.currentTarget);
            }}
          >
            ⋯
          </button>
        </div>
      </div>

      <Show
        when={isConfigured()}
        fallback={
          <div class="dash-form-empty">
            <span class="muted">Choose a Collection or Automation to bind this form to.</span>
            <button
              type="button"
              class="btn compact"
              onClick={() => props.onEditBlock(props.block)}
            >
              Configure form
            </button>
          </div>
        }
      >
        <form class="dash-form-body" onSubmit={(e) => void handleSubmit(e)}>
          <Show when={targetKind() === "collection"}>
            <label class="dash-form-field dash-form-field-wide">
              <span>Title *</span>
              <input
                type="text"
                class="input compact"
                value={itemTitle()}
                placeholder="New item title…"
                disabled={!canEdit()}
                onInput={(e) => {
                  setItemTitle(e.currentTarget.value);
                  if (errorMsg()) setErrorMsg("");
                }}
              />
            </label>
          </Show>

          <div class="dash-form-grid">
            <For each={fields()}>
              {(f) => (
                <label class={`dash-form-field${f.widget === "textarea" ? " dash-form-field-wide" : ""}`}>
                  <span>
                    {f.label}
                    {f.required ? " *" : ""}
                  </span>
                  <Show
                    when={f.widget === "checkbox"}
                    fallback={
                      <Show
                        when={f.widget === "select" && (f.choices?.length ?? 0) > 0}
                        fallback={
                          <Show
                            when={f.widget === "textarea"}
                            fallback={
                              <input
                                type={
                                  f.widget === "number"
                                    ? "number"
                                    : f.widget === "date"
                                      ? "date"
                                      : "text"
                                }
                                step={f.widget === "number" ? "any" : undefined}
                                class="input compact"
                                value={String(draft()[f.key] ?? "")}
                                placeholder={f.widget === "tags" ? "tag1, tag2" : ""}
                                disabled={!canEdit()}
                                onInput={(e) => setFieldValue(f.key, e.currentTarget.value)}
                              />
                            }
                          >
                            <textarea
                              class="input compact"
                              rows={2}
                              value={String(draft()[f.key] ?? "")}
                              disabled={!canEdit()}
                              onInput={(e) => setFieldValue(f.key, e.currentTarget.value)}
                            />
                          </Show>
                        }
                      >
                        <select
                          class="input compact"
                          value={String(draft()[f.key] ?? "")}
                          disabled={!canEdit()}
                          onChange={(e) => setFieldValue(f.key, e.currentTarget.value)}
                        >
                          <option value="">—</option>
                          <For each={f.choices ?? []}>
                            {(ch) => <option value={ch}>{ch}</option>}
                          </For>
                        </select>
                      </Show>
                    }
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(draft()[f.key])}
                      disabled={!canEdit()}
                      onChange={(e) => setFieldValue(f.key, e.currentTarget.checked)}
                    />
                  </Show>
                </label>
              )}
            </For>
          </div>

          <Show when={targetKind() === "collection" && includeBody()}>
            <label class="dash-form-field dash-form-field-wide">
              <span>Notes</span>
              <textarea
                class="input compact"
                rows={2}
                value={itemBody()}
                placeholder="Optional Markdown notes…"
                disabled={!canEdit()}
                onInput={(e) => setItemBody(e.currentTarget.value)}
              />
            </label>
          </Show>

          <div class="dash-form-foot">
            <Show when={errorMsg()}>
              <span class="dash-form-error">{errorMsg()}</span>
            </Show>
            <Show when={!errorMsg() && statusMsg()}>
              <span class="dash-form-ok">✓ {statusMsg()}</span>
            </Show>
            <button
              type="submit"
              class="btn primary compact"
              style="margin-left: auto"
              disabled={!canEdit() || submitting()}
            >
              {submitting() ? "Saving…" : submitLabel()}
            </button>
          </div>
        </form>
      </Show>
    </div>
  );
}
