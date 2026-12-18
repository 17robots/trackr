import type { AutomationDraft } from "./model";

export interface AutomationRecipeContext {
  containerId?: number;
  collectionBlockId?: number;
  outlookConnection?: string;
}

export interface AutomationRecipe {
  id: string;
  title: string;
  category: "Approvals" | "External Sync" | "Workflows";
  summary: string;
  hint: string;
  requiresConnection?: "outlook";
  buildDrafts: (ctx: AutomationRecipeContext) => AutomationDraft[];
}

function scopeOf(ctx: AutomationRecipeContext): { collectionBlock?: number; containerId?: number } {
  if (ctx.collectionBlockId && ctx.collectionBlockId > 0) {
    return { collectionBlock: ctx.collectionBlockId };
  }
  if (ctx.containerId && ctx.containerId > 0) {
    return { containerId: ctx.containerId };
  }
  return {};
}

export const AUTOMATION_RECIPES: AutomationRecipe[] = [
  {
    id: "timesheet-approval",
    title: "Weekly Timesheet Submit & Approval",
    category: "Approvals",
    summary:
      "Adds two row/bulk actions: team members submit entries with an optional note, and vault owners approve submitted entries in one click.",
    hint: "Pair with a Weekly Calendar or Week-grouped Table + Status labels.",
    buildDrafts: () => [
      {
        name: "Submit timesheet entries",
        description: "Marks selected timesheet rows as Submitted with today's date and an optional note.",
        enabled: true,
        trigger: {
          kind: "manual",
          pageContext: true,
          filters: [{ field: "Status", op: "is_not", value: "Approved" }],
        },
        inputs: [
          {
            id: "notes",
            label: "Submission notes",
            type: "text",
            required: false,
            default: "",
          },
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
      },
      {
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
      },
    ],
  },
  {
    id: "outlook-calendar-sync",
    title: "Sync Outlook Calendar ↔ Collection",
    category: "External Sync",
    summary:
      "Two-way sync: delta-polls Outlook Calendar into your collection every 15 minutes and pushes new local entries back to Outlook, storing the returned Event ID.",
    hint: "Uses your managed Outlook connection — no Zapier or public webhook needed.",
    requiresConnection: "outlook",
    buildDrafts: (ctx) => {
      const conn = (ctx.outlookConnection || "Outlook").trim() || "Outlook";
      const scope = scopeOf(ctx);
      return [
        {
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
        },
        {
          name: "Push New Entries → Outlook Calendar",
          description: "Creates an Outlook event for new entries missing an Outlook ID and saves the event ID back.",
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
              props: {
                "Outlook ID": "{{step.1.json.id}}",
              },
            },
          ],
        },
      ];
    },
  },
  {
    id: "outlook-mail-inbox",
    title: "Sync Outlook Emails → Collection",
    category: "External Sync",
    summary:
      "Polls Microsoft Graph Mail delta-sync every 15 minutes and files incoming messages as triage rows with sender and timestamp.",
    hint: "Configure an Outlook connection in the Connections tab first.",
    requiresConnection: "outlook",
    buildDrafts: (ctx) => {
      const conn = (ctx.outlookConnection || "Outlook").trim() || "Outlook";
      const scope = scopeOf(ctx);
      return [
        {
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
        },
      ];
    },
  },
  {
    id: "cross-table-sync",
    title: "Copy & Link Approved Rows",
    category: "Workflows",
    summary:
      "When Status becomes Approved, copies all properties into a new page in another collection and links both rows together.",
    hint: "Customize the destination collection in step 1 after adding.",
    buildDrafts: (ctx): AutomationDraft[] => {
      const scope = scopeOf(ctx);
      return [
        {
          name: "Copy & Link Approved Rows",
          description: "Copies all properties from an approved row into a linked archive/billing row.",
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
              props: {
                "Source Row": "{{item.id}}",
              } as Record<string, string>,
            },
            {
              kind: "update_item",
              target: "item",
              props: {
                "Linked Copy": "{{created.id}}",
              } as Record<string, string>,
            },
          ],
        },
      ];
    },
  },
  {
    id: "stamp-completed-date",
    title: "Stamp Completion Date on Done",
    category: "Workflows",
    summary: "Automatically records today's date in Completed At whenever a page's Status changes to Done.",
    hint: "Works on any collection with a Status field.",
    buildDrafts: (ctx) => {
      const scope = scopeOf(ctx);
      return [
        {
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
              props: {
                "Completed At": "{{today}}",
              },
            },
          ],
        },
      ];
    },
  },
  {
    id: "slack-new-item",
    title: "Post New Pages to Slack",
    category: "External Sync",
    summary: "Sends a Slack webhook alert whenever a new page is added to this collection.",
    hint: "Store your webhook URL in Secrets as slack_webhook.",
    buildDrafts: (ctx) => {
      const scope = scopeOf(ctx);
      return [
        {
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
        },
      ];
    },
  },
];
