import { createSignal, For, Show } from "solid-js";
import {
  COLLECTION_PRESETS,
  type ContainerTemplate,
  type Model,
} from "../api";
import { CONTAINER_BLUEPRINTS, focusInput } from "./dcfFields";

export function CreateContainerModal(props: {
  parentLabel: string;
  initialKind?: "page" | "database";
  models?: Model[];
  templates?: ContainerTemplate[];
  error: string;
  onClose: () => void;
  onSubmit: (
    title: string,
    opts?: {
      templateId?: number;
      blueprintId?: string;
      isDatabase?: boolean;
      model?: string;
      presetId?: string;
      openIn?: "center" | "side" | "full";
    },
  ) => Promise<void>;
}) {
  const [title, setTitle] = createSignal("");
  const [spaceKind, setSpaceKind] = createSignal<"page" | "database">(props.initialKind ?? "page");
  const [blueprintId, setBlueprintId] = createSignal("blank");
  const [dbModel, setDbModel] = createSignal("");
  const [presetId, setPresetId] = createSignal("blank");
  const [openIn, setOpenIn] = createSignal<"center" | "side" | "full">("center");
  const [templateId, setTemplateId] = createSignal<string>("");

  async function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (!title().trim()) return;
    if (spaceKind() === "database") {
      await props.onSubmit(title().trim(), {
        isDatabase: true,
        model: dbModel() || undefined,
        presetId: presetId() !== "blank" ? presetId() : undefined,
        openIn: openIn(),
      });
      return;
    }
    const tid = templateId() ? Number(templateId()) : undefined;
    await props.onSubmit(title().trim(), {
      templateId: tid,
      blueprintId: !tid && blueprintId() !== "blank" ? blueprintId() : undefined,
      isDatabase: false,
    });
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <form
        class="modal"
        style="max-width: 450px"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
      >
        <div class="modal-head">
          <h3>New Container in {props.parentLabel}</h3>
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
            placeholder={
              spaceKind() === "database"
                ? "e.g. Tasks, Reading List, Characters..."
                : "e.g. Projects, Sprint 14, Worldbuilding..."
            }
          />
        </div>
        <div class="field">
          <label><span>Type</span></label>
          <div class="segmented" style="width: 100%">
            <button
              type="button"
              style="flex: 1"
              class={spaceKind() === "page" ? "active" : ""}
              onClick={() => setSpaceKind("page")}
            >
              ▣ Container
            </button>
            <button
              type="button"
              style="flex: 1"
              class={spaceKind() === "database" ? "active" : ""}
              onClick={() => setSpaceKind("database")}
            >
              ⊞ Collection
            </button>
          </div>
        </div>
        <Show when={spaceKind() === "database"}>
          <div class="field">
            <label>
              <span>Starter Preset</span>
              <span>pre-configured properties & views</span>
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
                      if (!title().trim() && p.id !== "blank") {
                        setTitle(p.label);
                      }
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
              <span>Open entries in</span>
              <span>
                {openIn() === "full"
                  ? "Full Obsidian document"
                  : openIn() === "side"
                    ? "Side drawer"
                    : "Trello-style card"}
              </span>
            </label>
            <div class="segmented" style="width: 100%">
              <button
                type="button"
                style="flex: 1"
                class={openIn() === "center" ? "active" : ""}
                onClick={() => setOpenIn("center")}
              >
                ◫ Card
              </button>
              <button
                type="button"
                style="flex: 1"
                class={openIn() === "side" ? "active" : ""}
                onClick={() => setOpenIn("side")}
              >
                ◧ Side
              </button>
              <button
                type="button"
                style="flex: 1"
                class={openIn() === "full" ? "active" : ""}
                onClick={() => setOpenIn("full")}
              >
                ⤢ Full Page
              </button>
            </div>
          </div>
        </Show>
        <Show when={spaceKind() === "database" && (props.models ?? []).length > 0}>
          <div class="field">
            <label>
              <span>Model Schema</span>
              <span>optional</span>
            </label>
            <select
              class="input"
              value={dbModel()}
              onChange={(e) => setDbModel(e.currentTarget.value)}
            >
              <option value="">Blank collection (ad-hoc properties)</option>
              <For each={props.models ?? []}>
                {(m) => <option value={m.name}>❖ {m.name}</option>}
              </For>
            </select>
          </div>
        </Show>
        <Show when={spaceKind() === "page"}>
          <div class="field">
            <label>
              <span>Starter Blueprint</span>
              <span>pre-wired layout, views &amp; buttons</span>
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
                      if (bp.id !== "blank") setTemplateId("");
                      if (!title().trim() && bp.defaultTitle) {
                        setTitle(bp.defaultTitle);
                      }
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
        <Show when={spaceKind() === "page" && (props.templates ?? []).length > 0}>
          <div class="field">
            <label>
              <span>Start from Template</span>
              <span>optional blueprint</span>
            </label>
            <select
              class="input"
              value={templateId()}
              onChange={(e) => setTemplateId(e.currentTarget.value)}
            >
              <option value="">Blank Container</option>
              <For each={props.templates ?? []}>
                {(tpl) => (
                  <option value={String(tpl.id)}>
                    ⊞ {tpl.name} ({tpl.blocks.length} {tpl.blocks.length === 1 ? "block" : "blocks"})
                  </option>
                )}
              </For>
            </select>
          </div>
        </Show>
        <div class="row" style="justify-content: flex-end">
          <button type="button" class="btn" onClick={props.onClose}>Cancel</button>
          <button type="submit" class="btn primary">
            {spaceKind() === "database" ? "Create Database" : "Create Container"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* --- Create Item / Doc Modal (Model comes from the Collection — NO per-item model picker!) --- */

