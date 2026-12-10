import { createSignal, For, Show } from "solid-js";
import { COLLECTION_PRESETS, type Model, type PageTemplate } from "../api";
import { PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "../pageView";
import { CONTAINER_BLUEPRINTS, focusInput } from "./dcfFields";

/** What the New page form chose beside the title. */
export interface NewPageChoice {
  view: PageView;
  /** A template, whose view and blocks the page takes; the view is then ignored. */
  pageTemplateId?: string;
  /** Text: a starter blueprint. */
  blueprintId?: string;
  /** Collection: a model, a starter preset and how its rows open. */
  model?: string;
  presetId?: string;
  openIn?: "center" | "side" | "full";
}

/**
 * The one New page form: a title, and either a template or a view (text,
 * canvas or collection) with the starting points each view has.
 */
export function NewPageModal(props: {
  /** The page the new page goes under; null at the top level. */
  parentLabel: string | null;
  /** Open with the first template picked (New page from template). */
  fromTemplate?: boolean;
  models?: Model[];
  pageTemplates?: PageTemplate[];
  error: string;
  onClose: () => void;
  onSubmit: (title: string, choice: NewPageChoice) => Promise<void>;
}) {
  const firstTemplate = (): string => (props.fromTemplate ? (props.pageTemplates ?? [])[0]?.id ?? "" : "");
  const [title, setTitle] = createSignal("");
  const [view, setView] = createSignal<PageView>("text");
  const [template, setTemplate] = createSignal(firstTemplate());
  // A template decides the page's view and blocks, so the view's own starting points step aside.
  const viewOptions = (v: PageView) => !template() && view() === v;
  const [blueprintId, setBlueprintId] = createSignal("blank");
  const [dbModel, setDbModel] = createSignal("");
  const [presetId, setPresetId] = createSignal("blank");
  const [openIn, setOpenIn] = createSignal<"center" | "side" | "full">("center");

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
        presetId: presetId() !== "blank" ? presetId() : undefined,
        openIn: openIn(),
      });
    } else if (v === "text") {
      await props.onSubmit(name, {
        view: v,
        blueprintId: blueprintId() !== "blank" ? blueprintId() : undefined,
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
                setTemplate(e.currentTarget.value);
                if (e.currentTarget.value) setBlueprintId("blank");
              }}
            >
              <option value="">No template</option>
              <For each={props.pageTemplates ?? []}>
                {(tpl) => <option value={tpl.id}>{tpl.icon || "¶"} {tpl.name}</option>}
              </For>
            </select>
          </div>
        </Show>
        <Show when={viewOptions("text")}>
          <div class="field">
            <label>
              <span>Starter blueprint</span>
              <span>blocks, views &amp; buttons</span>
            </label>
            <div class="preset-grid">
              <For each={CONTAINER_BLUEPRINTS}>
                {(bp) => (
                  <button
                    type="button"
                    class={blueprintId() === bp.id ? "preset-pill active" : "preset-pill"}
                    title={bp.description}
                    onClick={() => {
                      setBlueprintId(bp.id);
                      if (bp.id !== "blank") setTemplate("");
                      if (!title().trim() && bp.defaultTitle) setTitle(bp.defaultTitle);
                    }}
                  >
                    <span>{bp.icon}</span>
                    <span>{bp.label}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
        <Show when={viewOptions("collection")}>
          <div class="field">
            <label>
              <span>Starter preset</span>
              <span>properties &amp; views</span>
            </label>
            <div class="preset-grid">
              <For each={COLLECTION_PRESETS}>
                {(p) => (
                  <button
                    type="button"
                    class={presetId() === p.id ? "preset-pill active" : "preset-pill"}
                    title={p.description}
                    onClick={() => {
                      setPresetId(p.id);
                      setOpenIn(p.defaultOpenIn ?? "center");
                      if (!title().trim() && p.id !== "blank") setTitle(p.label);
                    }}
                  >
                    <span>{p.icon}</span>
                    <span>{p.label}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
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
