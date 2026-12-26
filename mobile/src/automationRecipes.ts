import {
  encodeFlatDcf,
  type IntegrationPackInfo,
  type IntegrationStarterRecipe,
} from "./types";
import type { AutomationDraftV2 } from "./AutomationEditorModal";

export interface MobileRecipeContext {
  containerId?: number;
  collectionBlockId?: number;
  outlookConnection?: string;
}

export interface MobileAutomationRecipe {
  id: string;
  title: string;
  category: "Approvals" | "External Sync" | "Workflows";
  summary: string;
  hint: string;
  requiresConnection?: "outlook";
  buildConfigs: (ctx: MobileRecipeContext) => { name: string; configDcf: string }[];
}

function packDraft(draft: Record<string, unknown> & { name: string }): {
  name: string;
  configDcf: string;
} {
  return {
    name: draft.name,
    configDcf: encodeFlatDcf({
      title: draft.name,
      automation_json: JSON.stringify({ version: 2, ...draft }),
    }),
  };
}

function scopeOf(ctx: MobileRecipeContext): Record<string, unknown> {
  if (ctx.collectionBlockId && ctx.collectionBlockId > 0) {
    return { collectionBlock: ctx.collectionBlockId };
  }
  if (ctx.containerId && ctx.containerId > 0) {
    return { containerId: ctx.containerId };
  }
  return {};
}

export const MOBILE_AUTOMATION_RECIPES: MobileAutomationRecipe[] = [
  {
    id: "timesheet-approval",
    title: "Weekly Timesheet Submit & Approval",
    category: "Approvals",
    summary:
      "Adds Submit (with optional notes) and Owner-only Approve bulk/row actions for weekly timesheets.",
    hint: "Pair with a Weekly Calendar or Week-grouped view + Status labels.",
    buildConfigs: () => [
      packDraft({
        name: "Submit timesheet entries",
        description: "Marks selected timesheet rows as Submitted with today's date and an optional note.",
        enabled: true,
        trigger: {
          kind: "manual",
          pageContext: true,
          filters: [{ field: "Status", op: "is_not", value: "Approved" }],
        },
        inputs: [
          { id: "notes", label: "Submission notes", type: "text", required: false, default: "" },
        ],
        steps: [
          {
            kind: "update_item",
            target: "item",
            props: {
              Status: "Submitted",
              "Submitted At": "{{today}}",
              Notes: "{{input.notes}}",
            },
          },
        ],
      }),
      packDraft({
        name: "Approve timesheet entries",
        description: "Owners approve submitted timesheet rows and stamp the approver and date.",
        enabled: true,
        permissions: { run: "owners" },
        trigger: {
          kind: "manual",
          pageContext: true,
          filters: [{ field: "Status", op: "is", value: "Submitted" }],
        },
        inputs: [],
        steps: [
          {
            kind: "update_item",
            target: "item",
            props: {
              Status: "Approved",
              "Approved At": "{{today}}",
              "Approved By": "{{user}}",
            },
          },
        ],
      }),
    ],
  },
  {
    id: "outlook-calendar-sync",
    title: "Sync Outlook Calendar ↔ Collection",
    category: "External Sync",
    summary:
      "Delta-polls Outlook Calendar every 15m and pushes new entries back to Outlook, saving the Event ID.",
    hint: "Configure an Outlook connection in the Connections tab first.",
    requiresConnection: "outlook",
    buildConfigs: (ctx) => {
      const conn = (ctx.outlookConnection || "Outlook").trim() || "Outlook";
      const scope = scopeOf(ctx);
      return [
        packDraft({
          name: "Pull Outlook Calendar → Collection",
          description: "Delta-syncs new and updated Outlook calendar events into this collection.",
          enabled: true,
          trigger: {
            kind: "connection_event",
            connection: conn,
            providerEvent: "outlook_calendar",
            pollInterval: 15,
          },
          inputs: [],
          steps: [
            {
              kind: "create_item",
              ...scope,
              title: "{{input.subject}}",
              body: "{{input.bodyPreview}}",
              props: {
                Date: "{{input.start.dateTime}}",
                End: "{{input.end.dateTime}}",
                Location: "{{input.location.displayName}}",
                "Outlook ID": "{{input.id}}",
              },
            },
          ],
        }),
        packDraft({
          name: "Push New Entries → Outlook Calendar",
          description: "Creates an Outlook event for new entries missing an Outlook ID and saves the ID back.",
          enabled: true,
          trigger: {
            kind: "item_created",
            ...scope,
            filters: [{ field: "Outlook ID", op: "is_empty", value: "" }],
          },
          inputs: [],
          steps: [
            {
              kind: "send_webhook",
              preset: "outlook_calendar",
              method: "POST",
              connection: conn,
              url: "https://graph.microsoft.com/v1.0/me/events",
              body: JSON.stringify(
                {
                  subject: "{{item.title}}",
                  start: { dateTime: "{{item.Date}}", timeZone: "UTC" },
                  end: { dateTime: "{{item.End}}", timeZone: "UTC" },
                },
                null,
                2,
              ),
            },
            {
              kind: "update_item",
              target: "item",
              props: { "Outlook ID": "{{steps.1.response.id}}" },
            },
          ],
        }),
      ];
    },
  },
  {
    id: "outlook-mail-inbox",
    title: "Sync Outlook Emails → Collection",
    category: "External Sync",
    summary: "Delta-syncs Outlook Mail every 15m and files incoming messages as triage rows.",
    hint: "Configure an Outlook connection in the Connections tab first.",
    requiresConnection: "outlook",
    buildConfigs: (ctx) => {
      const conn = (ctx.outlookConnection || "Outlook").trim() || "Outlook";
      const scope = scopeOf(ctx);
      return [
        packDraft({
          name: "Sync Outlook Emails → Collection",
          description: "Delta-syncs new Outlook messages into this collection for triage.",
          enabled: true,
          trigger: {
            kind: "connection_event",
            connection: conn,
            providerEvent: "outlook_mail",
            pollInterval: 15,
          },
          inputs: [],
          steps: [
            {
              kind: "create_item",
              ...scope,
              title: "{{input.subject}}",
              body: "{{input.bodyPreview}}",
              props: {
                From: "{{input.from.emailAddress.address}}",
                Received: "{{input.receivedDateTime}}",
                Status: "Inbox",
                "Message ID": "{{input.id}}",
              },
            },
          ],
        }),
      ];
    },
  },
  {
    id: "cross-table-sync",
    title: "Copy & Link Approved Rows",
    category: "Workflows",
    summary: "When Status becomes Approved, copies all properties to a new row and links both pages.",
    hint: "Edit step 1 to choose the destination collection.",
    buildConfigs: (ctx) => {
      const scope = scopeOf(ctx);
      return [
        packDraft({
          name: "Copy & Link Approved Rows",
          description: "Copies all properties from an approved row into a linked row.",
          enabled: true,
          trigger: {
            kind: "prop_changed",
            ...scope,
            prop: "Status",
            to: "Approved",
          },
          inputs: [],
          steps: [
            {
              kind: "create_item",
              ...scope,
              copyItemProps: true,
              title: "{{item.title}}",
              props: { "Source Row": "{{item.id}}" },
            },
            {
              kind: "update_item",
              target: "item",
              props: { "Linked Copy": "{{created.id}}" },
            },
          ],
        }),
      ];
    },
  },
  {
    id: "stamp-completed-date",
    title: "Stamp Completion Date on Done",
    category: "Workflows",
    summary: "Sets Completed At to today whenever a row's Status changes to Done.",
    hint: "Works on any collection with a Status field.",
    buildConfigs: (ctx) => {
      const scope = scopeOf(ctx);
      return [
        packDraft({
          name: "Stamp Completion Date",
          description: "Sets Completed At to today whenever Status changes to Done.",
          enabled: true,
          trigger: {
            kind: "prop_changed",
            ...scope,
            prop: "Status",
            to: "Done",
          },
          inputs: [],
          steps: [
            {
              kind: "update_item",
              target: "item",
              props: { "Completed At": "{{today}}" },
            },
          ],
        }),
      ];
    },
  },
  {
    id: "slack-new-item",
    title: "Post New Pages to Slack",
    category: "External Sync",
    summary: "Posts a Slack message via webhook whenever a new row is created.",
    hint: "Save your webhook URL in Secrets as slack_webhook.",
    buildConfigs: (ctx) => {
      const scope = scopeOf(ctx);
      return [
        packDraft({
          name: "Post New Pages to Slack",
          description: "Posts a message to Slack whenever a new row is created.",
          enabled: true,
          trigger: {
            kind: "item_created",
            ...scope,
          },
          inputs: [],
          steps: [
            {
              kind: "send_webhook",
              preset: "slack",
              url: "{{secret.slack_webhook}}",
              message: "New entry: {{item.title}}",
            },
          ],
        }),
      ];
    },
  },
];

export interface MobileConnectionStarterRecipe {
  id: string;
  name: string;
  description: string;
  category: string;
  draft: AutomationDraftV2;
  configDcf: string;
}

function replaceConnPlaceholder(val: unknown, connName: string): unknown {
  if (typeof val === "string") return val.replace(/__CONNECTION__/g, connName);
  if (Array.isArray(val)) return val.map((item) => replaceConnPlaceholder(item, connName));
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = replaceConnPlaceholder(v, connName);
    }
    return out;
  }
  return val;
}

function toStarterItem(
  id: string,
  name: string,
  description: string,
  category: string,
  draft: AutomationDraftV2,
): MobileConnectionStarterRecipe {
  return {
    id,
    name,
    description,
    category,
    draft,
    configDcf: encodeFlatDcf({
      title: draft.name,
      automation_json: JSON.stringify({ version: 2, ...draft }),
    }),
  };
}

function manifestStarterToMobile(
  r: IntegrationStarterRecipe,
  connName: string,
): MobileConnectionStarterRecipe {
  const name = r.name.replace(/__CONNECTION__/g, connName);
  const description = r.description.replace(/__CONNECTION__/g, connName);
  const trigger = replaceConnPlaceholder(r.trigger, connName) as AutomationDraftV2["trigger"];
  const steps = replaceConnPlaceholder(r.steps, connName) as AutomationDraftV2["steps"];
  const draft: AutomationDraftV2 = {
    name,
    description,
    enabled: true,
    trigger,
    inputs: [],
    steps,
  };
  return toStarterItem(r.id, name, description, r.category || "Starter", draft);
}

/**
 * Curated 1-tap starter automation recipes for any connected account on mobile
 * (supports pack manifest `starter_recipes`, AI providers, and native providers).
 */
export function getMobileStarterRecipesForConnection(
  connName: string,
  provider: string,
  pack?: IntegrationPackInfo,
  savedInputId?: number,
): MobileConnectionStarterRecipe[] {
  const fromManifest = (pack?.manifest?.starter_recipes ?? []).map((r) =>
    manifestStarterToMobile(r, connName),
  );
  if (fromManifest.length > 0) return fromManifest;

  if (
    provider === "ollama" ||
    provider === "anthropic" ||
    provider === "openai" ||
    provider === "gemini" ||
    Boolean(pack?.manifest?.ai)
  ) {
    return [
      toStarterItem(
        `${provider}_summarize_note`,
        `AI Summarize Note (${connName})`,
        `Summarizes the current page with ${connName} and appends a TL;DR section.`,
        "AI",
        {
          name: `AI Summarize Note (${connName})`,
          description: `Runs ${connName} on a page and appends a concise summary.`,
          enabled: true,
          trigger: { kind: "manual", pageContext: true },
          inputs: [],
          steps: [
            {
              kind: "ai_prompt",
              connection: connName,
              mode: "summarize",
              prompt:
                "Summarize this note into 3-5 crisp bullet points:\n\nTitle: {{item.title}}\n\n{{item.body}}",
              maxTokens: 768,
            },
            {
              kind: "update_item",
              target: "item",
              body: "{{item.body}}\n\n## AI Summary\n{{steps.1.text}}",
            },
            { kind: "notify", message: "Added AI summary to {{item.title}}" },
          ],
        },
      ),
      toStarterItem(
        `${provider}_extract_tasks`,
        `Extract Action Items with AI (${connName})`,
        `Pulls Markdown checkboxes from notes or meeting transcripts using ${connName}.`,
        "AI",
        {
          name: `Extract Action Items with AI (${connName})`,
          description: `Extracts concrete tasks from the current page using ${connName}.`,
          enabled: true,
          trigger: { kind: "manual", pageContext: true },
          inputs: [],
          steps: [
            {
              kind: "ai_prompt",
              connection: connName,
              mode: "tasks",
              prompt:
                "Extract all concrete next steps as Markdown checkboxes (`- [ ] ...`):\n\n{{item.body}}",
              maxTokens: 768,
            },
            {
              kind: "update_item",
              target: "item",
              body: "{{item.body}}\n\n## Action Items\n{{steps.1.text}}",
            },
          ],
        },
      ),
      toStarterItem(
        `${provider}_vault_digest`,
        `Daily Vault Brief (${connName})`,
        `Creates a daily 8:00 AM briefing grounded in your vault notes with [[Page]] citations.`,
        "AI",
        {
          name: `Daily Vault Brief (${connName})`,
          description: `Generates a daily summary from vault search using ${connName}.`,
          enabled: true,
          trigger: { kind: "schedule", every: "day", at: "08:00" },
          inputs: [],
          steps: [
            {
              kind: "ai_prompt",
              connection: connName,
              includeVaultSearch: true,
              searchQuery: "priority tasks roadmap deadlines",
              prompt:
                "Write a concise morning briefing highlighting key priorities and deadlines. Cite notes with [[Page Title]].",
              maxTokens: 1024,
            },
            {
              kind: "create_item",
              title: "Daily Brief — {{today}}",
              body: "{{steps.1.text}}",
            },
          ],
        },
      ),
    ];
  }

  switch (provider) {
    case "github":
      return [
        toStarterItem(
          "github_sync_issues",
          `Sync GitHub Issues (${connName})`,
          "Polls new GitHub issues on a schedule and creates Trackr task pages automatically.",
          "Developer",
          {
            name: `Sync GitHub Issues (${connName})`,
            description: "Imports open repository issues into Trackr pages.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              providerEvent: "github_issues",
              pollInterval: 10,
            },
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
        ),
      ];
    case "outlook":
      return [
        toStarterItem(
          "outlook_mail_to_inbox",
          `Capture Outlook Emails (${connName})`,
          "Turns incoming Outlook emails into structured Trackr pages with sender and subject.",
          "Productivity",
          {
            name: `Capture Outlook Emails (${connName})`,
            description: "Delta-syncs Outlook mail into Trackr pages locally.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              providerEvent: "outlook_mail",
              pollInterval: 5,
            },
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
        ),
      ];
    case "google":
      return [
        toStarterItem(
          "google_cal_meeting_notes",
          `Meeting Notes from Google Calendar (${connName})`,
          "Automatically creates a Trackr meeting note page for new Google Calendar events.",
          "Productivity",
          {
            name: `Meeting Notes from Google Calendar (${connName})`,
            description: "Syncs Google Calendar events into structured meeting notes.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(savedInputId && savedInputId > 0
                ? { inputId: savedInputId }
                : {
                    providerEvent: "google_calendar",
                    pollUrl:
                      "https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&maxResults=30",
                    itemsPath: "items",
                    idField: "id",
                    cursorPath: "nextSyncToken",
                  }),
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
        ),
      ];
    case "todoist":
      return [
        toStarterItem(
          "todoist_sync_tasks",
          `Sync Todoist Tasks (${connName})`,
          "Polls active Todoist tasks and creates Trackr pages automatically.",
          "Productivity",
          {
            name: `Sync Todoist Tasks (${connName})`,
            description: "Syncs open Todoist tasks into Trackr.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(savedInputId && savedInputId > 0
                ? { inputId: savedInputId }
                : {
                    providerEvent: "todoist_tasks",
                    pollUrl: "https://api.todoist.com/rest/v2/tasks",
                    idField: "id",
                  }),
              pollInterval: 10,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Content}}",
                body: "{{input.Description}}\n\nSource: {{input.URL}}",
                props: { due: "{{input.Due}}", source: "Todoist" },
              },
            ],
          },
        ),
      ];
    case "linear":
      return [
        toStarterItem(
          "linear_sync_issues",
          `Sync Linear Issues (${connName})`,
          "Polls Linear team issues and captures them as Trackr pages.",
          "Developer",
          {
            name: `Sync Linear Issues (${connName})`,
            description: "Syncs recent Linear issues into Trackr.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(savedInputId && savedInputId > 0
                ? { inputId: savedInputId }
                : { providerEvent: "linear_issues" }),
              pollInterval: 10,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Key}} {{input.Title}}",
                body: "{{input.Description}}\n\nSource: {{input.URL}}",
                props: { status: "{{input.State}}", source: "Linear", url: "{{input.URL}}" },
              },
            ],
          },
        ),
      ];
    case "rss":
      return [
        toStarterItem(
          "rss_capture_items",
          `Capture RSS Feed (${connName})`,
          "Polls an RSS/Atom feed and files new posts as reading notes.",
          "Content",
          {
            name: `Capture RSS Feed (${connName})`,
            description: "Captures new RSS/Atom feed articles into Trackr.",
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(savedInputId && savedInputId > 0
                ? { inputId: savedInputId }
                : { providerEvent: "rss_feed" }),
              pollInterval: 30,
            },
            inputs: [],
            steps: [
              {
                kind: "create_item",
                title: "{{input.Title}}",
                body: "{{input.Summary}}\n\nLink: {{input.URL}}",
                props: { source: "RSS", url: "{{input.URL}}" },
              },
            ],
          },
        ),
      ];
    case "slack":
      return [
        toStarterItem(
          "slack_daily_digest",
          `Post Update to Slack (${connName})`,
          "Sends a quick status notification via your connected Slack workspace.",
          "Communication",
          {
            name: `Post Update to Slack (${connName})`,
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
        ),
      ];
    default: {
      const firstInput = pack?.manifest?.inputs?.[0] as
        | {
            id?: string;
            items_path?: string;
            id_field?: string;
            request?: { url?: string };
          }
        | undefined;
      const fallbackEvent =
        (typeof firstInput?.id === "string" && firstInput.id.trim()) ||
        `${provider || "custom"}_poll`;
      const rawUrl = typeof firstInput?.request?.url === "string" ? firstInput.request.url : "";
      const fallbackUrl = rawUrl && !rawUrl.includes("{{config.") ? rawUrl : undefined;
      const itemsPath =
        typeof firstInput?.items_path === "string" && firstInput.items_path.trim()
          ? firstInput.items_path.trim()
          : undefined;
      const idField =
        (typeof firstInput?.id_field === "string" && firstInput.id_field.trim()) || "id";
      return [
        toStarterItem(
          `${provider}_capture_events`,
          `Capture ${connName} Events to Pages`,
          `Creates a new Trackr page whenever ${connName} emits an event.`,
          "Starter",
          {
            name: `Capture ${connName} Events to Pages`,
            description: `Automatically logs incoming ${connName} items into Trackr.`,
            enabled: true,
            trigger: {
              kind: "connection_event",
              connection: connName,
              ...(savedInputId && savedInputId > 0
                ? { inputId: savedInputId }
                : {
                    providerEvent: fallbackEvent,
                    ...(fallbackUrl ? { pollUrl: fallbackUrl } : {}),
                    ...(itemsPath ? { itemsPath } : {}),
                    idField,
                  }),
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
        ),
      ];
    }
  }
}
