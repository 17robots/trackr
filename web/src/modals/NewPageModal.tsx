import { createSignal, For, Show } from "solid-js";
import { BUILTIN_TEMPLATES, type BuiltinTemplate, type Model, type PageTemplate, templatesInContext } from "../api";
import { PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "../pageView";
import { focusInput } from "./dcfFields";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { TemplatePicker } from "./TemplatePicker";
import { IconX } from "../Icons";

const STARTER_IDS = [
  "builtin_project_page",
  "builtin_meeting",
  "builtin_tasks",
  "builtin_projects",
  "builtin_personal_hq",
  "builtin_reading",
  "builtin_crm",
  "builtin_wiki_world",
] as const;

const CURATED_STARTERS: BuiltinTemplate[] = STARTER_IDS
  .map((id) => BUILTIN_TEMPLATES.find((b) => b.id === id))
  .filter((b): b is BuiltinTemplate => Boolean(b));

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
  /** A collection's title, for labelling its row templates. */
  collectionTitle?: (blockId: number) => string;
  error: string;
  onClose: () => void;
  onSubmit: (title: string, choice: NewPageChoice) => Promise<void>;
}) {
  const templates = () => templatesInContext(props.pageTemplates ?? [], null);
  const firstTemplate = (): string => (props.fromTemplate ? templates()[0]?.id ?? "" : "");
  const [title, setTitle] = createSignal("");
  const [view, setView] = createSignal<PageView>("text");
  const [template, setTemplate] = createSignal(firstTemplate());
  const [starterAutoTitle, setStarterAutoTitle] = createSignal("");
  const [showStarters, setShowStarters] = createSignal(Boolean(props.fromTemplate && templates().length === 0));
  // A template decides the page's view and blocks, so the view's own options step aside.
  const viewOptions = (v: PageView) => !template() && view() === v;
  const [dbModel, setDbModel] = createSignal("");
  const [openIn, setOpenIn] = createSignal<"center" | "side" | "full">("center");
  let dialogRef: HTMLFormElement | undefined;
  useDialogA11y(() => dialogRef);

  function selectStarter(starter: BuiltinTemplate) {
    if (template() === starter.id) {
      setTemplate("");
      if (title() === starterAutoTitle()) {
        setTitle("");
        setStarterAutoTitle("");
      }
      return;
    }
    setTemplate(starter.id);
    const cur = title().trim();
    const suggested = starter.defaultTitle ?? starter.name;
    if (!cur || cur === starterAutoTitle()) {
      setTitle(suggested);
      setStarterAutoTitle(suggested);
    }
  }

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
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <form
        ref={dialogRef}
        class="modal new-page-modal"
        role="dialog"
        aria-modal="true"
        aria-label={props.parentLabel ? `New page in ${props.parentLabel}` : "New page"}
        style="max-width: 450px"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <h3>{props.parentLabel ? `New page in ${props.parentLabel}` : "New page"}</h3>
          <button type="button" class="icon-btn" onClick={props.onClose}><IconX size={14} /></button>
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
        <Show
          when={!template()}
          fallback={
            <div class="field">
              <label>
                <span>View</span>
                <span class="muted" style="font-size: 11px">comes from template</span>
              </label>
              <div class="segmented new-page-views" style="width: 100%; opacity: 0.45; pointer-events: none" aria-disabled="true">
                <For each={PAGE_VIEWS}>
                  {(v) => (
                    <button type="button" disabled style="flex: 1" class="new-page-view" data-view={v}>
                      {viewIcon(v)} {VIEW_NAMES[v]}
                    </button>
                  )}
                </For>
              </div>
            </div>
          }
        >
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
        </Show>
        <Show when={templates().length > 0}>
          <div class="field">
            <label>
              <span>Template</span>
              <span>optional</span>
            </label>
            <TemplatePicker
              templates={templates()}
              value={templates().some((t) => t.id === template()) ? template() : ""}
              collectionTitle={props.collectionTitle}
              onChange={(id) => {
                setTemplate(id);
                setStarterAutoTitle("");
              }}
            />
          </div>
        </Show>
        <Show when={props.fromTemplate}>
          <div class="field">
            <label>
              <span>{templates().length > 0 ? "Starter templates" : "Start from a template"}</span>
              <Show when={templates().length > 0}>
                <button
                  type="button"
                  class="new-page-starters-toggle"
                  onClick={() => setShowStarters((v) => !v)}
                >
                  {showStarters() ? "Hide ▾" : "Browse ▸"}
                </button>
              </Show>
            </label>
            <Show when={showStarters()}>
              <div class="new-page-starters-grid" role="listbox" aria-label="Starter templates">
                <For each={CURATED_STARTERS}>
                  {(s) => {
                    const active = () => template() === s.id;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={active() ? "true" : "false"}
                        class={active() ? "new-page-starter-card active" : "new-page-starter-card"}
                        onClick={() => selectStarter(s)}
                      >
                        <span class="new-page-starter-head">
                          <span class="new-page-starter-ico">{s.icon}</span>
                          <span class="new-page-starter-name">{s.name}</span>
                        </span>
                        <span class="new-page-starter-desc">{s.description}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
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
