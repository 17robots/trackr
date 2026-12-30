import "../styles/08-settings.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  splitModelName,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "../api";
import { canEdit } from "../app/access";
import { IconX } from "../Icons";
import { backdropCloser, useDialogA11y } from "./backdropCloser";

export interface ModelsManagerModalProps {
  models: Model[];
  formsByModel: Record<string, ModelForm>;
  allNodes: TrackrNode[];
  onClose: () => void;
  onNewModel: () => void;
  onEditModel: (m: Model) => void;
  onBrowseModel: (modelName: string) => void;
  onDeleteModel?: (m: Model) => Promise<void>;
}

/**
 * Global Models manager: lists every workspace-global schema grouped by
 * optional `/` namespace (e.g. `work/task`, `personal/task`), reachable via
 * the `Manage Models` command (`⌘K` / mobile Search).
 */
export function ModelsManagerModal(props: ModelsManagerModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  let searchEl: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal("");
  useDialogA11y(() => dialogRef, {
    initialFocus: () => searchEl,
    onEscape: () => props.onClose(),
  });

  const pageCountByModel = createMemo(() => {
    const counts = new Map<string, number>();
    for (const n of props.allNodes) {
      for (const mName of n.models) {
        counts.set(mName, (counts.get(mName) ?? 0) + 1);
      }
    }
    return counts;
  });

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    const list = props.models.slice().sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );
    if (!q) return list;
    return list.filter((m) => {
      if (m.name.toLowerCase().includes(q)) return true;
      const fields = props.formsByModel[m.name]?.fields ?? [];
      return fields.some((f) => f.name.toLowerCase().includes(q));
    });
  });

  const grouped = createMemo(() => {
    const buckets = new Map<string, Model[]>();
    for (const m of filtered()) {
      const { namespace } = splitModelName(m.name);
      let arr = buckets.get(namespace);
      if (!arr) {
        arr = [];
        buckets.set(namespace, arr);
      }
      arr.push(m);
    }
    const keys = Array.from(buckets.keys()).sort((a, b) => {
      if (!a) return -1;
      if (!b) return 1;
      return a.localeCompare(b, undefined, { sensitivity: "base" });
    });
    return keys.map((ns) => ({ namespace: ns, items: buckets.get(ns)! }));
  });

  return (
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <div
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Manage Models"
        style="max-width: 600px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div class="row" style="gap: 8px; align-items: center">
            <h3 style="margin: 0">❖ Models</h3>
            <span class="subtle-tag">Workspace-global</span>
          </div>
          <div class="row" style="gap: 6px; align-items: center">
            <Show when={canEdit()}>
              <button
                type="button"
                class="btn primary compact"
                onClick={() => {
                  props.onClose();
                  props.onNewModel();
                }}
              >
                + New Model
              </button>
            </Show>
            <button type="button" class="icon-btn" onClick={props.onClose} aria-label="Close">
              <IconX size={14} />
            </button>
          </div>
        </div>

        <div class="muted" style="font-size: 12px; margin-bottom: 10px">
          Shared field schemas you can attach to any page or template. Use a{" "}
          <code>/</code> prefix (like <code>work/task</code> and <code>personal/task</code>) to keep
          multiple models with the same short name.
        </div>

        <input
          ref={searchEl}
          class="input"
          type="text"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          placeholder="Filter models by name, namespace, or field…"
          style="margin-bottom: 12px"
        />

        <div style="max-height: 56vh; overflow-y: auto; display: flex; flex-direction: column; gap: 12px">
          <Show
            when={filtered().length > 0}
            fallback={
              <div class="empty-state" style="padding: 24px 12px">
                <div>
                  {props.models.length === 0
                    ? "No models yet. Create one to give pages typed properties."
                    : "No matching models."}
                </div>
                <Show when={props.models.length === 0 && canEdit()}>
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => {
                      props.onClose();
                      props.onNewModel();
                    }}
                  >
                    + Create Model
                  </button>
                </Show>
              </div>
            }
          >
            <For each={grouped()}>
              {(group) => (
                <div style="display: flex; flex-direction: column; gap: 8px">
                  <Show when={grouped().length > 1 || group.namespace}>
                    <div
                      class="muted"
                      style="font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em"
                    >
                      {group.namespace ? `${group.namespace} /` : "Global"}
                    </div>
                  </Show>
                  <For each={group.items}>
                    {(m) => {
                      const { namespace, shortName } = splitModelName(m.name);
                      const form = () => props.formsByModel[m.name];
                      const count = () => pageCountByModel().get(m.name) ?? 0;
                      const ext = () => {
                        const match = m.schema_dcf.match(/^extend\s+([A-Za-z0-9_./-]+)/m);
                        return match ? match[1] : "";
                      };
                      return (
                        <div class="model-card">
                          <div class="row" style="justify-content: space-between; gap: 8px">
                            <div class="row" style="gap: 6px; flex-wrap: wrap; align-items: center">
                              <span class="pill accent">❖</span>
                              <Show when={namespace}>
                                <span class="muted" style="font-size: 12px">
                                  {namespace} /
                                </span>
                              </Show>
                              <strong>{shortName}</strong>
                              <span class="muted" style="font-size: 11px">
                                v{m.version}
                              </span>
                              <Show when={ext()}>
                                <span class="subtle-tag" style="font-size: 10.5px">
                                  extends {ext()}
                                </span>
                              </Show>
                            </div>
                            <span class="muted" style="font-size: 11.5px; flex-shrink: 0">
                              {count()} {count() === 1 ? "page" : "pages"}
                            </span>
                          </div>
                          <Show when={(form()?.fields?.length ?? 0) > 0}>
                            <div class="row" style="flex-wrap: wrap; gap: 4px">
                              <For each={form()?.fields ?? []}>
                                {(f) => (
                                  <span class="subtle-tag">
                                    {f.name}: {f.widget}
                                  </span>
                                )}
                              </For>
                            </div>
                          </Show>
                          <div class="row" style="justify-content: flex-end; gap: 6px; margin-top: 2px">
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => {
                                props.onClose();
                                props.onBrowseModel(m.name);
                              }}
                            >
                              Browse pages
                            </button>
                            <Show when={canEdit()}>
                              <button
                                type="button"
                                class="btn compact"
                                onClick={() => {
                                  props.onClose();
                                  props.onEditModel(m);
                                }}
                              >
                                Edit
                              </button>
                              <Show when={props.onDeleteModel}>
                                <button
                                  type="button"
                                  class="btn compact danger"
                                  onClick={() => void props.onDeleteModel?.(m)}
                                >
                                  Delete
                                </button>
                              </Show>
                            </Show>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
