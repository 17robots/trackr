// Models: setting a page's models, opening the model editor by name, and
// deleting a model.

import type { Accessor, Setter } from "solid-js";
import type { Model, ModelForm, TrackrClient, TrackrNode, Workspace } from "../api";
import type { ContainerTab } from "../workspacePrefs";
import type { ModelModalState } from "./modalState";
import type { NodesUpdate } from "./workspaceHelpers";

export interface ModelActionDeps {
  workspace: Accessor<Workspace | null>;
  setNodes: (next: NodesUpdate) => void;
  client: () => TrackrClient;
  setGlobalError: Setter<string>;
  modelsForScope: (scopeNodeId: number | null) => Model[];
  settingsHostNode: Accessor<TrackrNode | null>;
  models: Accessor<Model[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setModalError: Setter<string>;
  setModelModal: Setter<ModelModalState | null>;
  setModels: Setter<Model[]>;
  formsByModelId: Accessor<Record<number, ModelForm>>;
  setFormsByModelId: Setter<Record<number, ModelForm>>;
  modelModal: Accessor<ModelModalState | null>;
  browseBaseModel: () => string;
  setBrowseBaseModel: (next: string) => void;
  containerTab: () => ContainerTab;
  setContainerTab: (next: ContainerTab) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
}

export function createModelActions(deps: ModelActionDeps) {
  const {
    workspace, setNodes, client, setGlobalError, modelsForScope, settingsHostNode, models,
    nodesById, setModalError, setModelModal, setModels, formsByModelId, setFormsByModelId,
    modelModal, browseBaseModel, setBrowseBaseModel, containerTab, setContainerTab, showToast,
  } = deps;

  async function handleUpdateNodeModels(node: TrackrNode, nextModels: string[]) {
    const ws = workspace();
    if (!ws) return;
    const prevModels = [...node.models];
    setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, models: nextModels } : n)));
    try {
      const updated = await client().updateNode(ws.id, node.id, { models: nextModels });
      setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    } catch (e) {
      setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, models: prevModels } : n)));
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function openModelEditorByName(
    modelName: string,
    autoAddField = false,
    scopeNodeId?: number | null,
  ) {
    const resolved =
      scopeNodeId !== undefined
        ? modelsForScope(scopeNodeId)
        : modelsForScope(settingsHostNode()?.id ?? null);
    const found =
      resolved.find((m) => m.name === modelName) ??
      models().find((m) => m.name === modelName) ??
      null;
    const scopeNode =
      found?.scope_node_id != null
        ? (nodesById().get(found.scope_node_id) ?? settingsHostNode())
        : scopeNodeId != null
          ? (nodesById().get(scopeNodeId) ?? settingsHostNode())
          : settingsHostNode();
    setModalError("");
    setModelModal({ open: true, initial: found, autoAddField, scopeNode });
  }

  async function handleDeleteModel(m: Model) {
    const ws = workspace();
    if (!ws) return;
    setModalError("");
    try {
      try {
        await client().deleteModelById(ws.id, m.id);
      } catch {
        // Fallback for pre-restart server binary without /models/by-id/:id
        await client().deleteModel(ws.id, m.name, m.scope_node_id);
      }
      const remaining = models().filter((x) => x.id !== m.id);
      setModels(remaining);
      const nextFormsById = { ...formsByModelId() };
      delete nextFormsById[m.id];
      setFormsByModelId(nextFormsById);
      const stillHasSameName = remaining.some((x) => x.name === m.name);
      if (!stillHasSameName) {
        setNodes(
          (prev) => prev.map((n) =>
            n.models.includes(m.name)
              ? { ...n, models: n.models.filter((x) => x !== m.name) }
              : n,
          ),
        );
      }
      if (modelModal()?.initial?.id === m.id) {
        setModelModal(null);
      }
      if (browseBaseModel() === m.name && !stillHasSameName) {
        setBrowseBaseModel("");
        if (containerTab() === "base") setContainerTab("layout");
      }
      showToast(`Deleted model "${m.name}"`);
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e);
      const hint =
        rawMsg.toLowerCase().includes("not found") || rawMsg.includes("404")
          ? `${rawMsg} — restart ./build/trackr serve if running an older server build`
          : rawMsg;
      setModalError(hint);
      showToast(hint);
    }
  }

  return {
    handleUpdateNodeModels, openModelEditorByName, handleDeleteModel,
  };
}
