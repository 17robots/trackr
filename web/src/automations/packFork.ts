import type { IntegrationPackInfo, IntegrationPackManifest } from "../api";

/**
 * Forks an installed pack into a custom declarative pack manifest.
 * Native packs (outlook, github, google, slack) implement their endpoints in native code
 * and ship with empty declarative `inputs`/`outputs`; when forked we scaffold real starter
 * inputs & outputs so the fork is immediately customizable rather than a dead empty shell.
 */
export function buildForkedPackManifest(p: IntegrationPackInfo): {
  manifest: IntegrationPackManifest;
  note: string;
} {
  const cloned: IntegrationPackManifest = JSON.parse(JSON.stringify(p.manifest)) as IntegrationPackManifest;
  const nativeProv = cloned.native_provider;
  cloned.id = `${p.id}_custom`;
  cloned.name = `${p.name} (Custom)`;
  cloned.tier = "custom";
  delete cloned.native_provider;

  const hasInputs = Array.isArray(cloned.inputs) && cloned.inputs.length > 0;
  const hasOutputs = Array.isArray(cloned.outputs) && cloned.outputs.length > 0;

  if (nativeProv && !hasInputs && !hasOutputs) {
    const primaryHost = cloned.allowed_hosts?.[0] || "api.example.com";
    const baseUrl = `https://${primaryHost}`;
    if (nativeProv === "github") {
      cloned.inputs = [
        {
          id: `${cloned.id}_issues`,
          label: "Repository Issues",
          short_label: "issues",
          summary: "Polls open issues from a GitHub repository.",
          transport_label: "poll",
          default_name: "GitHub Repo Issues",
          default_config: { repo: "owner/repo", pollInterval: 10 },
          fields: [
            { key: "repo", label: "repo", icon: "▤", kind: "text", placeholder: "owner/repo" },
            {
              key: "pollInterval",
              label: "poll_every",
              icon: "◷",
              kind: "select",
              options: [
                { value: "5", label: "5 minutes" },
                { value: "10", label: "10 minutes" },
                { value: "30", label: "30 minutes" },
              ],
            },
          ],
          request: { method: "GET", url: "https://api.github.com/repos/{{config.repo}}/issues?state=open&per_page=25" },
          items_path: "",
          id_field: "id",
          variables: [
            { name: "Title", type: "text", sample: "Fix bug", path: "title" },
            { name: "Body", type: "markdown", sample: "Details…", path: "body" },
            { name: "URL", type: "url", sample: "https://github.com/…", path: "html_url" },
          ],
        },
      ];
      cloned.outputs = [
        {
          id: `${cloned.id}_create_issue`,
          label: "Create Issue",
          short_label: "issue",
          summary: "Opens a new issue in a GitHub repository.",
          default_name: "Create GitHub Issue",
          preview_kind: "issue",
          body_label: "Body (Markdown)",
          body_mode: "markdown",
          default_config: { repo: "owner/repo", title: "{{param.title}}", body: "{{param.body}}" },
          fields: [
            { key: "repo", label: "repo", icon: "▤", kind: "text", placeholder: "owner/repo" },
            { key: "title", label: "title", icon: "T", kind: "text", placeholder: "{{param.title}}" },
          ],
          request: {
            method: "POST",
            url: "https://api.github.com/repos/{{config.repo}}/issues",
            body_template: '{"title":{{json.config.title}},"body":{{json.config.body}}}',
          },
          returns: [{ name: "URL", type: "url", sample: "https://github.com/…", path: "html_url" }],
        },
      ];
    } else if (nativeProv === "outlook") {
      cloned.inputs = [
        {
          id: `${cloned.id}_mail`,
          label: "Inbox Messages",
          short_label: "mail",
          summary: "Polls recent Microsoft Graph inbox messages.",
          transport_label: "poll",
          default_name: "Outlook Inbox Mail",
          default_config: { pollInterval: 15 },
          fields: [
            {
              key: "pollInterval",
              label: "poll_every",
              icon: "◷",
              kind: "select",
              options: [
                { value: "5", label: "5 minutes" },
                { value: "15", label: "15 minutes" },
                { value: "30", label: "30 minutes" },
              ],
            },
          ],
          request: {
            method: "GET",
            url: "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=20&$select=id,subject,bodyPreview,receivedDateTime,webLink",
          },
          items_path: "value",
          id_field: "id",
          variables: [
            { name: "Subject", type: "text", sample: "Weekly update", path: "subject" },
            { name: "Preview", type: "text", sample: "Summary…", path: "bodyPreview" },
            { name: "URL", type: "url", sample: "https://outlook.office.com/…", path: "webLink" },
          ],
        },
      ];
      cloned.outputs = [
        {
          id: `${cloned.id}_send_mail`,
          label: "Send Email",
          short_label: "email",
          summary: "Sends an email via Microsoft Graph.",
          default_name: "Send Outlook Email",
          preview_kind: "http",
          body_label: "Message Body",
          body_mode: "markdown",
          default_config: { to: "{{param.to}}", subject: "{{param.subject}}", body: "{{param.body}}" },
          fields: [
            { key: "to", label: "to", icon: "@", kind: "text", placeholder: "recipient@example.com" },
            { key: "subject", label: "subject", icon: "T", kind: "text", placeholder: "{{param.subject}}" },
          ],
          request: {
            method: "POST",
            url: "https://graph.microsoft.com/v1.0/me/sendMail",
            body_template:
              '{"message":{"subject":{{json.config.subject}},"body":{"contentType":"Text","content":{{json.config.body}}},"toRecipients":[{"emailAddress":{"address":{{json.config.to}}}}]}}',
          },
          returns: [{ name: "Status", type: "number", sample: "202" }],
        },
      ];
    } else if (nativeProv === "google") {
      cloned.inputs = [
        {
          id: `${cloned.id}_calendar`,
          label: "Calendar Events",
          short_label: "events",
          summary: "Polls events from a Google Calendar.",
          transport_label: "poll",
          default_name: "Google Calendar Events",
          default_config: { calendarId: "primary", pollInterval: 15 },
          fields: [
            { key: "calendarId", label: "calendar_id", icon: "▤", kind: "text", placeholder: "primary" },
            {
              key: "pollInterval",
              label: "poll_every",
              icon: "◷",
              kind: "select",
              options: [
                { value: "10", label: "10 minutes" },
                { value: "15", label: "15 minutes" },
                { value: "30", label: "30 minutes" },
              ],
            },
          ],
          request: {
            method: "GET",
            url: "https://www.googleapis.com/calendar/v3/calendars/{{urlencode.config.calendarId}}/events?singleEvents=true&maxResults=25",
          },
          items_path: "items",
          id_field: "id",
          variables: [
            { name: "Summary", type: "text", sample: "Team sync", path: "summary" },
            { name: "Start", type: "date", sample: "2026-12-26T15:00:00Z", path: "start.dateTime" },
            { name: "URL", type: "url", sample: "https://calendar.google.com/…", path: "htmlLink" },
          ],
        },
      ];
      cloned.outputs = [
        {
          id: `${cloned.id}_create_event`,
          label: "Create Calendar Event",
          short_label: "event",
          summary: "Creates a Google Calendar event.",
          default_name: "Create Google Event",
          preview_kind: "http",
          body_label: "Description",
          body_mode: "markdown",
          default_config: {
            calendarId: "primary",
            summary: "{{param.title}}",
            start: "{{param.start}}",
            end: "{{param.end}}",
            body: "{{param.notes}}",
          },
          fields: [
            { key: "calendarId", label: "calendar_id", icon: "▤", kind: "text", placeholder: "primary" },
            { key: "summary", label: "summary", icon: "T", kind: "text", placeholder: "{{param.title}}" },
            { key: "start", label: "start_iso", icon: "◷", kind: "text", placeholder: "2026-12-26T15:00:00Z" },
            { key: "end", label: "end_iso", icon: "◷", kind: "text", placeholder: "2026-12-26T16:00:00Z" },
          ],
          request: {
            method: "POST",
            url: "https://www.googleapis.com/calendar/v3/calendars/{{urlencode.config.calendarId}}/events",
            body_template:
              '{"summary":{{json.config.summary}},"description":{{json.config.body}},"start":{"dateTime":{{json.config.start}}},"end":{"dateTime":{{json.config.end}}}}',
          },
          returns: [{ name: "Event ID", type: "id", sample: "evt_123", path: "id" }],
        },
      ];
    } else if (nativeProv === "slack") {
      cloned.inputs = [
        {
          id: `${cloned.id}_messages`,
          label: "Channel Messages",
          short_label: "messages",
          summary: "Polls recent messages from a Slack channel.",
          transport_label: "poll",
          default_name: "Slack Channel Feed",
          default_config: { channelId: "", pollInterval: 10 },
          fields: [
            { key: "channelId", label: "channel_id", icon: "#", kind: "text", placeholder: "C01234567" },
            {
              key: "pollInterval",
              label: "poll_every",
              icon: "◷",
              kind: "select",
              options: [
                { value: "5", label: "5 minutes" },
                { value: "10", label: "10 minutes" },
                { value: "30", label: "30 minutes" },
              ],
            },
          ],
          request: {
            method: "GET",
            url: "https://slack.com/api/conversations.history?channel={{urlencode.config.channelId}}&limit=25",
          },
          items_path: "messages",
          id_field: "ts",
          variables: [
            { name: "Text", type: "text", sample: "Release ready!", path: "text" },
            { name: "User", type: "text", sample: "U12345", path: "user" },
          ],
        },
      ];
      cloned.outputs = [
        {
          id: `${cloned.id}_post_message`,
          label: "Post Channel Message",
          short_label: "post",
          summary: "Posts a message to a Slack channel.",
          default_name: "Post Slack Message",
          preview_kind: "message",
          body_label: "Message",
          body_mode: "markdown",
          default_config: { channelId: "", body: "{{param.message}}" },
          fields: [{ key: "channelId", label: "channel_id", icon: "#", kind: "text", placeholder: "C01234567" }],
          request: {
            method: "POST",
            url: "https://slack.com/api/chat.postMessage",
            body_template: '{"channel":{{json.config.channelId}},"text":{{json.config.body}}}',
          },
          returns: [{ name: "Message TS", type: "id", sample: "1700000000.000100", path: "ts" }],
        },
      ];
    } else {
      cloned.inputs = [
        {
          id: `${cloned.id}_items`,
          label: "Poll Items",
          short_label: "items",
          summary: `Polls items from ${p.name}.`,
          transport_label: "poll",
          default_name: `${p.name} Items`,
          default_config: { pollInterval: 15 },
          fields: [
            {
              key: "pollInterval",
              label: "poll_every",
              icon: "◷",
              kind: "select",
              options: [
                { value: "5", label: "5 minutes" },
                { value: "15", label: "15 minutes" },
                { value: "60", label: "1 hour" },
              ],
            },
          ],
          request: { method: "GET", url: `${baseUrl}/items` },
          items_path: "items",
          id_field: "id",
          variables: [{ name: "Title", type: "text", sample: "Item", path: "title" }],
        },
      ];
      cloned.outputs = [
        {
          id: `${cloned.id}_action`,
          label: "Send Action",
          short_label: "action",
          summary: `Sends a custom request to ${p.name}.`,
          default_name: `${p.name} Action`,
          preview_kind: "http",
          body_label: "Payload",
          body_mode: "markdown",
          default_config: { title: "{{param.title}}", body: "{{param.body}}" },
          fields: [{ key: "title", label: "title", icon: "T", kind: "text", placeholder: "{{param.title}}" }],
          request: {
            method: "POST",
            url: `${baseUrl}/items`,
            body_template: '{"title":{{json.config.title}},"body":{{json.config.body}}}',
          },
          returns: [{ name: "ID", type: "id", sample: "1", path: "id" }],
        },
      ];
    }
    return {
      manifest: cloned,
      note: `Forked native pack “${p.name}” with starter declarative input & output templates — customize endpoints and save.`,
    };
  }

  return {
    manifest: cloned,
    note: `Forked “${p.name}” into a custom manifest — edit JSON below and save.`,
  };
}
