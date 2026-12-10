import { createSignal, For, Show } from "solid-js";
import type { Model, PageTemplate } from "../api";
import { PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "../pageView";
import { focusInput } from "./dcfFields";

/** What the New page form chose beside the title. */
export interface NewPageChoice {
  view: PageView;
  /** A template, whose view and blocks the page takes; the view is then ignored. */
  pageTemplateId?: string;
  /** Collection: a model and how its rows open. */
  model?: string;
  openIn?: "center" | "side" | "full";
}

/**
 * The one New page form: a title, and either a template (saved or built in,
 * one list) or a view (text, canvas or collection).
 */
export function NewPageModal(props: {
  /** The page the new page goes under; null at the top level. */
  parentLabel: string | null;
  /** Open with the first template picked (New page from template). */
  fromTemplate?: boolean;
  models?: Model[];
  pageTemplates?: PageTemplate[];
  /** The collection a row template makes rows in, for its label. */
  collectionTitle?: (blockId: number) => string;
  error: string;
  onClose: () => void;
  onSubmit: (title: string, choice: NewPageChoice) => Promise<void>;
}) {
  const firstTemplate = (): string => (props.fromTemplate ? (props.pageTemplates ?? [])[0]?.id ?? "" : "");
  const [title, setTitle] = createSignal("");
  const [view, setView] = createSignal<PageView>("text");
  const [template, setTemplate] = createSignal(firstTemplate());
  // A template decides the page's view and blocks, so the view's own options step aside.
  const viewOptions = (v: PageView) => !template() && view() === v;
  const [dbModel, setDbModel] = createSignal("");
  const [openIn, setOpenIn] = createSignal<"center" | "side" | "full">("center");
  const saved = () => (props.pageTemplates ?? []).filter((t) => !t.builtin);
  const builtins = () => (props.pageTemplates ?? []).filter((t) => t.builtin);
  const label = (tpl: PageTemplate) => {
    const where = tpl.collectionBlockId ? props.collectionTitle?.(tpl.collectionBlockId) : "";
    return `${tpl.icon || "¶"} ${tpl.name}${where ? ` — row of ${where}` : ""}`;
  };

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    const name = title().trim();
    if (!name) return;
    const v = view();
    if (template()) {
      await props.onSubmit(name, { view: v, pageTemplateId: template() });
    } else if (v === "collection") {
      await props.onSubmit(name, {
        view: v,
        model: dbModel() || undefined,
        openIn: openIn(),
      });
    } else {
      await props.onSubmit(name, { view: v });
    }
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form
        class="modal new-page-modal"
        style="max-width: 450px"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <h3>{props.parentLabel ? `New page in ${props.parentLabel}` : "New page"}</h3>
          <button type="button" class="icon-btn" onClick={props.onClose}>×</button>
        </div>
        <Show when={props.error}>{(e) => <div class="error-banner">{e()}</div>}</Show>
        <div class="field">
          <label><span>Name</span></label>
          <input
            class="input"
            ref={(el) => focusInput(el)}
            autofocus
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="e.g. Projects, Meeting notes, Reading list..."
          />
        </div>
        <div class="field">
          <label><span>View</span></label>
          <div class="segmented new-page-views" style="width: 100%">
            <For each={PAGE_VIEWS}>
              {(v) => (
                <button
                  type="button"
                  style="flex: 1"
                  class={view() === v ? "new-page-view active" : "new-page-view"}
                  data-view={v}
                  onClick={() => setView(v)}
                >
                  {viewIcon(v)} {VIEW_NAMES[v]}
                </button>
              )}
            </For>
          </div>
        </div>
        <Show when={(props.pageTemplates ?? []).length > 0}>
          <div class="field">
            <label>
              <span>Template</span>
              <span>optional</span>
            </label>
            <select
              class="input new-page-template"
              value={template()}
              onChange={(e) => {
                const id = e.currentTarget.value;
                setTemplate(id);
                const tpl = (props.pageTemplates ?? []).find((t) => t.id === id);
                if (tpl?.builtin && !tpl.titlePrefix && !title().trim()) setTitle(tpl.name);
              }}
            >
              <option value="">No template</option>
              <Show when={saved().length > 0}>
                <optgroup label="Saved">
                  <For each={saved()}>{(tpl) => <option value={tpl.id}>{label(tpl)}</option>}</For>
                </optgroup>
              </Show>
              <optgroup label="Built in">
                <For each={builtins()}>
                  {(tpl) => (
                    <option value={tpl.id} title={tpl.builtin?.description}>
                      {label(tpl)}
                    </option>
                  )}
                </For>
              </optgroup>
            </select>
          </div>
        </Show>
        <Show when={viewOptions("collection")}>
          <div class="field">
            <label>
              <span>Open rows in</span>
            </label>
            <div class="segmented" style="width: 100%">
              <button type="button" style="flex: 1" class={openIn() === "center" ? "active" : ""} onClick={() => setOpenIn("center")}>
                ◫ Card
              </button>
              <button type="button" style="flex: 1" class={openIn() === "side" ? "active" : ""} onClick={() => setOpenIn("side")}>
                ◧ Side
              </button>
              <button type="button" style="flex: 1" class={openIn() === "full" ? "active" : ""} onClick={() => setOpenIn("full")}>
                ⤢ Full page
              </button>
            </div>
          </div>
          <Show when={(props.models ?? []).length > 0}>
            <div class="field">
              <label>
                <span>Model</span>
                <span>optional</span>
              </label>
              <select class="input" value={dbModel()} onChange={(e) => setDbModel(e.currentTarget.value)}>
                <option value="">No model (ad-hoc properties)</option>
                <For each={props.models ?? []}>{(m) => <option value={m.name}>❖ {m.name}</option>}</For>
              </select>
            </div>
          </Show>
        </Show>
        <div class="row" style="justify-content: flex-end">
          <button type="button" class="btn" onClick={props.onClose}>Cancel</button>
          <button type="submit" class="btn primary">Create page</button>
        </div>
      </form>
    </div>
  );
}
