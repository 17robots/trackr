import type { ConnectionInfo, IntegrationPackInfo } from "../api";

const AI_PROVIDER_IDS = new Set([
  "openai",
  "anthropic",
  "gemini",
  "ollama",
  "lmstudio",
  "local_ai",
  "openrouter",
  "groq",
  "mistral",
  "deepseek",
  "cohere",
  "xai",
  "perplexity",
  "bedrock",
  "azure_openai",
]);

const NON_AI_PROVIDER_IDS = new Set([
  "outlook",
  "google",
  "github",
  "slack",
  "discord",
  "linear",
  "todoist",
  "notion",
  "home_assistant",
  "rss",
  "jira",
  "trello",
  "asana",
  "airtable",
  "stripe",
  "twilio",
  "sendgrid",
  "dropbox",
  "box",
  "onedrive",
]);

const AI_NAME_RE = /\b(openai|gpt|anthropic|claude|gemini|ollama|lm[\s_-]?studio|local[\s_-]?ai|openrouter|groq|mistral|deepseek|vllm|llama|llm|ai)\b/i;
const NON_AI_NAME_RE = /\b(outlook|github|slack|discord|linear|todoist|notion|home[\s_-]?assistant|rss|gmail|calendar|google|jira|trello|asana|airtable|stripe)\b/i;

/**
 * Filters workspace connections down to AI-capable providers for the `ai_prompt`
 * step picker, preserving any already-selected value and gracefully falling back
 * to custom connections when no named AI providers are found.
 */
export function filterAiConnections(
  connections: readonly string[],
  opts?: {
    connectionInfos?: readonly ConnectionInfo[];
    integrationPacks?: readonly IntegrationPackInfo[];
    currentValue?: string;
  },
): string[] {
  const infos = opts?.connectionInfos ?? [];
  const packs = opts?.integrationPacks ?? [];
  const current = (opts?.currentValue ?? "").trim();

  const packIsAi = new Set<string>();
  for (const p of packs) {
    if (p.manifest?.ai || p.manifest?.category?.trim().toLowerCase() === "ai") {
      packIsAi.add(p.id.trim().toLowerCase());
    }
  }

  const infoByName = new Map<string, ConnectionInfo>();
  for (const c of infos) infoByName.set(c.name, c);

  const aiNames: string[] = [];
  const customFallback: string[] = [];

  for (const name of connections) {
    const info = infoByName.get(name);
    if (info) {
      const prov = (info.provider || "").trim().toLowerCase();
      if (AI_PROVIDER_IDS.has(prov) || packIsAi.has(prov)) {
        aiNames.push(name);
      } else if (!NON_AI_PROVIDER_IDS.has(prov)) {
        if (AI_NAME_RE.test(name) || prov === "custom") {
          customFallback.push(name);
        }
      }
      continue;
    }

    if (AI_NAME_RE.test(name)) {
      aiNames.push(name);
    } else if (!NON_AI_NAME_RE.test(name)) {
      customFallback.push(name);
    }
  }

  const out = aiNames.length > 0 ? [...aiNames] : [...customFallback];
  if (current && !out.includes(current)) {
    out.push(current);
  }
  return out;
}
