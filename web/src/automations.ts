import {
  encodeFlatDcf,
  parseFlatDcf,
  type ContainerBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
} from "./api";

export type AutomationTriggerKind = "manual" | "webhook" | "node.created" | "prop.changed";

export interface AutomationTrigger {
  kind: AutomationTriggerKind;
  model?: string;
  field?: string;
  equals?: string;
}

export interface AutomationInput {
  id: string;
  name: string;
  label: string;
  type: "text" | "number" | "date" | "select";
  choices?: string;
  defaultVal?: string;
}

export type AutomationStepKind =
  | "create_item"
  | "create_container"
  | "update_prop"
  | "webhook"
  | "notify";

export interface AutomationStep {
  id: string;
  kind: AutomationStepKind;
  // create_item / create_container
  containerId?: number;
  templateId?: number;
  nodeKind?: "item" | "doc";
  model?: string;
  title?: string;
  body?: string;
  props?: Record<string, string>;
  // update_prop
  target?: "trigger" | "prev_step" | "matching";
  matchModel?: string;
  matchField?: string;
  matchValue?: string;
  propKey?: string;
  propValue?: string;
  // webhook output
  url?: string;
  payloadJson?: string;
  // notify output
  message?: string;
}

export interface AutomationDef {
  id: number; // backed by ContainerBlock.id (kind = "automation")
  name: string;
  description: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  inputs: AutomationInput[];
  steps: AutomationStep[];
}

export interface AutomationRunLog {
  id: string;
  automationId: number;
  automationName: string;
  ranAt: string;
  ok: boolean;
  summary: string;
  outputs: string[];
  createdNodes: TrackrNode[];
}

export function parseAutomationBlock(block: ContainerBlock): AutomationDef | null {
  if (block.kind !== "automation") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.automation_json) return null;
  try {
    const parsed = JSON.parse(cfg.automation_json) as Omit<AutomationDef, "id">;
    return {
      id: block.id,
      name: parsed.name || cfg.title || "Untitled Automation",
      description: parsed.description || "",
      enabled: parsed.enabled !== false,
      trigger: parsed.trigger || { kind: "manual" },
      inputs: Array.isArray(parsed.inputs) ? parsed.inputs : [],
      steps: Array.isArray(parsed.steps) ? parsed.steps : [],
    };
  } catch {
    return null;
  }
}

export function encodeAutomationConfig(def: Omit<AutomationDef, "id">): string {
  return encodeFlatDcf({
    title: def.name,
    automation_json: JSON.stringify(def),
  });
}

function todayIso(): string {
  const d = new Date();
  const p = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function renderTemplate(
  tpl: string | undefined,
  ctx: {
    inputs: Record<string, string>;
    triggerNode?: TrackrNode;
    stepNodes: TrackrNode[];
    containerTitle?: string;
  },
): string {
  if (!tpl) return "";
  return tpl.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, rawExpr: string) => {
    const expr = rawExpr.trim();
    if (expr === "today") return todayIso();
    if (expr === "now") return new Date().toISOString();
    if (expr === "container.title") return ctx.containerTitle ?? "";
    if (expr.startsWith("input.")) {
      return ctx.inputs[expr.slice(6)] ?? "";
    }
    if (expr.startsWith("trigger.")) {
      const sub = expr.slice(8);
      if (!ctx.triggerNode) return "";
      if (sub === "id") return String(ctx.triggerNode.id);
      if (sub === "title") return ctx.triggerNode.title;
      if (sub === "kind") return ctx.triggerNode.kind;
      const pv = ctx.triggerNode.props[sub];
      return pv !== undefined ? String(pv) : "";
    }
    const stepMatch = expr.match(/^step\.(\d+)\.(.+)$/);
    if (stepMatch) {
      const idx = Number(stepMatch[1]) - 1;
      const sn = ctx.stepNodes[idx];
      if (!sn) return "";
      const sub = stepMatch[2];
      if (sub === "id") return String(sn.id);
      if (sub === "title") return sn.title;
      const pv = sn.props[sub];
      return pv !== undefined ? String(pv) : "";
    }
    return "";
  });
}

function coerceAutoProp(raw: string): PropValue {
  const t = raw.trim();
  if (t === "true") return true;
  if (t === "false") return false;
  if (t !== "" && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

export async function executeAutomation(args: {
  automation: AutomationDef;
  client: TrackrClient;
  workspaceId: number;
  activeContainerId: number | null;
  allNodes: TrackrNode[];
  inputs: Record<string, string>;
  triggerNode?: TrackrNode;
  onNodesChanged: (nextNodes: TrackrNode[]) => void;
  onNotify: (msg: string) => void;
  applyTemplate?: (containerId: number, templateId: number) => Promise<void>;
}): Promise<AutomationRunLog> {
  const outputs: string[] = [];
  const createdNodes: TrackrNode[] = [];
  const stepNodes: TrackrNode[] = [];
  let workingNodes = [...args.allNodes];
  let lastCreatedContainerId: number | null = null;

  const activeContainer = workingNodes.find((n) => n.id === args.activeContainerId);

  const tplCtx = () => ({
    inputs: args.inputs,
    triggerNode: args.triggerNode,
    stepNodes,
    containerTitle: activeContainer?.title ?? "",
  });

  try {
    for (const step of args.automation.steps) {
      if (step.kind === "create_container") {
        const title = renderTemplate(step.title || "New Container", tplCtx()) || "New Container";
        const parentId = step.containerId || args.activeContainerId || null;
        const created = await args.client.createNode(args.workspaceId, {
          title,
          kind: "container",
          parent_id: parentId,
        });
        workingNodes = [...workingNodes, created];
        createdNodes.push(created);
        stepNodes.push(created);
        lastCreatedContainerId = created.id;
        args.onNodesChanged(workingNodes);
        if (step.templateId && args.applyTemplate) {
          await args.applyTemplate(created.id, step.templateId);
          outputs.push(`Created container "${created.title}" from template`);
        } else {
          outputs.push(`Created container "${created.title}"`);
        }
      } else if (step.kind === "create_item") {
        const title = renderTemplate(step.title || "New Item", tplCtx()) || "New Item";
        const body = renderTemplate(step.body || "", tplCtx());
        const parentId = step.containerId || lastCreatedContainerId || args.activeContainerId || null;
        const propsOut: Record<string, PropValue> = {};
        if (step.props) {
          for (const [k, v] of Object.entries(step.props)) {
            const resolved = renderTemplate(v, tplCtx());
            if (k.trim() && resolved !== "") {
              propsOut[k.trim()] = coerceAutoProp(resolved);
            }
          }
        }
        const created = await args.client.createNode(args.workspaceId, {
          title,
          kind: step.nodeKind || "item",
          parent_id: parentId,
          body_md: body,
          models: step.model ? [step.model] : [],
          props: propsOut,
        });
        workingNodes = [...workingNodes, created];
        createdNodes.push(created);
        stepNodes.push(created);
        args.onNodesChanged(workingNodes);
        outputs.push(`Created ${step.model || step.nodeKind || "item"} "${created.title}"`);
      } else if (step.kind === "update_prop") {
        const key = (step.propKey || "").trim();
        const rawVal = renderTemplate(step.propValue || "", tplCtx());
        if (!key) continue;
        const val = coerceAutoProp(rawVal);

        let targets: TrackrNode[] = [];
        if (step.target === "trigger" && args.triggerNode) {
          targets = [args.triggerNode];
        } else if (step.target === "prev_step" && stepNodes.length > 0) {
          targets = [stepNodes[stepNodes.length - 1]];
        } else {
          targets = workingNodes.filter((n) => {
            if (step.containerId && n.parent_id !== step.containerId) return false;
            if (step.matchModel && !n.models.includes(step.matchModel)) return false;
            if (step.matchField) {
              const actual = String(n.props[step.matchField] ?? "").toLowerCase();
              const expected = renderTemplate(step.matchValue || "", tplCtx()).toLowerCase();
              if (actual !== expected) return false;
            }
            return n.kind !== "container";
          });
        }

        let updatedCount = 0;
        for (const t of targets) {
          const updated = await args.client.updateNode(args.workspaceId, t.id, {
            props: { [key]: val },
          });
          workingNodes = workingNodes.map((n) => (n.id === updated.id ? updated : n));
          updatedCount += 1;
        }
        if (updatedCount > 0) args.onNodesChanged(workingNodes);
        outputs.push(`Updated ${key} = ${String(val)} on ${updatedCount} item(s)`);
      } else if (step.kind === "webhook") {
        const url = renderTemplate(step.url || "", tplCtx()).trim();
        if (!url) continue;
        const rawPayload = step.payloadJson?.trim()
          ? renderTemplate(step.payloadJson, tplCtx())
          : JSON.stringify({
              automation: args.automation.name,
              inputs: args.inputs,
              trigger: args.triggerNode
                ? { id: args.triggerNode.id, title: args.triggerNode.title, props: args.triggerNode.props }
                : null,
              created: createdNodes.map((n) => ({ id: n.id, title: n.title })),
            });
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawPayload,
        });
        outputs.push(`Webhook POST → ${res.status} (${url})`);
      } else if (step.kind === "notify") {
        const msg = renderTemplate(step.message || `Ran "${args.automation.name}"`, tplCtx());
        args.onNotify(msg);
        outputs.push(`Notify: ${msg}`);
      }
    }

    const summary = outputs.length > 0 ? outputs.join(" · ") : `Completed "${args.automation.name}"`;
    if (!args.automation.steps.some((s) => s.kind === "notify")) {
      args.onNotify(summary);
    }

    return {
      id: `run_${Date.now().toString(36)}`,
      automationId: args.automation.id,
      automationName: args.automation.name,
      ranAt: new Date().toLocaleTimeString(),
      ok: true,
      summary,
      outputs,
      createdNodes,
    };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    args.onNotify(`Automation error: ${err}`);
    return {
      id: `run_${Date.now().toString(36)}`,
      automationId: args.automation.id,
      automationName: args.automation.name,
      ranAt: new Date().toLocaleTimeString(),
      ok: false,
      summary: err,
      outputs: [...outputs, `Error: ${err}`],
      createdNodes,
    };
  }
}
