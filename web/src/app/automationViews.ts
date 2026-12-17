// What the automation screens offer: the collections and pages an
// automation can target, opening the editor, and the Automations page props.

import { createMemo, type Accessor, type Setter } from "solid-js";
import { isInternalPropKey, isTemplateNode, isTrashedNode, parseFlatDcf, resolveBlobUrl, type MatchPreview, type PageBlock, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import type { Automation } from "../automations/model";
import type { AutomationsPageProps } from "../AutomationsView";
import type { createAutomationActions } from "./automationActions";
import type { AutoModalState } from "./modalState";

export interface AutomationViewDeps {
  allBlocks: Accessor<PageBlock[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  treePages: Accessor<TrackrNode[]>;
  activeUrl: Accessor<string>;
  workspace: Accessor<Workspace | null>;
  autoActions: ReturnType<typeof createAutomationActions>;
  setAutoModal: Setter<AutoModalState | null>;
  nodes: Accessor<TrackrNode[]>;
  automations: Accessor<Automation[]>;
  openIntakeForm: (a: Automation) => void;
  openNode: (n: TrackrNode) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  client: () => TrackrClient;
}

export function createAutomationViews(deps: AutomationViewDeps) {
  const {
    allBlocks, nodesById, treePages, activeUrl, workspace, autoActions, setAutoModal, nodes,
    automations, openIntakeForm, openNode, showToast, client,
  } = deps;

  /** Collection blocks a trigger or step can pick pages from (value: the block id). */
  const automationCollectionBlocks = createMemo(() =>
    allBlocks()
      .filter((b) => b.kind === "collection")
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const host = nodesById().get(b.container_id);
        return { value: String(b.id), label: `${cfg.title || cfg.collection_tag || "Collection"}${host ? ` · ${host.title}` : ""}` };
      })
      .sort((a, b) => a.label.localeCompare(b.label)),
  );
  /** Field names filters can read: the pages' properties, and title, created and edited times. */
  const automationFields = createMemo(() => {
    const keys = new Set<string>();
    for (const n of nodes()) for (const k of Object.keys(n.props)) if (!isInternalPropKey(k)) keys.add(k);
    return ["title", "created_at", "updated_at", ...[...keys].sort((a, b) => a.localeCompare(b))];
  });
  /** The pages a scope and filters pick now (read only, on home). */
  function automationPreview(spec: Record<string, unknown>): Promise<MatchPreview> {
    const ws = workspace();
    if (!ws) return Promise.resolve({ items: [], total: 0, templated: 0 });
    return client().previewMatches(ws.id, spec);
  }

  const automationCollections = createMemo(() => {
    const seen = new Map<string, string>();
    for (const b of allBlocks()) {
      if (b.kind !== "collection") continue;
      const cfg = parseFlatDcf(b.config_dcf);
      const tag = cfg.collection_tag;
      if (!tag || seen.has(tag)) continue;
      const host = nodesById().get(b.container_id);
      seen.set(tag, `${cfg.title || tag}${host ? ` · ${host.title}` : ""}`);
    }
    return [...seen].map(([value, label]) => ({ value, label }));
  });
  const automationPageOptions = createMemo(() => treePages().map((c) => ({ value: String(c.id), label: c.title })));
  const automationHookUrl = (a: Automation) => `${activeUrl().replace(/\/+$/, "")}/api/v1/workspaces/${workspace()?.id ?? 0}/hooks/${a.id}`;
  const automationFormUrl = (a: Automation) => `${window.location.origin}${window.location.pathname}#form=${a.id}`;
  /** containerId: where a new automation lives (default: the active container). */
  function openAutomationEditor(initial: Automation | null, containerId?: number) {
    void autoActions.refreshSecrets();
    setAutoModal({ open: true, initial, containerId });
  }
  /** Pages a report file can be attached to. */
  const automationPages = createMemo(() =>
    nodes()
      .filter((n) => !isTemplateNode(n) && !isTrashedNode(n))
      .map((n) => {
        const parent = n.parent_id !== null ? nodesById().get(n.parent_id) : undefined;
        return { value: String(n.id), label: parent ? `${n.title} · ${parent.title}` : n.title };
      })
      .sort((a, b) => a.label.localeCompare(b.label)),
  );
  /** Props of the Automations page and of page settings → Automations, for one page. */
  function automationPageProps(containerId: () => number | null): AutomationsPageProps {
    return {
      get automations() { return automations(); },
      get runs() { return autoActions.runs(); },
      get secrets() { return autoActions.secrets(); },
      get allNodes() { return nodes(); },
      get containerId() { return containerId(); },
      containerTitle: (id) => nodesById().get(id)?.title,
      hookUrl: automationHookUrl,
      formUrl: automationFormUrl,
      fileUrl: (url) => resolveBlobUrl(activeUrl(), url),
      onMount: () => {
        void autoActions.refreshRuns();
        void autoActions.refreshSecrets();
      },
      onNew: () => openAutomationEditor(null, containerId() ?? undefined),
      onEdit: (a) => openAutomationEditor(a),
      onRun: (a) => autoActions.runById(a.id),
      onToggle: (a) => void autoActions.toggle(a),
      onDelete: (a) => void autoActions.remove(a),
      onOpenForm: (a) => openIntakeForm(a),
      pageTitle: (id) => nodesById().get(id)?.title,
      onOpenItem: (id) => {
        const n = nodesById().get(id);
        if (n) openNode(n);
        else showToast("That page no longer exists");
      },
      onSaveSecret: (name, value) => autoActions.saveSecret(name, value),
      onDeleteSecret: (name) => void autoActions.removeSecret(name),
      onNotify: (msg) => showToast(msg),
    };
  }

  return {
    automationCollections, automationPageOptions, openAutomationEditor, automationPages,
    automationPageProps, automationCollectionBlocks, automationFields, automationPreview,
  };
}
