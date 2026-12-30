import "../styles/07-modals-lazy.css";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  formatModelDisplayName,
  formatTemplateDisplayName,
  type ModelForm,
  type PageBlock,
  type PageTemplate,
  type PropValue,
  type TrackrNode,
} from "../api";
import { stripAllEmbedMarkers } from "../docEmbeds";
import {
  applyTemplatePromptsToProps,
  applyTemplatePromptValues,
  buildTemplatePropPatch,
  extractTemplatePrompts,
  formatTemplatePropValue,
  planTemplateFieldMerge,
} from "../editor/templateInsert";
import { IconX } from "../Icons";
import { fuzzyMatch } from "../paletteHelpers";
import { backdropCloser, scrollActiveItemIntoView, useDialogA11y } from "./backdropCloser";

export interface InsertTemplateModalState {
  targetNode: TrackrNode;
  fromPeek: boolean;
  initialTemplateId?: string;
}

export interface InsertTemplateModalProps {
  state: InsertTemplateModalState;
  templates: PageTemplate[];
  schemaFieldNames: ReadonlySet<string>;
  formsByModel?: Record<string, ModelForm>;
  allBlocks: PageBlock[];
  onClose: () => void;
  onConfirm: (opts: {
    template: PageTemplate;
    propPatch: Record<string, PropValue>;
    attachModels?: string[];
    targetNode: TrackrNode;
    fromPeek: boolean;
    promptValues?: Record<string, string>;
  }) => Promise<void> | void;
}

export function InsertTemplateModal(props: InsertTemplateModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  let searchInputEl: HTMLInputElement | undefined;
  let firstPromptEl: HTMLInputElement | HTMLSelectElement | undefined;
  let listEl: HTMLDivElement | undefined;

  const [query, setQuery] = createSignal("");
  const [selectedId, setSelectedId] = createSignal<string>(
    props.state.initialTemplateId ?? props.templates[0]?.id ?? "",
  );
  const [mergeMatching, setMergeMatching] = createSignal(true);
  const [attachModels, setAttachModels] = createSignal(true);
  // Default ad-hoc merge: explicit opt-in on model/collection-backed pages,
  // checked by default on plain standalone pages where ad-hoc props are the only props.
  const [mergeAdHoc, setMergeAdHoc] = createSignal(props.schemaFieldNames.size === 0);
  const [promptAnswers, setPromptAnswers] = createSignal<Record<string, string>>({});
  const [busy, setBusy] = createSignal(false);

  useDialogA11y(() => dialogRef, {
    initialFocus: () =>
      props.state.initialTemplateId && firstPromptEl ? firstPromptEl : searchInputEl,
    onEscape: () => {
      if (!busy()) props.onClose();
    },
  });

  const filtered = createMemo(() => {
    const q = query().trim();
    if (!q) return props.templates;
    const scored: { tpl: PageTemplate; score: number }[] = [];
    for (const tpl of props.templates) {
      const display = formatTemplateDisplayName(tpl);
      const m = fuzzyMatch(q, display);
      const desc = tpl.builtin?.description?.toLowerCase() ?? "";
      if (m) {
        scored.push({ tpl, score: m.score });
      } else if (desc.includes(q.toLowerCase())) {
        scored.push({ tpl, score: 10 });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.tpl);
  });

  const selectedTemplate = createMemo<PageTemplate | null>(() => {
    const list = filtered();
    if (list.length === 0) return null;
    return list.find((t) => t.id === selectedId()) ?? list[0];
  });

  createEffect(
    () => filtered(),
    (list) => {
      if (list.length > 0 && !list.some((t) => t.id === selectedId())) {
        setSelectedId(list[0].id);
      }
    },
  );

  const newTemplateModels = createMemo(() => {
    const tpl = selectedTemplate();
    if (!tpl?.models || tpl.models.length === 0) return [] as string[];
    const existing = new Set(props.state.targetNode.models);
    return tpl.models.filter((m) => !existing.has(m));
  });

  const effectiveSchemaFieldNames = createMemo(() => {
    const extra = attachModels() ? newTemplateModels() : [];
    if (extra.length === 0 || !props.formsByModel) return props.schemaFieldNames;
    const merged = new Set(props.schemaFieldNames);
    for (const mName of extra) {
      for (const f of props.formsByModel[mName]?.fields ?? []) {
        merged.add(f.name);
      }
    }
    return merged;
  });

  const fieldCountFor = (tpl: PageTemplate): number => {
    const plan = planTemplateFieldMerge(tpl, props.state.targetNode, effectiveSchemaFieldNames());
    return plan.matchingBlank.length + plan.adHocNew.length;
  };

  const selectedPlan = createMemo(() => {
    const tpl = selectedTemplate();
    if (!tpl) return null;
    return planTemplateFieldMerge(tpl, props.state.targetNode, effectiveSchemaFieldNames());
  });

  const selectedBlockCount = createMemo(() => {
    const tpl = selectedTemplate();
    if (!tpl) return 0;
    if (tpl.nodeId) {
      return props.allBlocks.filter((b) => b.container_id === tpl.nodeId).length;
    }
    return tpl.builtin?.blocks?.length ?? 0;
  });

  const selectedPrompts = createMemo(() => {
    const tpl = selectedTemplate();
    return tpl ? extractTemplatePrompts(tpl) : [];
  });

  createEffect(
    () => selectedTemplate()?.id,
    () => {
      const next: Record<string, string> = {};
      for (const p of selectedPrompts()) next[p.key] = p.defaultValue;
      setPromptAnswers(next);
    },
  );

  const selectedPreviewText = createMemo(() => {
    const tpl = selectedTemplate();
    if (!tpl) return "";
    const raw = stripAllEmbedMarkers(tpl.body_md || "").trim();
    const clean =
      selectedPrompts().length > 0 || raw.includes("{{")
        ? applyTemplatePromptValues(raw, promptAnswers(), { title: props.state.targetNode.title })
        : raw;
    if (clean) return clean.length > 420 ? `${clean.slice(0, 420)}…` : clean;
    if (tpl.builtin?.description) return tpl.builtin.description;
    return "";
  });

  const plannedPatchCount = createMemo(() => {
    const plan = selectedPlan();
    if (!plan) return 0;
    return Object.keys(
      buildTemplatePropPatch(plan, {
        mergeMatching: mergeMatching(),
        mergeAdHoc: mergeAdHoc(),
      }),
    ).length;
  });

  async function handleSubmit(e?: Event) {
    e?.preventDefault();
    const tpl = selectedTemplate();
    const plan = selectedPlan();
    if (!tpl || !plan || busy()) return;
    setBusy(true);
    try {
      const rawPatch = buildTemplatePropPatch(plan, {
        mergeMatching: mergeMatching(),
        mergeAdHoc: mergeAdHoc(),
      });
      const answers = promptAnswers();
      const hasPrompts = selectedPrompts().length > 0 || (tpl.body_md || "").includes("{{");
      const propPatch = hasPrompts
        ? applyTemplatePromptsToProps(rawPatch, answers, { title: props.state.targetNode.title })
        : rawPatch;
      const modelsToAttach = attachModels() ? newTemplateModels() : [];
      await props.onConfirm({
        template: tpl,
        propPatch,
        ...(modelsToAttach.length > 0 ? { attachModels: modelsToAttach } : {}),
        targetNode: props.state.targetNode,
        fromPeek: props.state.fromPeek,
        promptValues: hasPrompts ? answers : undefined,
      });
      props.onClose();
    } finally {
      setBusy(false);
    }
  }

  function stepSelection(delta: 1 | -1) {
    const list = filtered();
    if (list.length === 0) return;
    const idx = Math.max(0, list.findIndex((t) => t.id === selectedTemplate()?.id));
    const next = (idx + delta + list.length) % list.length;
    setSelectedId(list[next].id);
    queueMicrotask(() => scrollActiveItemIntoView(listEl, ".composer-item.active"));
  }

  const badgeLabel = (tpl: PageTemplate) =>
    tpl.groupPath ? tpl.groupPath : "Template";

  return (
    <div
      class="modal-backdrop"
      {...backdropCloser(() => {
        if (!busy()) props.onClose();
      })}
    >
      <div
        ref={dialogRef}
        class="modal composer-modal insert-template-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Insert template"
      >
        <div class="modal-head">
          <h3>Insert template</h3>
          <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
            <IconX size={14} />
          </button>
        </div>

        <form class="composer-form" onSubmit={handleSubmit}>
          <div class="composer-hint">
            Insert into <strong>{props.state.targetNode.title || "Untitled"}</strong> at the cursor
            without overwriting existing content or fields.
          </div>

          <input
            ref={searchInputEl}
            class="input"
            type="text"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                stepSelection(1);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                stepSelection(-1);
              } else if (e.key === "Escape") {
                e.preventDefault();
                props.onClose();
              }
            }}
            placeholder="Search templates…"
          />

          <div ref={listEl} class="composer-list" role="listbox" aria-label="Available templates">
            <For each={filtered()}>
              {(tpl) => {
                const count = fieldCountFor(tpl);
                const isSel = () => selectedTemplate()?.id === tpl.id;
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSel() ? "true" : "false"}
                    class={isSel() ? "composer-item active" : "composer-item"}
                    onClick={() => setSelectedId(tpl.id)}
                    onDblClick={() => void handleSubmit()}
                  >
                    <span class="composer-item-icon">{tpl.icon || "⊞"}</span>
                    <span class="composer-item-title">{tpl.name}</span>
                    <Show when={count > 0}>
                      <span class="tpl-count-pill">
                        {count} {count === 1 ? "field" : "fields"}
                      </span>
                    </Show>
                    <span class="subtle-tag">{badgeLabel(tpl)}</span>
                  </button>
                );
              }}
            </For>
            <Show when={filtered().length === 0}>
              <div class="empty-msg">No matching templates.</div>
            </Show>
          </div>

          <Show when={selectedTemplate()}>
            {(tpl) => {
              const plan = () => selectedPlan()!;
              const blocks = () => selectedBlockCount();
              return (
                <>
                  <Show when={selectedPrompts().length > 0}>
                    <div class="tpl-prompts-box">
                      <div class="composer-preview-head" style="margin-bottom: 6px">
                        <span>Template inputs</span>
                      </div>
                      <div class="tpl-prompts-grid">
                        <For each={selectedPrompts()}>
                          {(p, idx) => (
                            <label class="dash-form-field">
                              <span>{p.label}</span>
                              <Show
                                when={p.kind === "choose" && (p.choices?.length ?? 0) > 0}
                                fallback={
                                  <input
                                    ref={(el) => {
                                      if (idx() === 0) firstPromptEl = el;
                                    }}
                                    type={p.kind === "date" ? "date" : "text"}
                                    class="input compact"
                                    value={promptAnswers()[p.key] ?? ""}
                                    placeholder={p.defaultValue || p.label}
                                    onInput={(e) =>
                                      setPromptAnswers((prev) => ({
                                        ...prev,
                                        [p.key]: e.currentTarget.value,
                                      }))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && idx() === selectedPrompts().length - 1) {
                                        e.preventDefault();
                                        void handleSubmit();
                                      }
                                    }}
                                  />
                                }
                              >
                                <select
                                  ref={(el) => {
                                    if (idx() === 0) firstPromptEl = el;
                                  }}
                                  class="input compact"
                                  value={promptAnswers()[p.key] ?? ""}
                                  onChange={(e) =>
                                    setPromptAnswers((prev) => ({
                                      ...prev,
                                      [p.key]: e.currentTarget.value,
                                    }))
                                  }
                                >
                                  <For each={p.choices ?? []}>
                                    {(ch) => <option value={ch}>{ch}</option>}
                                  </For>
                                </select>
                              </Show>
                            </label>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <Show when={selectedPreviewText() || blocks() > 0}>
                    <div class="composer-preview">
                      <div class="composer-preview-head">
                        <span>{tpl().name}</span>
                        <Show when={blocks() > 0}>
                          <span class="subtle-tag">
                            +{blocks()} {blocks() === 1 ? "block" : "blocks"}
                          </span>
                        </Show>
                      </div>
                      <Show when={selectedPreviewText()}>
                        <pre class="composer-preview-body">{selectedPreviewText()}</pre>
                      </Show>
                    </div>
                  </Show>

                  <Show
                    when={
                      newTemplateModels().length > 0 ||
                      plan().matchingBlank.length > 0 ||
                      plan().adHocNew.length > 0 ||
                      plan().skippedExisting.length > 0
                    }
                  >
                    <div class="composer-options tpl-merge-options">
                      <Show when={newTemplateModels().length > 0}>
                        <label class="composer-check">
                          <input
                            type="checkbox"
                            checked={attachModels()}
                            onChange={(e) => setAttachModels(e.currentTarget.checked)}
                          />
                          <span>
                            Attach template{" "}
                            {newTemplateModels().length === 1 ? "model" : "models"} (
                            {newTemplateModels().map((m) => `❖ ${formatModelDisplayName(m)}`).join(", ")})
                          </span>
                        </label>
                      </Show>
                      <Show when={plan().matchingBlank.length > 0}>
                        <label class="composer-check">
                          <input
                            type="checkbox"
                            checked={mergeMatching()}
                            onChange={(e) => setMergeMatching(e.currentTarget.checked)}
                          />
                          <span>
                            Fill {plan().matchingBlank.length} matching{" "}
                            {plan().matchingBlank.length === 1 ? "field" : "fields"}
                          </span>
                        </label>
                        <div class="tpl-field-chips">
                          <For each={plan().matchingBlank}>
                            {(f) => (
                              <span class="tpl-field-chip tpl-field-chip-schema">
                                <strong>{f.key}:</strong> {formatTemplatePropValue(f.value)}
                              </span>
                            )}
                          </For>
                        </div>
                      </Show>

                      <Show when={plan().adHocNew.length > 0}>
                        <label class="composer-check">
                          <input
                            type="checkbox"
                            checked={mergeAdHoc()}
                            onChange={(e) => setMergeAdHoc(e.currentTarget.checked)}
                          />
                          <span>
                            {plan().hasSchema
                              ? `Merge ${plan().adHocNew.length} extra ${plan().adHocNew.length === 1 ? "field" : "fields"} as ad-hoc properties`
                              : `Merge ${plan().adHocNew.length} ${plan().adHocNew.length === 1 ? "field" : "fields"} into page properties`}
                          </span>
                        </label>
                        <div class="tpl-field-chips">
                          <For each={plan().adHocNew}>
                            {(f) => (
                              <span class="tpl-field-chip">
                                <strong>{f.key}:</strong> {formatTemplatePropValue(f.value)}
                              </span>
                            )}
                          </For>
                        </div>
                        <Show when={plan().hasSchema}>
                          <div class="tpl-insert-hint">
                            Added only to this page; won't modify the model or collection schema.
                          </div>
                        </Show>
                      </Show>

                      <Show when={plan().skippedExisting.length > 0}>
                        <div class="tpl-insert-hint">
                          Keeping {plan().skippedExisting.length} already-set{" "}
                          {plan().skippedExisting.length === 1 ? "field" : "fields"} unchanged (
                          {plan()
                            .skippedExisting.map((f) => f.key)
                            .join(", ")}
                          ).
                        </div>
                      </Show>
                    </div>
                  </Show>
                </>
              );
            }}
          </Show>

          <div class="modal-footer">
            <button type="button" class="btn" onClick={props.onClose}>
              Cancel
            </button>
            <button
              type="submit"
              class="btn btn-primary"
              disabled={busy() || !selectedTemplate()}
            >
              {busy()
                ? "Inserting…"
                : plannedPatchCount() > 0
                  ? `Insert & Merge ${plannedPatchCount()} ${plannedPatchCount() === 1 ? "Field" : "Fields"}`
                  : "Insert Template"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
