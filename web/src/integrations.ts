import {
  encodeFlatDcf,
  isInternalPropKey,
  isTemplateNode,
  parseFlatDcf,
  type ContainerBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
} from "./api";
import { renderTemplate } from "./automations";
import type { OutputDocSpec } from "./outputStudio";

/* ============================================================================
 * Container Inputs, Outputs & External Integrations (Persisted as ContainerBlocks)
 * ============================================================================ */

export type ContainerInputKind = "intake_form" | "webhook_in";

export interface InputFieldSpec {
  id: string;
  name: string;
  label: string;
  type: "text" | "number" | "date" | "select";
  choices?: string;
}

export interface ContainerInputDef {
  id: number; // ContainerBlock.id (kind = "input")
  containerId: number;
  name: string;
  kind: ContainerInputKind;
  enabled: boolean;
  description: string;
  targetModel?: string;
  targetCollectionTag?: string;
  fields: InputFieldSpec[];
  titleField?: string;
  bodyField?: string;
}

export type ContainerOutputKind =
  | "pdf"
  | "html"
  | "markdown"
  | "csv"
  | "json"
  | "webhook"
  | "discord"
  | "slack";

export type OutputLayout = "table" | "cards" | "document";
export type OutputPageSize = "letter" | "a4";
export type ContainerOutputEvent = "node.created" | "prop.changed" | "manual";

export interface ContainerOutputDef {
  id: number; // ContainerBlock.id (kind = "output")
  containerId: number;
  name: string;
  kind: ContainerOutputKind;
  enabled: boolean;
  event: ContainerOutputEvent;
  // Document / file generator options
  sourceCollectionTag?: string;
  layout?: OutputLayout;
  pageSize?: OutputPageSize;
  includeBody?: boolean;
  includeProps?: string;
  headerText?: string;
  footerText?: string;
  // Studio v2 dynamic document builder spec (blocks, tables, calculations, equations, params, style)
  docSpec?: OutputDocSpec;
  // Filter (shared by document outputs and prop.changed webhooks)
  filterField?: string;
  filterEquals?: string;
  // Outbound webhook options
  url: string;
  authHeader?: string;
  payloadTemplate?: string;
}

export function isDocumentOutputKind(kind: ContainerOutputKind): boolean {
  return (
    kind === "pdf" ||
    kind === "html" ||
    kind === "markdown" ||
    kind === "csv" ||
    kind === "json"
  );
}

export const OUTPUT_KIND_META: Record<
  ContainerOutputKind,
  { label: string; shortLabel: string; icon: string; ext?: string; category: "document" | "webhook" }
> = {
  pdf: { label: "PDF Report", shortLabel: "PDF", icon: "¶", ext: "pdf", category: "document" },
  html: { label: "HTML Page", shortLabel: "HTML", icon: "▤", ext: "html", category: "document" },
  markdown: { label: "Markdown Document", shortLabel: "Markdown", icon: "≡", ext: "md", category: "document" },
  csv: { label: "CSV Spreadsheet", shortLabel: "CSV", icon: "⊞", ext: "csv", category: "document" },
  json: { label: "JSON Snapshot", shortLabel: "JSON", icon: "◇", ext: "json", category: "document" },
  webhook: { label: "JSON Webhook", shortLabel: "Webhook", icon: "⇤", category: "webhook" },
  discord: { label: "Discord Webhook", shortLabel: "Discord", icon: "▣", category: "webhook" },
  slack: { label: "Slack Webhook", shortLabel: "Slack", icon: "◉", category: "webhook" },
};

export type IntegrationProvider =
  | "github"
  | "slack"
  | "discord"
  | "rest_api"
  | "linear"
  | "custom";

export type IntegrationDirection = "input" | "output" | "two_way";

export interface ContainerIntegrationDef {
  id: number; // ContainerBlock.id (kind = "integration")
  containerId: number;
  name: string;
  provider: IntegrationProvider;
  direction: IntegrationDirection;
  enabled: boolean;
  endpoint: string;
  authToken?: string;
  targetModel?: string;
  targetCollectionTag?: string;
  lastSyncAt?: string;
  lastStatus?: string;
}

export interface IntegrationPreset {
  provider: IntegrationProvider;
  label: string;
  icon: string;
  direction: IntegrationDirection;
  placeholderUrl: string;
  hint: string;
}

export const INTEGRATION_PRESETS: IntegrationPreset[] = [
  {
    provider: "github",
    label: "GitHub Issues",
    icon: "◈",
    direction: "input",
    placeholderUrl: "https://api.github.com/repos/owner/repo/issues?state=open&per_page=10",
    hint: "Pulls GitHub issues into this container as entries",
  },
  {
    provider: "slack",
    label: "Slack Webhook",
    icon: "◉",
    direction: "output",
    placeholderUrl: "https://hooks.slack.com/services/T000/B000/XXXX",
    hint: "Posts updates from this container to a Slack channel",
  },
  {
    provider: "discord",
    label: "Discord Webhook",
    icon: "▣",
    direction: "output",
    placeholderUrl: "https://discord.com/api/webhooks/...",
    hint: "Sends formatted updates to a Discord channel",
  },
  {
    provider: "rest_api",
    label: "REST JSON Feed",
    icon: "◎",
    direction: "input",
    placeholderUrl: "https://jsonplaceholder.typicode.com/todos?_limit=5",
    hint: "Imports items from any JSON array endpoint",
  },
  {
    provider: "linear",
    label: "Linear / Webhook",
    icon: "◈",
    direction: "two_way",
    placeholderUrl: "https://api.linear.app/graphql",
    hint: "Connect a Linear endpoint or custom sync relay",
  },
  {
    provider: "custom",
    label: "Custom HTTP",
    icon: "⇄",
    direction: "two_way",
    placeholderUrl: "https://example.com/webhook",
    hint: "Connect any external API, n8n, Make, or Zapier flow",
  },
];

/* --- Parsers & Encoders --- */

export function parseInputBlock(block: ContainerBlock): ContainerInputDef | null {
  if (block.kind !== "input") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.input_json) return null;
  try {
    const p = JSON.parse(cfg.input_json) as Omit<ContainerInputDef, "id" | "containerId">;
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Untitled Input",
      kind: p.kind === "webhook_in" ? "webhook_in" : "intake_form",
      enabled: p.enabled !== false,
      description: p.description || "",
      targetModel: p.targetModel || "",
      targetCollectionTag: p.targetCollectionTag || "",
      fields: Array.isArray(p.fields) ? p.fields : [],
      titleField: p.titleField || "title",
      bodyField: p.bodyField || "body",
    };
  } catch {
    return null;
  }
}

export function encodeInputConfig(def: Omit<ContainerInputDef, "id" | "containerId">): string {
  return encodeFlatDcf({
    title: def.name,
    input_json: JSON.stringify(def),
  });
}

const VALID_OUTPUT_KINDS: ContainerOutputKind[] = [
  "pdf",
  "html",
  "markdown",
  "csv",
  "json",
  "webhook",
  "discord",
  "slack",
];

export function parseOutputBlock(block: ContainerBlock): ContainerOutputDef | null {
  if (block.kind !== "output") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.output_json) return null;
  try {
    const p = JSON.parse(cfg.output_json) as Omit<ContainerOutputDef, "id" | "containerId">;
    const kind: ContainerOutputKind = VALID_OUTPUT_KINDS.includes(p.kind) ? p.kind : "webhook";
    const layout: OutputLayout =
      p.layout === "cards" || p.layout === "document" ? p.layout : "table";
    const pageSize: OutputPageSize = p.pageSize === "a4" ? "a4" : "letter";
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Untitled Output",
      kind,
      enabled: p.enabled !== false,
      event:
        p.event === "prop.changed" || p.event === "manual"
          ? p.event
          : isDocumentOutputKind(kind)
            ? "manual"
            : "node.created",
      sourceCollectionTag: p.sourceCollectionTag || "",
      layout,
      pageSize,
      includeBody: p.includeBody !== false,
      includeProps: p.includeProps || "",
      headerText: p.headerText || "",
      footerText: p.footerText || "",
      docSpec: p.docSpec && p.docSpec.version === 2 ? p.docSpec : undefined,
      filterField: p.filterField || "",
      filterEquals: p.filterEquals || "",
      url: p.url || "",
      authHeader: p.authHeader || "",
      payloadTemplate: p.payloadTemplate || "",
    };
  } catch {
    return null;
  }
}

export function encodeOutputConfig(def: Omit<ContainerOutputDef, "id" | "containerId">): string {
  return encodeFlatDcf({
    title: def.name,
    output_json: JSON.stringify(def),
  });
}

export function parseIntegrationBlock(block: ContainerBlock): ContainerIntegrationDef | null {
  if (block.kind !== "integration") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.integration_json) return null;
  try {
    const p = JSON.parse(cfg.integration_json) as Omit<
      ContainerIntegrationDef,
      "id" | "containerId"
    >;
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Integration",
      provider: p.provider || "custom",
      direction:
        p.direction === "input" || p.direction === "output" ? p.direction : "two_way",
      enabled: p.enabled !== false,
      endpoint: p.endpoint || "",
      authToken: p.authToken || "",
      targetModel: p.targetModel || "",
      targetCollectionTag: p.targetCollectionTag || "",
      lastSyncAt: p.lastSyncAt,
      lastStatus: p.lastStatus,
    };
  } catch {
    return null;
  }
}

export function encodeIntegrationConfig(
  def: Omit<ContainerIntegrationDef, "id" | "containerId">,
): string {
  return encodeFlatDcf({
    title: def.name,
    integration_json: JSON.stringify(def),
  });
}

/* --- Live Import Helpers (CSV & JSON) --- */

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export interface ImportedEntry {
  title: string;
  body_md: string;
  props: Record<string, PropValue>;
}

export function parseBulkImportText(raw: string): ImportedEntry[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // 1. JSON array or single JSON object
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const entries: ImportedEntry[] = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const title = String(
        rec.title ?? rec.name ?? rec.subject ?? rec.label ?? rec.id ?? "Imported Item",
      ).trim();
      const body_md = String(rec.body_md ?? rec.body ?? rec.description ?? rec.notes ?? "");
      const props: Record<string, PropValue> = {};
      for (const [k, v] of Object.entries(rec)) {
        if (
          k === "title" ||
          k === "name" ||
          k === "body_md" ||
          k === "body" ||
          k === "description" ||
          k === "notes"
        ) {
          continue;
        }
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          props[k] = v;
        } else if (Array.isArray(v)) {
          props[k] = v
            .map((x) => (typeof x === "object" && x && "name" in x ? String((x as { name: unknown }).name) : String(x)))
            .join(", ");
        }
      }
      entries.push({ title: title || "Imported Item", body_md, props });
    }
    return entries;
  }

  // 2. CSV (first line headers)
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]);
  const titleIdx = headers.findIndex((h) =>
    ["title", "name", "item", "task", "subject"].includes(h.toLowerCase()),
  );
  const bodyIdx = headers.findIndex((h) =>
    ["body", "body_md", "notes", "description"].includes(h.toLowerCase()),
  );
  const useTitleIdx = titleIdx >= 0 ? titleIdx : 0;

  const entries: ImportedEntry[] = [];
  for (let r = 1; r < lines.length; r++) {
    const cells = splitCsvLine(lines[r]);
    const title = (cells[useTitleIdx] ?? "").trim();
    if (!title) continue;
    const body_md = bodyIdx >= 0 ? (cells[bodyIdx] ?? "") : "";
    const props: Record<string, PropValue> = {};
    for (let c = 0; c < headers.length; c++) {
      if (c === useTitleIdx || c === bodyIdx) continue;
      const key = headers[c].trim();
      const val = (cells[c] ?? "").trim();
      if (!key || val === "") continue;
      if (val === "true") props[key] = true;
      else if (val === "false") props[key] = false;
      else if (/^-?\d+(\.\d+)?$/.test(val)) props[key] = Number(val);
      else props[key] = val;
    }
    entries.push({ title, body_md, props });
  }
  return entries;
}

/* --- Live Export Helpers (JSON / CSV / Markdown) --- */

export function buildContainerExport(
  container: TrackrNode,
  allNodes: TrackrNode[],
  format: "json" | "csv" | "markdown",
): string {
  const items = allNodes.filter(
    (n) => n.parent_id === container.id && n.kind !== "container" && !isTemplateNode(n),
  );
  if (format === "json") {
    return JSON.stringify(
      {
        container: container.title,
        exported_at: new Date().toISOString(),
        count: items.length,
        items: items.map((n) => ({
          id: n.id,
          title: n.title,
          models: n.models,
          props: n.props,
          body_md: n.body_md,
          updated_at: n.updated_at,
        })),
      },
      null,
      2,
    );
  }

  if (format === "markdown") {
    const parts = [`# ${container.title}\n`];
    for (const n of items) {
      parts.push(`## ${n.title}`);
      const propLines = Object.entries(n.props)
        .filter(([k, v]) => !k.startsWith("_") && v !== "")
        .map(([k, v]) => `- **${k}:** ${String(v)}`);
      if (propLines.length > 0) parts.push(propLines.join("\n"));
      if (n.body_md.trim()) parts.push(n.body_md.trim());
      parts.push("");
    }
    return parts.join("\n");
  }

  // CSV
  const propKeys = new Set<string>();
  for (const n of items) {
    for (const k of Object.keys(n.props)) {
      if (!isInternalPropKey(k)) propKeys.add(k);
    }
  }
  const cols = ["title", ...Array.from(propKeys), "body_md"];
  const esc = (v: string) =>
    v.includes(",") || v.includes('"') || v.includes("\n")
      ? `"${v.replace(/"/g, '""')}"`
      : v;
  const rows = [cols.map(esc).join(",")];
  for (const n of items) {
    rows.push(
      cols
        .map((c) => {
          if (c === "title") return esc(n.title);
          if (c === "body_md") return esc(n.body_md);
          return esc(String(n.props[c] ?? ""));
        })
        .join(","),
    );
  }
  return rows.join("\n");
}


export interface RenderedOutputDoc {
  content: string;
  mime: string;
  ext: string;
  filename: string;
  itemCount: number;
}


/* --- Live Outbound Output Firing (Webhook / Discord / Slack) --- */

export async function fireOutputWebhook(
  out: ContainerOutputDef,
  containerTitle: string,
  triggerNode?: TrackrNode,
): Promise<{ ok: boolean; detail: string }> {
  const url = out.url.trim();
  if (!url) return { ok: false, detail: "No destination URL configured" };

  let bodyStr: string;
  if (out.payloadTemplate?.trim()) {
    bodyStr = renderTemplate(out.payloadTemplate, {
      inputs: {},
      triggerNode,
      stepNodes: [],
      containerTitle,
    });
  } else if (out.kind === "discord") {
    const title = triggerNode ? triggerNode.title : `Test from ${containerTitle}`;
    const propSummary = triggerNode
      ? Object.entries(triggerNode.props)
          .filter(([k, v]) => !k.startsWith("_") && v !== "")
          .map(([k, v]) => `**${k}:** ${String(v)}`)
          .join(" · ")
      : "Trackr output test";
    bodyStr = JSON.stringify({
      content: `**[${containerTitle}]** ${title}${propSummary ? `\n${propSummary}` : ""}`,
    });
  } else if (out.kind === "slack") {
    const title = triggerNode ? triggerNode.title : `Test from ${containerTitle}`;
    bodyStr = JSON.stringify({
      text: `*[${containerTitle}]* ${title}`,
    });
  } else {
    bodyStr = JSON.stringify({
      event: out.event,
      container: containerTitle,
      timestamp: new Date().toISOString(),
      item: triggerNode
        ? {
            id: triggerNode.id,
            title: triggerNode.title,
            models: triggerNode.models,
            props: triggerNode.props,
            body_md: triggerNode.body_md,
          }
        : { title: "Test payload" },
    });
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (out.authHeader?.trim()) {
    const h = out.authHeader.trim();
    const colon = h.indexOf(":");
    if (colon > 0) {
      headers[h.slice(0, colon).trim()] = h.slice(colon + 1).trim();
    } else {
      headers.Authorization = h.startsWith("Bearer ") ? h : `Bearer ${h}`;
    }
  }

  try {
    const resp = await fetch(url, { method: "POST", headers, body: bodyStr });
    return {
      ok: resp.ok,
      detail: `HTTP ${resp.status} ${resp.statusText || ""}`.trim(),
    };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

/* --- Live Integration Sync / Test --- */

export async function runIntegrationSync(
  integ: ContainerIntegrationDef,
  ctx: {
    client: TrackrClient;
    workspaceId: number;
    container: TrackrNode;
    existingNodes: TrackrNode[];
  },
): Promise<{ ok: boolean; detail: string; created: TrackrNode[] }> {
  const url = integ.endpoint.trim();
  if (!url) return { ok: false, detail: "No endpoint URL set", created: [] };

  const headers: Record<string, string> = {};
  if (integ.authToken?.trim()) {
    const tok = integ.authToken.trim();
    headers.Authorization = tok.startsWith("Bearer ") || tok.startsWith("token ") ? tok : `Bearer ${tok}`;
  }

  // Outbound-only connectors (Slack / Discord) -> send test ping
  if (integ.direction === "output" || integ.provider === "slack" || integ.provider === "discord") {
    const payload =
      integ.provider === "discord"
        ? { content: `⇄ **Trackr connected** to **${ctx.container.title}** (${integ.name})` }
        : integ.provider === "slack"
          ? { text: `⇄ *Trackr connected* to *${ctx.container.title}* (${integ.name})` }
          : {
              source: "trackr",
              integration: integ.name,
              container: ctx.container.title,
              timestamp: new Date().toISOString(),
            };
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return {
        ok: resp.ok,
        detail: resp.ok
          ? `Sent test payload (HTTP ${resp.status})`
          : `Failed: HTTP ${resp.status}`,
        created: [],
      };
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
        created: [],
      };
    }
  }

  // Inbound / Two-way connectors (GitHub Issues, REST JSON Feed, Custom GET)
  try {
    const resp = await fetch(url, { method: "GET", headers });
    if (!resp.ok) {
      return { ok: false, detail: `Fetch failed: HTTP ${resp.status}`, created: [] };
    }
    const json = (await resp.json()) as unknown;
    const rawList = Array.isArray(json)
      ? json
      : json && typeof json === "object" && "items" in json && Array.isArray((json as { items: unknown }).items)
        ? (json as { items: unknown[] }).items
        : [json];

    const existingTitles = new Set(
      ctx.existingNodes
        .filter((n) => n.parent_id === ctx.container.id)
        .map((n) => n.title.trim().toLowerCase()),
    );
    const created: TrackrNode[] = [];

    for (const rawItem of rawList.slice(0, 25)) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const rec = rawItem as Record<string, unknown>;
      const title = String(rec.title ?? rec.name ?? rec.subject ?? rec.id ?? "").trim();
      if (!title || existingTitles.has(title.toLowerCase())) continue;

      const props: Record<string, PropValue> = {};
      if (integ.targetCollectionTag) props._collection = integ.targetCollectionTag;
      if (rec.html_url) props.Link = String(rec.html_url);
      else if (rec.url && typeof rec.url === "string") props.Link = rec.url;
      if (rec.state && typeof rec.state === "string") props.Status = rec.state;
      if (typeof rec.completed === "boolean") props.Done = rec.completed;
      if (Array.isArray(rec.labels) && rec.labels.length > 0) {
        props.Tags = rec.labels
          .map((l) => (typeof l === "object" && l && "name" in l ? String((l as { name: unknown }).name) : String(l)))
          .join(", ");
      }
      if (rec.number !== undefined) props.ExternalId = `#${String(rec.number)}`;

      const body = typeof rec.body === "string" ? rec.body : "";
      const node = await ctx.client.createNode(ctx.workspaceId, {
        title,
        kind: "item",
        parent_id: ctx.container.id,
        models: integ.targetModel ? [integ.targetModel] : [],
        props,
        body_md: body,
      });
      existingTitles.add(title.toLowerCase());
      created.push(node);
    }

    return {
      ok: true,
      detail:
        created.length > 0
          ? `Synced ${created.length} new ${created.length === 1 ? "entry" : "entries"}`
          : `Connected (HTTP ${resp.status}) — already up to date`,
      created,
    };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
      created: [],
    };
  }
}
