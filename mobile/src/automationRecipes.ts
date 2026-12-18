import { encodeFlatDcf } from "./types";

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
              "Approved By": "{{actor}}",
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
                  start: { dateTime: "{{item.prop.Date}}", timeZone: "UTC" },
                  end: { dateTime: "{{item.prop.End}}", timeZone: "UTC" },
                },
                null,
                2,
              ),
            },
            {
              kind: "update_item",
              target: "item",
              props: { "Outlook ID": "{{step.1.json.id}}" },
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
