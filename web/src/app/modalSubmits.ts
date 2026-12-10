// Submit handlers for the creation dialogs App opens: New page (any view, or
// from a template), a new row (with its template's blocks), and the model
// editor's save.

import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  parseFlatDcf,
  type PageBlock,
  type Model,
  type PageTemplate,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { NewPageChoice } from "../modals/NewPageModal";
import type { CreateNodeModal } from "../modals/CreateNodeModal";
import type { ModelEditorModal } from "../modals/ModelEditorModal";
import type { NewPageModalState, CreateModalState, ModelModalState } from "./modalState";
import type { createTemplateActions } from "./templateActions";
import type { NodesUpdate } from "./workspaceHelpers";
import { emptyCanvasJson } from "../canvasDiagram";
import { addRowsTable, bodyForView, fullPageCollectionConfig, newRowView } from "./rowViews";

type CreateNodeSubmit = Parameters<typeof CreateNodeModal>[0]["onSubmit"];
type ModelSave = Parameters<typeof ModelEditorModal>[0]["onSave"];

export interface ModalSubmitDeps {
  allBlocks: Accessor<PageBlock[]>;
  client: () => TrackrClient;
  commitBlock: (b: PageBlock, recordHistory?: boolean) => Promise<void>;
  formsByModelId: Accessor<Record<number, ModelForm>>;
  models: Accessor<Model[]>;
  nodes: Accessor<TrackrNode[]>;
  openNode: (n: TrackrNode) => void;
  setAllBlocks: Setter<PageBlock[]>;
  setNewPageModal: Setter<NewPageModalState | null>;
  setCreateModal: Setter<CreateModalState | null>;
  setExpanded: Setter<Record<number, boolean>>;
  setFormsByModelId: Setter<Record<number, ModelForm>>;
  setModalError: Setter<string>;
  setModelModal: Setter<ModelModalState | null>;
  setModels: Setter<Model[]>;
  setNodes: (next: NodesUpdate) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  workspace: Accessor<Workspace | null>;
  pageTemplates: () => PageTemplate[];
  createFromTemplate: ReturnType<typeof createTemplateActions>["createFromTemplate"];
}

export function createModalSubmitActions(deps: ModalSubmitDeps) {
  const {
    allBlocks, client, commitBlock, formsByModelId,
    models, nodes, openNode, setAllBlocks,
    setNewPageModal, setCreateModal, setExpanded, setFormsByModelId, setModalError,
    setModelModal, setModels, setNodes, showToast, workspace, pageTemplates,
    createFromTemplate,
  } = deps;

  async function submitNewPageModal(cm: Accessor<NewPageModalState>, title: string, opts: NewPageChoice) {
    const ws = workspace();
    if (!ws) return;
    setModalError("");
    const parentId = cm().parentId;
    const parent = parentId !== null ? (nodes().find((n) => n.id === parentId) ?? null) : null;
    try {
      const tpl = opts.pageTemplateId
        ? pageTemplates().find((t) => t.id === opts.pageTemplateId)
        : undefined;
      if (tpl) {
        const made = await createFromTemplate(tpl, { parent, title });
        if (!made) return;
        if (parentId !== null) setExpanded((prev) => ({ ...prev, [parentId]: true }));
        setNewPageModal(null);
        return;
      }
      const isDb = opts.view === "collection";
      const canvas = opts.view === "canvas";
      const created = await client().createNode(ws.id, {
        title,
        parent_id: parentId,
        body_md: canvas ? emptyCanvasJson() : "",
        ...(isDb ? { view_mode: "collection" } : {}),
        ...(canvas ? { view_mode: "canvas", props: { source_format: "obsidian_canvas", icon: "❖" } } : {}),
      });
      setNodes((prev) => [...prev, created]);
      if (isDb) {
        const table = await client().upsertBlock(ws.id, created.id, {
          kind: "collection",
          config_dcf: encodeFlatDcf({
            ...fullPageCollectionConfig(title),
            model: opts.model ?? "",
            models: opts.model ?? "",
            open_in: opts.openIn ?? "center",
          }),
          x: 0,
          y: 0,
          w: 12,
          h: 8,
        });
        setAllBlocks((prev) => [...prev, table]);
      }
      if (parentId !== null) setExpanded((prev) => ({ ...prev, [parentId]: true }));
      setNewPageModal(null);
      openNode(created);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function submitCreateNodeModal(cm: Accessor<CreateModalState>, ...[data, opts]: Parameters<CreateNodeSubmit>) {
    const ws = workspace();
    if (!ws) return;
    setModalError("");
    try {
      const tpl = data.template ?? null;
      const collection = cm().collectionBlockId ? allBlocks().find((b) => b.id === cm().collectionBlockId) : undefined;
      if (tpl) {
        // The form showed the template's text and fields; the one template path makes the page.
        const parent = cm().parentId !== null ? (nodes().find((n) => n.id === cm().parentId) ?? null) : null;
        const made = await createFromTemplate(tpl, {
          parent,
          title: data.title,
          collectionBlock: collection,
          body: data.body_md,
          props: data.props,
          models: data.model ? [data.model] : undefined,
          view: data.view ?? null,
          open: false,
        });
        if (made && !opts?.keepOpen) setCreateModal(null);
        return;
      }
      const finalProps: Record<string, PropValue> = { ...data.props };
      const finalModels = data.model ? [data.model] : [];
      const view =
        data.view ??
        newRowView(
          { parent_id: cm().parentId, models: finalModels, props: finalProps },
          allBlocks(),
          cm().collectionBlockId,
        );
      const created = await client().createNode(ws.id, {
        title: data.title,
        parent_id: cm().parentId,
        body_md: bodyForView(view, data.body_md),
        ...(view ? { view_mode: view } : {}),
        models: finalModels,
        props: finalProps,
      });
      setNodes((prev) => [...prev, created]);
      // A row made as a collection holds its own table of child pages.
      if (view === "collection") {
        const colBlock = await addRowsTable(client(), ws.id, created);
        setAllBlocks((prev) => [...prev, colBlock]);
      }
      if (!opts?.keepOpen) setCreateModal(null);
      showToast(`Created "${created.title}"`);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function saveModelModal(mm: Accessor<ModelModalState>, ...[name, schemaDcf, scopeNodeId]: Parameters<ModelSave>) {
    const ws = workspace();
    if (!ws) return;
    setModalError("");
    try {
      const prevInitial = mm().initial;
      const saved = await client().upsertModel(ws.id, name, schemaDcf, scopeNodeId);
      const oldName =
        prevInitial && prevInitial.name !== saved.name ? prevInitial.name : null;
      const scopeChanged =
        prevInitial &&
        (prevInitial.scope_node_id ?? null) !== (saved.scope_node_id ?? null);

      const form = await client().getModelForm(ws.id, saved.name, saved.scope_node_id);

      // If renamed, migrate nodes & blocks referencing the old model name and delete old model
      if (oldName) {
        const affectedNodes = nodes().filter((n) => n.models.includes(oldName));
        for (const n of affectedNodes) {
          const nextModels = Array.from(
            new Set(n.models.map((m) => (m === oldName ? saved.name : m))),
          );
          await client().updateNode(ws.id, n.id, { models: nextModels });
        }
        if (affectedNodes.length > 0) {
          const byId = new Set(affectedNodes.map((n) => n.id));
          setNodes(
            (prev) => prev.map((n) =>
              byId.has(n.id)
                ? {
                    ...n,
                    models: Array.from(
                      new Set(n.models.map((m) => (m === oldName ? saved.name : m))),
                    ),
                  }
                : n,
            ),
          );
        }
        const affectedBlocks = allBlocks().filter((b) => {
          if (b.kind !== "collection" && b.kind !== "hoist" && b.kind !== "button") {
            return false;
          }
          const cfg = parseFlatDcf(b.config_dcf);
          return (
            cfg.model === oldName ||
            (cfg.models || "")
              .split(",")
              .map((s) => s.trim())
              .includes(oldName)
          );
        });
        for (const b of affectedBlocks) {
          const cfg = parseFlatDcf(b.config_dcf);
          if (cfg.model === oldName) cfg.model = saved.name;
          if (cfg.models) {
            cfg.models = cfg.models
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
              .map((s) => (s === oldName ? saved.name : s))
              .join(",");
          }
          await commitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) }, false);
        }
      }

      if ((oldName || scopeChanged) && prevInitial && prevInitial.id !== saved.id) {
        await client()
          .deleteModelById(ws.id, prevInitial.id)
          .catch(() =>
            client()
              .deleteModel(ws.id, prevInitial.name, prevInitial.scope_node_id)
              .catch(() => undefined),
          );
      }

      const rest = models().filter(
        (m) => m.id !== saved.id && (!prevInitial || m.id !== prevInitial.id),
      );
      setModels([...rest, saved].sort((a, b) => a.name.localeCompare(b.name)));
      const nextFormsById = { ...formsByModelId() };
      if (prevInitial && prevInitial.id !== saved.id) {
        delete nextFormsById[prevInitial.id];
      }
      nextFormsById[saved.id] = form;
      setFormsByModelId(nextFormsById);
      setModelModal(null);
      showToast(
        oldName
          ? `Renamed model "${oldName}" → "${saved.name}"`
          : `Saved model "${saved.name}"`,
      );
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e));
    }
  }

  return { submitNewPageModal, submitCreateNodeModal, saveModelModal };
}
