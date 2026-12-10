// Submit handlers for the creation dialogs App opens: New page (any view,
// with its template, blueprint or preset collection), a new row or item (with
// its template's layout blocks), and the model editor's save.

import type { Accessor, Setter } from "solid-js";
import {
  COLLECTION_PRESETS,
  encodeFlatDcf,
  parseFlatDcf,
  type ContainerBlock,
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
import { cloneNodeLayoutBlocks, remapEmbedMarkersInBody } from "./templateCloning";
import type { NodesUpdate } from "./workspaceHelpers";
import { explicitView, templateView } from "../pageView";
import { PAGE_TILE } from "../pageTile";
import { emptyCanvasJson } from "../canvasDiagram";

/** A new collection page's own table: local rows (its child pages), one Table view. */
export function fullPageCollectionConfig(title: string): Record<string, string> {
  const views = [{ id: "default", name: "Table", type: "table", filters: [], sortField: "title", sortDir: "asc" }];
  return {
    title,
    scope: "local",
    view: "table",
    active_view: "default",
    open_in: "center",
    views_json: JSON.stringify(views),
  };
}

type CreateNodeSubmit = Parameters<typeof CreateNodeModal>[0]["onSubmit"];
type ModelSave = Parameters<typeof ModelEditorModal>[0]["onSave"];

export interface ModalSubmitDeps {
  allBlocks: Accessor<ContainerBlock[]>;
  client: () => TrackrClient;
  commitBlock: (b: ContainerBlock, recordHistory?: boolean) => Promise<void>;
  formsByModelId: Accessor<Record<number, ModelForm>>;
  instantiateTemplateIntoContainer: (containerId: number, templateId: number) => Promise<void>;
  models: Accessor<Model[]>;
  nodes: Accessor<TrackrNode[]>;
  openNode: (n: TrackrNode) => void;
  setAllBlocks: Setter<ContainerBlock[]>;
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
  createFromPageTemplate: (tpl: PageTemplate, parent: TrackrNode | null, title: string) => Promise<void>;
  tileOnLayoutParent: (parent: TrackrNode, page: TrackrNode) => Promise<boolean>;
}

export function createModalSubmitActions(deps: ModalSubmitDeps) {
  const {
    allBlocks, client, commitBlock, formsByModelId,
    instantiateTemplateIntoContainer, models, nodes, openNode, setAllBlocks,
    setNewPageModal, setCreateModal, setExpanded, setFormsByModelId, setModalError,
    setModelModal, setModels, setNodes, showToast, workspace, pageTemplates,
    createFromPageTemplate, tileOnLayoutParent,
  } = deps;

  async function submitNewPageModal(cm: Accessor<NewPageModalState>, title: string, opts: NewPageChoice) {
    const ws = workspace();
    if (!ws) return;
    setModalError("");
    const parentId = cm().parentId;
    const parent = parentId !== null ? (nodes().find((n) => n.id === parentId) ?? null) : null;
    try {
      if (opts.view === "text" || opts.view === "canvas") {
        const tpl = opts.view === "text" && opts.pageTemplateId
          ? pageTemplates().find((t) => t.id === opts.pageTemplateId)
          : undefined;
        if (tpl) {
          await createFromPageTemplate(tpl, parent, title);
        } else {
          const canvas = opts.view === "canvas";
          const created = await client().createNode(ws.id, {
            title,
            kind: "doc",
            parent_id: parentId,
            body_md: canvas ? emptyCanvasJson() : "",
            ...(canvas ? { view_mode: "canvas", props: { source_format: "obsidian_canvas", icon: "❖" } } : {}),
          });
          setNodes((prev) => [...prev, created]);
          if (parent) await tileOnLayoutParent(parent, created);
          openNode(created);
        }
        if (parentId !== null) setExpanded((prev) => ({ ...prev, [parentId]: true }));
        setNewPageModal(null);
        return;
      }
      const isDb = opts.view === "collection";
      const created = await client().createNode(ws.id, {
        title,
        kind: "container",
        parent_id: cm().parentId,
        view_mode: isDb ? "collection" : "layout",
      });
      setNodes((prev) => [...prev, created]);

      const addedBlocks: ContainerBlock[] = [];
      if (isDb) {
        const chosenPreset = opts?.presetId
          ? COLLECTION_PRESETS.find((p) => p.id === opts.presetId)
          : undefined;
        const starterViews =
          chosenPreset?.views && chosenPreset.views.length > 0
            ? chosenPreset.views
            : [
                {
                  id: "default",
                  name: "Table",
                  type: "table" as const,
                  filters: [],
                  sortField: "title",
                  sortDir: "asc" as const,
                },
              ];
        const dbBlock = await client().upsertBlock(ws.id, created.id, {
          kind: "collection",
          config_dcf: encodeFlatDcf({
            title,
            scope: "local",
            model: opts?.model ?? "",
            models: opts?.model ?? "",
            view: starterViews[0].type,
            active_view: starterViews[0].id,
            open_in: opts?.openIn ?? chosenPreset?.defaultOpenIn ?? "center",
            views_json: JSON.stringify(starterViews),
            fields_json:
              chosenPreset && chosenPreset.fields.length > 0
                ? JSON.stringify(chosenPreset.fields)
                : "",
            item_templates_json:
              chosenPreset?.templates && chosenPreset.templates.length > 0
                ? JSON.stringify(chosenPreset.templates)
                : "",
          }),
          x: 0,
          y: 0,
          w: 12,
          h: 8,
        });
        addedBlocks.push(dbBlock);
      } else if (opts?.templateId) {
        await instantiateTemplateIntoContainer(created.id, opts.templateId);
      } else if (opts?.blueprintId) {
        const bp = opts.blueprintId;
        const newDocs: TrackrNode[] = [];
        const makeNoteBlock = async (noteTitle: string, md: string, y: number) => {
          const doc = await client().createNode(ws.id, {
            title: noteTitle,
            kind: "doc",
            parent_id: created.id,
            body_md: md,
            models: [],
            props: {},
          });
          newDocs.push(doc);
          const blk = await client().upsertBlock(ws.id, created.id, {
            kind: PAGE_TILE,
            x: 0,
            y,
            w: 12,
            h: 4,
            config_dcf: encodeFlatDcf({ title: noteTitle, node_id: String(doc.id) }),
          });
          addedBlocks.push(blk);
        };
        const makePresetColBlock = async (
          presetKey: string,
          colTitle: string,
          y: number,
          openInMode?: "center" | "side" | "full",
        ) => {
          const pr =
            COLLECTION_PRESETS.find((p) => p.id === presetKey) ?? COLLECTION_PRESETS[1];
          const views = pr.views ?? [];
          const blk = await client().upsertBlock(ws.id, created.id, {
            kind: "collection",
            x: 0,
            y,
            w: 12,
            h: 6,
            config_dcf: encodeFlatDcf({
              title: colTitle,
              scope: "local",
              view: views[0]?.type ?? "table",
              active_view: views[0]?.id ?? "default",
              open_in: openInMode ?? pr.defaultOpenIn ?? "center",
              views_json: views.length > 0 ? JSON.stringify(views) : "",
              fields_json: pr.fields.length > 0 ? JSON.stringify(pr.fields) : "",
              item_templates_json:
                pr.templates && pr.templates.length > 0
                  ? JSON.stringify(pr.templates)
                  : "",
            }),
          });
          addedBlocks.push(blk);
        };

        if (bp === "project_hub") {
          addedBlocks.push(
            await client().upsertBlock(ws.id, created.id, {
              kind: "button",
              x: 0,
              y: 0,
              w: 4,
              h: 1,
              config_dcf: encodeFlatDcf({
                label: "＋ New Task",
                action: "create",
                kind: "item",
              }),
            }),
          );
          await makePresetColBlock("tasks", "Tasks", 1, "center");
          await makeNoteBlock(
            "Project Brief",
            "## Goals\n- [ ] Define milestones\n- [ ] Ship v1\n\n## Key Links & Notes\n",
            7,
          );
        } else if (bp === "personal_hq") {
          addedBlocks.push(
            await client().upsertBlock(ws.id, created.id, {
              kind: "button",
              x: 0,
              y: 0,
              w: 4,
              h: 1,
              config_dcf: encodeFlatDcf({
                label: "◷ Open Today's Note",
                action: "daily",
              }),
            }),
          );
          await makeNoteBlock(
            "Daily Focus",
            "## Top 3 Today\n- [ ] \n- [ ] \n- [ ] \n",
            1,
          );
          await makePresetColBlock("tasks", "Priorities", 5, "center");
        } else if (bp === "wiki") {
          await makeNoteBlock(
            "Index & Overview",
            "Welcome to your Wiki. Type `[[` to link entries or `/` to insert callouts, tables, and templates.\n",
            0,
          );
          await makePresetColBlock("characters", "Entries", 4, "full");
        } else if (bp === "crm_pipeline") {
          addedBlocks.push(
            await client().upsertBlock(ws.id, created.id, {
              kind: "button",
              x: 0,
              y: 0,
              w: 4,
              h: 1,
              config_dcf: encodeFlatDcf({
                label: "＋ New Lead",
                action: "create",
                kind: "item",
              }),
            }),
          );
          await makePresetColBlock("crm", "Pipeline", 1, "side");
          await makeNoteBlock(
            "Outreach Playbook",
            "## Follow-up Cadence\n- [ ] Day 1: Intro note\n- [ ] Day 4: Check-in\n",
            7,
          );
        }
        if (newDocs.length > 0) {
          setNodes((prev) => [...prev, ...newDocs]);
        }
      }

      if (addedBlocks.length > 0) {
        setAllBlocks((prev) => [...prev, ...addedBlocks]);
      }
      if (parent) {
        await tileOnLayoutParent(parent, created);
        setExpanded((prev) => ({ ...prev, [parent.id]: true }));
      }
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
      const liveTplNode = tpl?.nodeId
        ? nodes().find((n) => n.id === tpl.nodeId)
        : undefined;
      const tplMetaProps: Record<string, PropValue> = {};
      if (tpl) {
        const srcProps = liveTplNode ? liveTplNode.props : (tpl.props ?? {});
        for (const key of [
          "_surface",
          "full_width",
          "icon",
          "page_view",
          "source_format",
        ]) {
          if (srcProps[key] !== undefined) tplMetaProps[key] = srcProps[key];
        }
        if (tpl.icon && tplMetaProps.icon === undefined) {
          tplMetaProps.icon = tpl.icon;
        }
      }
      const finalProps: Record<string, PropValue> = {
        ...tplMetaProps,
        ...data.props,
      };
      delete finalProps._collection_template;
      delete finalProps._page_template;

      const finalModels = data.model
        ? [data.model]
        : liveTplNode && liveTplNode.models.length > 0
          ? liveTplNode.models
          : [];

      const tplView = liveTplNode ? explicitView(liveTplNode) : tpl ? templateView(tpl.props, tpl.view) : null;
      const view = data.view ?? tplView;
      let created = await client().createNode(ws.id, {
        title: data.title,
        kind: data.kind,
        parent_id: cm().parentId,
        body_md: view === "canvas" && !data.body_md.trim() ? emptyCanvasJson() : data.body_md,
        ...(view ? { view_mode: view } : {}),
        models: finalModels,
        props: finalProps,
      });
      // A row made as a collection holds its own table of child pages.
      if (view === "collection" && !liveTplNode) {
        const colBlock = await client().upsertBlock(ws.id, created.id, {
          kind: "collection",
          config_dcf: encodeFlatDcf(fullPageCollectionConfig(data.title)),
          x: 0,
          y: 0,
          w: 12,
          h: 8,
        });
        setAllBlocks((prev) => [...prev, colBlock]);
      }

      let extraNodes: TrackrNode[] = [];
      if (liveTplNode) {
        const cloned = await cloneNodeLayoutBlocks({
          client: client(),
          workspaceId: ws.id,
          sourceNodeId: liveTplNode.id,
          targetNodeId: created.id,
          allBlocks: allBlocks(),
          allNodes: nodes(),
        });
        if (cloned.createdBlocks.length > 0) {
          setAllBlocks((prev) => [...prev, ...cloned.createdBlocks]);
        }
        extraNodes = cloned.createdNodes;
        if (cloned.blockIdMap.size > 0 && created.body_md) {
          const remappedBody = remapEmbedMarkersInBody(
            created.body_md,
            cloned.blockIdMap,
          );
          if (remappedBody !== created.body_md) {
            created = await client().updateNode(ws.id, created.id, {
              body_md: remappedBody,
            });
          }
        }
      }

      setNodes((prev) => [...prev, created, ...extraNodes]);
      if (!opts?.keepOpen) setCreateModal(null);
      showToast(
        tpl
          ? `Created "${created.title}" from "${tpl.name}"`
          : `Created "${created.title}"`,
      );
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

      let form: ModelForm | null = null;
      try {
        form = await client().getModelForm(ws.id, saved.name, saved.scope_node_id);
      } catch {
        // Older server binary without %20 URL decoding or scope query -> ignore
      }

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
      if (form) nextFormsById[saved.id] = form;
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
