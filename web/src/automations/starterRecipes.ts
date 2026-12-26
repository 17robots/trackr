import type { ConnectionInputDef, IntegrationPackInfo, IntegrationStarterRecipe } from "../api";
import type { AutomationDraft, AutomationStep, AutomationTrigger } from "./model";

export interface StarterRecipeItem {
  id: string;
  name: string;
  description: string;
  category: string;
  draft: AutomationDraft;
}

function replaceConnectionPlaceholder(val: unknown, connName: string): unknown {
  if (typeof val === "string") {
    return val.replace(/__CONNECTION__/g, connName);
  }
  if (Array.isArray(val)) {
    return val.map((item) => replaceConnectionPlaceholder(item, connName));
  }
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = replaceConnectionPlaceholder(v, connName);
    }
    return out;
  }
  return val;
}

function manifestRecipeToItem(r: IntegrationStarterRecipe, connName: string): StarterRecipeItem {
  const name = r.name.replace(/__CONNECTION__/g, connName);
  const description = r.description.replace(/__CONNECTION__/g, connName);
  const trigger = replaceConnectionPlaceholder(r.trigger, connName) as AutomationTrigger;
  const steps = replaceConnectionPlaceholder(r.steps, connName) as AutomationStep[];
  return {
    id: r.id,
    name,
    description,
    category: r.category || "Starter",
    draft: {
      name,
      description,
      enabled: true,
      trigger,
      inputs: [],
      steps,
    },
  };
}

function aiStarterRecipes(connName: string, label: string): StarterRecipeItem[] {
  return [
    {
      id: `${label}_summarize_note`,
      name: `AI Summarize New Notes (${connName})`,
      description: `Automatically summarizes new notes with ${connName} and appends a TL;DR block.`,
      category: "AI",
      draft: {
        name: `AI Summarize New Notes (${connName})`,
        description: `Runs ${connName} when a new page is created and appends a concise summary.`,
        enabled: true,
        trigger: { kind: "manual", pageContext: true },
        inputs: [],
        steps: [
          {
            kind: "ai_prompt",
            connection: connName,
            mode: "summarize",
            prompt: "Summarize this note into 3-5 crisp bullet points:\n\nTitle: {{item.title}}\n\n{{item.body}}",
            maxTokens: 768,
          },
          {
            kind: "update_item",
            target: "item",
            body: "{{item.body}}\n\n## AI Summary\n{{steps.1.text}}",
          },
          {
            kind: "notify",
            message: "Added AI summary to {{item.title}}",
          },
        ],
      },
    },
    {
      id: `${label}_extract_tasks`,
      name: `Extract Action Items with AI (${connName})`,
      description: `Pulls concrete to-do checkboxes from any note or meeting transcript using ${connName}.`,
      category: "AI",
      draft: {
        name: `Extract Action Items with AI (${connName})`,
        description: `Uses ${connName} to extract Markdown tasks from the current page.`,
        enabled: true,
        trigger: { kind: "manual", pageContext: true },
        inputs: [],
        steps: [
          {
            kind: "ai_prompt",
            connection: connName,
            mode: "tasks",
            prompt: "Extract all concrete next steps and action items as Markdown checkboxes (`- [ ] ...`):\n\n{{item.body}}",
            maxTokens: 768,
          },
          {
            kind: "update_item",
            target: "item",
            body: "{{item.body}}\n\n## Action Items\n{{steps.1.text}}",
          },
        ],
      },
    },
    {
      id: `${label}_vault_digest`,
      name: `Daily Vault Brief (${connName})`,
      description: `Every morning at 8:00 AM, uses Ask Vault retrieval + ${connName} to create a brief note.`,
      category: "AI",
      draft: {
        name: `Daily Vault Brief (${connName})`,
        description: `Creates a daily morning summary grounded in your vault notes.`,
        enabled: true,
        trigger: { kind: "schedule", every: "day", at: "08:00" },
        inputs: [],
        steps: [
          {
            kind: "ai_prompt",
            connection: connName,
            includeVaultSearch: true,
            searchQuery: "priority tasks roadmap deadlines",
            prompt: "Write a concise morning briefing highlighting key active priorities and upcoming deadlines. Cite notes with [[Page Title]].",
            maxTokens: 1024,
          },
          {
            kind: "create_item",
            title: "Daily Brief — {{today}}",
            body: "{{steps.1.text}}",
          },
        ],
      },
    },
  ];
}

function matchSavedInputId(
  connName: string,
  eventKind: string,
  connectionInputs?: readonly ConnectionInputDef[],
): number | undefined {
  if (!connectionInputs || connectionInputs.length === 0) return undefined;
  const exact = connectionInputs.find(
    (inp) => inp.connection_name === connName && inp.event_kind === eventKind,
  );
  if (exact) return exact.id;
  return undefined;
}

/** Curated 1-click starter automation recipes for any newly connected account. */
export function getStarterRecipesForConnection(
  connName: string,
  provider: string,
  pack?: IntegrationPackInfo,
  connectionInputs?: readonly ConnectionInputDef[],
): StarterRecipeItem[] {
  const fromManifest = (pack?.manifest?.starter_recipes ?? []).map((r) =>
    manifestRecipeToItem(r, connName),
  );
  if (fromManifest.length > 0) return fromManifest;

  if (
    provider === "ollama" ||
    provider === "anthropic" ||
    provider === "openai" ||
    provider === "gemini" ||
    Boolean(pack?.manifest?.ai)
  ) {
    return aiStarterRecipes(connName, provider);
  }

  switch (provider) {
    case "github":
      return [
        {
          id: "github_sync_issues",
          name: `Sync GitHub Issues (${connName})`,
          description: "Polls new GitHub issues on a schedule and creates Trackr task pages automatically.",
          category: "Developer",
          draft: {
            name: `Sync GitHub Issues (${connName})`,
            description: "Imports open repository issues into Trackr pages.",
            enabled: true,
            trigger: { kind: "connection_event", connection: connName, providerEvent: "github_issues", pollInterval: 10 },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Title}}",
                body: "{{input.Body}}\n\nSource: {{input.URL}}",
                props: { status: "Todo", source: "GitHub", url: "{{input.URL}}" },
              },
            ],
          },
        },
        {
          id: "github_issue_notify",
          name: `Notify on New GitHub PRs (${connName})`,
          description: "Shows a Trackr notification whenever new repository activity arrives.",
          category: "Developer",
          draft: {
            name: `Notify on New GitHub PRs (${connName})`,
            description: "Keeps you updated on incoming repository activity.",
            enabled: true,
            trigger: { kind: "connection_event", connection: connName, providerEvent: "github_issues", pollInterval: 15 },
            inputs: [],
            steps: [{ kind: "notify", message: "GitHub: {{input.Title}} ({{input.URL}})" }],
          },
        },
      ];

    case "outlook":
      return [
        {
          id: "outlook_mail_to_inbox",
          name: `Capture Outlook Emails to Notes (${connName})`,
          description: "Turns incoming Outlook emails into structured Trackr pages with sender and subject.",
          category: "Productivity",
          draft: {
            name: `Capture Outlook Emails to Notes (${connName})`,
            description: "Delta-syncs Outlook mail into Trackr pages locally.",
            enabled: true,
            trigger: { kind: "connection_event", connection: connName, providerEvent: "outlook_mail", pollInterval: 5 },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Subject}}",
                body: "**From:** {{input.From}}\n\n{{input.Preview}}",
                props: { status: "Inbox", source: "Outlook" },
              },
            ],
          },
        },
        {
          id: "outlook_cal_meeting_notes",
          name: `Auto-Create Meeting Notes from Outlook (${connName})`,
          description: "Creates a structured meeting note page for upcoming Outlook Calendar events.",
          category: "Productivity",
          draft: {
            name: `Auto-Create Meeting Notes from Outlook (${connName})`,
            description: "Prepares meeting notes with agenda & action items from Outlook Calendar.",
            enabled: true,
            trigger: { kind: "connection_event", connection: connName, providerEvent: "outlook_calendar", pollInterval: 15 },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "Meeting: {{input.Subject}}",
                body: "## Agenda\n- \n\n## Notes\n\n## Action Items\n- [ ] ",
                props: { date: "{{input.Start}}", source: "Outlook Calendar" },
              },
            ],
          },
        },
      ];

    case "google": {
      const inputId = matchSavedInputId(connName, "google_calendar", connectionInputs);
      return [
        {
          id: "google_cal_meeting_notes",
          name: `Meeting Notes from Google Calendar (${connName})`,
          description: "Automatically creates a Trackr meeting note page for new Google Calendar events.",
          category: "Productivity",
          draft: {
            name: `Meeting Notes from Google Calendar (${connName})`,
            description: "Syncs Google Calendar events into structured meeting notes.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(inputId ? { inputId } : {}),
              providerEvent: "google_calendar",
              pollUrl: "https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&maxResults=30",
              itemsPath: "items",
              idField: "id",
              cursorPath: "nextSyncToken",
              pollInterval: 15,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "Meeting: {{input.Summary}}",
                body: "## Agenda\n- \n\n## Notes\n\n## Action Items\n- [ ] ",
                props: { date: "{{input.Start}}", source: "Google Calendar" },
              },
            ],
          },
        },
      ];
    }

    case "slack":
      return [
        {
          id: "slack_daily_digest",
          name: `Post Daily Update to Slack (${connName})`,
          description: "Sends a quick daily status notification via your connected Slack workspace.",
          category: "Communication",
          draft: {
            name: `Post Daily Update to Slack (${connName})`,
            description: "Manual or scheduled Slack update directly from Trackr.",
            enabled: true,
            trigger: { kind: "manual", pageContext: true },
            inputs: [],
            steps: [
              {
                kind: "connection_output",
                connection: connName,
                actionKind: "slack_post_message",
                params: { message: "Update from Trackr — *{{item.title}}*" },
              },
            ],
          },
        },
      ];

    case "todoist": {
      const inputId = matchSavedInputId(connName, "todoist_tasks", connectionInputs);
      return [
        {
          id: "todoist_sync_tasks",
          name: `Sync Todoist Tasks to Trackr (${connName})`,
          description: "Imports active Todoist tasks as Trackr pages with due dates and priority.",
          category: "Productivity",
          draft: {
            name: `Sync Todoist Tasks to Trackr (${connName})`,
            description: "Keeps active Todoist tasks synced into Trackr.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(inputId ? { inputId } : {}),
              providerEvent: "todoist_tasks",
              pollUrl: "https://api.todoist.com/rest/v2/tasks",
              itemsPath: "",
              idField: "id",
              pollInterval: 10,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Content}}",
                body: "{{input.Description}}\n\n[Open in Todoist]({{input.URL}})",
                props: { status: "Todo", due: "{{input.Due}}", source: "Todoist" },
              },
            ],
          },
        },
      ];
    }

    case "linear": {
      const inputId = matchSavedInputId(connName, "linear_issues", connectionInputs);
      return [
        {
          id: "linear_sync_issues",
          name: `Sync Linear Issues (${connName})`,
          description: "Imports Linear team issues into Trackr with status, assignee, and link.",
          category: "Developer",
          draft: {
            name: `Sync Linear Issues (${connName})`,
            description: "Polls Linear GraphQL issues into Trackr pages.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(inputId ? { inputId } : {}),
              providerEvent: "linear_issues",
              itemsPath: "data.team.issues.nodes",
              idField: "id",
              pollInterval: 10,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Key}}: {{input.Title}}",
                body: "{{input.Description}}\n\nLinear: {{input.URL}}",
                props: { status: "{{input.State}}", url: "{{input.URL}}" },
              },
            ],
          },
        },
      ];
    }

    case "rss": {
      const inputId = matchSavedInputId(connName, "json_feed", connectionInputs);
      return [
        {
          id: "rss_reading_list",
          name: `Save Web Feed Articles (${connName})`,
          description: "Captures new JSON Feed posts directly into your reading list.",
          category: "Personal",
          draft: {
            name: `Save Web Feed Articles (${connName})`,
            description: "Saves new articles from a JSON Feed as readable Trackr pages.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(inputId ? { inputId } : {}),
              providerEvent: "json_feed",
              pollUrl: "https://www.jsonfeed.org/feed.json",
              itemsPath: "items",
              idField: "id",
              pollInterval: 30,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Title}}",
                body: "{{input.Summary}}\n\nRead more: {{input.URL}}",
                props: { url: "{{input.URL}}", author: "{{input.Author}}", status: "To Read" },
              },
            ],
          },
        },
      ];
    }

    default: {
      const firstPackInput = pack?.manifest?.inputs?.[0] as
        | { id?: unknown; items_path?: unknown; id_field?: unknown; request?: { url?: unknown } }
        | undefined;
      const firstInputId = typeof firstPackInput?.id === "string" ? firstPackInput.id.trim() : "";
      const savedInput =
        (firstInputId ? matchSavedInputId(connName, firstInputId, connectionInputs) : undefined) ??
        connectionInputs?.find((inp) => inp.connection_name === connName)?.id;
      const savedInputDef = savedInput ? connectionInputs?.find((inp) => inp.id === savedInput) : undefined;
      const providerEvent = savedInputDef?.event_kind || firstInputId || "custom_poll";
      const packReqUrl = typeof firstPackInput?.request?.url === "string" ? firstPackInput.request.url : "";
      const staticPollUrl = packReqUrl && !packReqUrl.includes("{{") ? packReqUrl : undefined;
      const itemsPath = typeof firstPackInput?.items_path === "string" ? firstPackInput.items_path : undefined;
      const idField =
        typeof firstPackInput?.id_field === "string" && firstPackInput.id_field.trim()
          ? firstPackInput.id_field.trim()
          : "id";
      return [
        {
          id: `${provider}_capture_events`,
          name: `Capture ${connName} Events to Pages`,
          description: `Creates a new Trackr page whenever ${connName} emits an event.`,
          category: "Starter",
          draft: {
            name: `Capture ${connName} Events to Pages`,
            description: `Automatically logs incoming ${connName} items into Trackr.`,
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(savedInput ? { inputId: savedInput } : {}),
              providerEvent,
              ...(staticPollUrl ? { pollUrl: staticPollUrl } : {}),
              ...(itemsPath !== undefined ? { itemsPath } : {}),
              idField,
              pollInterval: 15,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Title}}",
                body: "Captured from **{{automation}}** on {{today}}.",
              },
            ],
          },
        },
      ];
    }
  }
}
