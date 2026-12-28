/* ============================================================================
 * Built-in Automation Recipes (matching web/src/automations/recipes.ts)
 * ============================================================================ */

export interface RecipeDraft {
  name: string;
  description: string;
  enabled: boolean;
  permissions?: { run?: string; users?: string[] };
  trigger: Record<string, unknown>;
  inputs: Record<string, unknown>[];
  steps: Record<string, unknown>[];
}

export function buildRecipeDrafts(
  recipeId: string,
  ctx: { containerId?: number; collectionBlockId?: number; connectionName?: string },
): RecipeDraft[] {
  const scope: Record<string, unknown> = ctx.collectionBlockId
    ? { collectionBlock: ctx.collectionBlockId }
    : ctx.containerId
      ? { containerId: ctx.containerId }
      : {};
  const conn = (ctx.connectionName || "Outlook").trim() || "Outlook";

  switch (recipeId) {
    case "timesheet-approval":
      return [
        {
          name: "Submit timesheet entries",
          description: "Marks selected timesheet rows as Submitted with today's date and an optional note.",
          enabled: true,
          trigger: {
            kind: "manual",
            pageContext: true,
            filters: [{ field: "Status", op: "is_not", value: "Approved" }],
          },
          inputs: [{ id: "notes", label: "Submission notes", type: "text", required: false, default: "" }],
          steps: [
            {
              kind: "update_item",
              target: "item",
              props: { Status: "Submitted", "Submitted At": "{{today}}", Notes: "{{input.notes}}" },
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
              props: { Status: "Approved", "Approved At": "{{today}}", "Approved By": "{{actor}}" },
            },
          ],
        },
      ];
    case "outlook-calendar-sync":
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
              props: { "Outlook ID": "{{step.1.json.id}}" },
            },
          ],
        },
      ];
    case "outlook-mail-inbox":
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
    case "cross-table-sync":
      return [
        {
          name: "Copy & Link Approved Rows",
          description: "Copies all properties from an approved row into a linked row.",
          enabled: true,
          trigger: { kind: "prop_changed", ...scope, prop: "Status", to: "Approved" },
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
        },
      ];
    case "stamp-completed-date":
      return [
        {
          name: "Stamp Completion Date",
          description: "Sets Completed At to today whenever Status changes to Done.",
          enabled: true,
          trigger: { kind: "prop_changed", ...scope, prop: "Status", to: "Done" },
          inputs: [],
          steps: [{ kind: "update_item", target: "item", props: { "Completed At": "{{today}}" } }],
        },
      ];
    case "slack-new-item":
      return [
        {
          name: "Post New Pages to Slack",
          description: "Posts a message to Slack whenever a new row is created.",
          enabled: true,
          trigger: { kind: "item_created", ...scope },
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
    default:
      throw new Error(
        `Unknown recipe "${recipeId}". Available: timesheet-approval, outlook-calendar-sync, outlook-mail-inbox, cross-table-sync, stamp-completed-date, slack-new-item`,
      );
  }
}

