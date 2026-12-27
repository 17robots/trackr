// Shared Connection Studio provider catalog (inputs, outputs, integration pack sync,
// placeholder extraction, and preview helpers) used by both web and mobile.

export type SharedConnectionProvider =
  | "outlook"
  | "google"
  | "github"
  | "slack"
  | "ollama"
  | "anthropic"
  | "openai"
  | "gemini"
  | "custom";

export interface ConnectionResourceItemLike {
  id: string;
  label: string;
  meta?: string;
}

export interface ConnectionResourceGroupLike<
  TItem extends ConnectionResourceItemLike = ConnectionResourceItemLike,
> {
  key: string;
  label: string;
  items: TItem[];
}

export interface ConnectionResourcesLike<
  TItem extends ConnectionResourceItemLike = ConnectionResourceItemLike,
> {
  groups: ReadonlyArray<ConnectionResourceGroupLike<TItem>>;
}

export interface IntegrationPackManifestLike {
  inputs?: ReadonlyArray<Record<string, unknown>>;
  outputs?: ReadonlyArray<Record<string, unknown>>;
}

export interface IntegrationPackInfoLike {
  id: string;
  manifest?: IntegrationPackManifestLike | null;
}

export interface StudioPropField {
  key: string;
  label: string;
  icon: string;
  kind: "text" | "select" | "number" | "checkbox" | "resource";
  placeholder?: string;
  hint?: string;
  /** Live resource group key from ConnectionResources (e.g. "folders", "calendars", "repos", "channels", "labels"). */
  resourceGroup?: string;
  /** Static select options when kind === "select". */
  options?: Array<{ value: string; label: string }>;
  /** Allow free-typing a custom value alongside resource dropdown/picker options. */
  allowCustom?: boolean;
}

export interface StudioVariableSpec {
  name: string;
  type: string;
  sample: string;
  path?: string;
}

export interface ProviderInputKind {
  id: string;
  provider: SharedConnectionProvider | "any" | (string & {});
  label: string;
  shortLabel: string;
  summary: string;
  transportLabel: string;
  defaultName: string;
  defaultConfig: Record<string, unknown>;
  fields: StudioPropField[];
  variables: StudioVariableSpec[];
}

export interface ProviderOutputKind {
  id: string;
  provider: SharedConnectionProvider | "any" | (string & {});
  label: string;
  shortLabel: string;
  summary: string;
  defaultName: string;
  defaultConfig: Record<string, unknown>;
  fields: StudioPropField[];
  bodyLabel?: string;
  bodyPlaceholder?: string;
  bodyMode?: "markdown" | "json" | "none";
  returns: StudioVariableSpec[];
  previewKind: "email" | "event" | "issue" | "message" | "http";
}

export const INPUT_KIND_CATALOG: ProviderInputKind[] = [
  // Outlook
  {
    id: "outlook_mail",
    provider: "outlook",
    label: "New Email in Folder",
    shortLabel: "email",
    summary: "Local delta poll for incoming Outlook messages in a chosen folder.",
    transportLabel: "delta poll",
    defaultName: "Work Inbox Emails",
    defaultConfig: {
      folderId: "inbox",
      pollInterval: 15,
      fromContains: "",
      subjectContains: "",
      unreadOnly: true,
      skipNoReply: true,
    },
    fields: [
      { key: "folderId", label: "folder", icon: "▤", kind: "resource", resourceGroup: "folders", placeholder: "inbox", allowCustom: true },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "60", label: "1 hour" }] },
      { key: "fromContains", label: "from_filter", icon: "@", kind: "text", placeholder: "optional · e.g. @acme.io" },
      { key: "subjectContains", label: "subject_filter", icon: "T", kind: "text", placeholder: "optional · e.g. Invoice, Review" },
      { key: "unreadOnly", label: "unread_only", icon: "☑", kind: "checkbox", hint: "Only emit unread messages" },
      { key: "skipNoReply", label: "skip_noreply", icon: "☑", kind: "checkbox", hint: "Ignore automated no-reply senders" },
    ],
    variables: [
      { name: "Subject", type: "text", sample: "Q4 Architecture Review", path: "subject" },
      { name: "From Name", type: "text", sample: "Sam Chen", path: "from.emailAddress.name" },
      { name: "From Email", type: "email", sample: "sam@acme.io", path: "from.emailAddress.address" },
      { name: "Received", type: "date", sample: "2026-12-24 14:20", path: "receivedDateTime" },
      { name: "Body Preview", type: "text", sample: "Hey Alex, can we review the notes…", path: "bodyPreview" },
      { name: "Web Link", type: "url", sample: "https://outlook.office.com/mail/…", path: "webLink" },
      { name: "Message ID", type: "id", sample: "AAMkAGI2…", path: "id" },
    ],
  },
  {
    id: "outlook_calendar",
    provider: "outlook",
    label: "Calendar Event Changed",
    shortLabel: "calendar",
    summary: "Delta-syncs created and updated events from any Outlook calendar.",
    transportLabel: "delta poll",
    defaultName: "Outlook Calendar Sync",
    defaultConfig: { calendarId: "primary", pollInterval: 15, subjectContains: "", skipCancelled: true },
    fields: [
      { key: "calendarId", label: "calendar", icon: "▦", kind: "resource", resourceGroup: "calendars", placeholder: "primary", allowCustom: true },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "60", label: "1 hour" }] },
      { key: "subjectContains", label: "title_filter", icon: "T", kind: "text", placeholder: "optional · e.g. Standup" },
      { key: "skipCancelled", label: "skip_cancelled", icon: "☑", kind: "checkbox", hint: "Ignore cancelled events" },
    ],
    variables: [
      { name: "Subject", type: "text", sample: "Design Sync", path: "subject" },
      { name: "Start", type: "date", sample: "2026-12-25T14:00:00", path: "start.dateTime" },
      { name: "End", type: "date", sample: "2026-12-25T14:45:00", path: "end.dateTime" },
      { name: "Location", type: "text", sample: "Microsoft Teams", path: "location.displayName" },
      { name: "Organizer", type: "email", sample: "alex@company.com", path: "organizer.emailAddress.address" },
      { name: "Teams Join URL", type: "url", sample: "https://teams.microsoft.com/…", path: "onlineMeeting.joinUrl" },
      { name: "Web Link", type: "url", sample: "https://outlook.office.com/calendar/…", path: "webLink" },
      { name: "Event ID", type: "id", sample: "AAMkAGI2…", path: "id" },
    ],
  },
  {
    id: "outlook_flagged",
    provider: "outlook",
    label: "Flagged Email",
    shortLabel: "flagged",
    summary: "Watches emails you flag for follow-up in Outlook.",
    transportLabel: "poll",
    defaultName: "Flagged Follow-ups",
    defaultConfig: { pollInterval: 15, fromContains: "", subjectContains: "" },
    fields: [
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "60", label: "1 hour" }] },
      { key: "fromContains", label: "from_filter", icon: "@", kind: "text", placeholder: "optional" },
      { key: "subjectContains", label: "subject_filter", icon: "T", kind: "text", placeholder: "optional" },
    ],
    variables: [
      { name: "Subject", type: "text", sample: "Contract Renewal", path: "subject" },
      { name: "From Name", type: "text", sample: "Jordan Lee", path: "from.emailAddress.name" },
      { name: "From Email", type: "email", sample: "jordan@client.com", path: "from.emailAddress.address" },
      { name: "Received", type: "date", sample: "2026-12-24 11:05", path: "receivedDateTime" },
      { name: "Body Preview", type: "text", sample: "Following up on…", path: "bodyPreview" },
      { name: "Web Link", type: "url", sample: "https://outlook.office.com/mail/…", path: "webLink" },
      { name: "Message ID", type: "id", sample: "AAMkAGI2…", path: "id" },
    ],
  },
  // GitHub
  {
    id: "github_issues",
    provider: "github",
    label: "Repository Issues",
    shortLabel: "issues",
    summary: "Watches open/closed GitHub issues for a repository or assigned to you.",
    transportLabel: "poll",
    defaultName: "GitHub Issues",
    defaultConfig: { repo: "", state: "open", label: "", pollInterval: 10, excludePrs: true },
    fields: [
      { key: "repo", label: "repository", icon: "⎇", kind: "resource", resourceGroup: "repos", placeholder: "owner/repo (blank = assigned to me)", allowCustom: true },
      { key: "state", label: "state", icon: "◎", kind: "select", options: [{ value: "open", label: "open" }, { value: "closed", label: "closed" }, { value: "all", label: "all" }] },
      { key: "label", label: "label", icon: "#", kind: "text", placeholder: "optional · e.g. bug" },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "10", label: "10 minutes" }, { value: "30", label: "30 minutes" }] },
      { key: "excludePrs", label: "exclude_prs", icon: "☑", kind: "checkbox", hint: "Skip pull requests in /issues" },
    ],
    variables: [
      { name: "Title", type: "text", sample: "Fix tray icon restore", path: "title" },
      { name: "Issue #", type: "number", sample: "42", path: "number" },
      { name: "Author", type: "text", sample: "octocat", path: "user.login" },
      { name: "State", type: "text", sample: "open", path: "state" },
      { name: "Labels", type: "tags", sample: "bug, desktop", path: "labels" },
      { name: "Body", type: "markdown", sample: "Steps to reproduce…", path: "body" },
      { name: "URL", type: "url", sample: "https://github.com/org/repo/issues/42", path: "html_url" },
    ],
  },
  {
    id: "github_prs",
    provider: "github",
    label: "Pull Requests",
    shortLabel: "prs",
    summary: "Watches opened or updated pull requests on a repository.",
    transportLabel: "poll",
    defaultName: "GitHub Pull Requests",
    defaultConfig: { repo: "", state: "open", pollInterval: 10 },
    fields: [
      { key: "repo", label: "repository", icon: "⎇", kind: "resource", resourceGroup: "repos", placeholder: "owner/repo", allowCustom: true },
      { key: "state", label: "state", icon: "◎", kind: "select", options: [{ value: "open", label: "open" }, { value: "closed", label: "closed" }, { value: "all", label: "all" }] },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "10", label: "10 minutes" }, { value: "30", label: "30 minutes" }] },
    ],
    variables: [
      { name: "Title", type: "text", sample: "Add Connection Studio", path: "title" },
      { name: "Issue #", type: "number", sample: "21", path: "number" },
      { name: "Author", type: "text", sample: "octocat", path: "user.login" },
      { name: "State", type: "text", sample: "open", path: "state" },
      { name: "Body", type: "markdown", sample: "Summary of changes…", path: "body" },
      { name: "URL", type: "url", sample: "https://github.com/org/repo/pull/21", path: "html_url" },
    ],
  },
  {
    id: "github_releases",
    provider: "github",
    label: "New Releases",
    shortLabel: "releases",
    summary: "Emits whenever a new release is published to a repository.",
    transportLabel: "poll",
    defaultName: "GitHub Releases",
    defaultConfig: { repo: "", pollInterval: 30 },
    fields: [
      { key: "repo", label: "repository", icon: "⎇", kind: "resource", resourceGroup: "repos", placeholder: "owner/repo", allowCustom: true },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "15", label: "15 minutes" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }] },
    ],
    variables: [
      { name: "Tag", type: "text", sample: "v0.28.2", path: "tag_name" },
      { name: "Name", type: "text", sample: "Trackr v0.28.2", path: "name" },
      { name: "Notes", type: "markdown", sample: "## Highlights…", path: "body" },
      { name: "URL", type: "url", sample: "https://github.com/org/repo/releases/tag/v0.28.2", path: "html_url" },
      { name: "Published At", type: "date", sample: "2026-12-24T20:00:00Z", path: "published_at" },
    ],
  },
  // Google
  {
    id: "google_calendar",
    provider: "google",
    label: "Google Calendar Events",
    shortLabel: "calendar",
    summary: "Watches events in a Google Calendar.",
    transportLabel: "poll",
    defaultName: "Google Calendar",
    defaultConfig: { calendarId: "primary", pollInterval: 15, skipCancelled: true },
    fields: [
      { key: "calendarId", label: "calendar", icon: "▦", kind: "resource", resourceGroup: "calendars", placeholder: "primary", allowCustom: true },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "60", label: "1 hour" }] },
      { key: "skipCancelled", label: "skip_cancelled", icon: "☑", kind: "checkbox", hint: "Ignore cancelled events" },
    ],
    variables: [
      { name: "Summary", type: "text", sample: "Weekly Sync", path: "summary" },
      { name: "Start", type: "date", sample: "2026-12-25T10:00:00Z", path: "start.dateTime" },
      { name: "End", type: "date", sample: "2026-12-25T10:30:00Z", path: "end.dateTime" },
      { name: "Location", type: "text", sample: "Google Meet", path: "location" },
      { name: "Web Link", type: "url", sample: "https://calendar.google.com/…", path: "htmlLink" },
      { name: "Event ID", type: "id", sample: "evt_123", path: "id" },
    ],
  },
  {
    id: "google_gmail",
    provider: "google",
    label: "Gmail Messages",
    shortLabel: "gmail",
    summary: "Polls Gmail messages matching a label or search query.",
    transportLabel: "poll",
    defaultName: "Gmail Inbox",
    defaultConfig: { labelId: "INBOX", query: "", pollInterval: 15 },
    fields: [
      { key: "labelId", label: "label", icon: "#", kind: "resource", resourceGroup: "labels", placeholder: "INBOX", allowCustom: true },
      { key: "query", label: "search_query", icon: "⌕", kind: "text", placeholder: "optional · e.g. is:unread" },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "60", label: "1 hour" }] },
    ],
    variables: [
      { name: "id", type: "id", sample: "18c9e2…", path: "id" },
      { name: "threadId", type: "id", sample: "18c9e2…", path: "threadId" },
    ],
  },
  // Slack
  {
    id: "slack_messages",
    provider: "slack",
    label: "Channel Messages",
    shortLabel: "messages",
    summary: "Watches new messages posted in a Slack channel.",
    transportLabel: "poll",
    defaultName: "Slack Channel Feed",
    defaultConfig: { channelId: "", pollInterval: 5 },
    fields: [
      { key: "channelId", label: "channel", icon: "#", kind: "resource", resourceGroup: "channels", placeholder: "C01234567", allowCustom: true },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "60", label: "1 hour" }] },
    ],
    variables: [
      { name: "Text", type: "text", sample: "Shipped v0.28.2!", path: "text" },
      { name: "User", type: "id", sample: "U012ABC", path: "user" },
      { name: "Timestamp", type: "id", sample: "1735069200.000100", path: "ts" },
    ],
  },
  // Universal Custom Poll
  {
    id: "custom_poll",
    provider: "any",
    label: "Custom JSON Endpoint",
    shortLabel: "custom poll",
    summary: "Poll any authenticated JSON endpoint and map fields into variables.",
    transportLabel: "custom poll",
    defaultName: "Custom API Poll",
    defaultConfig: { pollUrl: "", itemsPath: "", idField: "id", cursorPath: "", pollInterval: 15 },
    fields: [
      { key: "pollUrl", label: "url", icon: "↗", kind: "text", placeholder: "https://api.example.com/events" },
      { key: "itemsPath", label: "items_path", icon: "▤", kind: "text", placeholder: "optional · e.g. data.items or value" },
      { key: "idField", label: "id_field", icon: "#", kind: "text", placeholder: "id" },
      { key: "cursorPath", label: "cursor_path", icon: "↻", kind: "text", placeholder: "optional · e.g. @odata.deltaLink" },
      { key: "pollInterval", label: "poll_every", icon: "◷", kind: "select", options: [{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "60", label: "1 hour" }] },
    ],
    variables: [{ name: "id", type: "id", sample: "item-1", path: "id" }],
  },
];

export const OUTPUT_KIND_CATALOG: ProviderOutputKind[] = [
  // Outlook
  {
    id: "outlook_send_email",
    provider: "outlook",
    label: "Send Email / Draft",
    shortLabel: "email",
    summary: "Compose an Outlook email in Markdown (send immediately or save as draft).",
    defaultName: "Send Outlook Email",
    defaultConfig: {
      to: "{{param.recipient}}",
      cc: "",
      bcc: "",
      subject: "Update: {{param.title}}",
      importance: "normal",
      saveAsDraft: false,
      body: "Hi,\n\nHere is the latest update on **{{param.title}}**.\n\nBest,",
    },
    fields: [
      { key: "to", label: "to", icon: "→", kind: "text", placeholder: "sam@acme.io or {{param.recipient}}" },
      { key: "cc", label: "cc", icon: "+", kind: "text", placeholder: "optional · comma-separated" },
      { key: "bcc", label: "bcc", icon: "+", kind: "text", placeholder: "optional" },
      { key: "subject", label: "subject", icon: "T", kind: "text", placeholder: "Subject line with {{param.*}}" },
      { key: "importance", label: "importance", icon: "!", kind: "select", options: [{ value: "normal", label: "Normal" }, { value: "high", label: "High" }, { value: "low", label: "Low" }] },
      { key: "saveAsDraft", label: "save_as_draft", icon: "☑", kind: "checkbox", hint: "Save to Outlook Drafts instead of sending" },
    ],
    bodyLabel: "Message Body (Markdown → HTML)",
    bodyPlaceholder: "Write your email in Markdown. Use {{param.title}}, {{account.email}}, or {{today}}…",
    bodyMode: "markdown",
    returns: [
      { name: "Status", type: "number", sample: "202" },
      { name: "Message ID", type: "id", sample: "AAMkAGI2…", path: "id" },
      { name: "Web Link", type: "url", sample: "https://outlook.office.com/…", path: "webLink" },
    ],
    previewKind: "email",
  },
  {
    id: "outlook_create_event",
    provider: "outlook",
    label: "Create Calendar Event",
    shortLabel: "calendar",
    summary: "Book an Outlook calendar event with optional Microsoft Teams link.",
    defaultName: "Book Outlook Event",
    defaultConfig: {
      calendarId: "primary",
      title: "{{param.title}}",
      start: "{{param.start}}",
      end: "{{param.end}}",
      timeZone: "",
      location: "",
      attendees: "{{param.attendee}}",
      isOnlineMeeting: true,
      body: "Agenda for **{{param.title}}**:\n- Review notes from Trackr",
    },
    fields: [
      { key: "calendarId", label: "calendar", icon: "▦", kind: "resource", resourceGroup: "calendars", placeholder: "primary", allowCustom: true },
      { key: "title", label: "title", icon: "T", kind: "text", placeholder: "Event title or {{param.title}}" },
      { key: "start", label: "start", icon: "◷", kind: "text", placeholder: "2026-12-25T14:00:00 or {{param.start}}" },
      { key: "end", label: "end", icon: "◷", kind: "text", placeholder: "2026-12-25T14:45:00 or {{param.end}}" },
      { key: "timeZone", label: "timezone", icon: "⊕", kind: "text", placeholder: "blank = account timezone" },
      { key: "location", label: "location", icon: "⌖", kind: "text", placeholder: "optional · room or address" },
      { key: "attendees", label: "attendees", icon: "@", kind: "text", placeholder: "comma-separated emails or {{param.attendee}}" },
      { key: "isOnlineMeeting", label: "teams_link", icon: "☑", kind: "checkbox", hint: "Generate Microsoft Teams meeting URL" },
    ],
    bodyLabel: "Event Agenda / Notes (Markdown)",
    bodyPlaceholder: "Optional meeting agenda…",
    bodyMode: "markdown",
    returns: [
      { name: "Event ID", type: "id", sample: "AAMkAGI2…", path: "id" },
      { name: "Web Link", type: "url", sample: "https://outlook.office.com/calendar/…", path: "webLink" },
      { name: "Teams Join URL", type: "url", sample: "https://teams.microsoft.com/…", path: "onlineMeeting.joinUrl" },
    ],
    previewKind: "event",
  },
  {
    id: "outlook_reply_email",
    provider: "outlook",
    label: "Reply to Email",
    shortLabel: "reply",
    summary: "Reply directly in-thread to an Outlook Message ID.",
    defaultName: "Reply to Outlook Email",
    defaultConfig: { messageId: "{{param.message_id}}", body: "Thanks — logged in Trackr!" },
    fields: [{ key: "messageId", label: "message_id", icon: "#", kind: "text", placeholder: "{{param.message_id}}" }],
    bodyLabel: "Reply Message",
    bodyPlaceholder: "Reply text…",
    bodyMode: "markdown",
    returns: [{ name: "Status", type: "number", sample: "202" }],
    previewKind: "email",
  },
  {
    id: "outlook_update_event",
    provider: "outlook",
    label: "Update Calendar Event",
    shortLabel: "update event",
    summary: "Patch title, times, or agenda on an existing Outlook Event ID.",
    defaultName: "Update Outlook Event",
    defaultConfig: {
      eventId: "{{param.event_id}}",
      title: "{{param.title}}",
      start: "{{param.start}}",
      end: "{{param.end}}",
      timeZone: "",
      body: "",
    },
    fields: [
      { key: "eventId", label: "event_id", icon: "#", kind: "text", placeholder: "{{param.event_id}}" },
      { key: "title", label: "title", icon: "T", kind: "text", placeholder: "optional new title" },
      { key: "start", label: "start", icon: "◷", kind: "text", placeholder: "optional start ISO" },
      { key: "end", label: "end", icon: "◷", kind: "text", placeholder: "optional end ISO" },
      { key: "timeZone", label: "timezone", icon: "⊕", kind: "text", placeholder: "blank = account timezone" },
    ],
    bodyLabel: "Updated Agenda (optional)",
    bodyPlaceholder: "Leave blank to keep existing body…",
    bodyMode: "markdown",
    returns: [
      { name: "Event ID", type: "id", sample: "AAMkAGI2…", path: "id" },
      { name: "Web Link", type: "url", sample: "https://outlook.office.com/…", path: "webLink" },
    ],
    previewKind: "event",
  },
  // GitHub
  {
    id: "github_create_issue",
    provider: "github",
    label: "Create GitHub Issue",
    shortLabel: "create issue",
    summary: "Opens a GitHub issue with auto-escaped Markdown body & labels.",
    defaultName: "Create GitHub Issue",
    defaultConfig: {
      repo: "",
      title: "{{param.title}}",
      labels: "trackr",
      assignees: "",
      body: "{{param.body}}\n\n_Created from Trackr_",
    },
    fields: [
      { key: "repo", label: "repository", icon: "⎇", kind: "resource", resourceGroup: "repos", placeholder: "owner/repo", allowCustom: true },
      { key: "title", label: "title", icon: "T", kind: "text", placeholder: "{{param.title}}" },
      { key: "labels", label: "labels", icon: "#", kind: "text", placeholder: "comma-separated · e.g. bug, desktop" },
      { key: "assignees", label: "assignees", icon: "@", kind: "text", placeholder: "optional · GitHub usernames" },
    ],
    bodyLabel: "Issue Body (Markdown)",
    bodyPlaceholder: "Describe the issue in Markdown…",
    bodyMode: "markdown",
    returns: [
      { name: "Issue #", type: "number", sample: "42", path: "number" },
      { name: "Issue URL", type: "url", sample: "https://github.com/org/repo/issues/42", path: "html_url" },
      { name: "State", type: "text", sample: "open", path: "state" },
    ],
    previewKind: "issue",
  },
  {
    id: "github_update_issue",
    provider: "github",
    label: "Update / Close Issue",
    shortLabel: "update issue",
    summary: "Update state (open/closed), title, or labels on an existing issue.",
    defaultName: "Close GitHub Issue",
    defaultConfig: { repo: "", issueNumber: "{{param.issue_number}}", state: "closed", title: "", labels: "", body: "" },
    fields: [
      { key: "repo", label: "repository", icon: "⎇", kind: "resource", resourceGroup: "repos", placeholder: "owner/repo", allowCustom: true },
      { key: "issueNumber", label: "issue_number", icon: "#", kind: "text", placeholder: "{{param.issue_number}}" },
      { key: "state", label: "state", icon: "◎", kind: "select", options: [{ value: "closed", label: "closed" }, { value: "open", label: "open" }, { value: "", label: "unchanged" }] },
      { key: "title", label: "title", icon: "T", kind: "text", placeholder: "optional new title" },
      { key: "labels", label: "labels", icon: "#", kind: "text", placeholder: "optional comma-separated labels" },
    ],
    bodyLabel: "Updated Body (optional)",
    bodyPlaceholder: "Leave blank to keep existing issue body…",
    bodyMode: "markdown",
    returns: [
      { name: "Issue #", type: "number", sample: "42", path: "number" },
      { name: "State", type: "text", sample: "closed", path: "state" },
      { name: "Issue URL", type: "url", sample: "https://github.com/org/repo/issues/42", path: "html_url" },
    ],
    previewKind: "issue",
  },
  {
    id: "github_add_comment",
    provider: "github",
    label: "Add Issue / PR Comment",
    shortLabel: "comment",
    summary: "Post a Markdown comment on a GitHub issue or pull request.",
    defaultName: "Comment on GitHub Issue",
    defaultConfig: { repo: "", issueNumber: "{{param.issue_number}}", body: "{{param.comment}}" },
    fields: [
      { key: "repo", label: "repository", icon: "⎇", kind: "resource", resourceGroup: "repos", placeholder: "owner/repo", allowCustom: true },
      { key: "issueNumber", label: "issue_number", icon: "#", kind: "text", placeholder: "{{param.issue_number}}" },
    ],
    bodyLabel: "Comment (Markdown)",
    bodyPlaceholder: "Write a Markdown comment…",
    bodyMode: "markdown",
    returns: [
      { name: "Comment ID", type: "id", sample: "998123", path: "id" },
      { name: "Comment URL", type: "url", sample: "https://github.com/org/repo/issues/42#issuecomment-1", path: "html_url" },
    ],
    previewKind: "issue",
  },
  // Google
  {
    id: "google_create_event",
    provider: "google",
    label: "Create Google Calendar Event",
    shortLabel: "calendar",
    summary: "Add an event to any connected Google Calendar.",
    defaultName: "Create Google Event",
    defaultConfig: {
      calendarId: "primary",
      title: "{{param.title}}",
      start: "{{param.start}}",
      end: "{{param.end}}",
      timeZone: "",
      location: "",
      attendees: "",
      body: "",
    },
    fields: [
      { key: "calendarId", label: "calendar", icon: "▦", kind: "resource", resourceGroup: "calendars", placeholder: "primary", allowCustom: true },
      { key: "title", label: "title", icon: "T", kind: "text", placeholder: "{{param.title}}" },
      { key: "start", label: "start", icon: "◷", kind: "text", placeholder: "2026-12-25T14:00:00Z" },
      { key: "end", label: "end", icon: "◷", kind: "text", placeholder: "2026-12-25T14:45:00Z" },
      { key: "timeZone", label: "timezone", icon: "⊕", kind: "text", placeholder: "blank = account timezone" },
      { key: "location", label: "location", icon: "⌖", kind: "text", placeholder: "optional" },
      { key: "attendees", label: "attendees", icon: "@", kind: "text", placeholder: "comma-separated emails" },
    ],
    bodyLabel: "Description",
    bodyPlaceholder: "Event description…",
    bodyMode: "markdown",
    returns: [
      { name: "Event ID", type: "id", sample: "evt_123", path: "id" },
      { name: "Web Link", type: "url", sample: "https://calendar.google.com/…", path: "htmlLink" },
    ],
    previewKind: "event",
  },
  // Slack
  {
    id: "slack_post_message",
    provider: "slack",
    label: "Post Channel Message",
    shortLabel: "message",
    summary: "Post a formatted message into a Slack channel.",
    defaultName: "Post to Slack Channel",
    defaultConfig: { channelId: "", title: "{{param.title}}", body: "{{param.message}}" },
    fields: [
      { key: "channelId", label: "channel", icon: "#", kind: "resource", resourceGroup: "channels", placeholder: "C01234567", allowCustom: true },
      { key: "title", label: "heading", icon: "T", kind: "text", placeholder: "optional bold heading" },
    ],
    bodyLabel: "Message",
    bodyPlaceholder: "Write the Slack message…",
    bodyMode: "markdown",
    returns: [
      { name: "Timestamp", type: "id", sample: "1735069200.000100", path: "ts" },
      { name: "Channel", type: "id", sample: "C01234567", path: "channel" },
    ],
    previewKind: "message",
  },
  // Universal Custom HTTP
  {
    id: "custom_http",
    provider: "any",
    label: "Custom Authenticated Request",
    shortLabel: "http",
    summary: "Call any REST API endpoint using this connection's OAuth/Bearer token.",
    defaultName: "Custom API Request",
    defaultConfig: { method: "POST", url: "", body: '{\n  "title": "{{param.title}}"\n}' },
    fields: [
      { key: "method", label: "method", icon: "⇄", kind: "select", options: [{ value: "POST", label: "POST" }, { value: "PATCH", label: "PATCH" }, { value: "PUT", label: "PUT" }, { value: "GET", label: "GET" }, { value: "DELETE", label: "DELETE" }] },
      { key: "url", label: "url", icon: "↗", kind: "text", placeholder: "https://api.example.com/v1/items" },
    ],
    bodyLabel: "JSON Body",
    bodyPlaceholder: '{\n  "key": "{{param.value}}"\n}',
    bodyMode: "json",
    returns: [{ name: "Status", type: "number", sample: "200" }],
    previewKind: "http",
  },
];

let dynamicInputKinds: ProviderInputKind[] = [];
let dynamicOutputKinds: ProviderOutputKind[] = [];

function normalizeField(raw: Record<string, unknown>): StudioPropField {
  const k = String(raw.kind ?? "text");
  const kind: StudioPropField["kind"] =
    k === "select" || k === "number" || k === "checkbox" || k === "resource" ? k : "text";
  return {
    key: String(raw.key ?? ""),
    label: String(raw.label ?? raw.key ?? ""),
    icon: String(raw.icon ?? "•"),
    kind,
    placeholder: typeof raw.placeholder === "string" ? raw.placeholder : undefined,
    hint: typeof raw.hint === "string" ? raw.hint : undefined,
    resourceGroup:
      typeof raw.resourceGroup === "string"
        ? raw.resourceGroup
        : typeof raw.resource_group === "string"
          ? raw.resource_group
          : undefined,
    options: Array.isArray(raw.options)
      ? (raw.options as Array<{ value: string; label: string }>)
      : undefined,
    allowCustom: Boolean(raw.allowCustom ?? raw.allow_custom ?? false),
  };
}

function normalizeVars(raw: unknown): StudioVariableSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => {
      const r = (v ?? {}) as Record<string, unknown>;
      return {
        name: String(r.name ?? ""),
        type: String(r.type ?? "text"),
        sample: String(r.sample ?? ""),
        path: typeof r.path === "string" ? r.path : undefined,
      };
    })
    .filter((v) => v.name.length > 0);
}

/** Syncs dynamic inputs/outputs from installed Official, Community & Custom Integration Packs. */
export function syncIntegrationPacksToCatalog(packs: ReadonlyArray<IntegrationPackInfoLike>): void {
  const ins: ProviderInputKind[] = [];
  const outs: ProviderOutputKind[] = [];
  for (const p of packs) {
    const m = p.manifest;
    if (!m) continue;
    for (const raw of m.inputs ?? []) {
      const id = String(raw.id ?? "");
      if (!id || INPUT_KIND_CATALOG.some((k) => k.id === id)) continue;
      ins.push({
        id,
        provider: p.id,
        label: String(raw.label ?? id),
        shortLabel: String(raw.short_label ?? raw.shortLabel ?? id),
        summary: String(raw.summary ?? ""),
        transportLabel: String(raw.transport_label ?? raw.transportLabel ?? "poll"),
        defaultName: String(raw.default_name ?? raw.defaultName ?? raw.label ?? id),
        defaultConfig: (raw.default_config ?? raw.defaultConfig ?? {}) as Record<string, unknown>,
        fields: Array.isArray(raw.fields)
          ? (raw.fields as Record<string, unknown>[]).map(normalizeField)
          : [],
        variables: normalizeVars(raw.variables),
      });
    }
    for (const raw of m.outputs ?? []) {
      const id = String(raw.id ?? "");
      if (!id || OUTPUT_KIND_CATALOG.some((k) => k.id === id)) continue;
      const pk = String(raw.preview_kind ?? raw.previewKind ?? "http");
      const previewKind: ProviderOutputKind["previewKind"] =
        pk === "email" || pk === "event" || pk === "issue" || pk === "message" ? pk : "http";
      const bm = String(raw.body_mode ?? raw.bodyMode ?? "markdown");
      const bodyMode: ProviderOutputKind["bodyMode"] =
        bm === "json" || bm === "none" ? bm : "markdown";
      outs.push({
        id,
        provider: p.id,
        label: String(raw.label ?? id),
        shortLabel: String(raw.short_label ?? raw.shortLabel ?? id),
        summary: String(raw.summary ?? ""),
        defaultName: String(raw.default_name ?? raw.defaultName ?? raw.label ?? id),
        defaultConfig: (raw.default_config ?? raw.defaultConfig ?? {}) as Record<string, unknown>,
        fields: Array.isArray(raw.fields)
          ? (raw.fields as Record<string, unknown>[]).map(normalizeField)
          : [],
        bodyLabel:
          typeof (raw.body_label ?? raw.bodyLabel) === "string"
            ? String(raw.body_label ?? raw.bodyLabel)
            : undefined,
        bodyPlaceholder:
          typeof (raw.body_placeholder ?? raw.bodyPlaceholder) === "string"
            ? String(raw.body_placeholder ?? raw.bodyPlaceholder)
            : undefined,
        bodyMode,
        returns: normalizeVars(raw.returns),
        previewKind,
      });
    }
  }
  dynamicInputKinds = ins;
  dynamicOutputKinds = outs;
}

export function allInputKinds(): ProviderInputKind[] {
  return [...INPUT_KIND_CATALOG, ...dynamicInputKinds];
}

export function allOutputKinds(): ProviderOutputKind[] {
  return [...OUTPUT_KIND_CATALOG, ...dynamicOutputKinds];
}

export function inputKindsForProvider(provider: string): ProviderInputKind[] {
  const all = allInputKinds();
  const p = (provider || "custom").toLowerCase();
  const specific = all.filter((k) => k.provider === p);
  const universal = all.filter((k) => k.provider === "any");
  return specific.length > 0 ? [...specific, ...universal] : all;
}

export function outputKindsForProvider(provider: string): ProviderOutputKind[] {
  const all = allOutputKinds();
  const p = (provider || "custom").toLowerCase();
  const specific = all.filter((k) => k.provider === p);
  const universal = all.filter((k) => k.provider === "any");
  return specific.length > 0 ? [...specific, ...universal] : all;
}

export function findInputKind(id: string): ProviderInputKind {
  const all = allInputKinds();
  return all.find((k) => k.id === id) ?? INPUT_KIND_CATALOG[INPUT_KIND_CATALOG.length - 1];
}

export function findOutputKind(id: string): ProviderOutputKind {
  const all = allOutputKinds();
  return all.find((k) => k.id === id) ?? OUTPUT_KIND_CATALOG[OUTPUT_KIND_CATALOG.length - 1];
}

/** Finds all {{param.<name>}} placeholder names referenced anywhere in an Output config. */
export function extractOutputParamNames(config: Record<string, unknown>): string[] {
  const names = new Set<string>();
  const re = /\{\{\s*param\.([A-Za-z0-9_.-]+)\s*\}\}/g;
  for (const val of Object.values(config)) {
    if (typeof val !== "string") continue;
    let m: RegExpExecArray | null;
    while ((m = re.exec(val)) !== null) {
      if (m[1]) names.add(m[1]);
    }
  }
  return [...names];
}

/** Generates sensible sample values for {{param.*}} preview & dry-run testing. */
export function sampleParamsFor(paramNames: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const p of paramNames) {
    if (p.includes("email") || p.includes("recipient") || p.includes("attendee")) map[p] = "sam@acme.io";
    else if (p.includes("start")) map[p] = "2026-12-25T14:00:00";
    else if (p.includes("end")) map[p] = "2026-12-25T14:45:00";
    else if (p.includes("number") || p.includes("id")) map[p] = "42";
    else map[p] = `Sample ${p}`;
  }
  return map;
}

/** Replaces {{param.*}}, {{account.*}}, and {{today}} tokens for live preview. */
export function fillOutputPreview(
  raw: unknown,
  opts: {
    params: Record<string, string>;
    account?: string;
    timezone?: string;
    today?: string;
  },
): string {
  let s = typeof raw === "string" ? raw : "";
  for (const [k, v] of Object.entries(opts.params)) {
    s = s.split(`{{param.${k}}}`).join(v);
  }
  s = s.split("{{account.email}}").join(opts.account || "you@example.com");
  s = s.split("{{account.timezone}}").join(opts.timezone || "UTC");
  s = s.split("{{today}}").join(opts.today || new Date().toISOString().slice(0, 10));
  return s;
}

/** Looks up live options from ConnectionResources for a given resourceGroup key. */
export function resourceOptionsFor<
  TItem extends ConnectionResourceItemLike = ConnectionResourceItemLike,
>(resources: ConnectionResourcesLike<TItem> | null | undefined, groupKey?: string): TItem[] {
  if (!resources || !groupKey) return [];
  return resources.groups.find((g) => g.key === groupKey)?.items ?? [];
}
