// Submit handlers for the creation dialogs App opens: New page (any view, or
// from a template), a new row (with its template's blocks), and the model
// editor's save.

import type { Accessor, Setter } from "solid-js";
import {
  BUILTIN_TEMPLATES,
  encodeFlatDcf,
  parseFlatDcf,
  templateOfBuiltin,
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
import { newRowView } from "./rowViews";
import { markFreshNamedPage } from "./optimisticNodes";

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
  setCreateFocusNodeId?: (id: number | null) => void;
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
    allBlocks, client, commitBlock,
    nodes, openNode, setAllBlocks,
    setNewPageModal, setCreateModal, setCreateFocusNodeId, setExpanded, setFormsByModelId, setModalError,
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
        ? (pageTemplates().find((t) => t.id === opts.pageTemplateId) ??
          (() => {
            const b = BUILTIN_TEMPLATES.find((x) => x.id === opts.pageTemplateId);
            return b ? templateOfBuiltin(b) : undefined;
          })())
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
      // The server makes a canvas's empty diagram and a collection page's table.
      const made = await client().createPage(ws.id, {
        title,
        parent_id: parentId,
        body_md: "",
        ...(isDb ? { view_mode: "collection", table: { model: opts.model ?? "", open_in: opts.openIn ?? "center" } } : {}),
        ...(canvas ? { view_mode: "canvas", props: { icon: "❖" } } : {}),
      });
      const created = made.node;
      if (!isDb && !canvas && !created.title.trim().startsWith("Untitled")) {
        markFreshNamedPage(created.id);
      }
      setNodes((prev) => [...prev, created, ...made.pages]);
      if (made.blocks.length > 0) setAllBlocks((prev) => [...prev, ...made.blocks]);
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
        if (made) {
          setCreateFocusNodeId?.(made.id);
          if (!opts?.keepOpen) setCreateModal(null);
        }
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
      // The form chose the template (none here), so the collection's default doesn't apply.
      const colId = cm().collectionBlockId;
      const made = await client().createPage(ws.id, {
        title: data.title,
        parent_id: cm().parentId,
        body_md: data.body_md,
        ...(view ? { view_mode: view } : {}),
        models: finalModels,
        props: finalProps,
        ...(colId ? { collection_block: colId, template: -1 } : {}),
      });
      const created = made.node;
      setNodes((prev) => [...prev, created, ...made.pages]);
      if (made.blocks.length > 0) setAllBlocks((prev) => [...prev, ...made.blocks]);
      setCreateFocusNodeId?.(created.id);
      if (!opts?.keepOpen) setCreateModal(null);
      showToast(`Created "${created.title}"`);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function saveModelModal(
    mm: Accessor<ModelModalState>,
    ...[name, schemaDcf, _scopeNodeId, fieldRenames]: Parameters<ModelSave>
  ) {
    const ws = workspace();
    if (!ws) return;
    setModalError("");
    try {
      const prevInitial = mm().initial;
      // All models are workspace-global (optional `/` namespaces like `work/task`).
      const saved = await client().upsertModel(ws.id, name, schemaDcf, null);
      const oldName =
        prevInitial && prevInitial.name !== saved.name ? prevInitial.name : null;
      const scopeChanged =
        prevInitial &&
        (prevInitial.scope_node_id ?? null) !== (saved.scope_node_id ?? null);

      const form = await client().getModelForm(ws.id, saved.name, null);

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
          if (b.kind !== "collection" && b.kind !== "button") {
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
          .catch(() => undefined);
      }

      // Migrate renamed field property keys across attached nodes instead of orphaning them.
      let totalMigrated = 0;
      if (fieldRenames && fieldRenames.length > 0) {
        for (const r of fieldRenames) {
          if (!r.from || !r.to || r.from === r.to) continue;
          const res = await client()
            .renameModelField(ws.id, saved.name, r.from, r.to)
            .catch(() => ({ migrated: 0 }));
          totalMigrated += res.migrated;
        }
        if (totalMigrated > 0) {
          setNodes((prev) =>
            prev.map((n) => {
              if (!n.models.includes(saved.name)) return n;
              let changed = false;
              const nextProps = { ...n.props };
              for (const r of fieldRenames) {
                if (nextProps[r.from] !== undefined && nextProps[r.to] === undefined) {
                  nextProps[r.to] = nextProps[r.from];
                  delete nextProps[r.from];
                  changed = true;
                }
              }
              return changed ? { ...n, props: nextProps } : n;
            }),
          );
        }
      }

      setModels((prev) =>
        [
          ...prev.filter((m) => m.id !== saved.id && (!prevInitial || m.id !== prevInitial.id)),
          saved,
        ].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setFormsByModelId((prev) => {
        const next = { ...prev };
        if (prevInitial && prevInitial.id !== saved.id) delete next[prevInitial.id];
        next[saved.id] = form;
        return next;
      });
      setModelModal(null);
      const migrateNote = totalMigrated > 0 ? ` · migrated ${totalMigrated} ${totalMigrated === 1 ? "page" : "pages"}` : "";
      showToast(
        oldName
          ? `Renamed model "${oldName}" → "${saved.name}"${migrateNote}`
          : `Saved model "${saved.name}"${migrateNote}`,
      );
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e));
    }
  }

  return { submitNewPageModal, submitCreateNodeModal, saveModelModal };
}
