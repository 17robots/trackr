import * as Clipboard from "expo-clipboard";
import type { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { cleanupTempExportFile, writeTempExportFile } from "./cache";
import {
  inputKindsForProvider,
  outputKindsForProvider,
  syncIntegrationPacksToCatalog,
} from "./connectionCatalog";
import { useTheme } from "./theme";
import type {
  CommunityRegistryEntry,
  CommunityRegistryResponse,
  IntegrationPackInfo,
  IntegrationPackManifest,
  SavedServer,
} from "./types";

const MONO_FONT = Platform.OS === "ios" ? "Menlo" : "monospace";

const STARTER_CUSTOM_MANIFEST = JSON.stringify(
  {
    schema_version: 1,
    id: "my_service",
    name: "My Custom Service",
    tier: "custom",
    version: "1.0.0",
    author: "me",
    description: "Custom declarative integration pack.",
    category: "Custom",
    allowed_hosts: ["api.example.com"],
    allow_local_network: false,
    auth: { kinds: ["bearer"], default_kind: "bearer" },
    resources: [],
    inputs: [
      {
        id: "my_service_items",
        label: "New Items",
        short_label: "items",
        summary: "Poll recent items from My Custom Service.",
        transport_label: "poll",
        default_name: "My Service Items",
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
        request: { method: "GET", url: "https://api.example.com/v1/items" },
        items_path: "items",
        id_field: "id",
        variables: [{ name: "Title", type: "text", sample: "Sample item", path: "title" }],
      },
    ],
    outputs: [],
  },
  null,
  2,
);

const NATIVE_FORK_TEMPLATES: Record<
  string,
  { inputs: Array<Record<string, unknown>>; outputs: Array<Record<string, unknown>> }
> = {
  outlook: {
    inputs: [
      {
        id: "outlook_mail_custom",
        label: "Outlook Inbox Mail",
        short_label: "mail",
        summary: "Polls recent messages from Microsoft Graph Mail.",
        transport_label: "poll",
        default_name: "Outlook Inbox",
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
        request: {
          method: "GET",
          url: "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=20&$select=id,subject,from,receivedDateTime,bodyPreview,webLink",
        },
        items_path: "value",
        id_field: "id",
        variables: [
          { name: "Subject", type: "text", sample: "Weekly Sync", path: "subject" },
          { name: "From", type: "text", sample: "alex@example.com", path: "from.emailAddress.address" },
          { name: "Preview", type: "markdown", sample: "See notes…", path: "bodyPreview" },
          { name: "URL", type: "url", sample: "https://outlook.office.com/…", path: "webLink" },
        ],
      },
    ],
    outputs: [
      {
        id: "outlook_send_mail_custom",
        label: "Send Outlook Email",
        short_label: "send mail",
        summary: "Sends an email via Microsoft Graph.",
        default_name: "Send Outlook Email",
        preview_kind: "email",
        body_label: "Message Body",
        body_mode: "markdown",
        default_config: { to: "{{param.to}}", subject: "{{param.subject}}", body: "{{param.body}}" },
        fields: [
          { key: "to", label: "to", icon: "@", kind: "text", placeholder: "{{param.to}}" },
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
    ],
  },
  github: {
    inputs: [
      {
        id: "github_issues_custom",
        label: "Repository Issues",
        short_label: "issues",
        summary: "Polls open issues assigned to you on GitHub.",
        transport_label: "poll",
        default_name: "GitHub Issues",
        default_config: { pollInterval: 10 },
        fields: [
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
        request: { method: "GET", url: "https://api.github.com/issues?filter=assigned&state=open" },
        items_path: "",
        id_field: "id",
        variables: [
          { name: "Title", type: "text", sample: "Fix login flow", path: "title" },
          { name: "Body", type: "markdown", sample: "Details…", path: "body" },
          { name: "URL", type: "url", sample: "https://github.com/…", path: "html_url" },
        ],
      },
    ],
    outputs: [
      {
        id: "github_create_issue_custom",
        label: "Create GitHub Issue",
        short_label: "create issue",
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
        returns: [
          { name: "Issue Number", type: "number", sample: "42", path: "number" },
          { name: "Issue URL", type: "url", sample: "https://github.com/…", path: "html_url" },
        ],
      },
    ],
  },
  google: {
    inputs: [
      {
        id: "google_calendar_custom",
        label: "Google Calendar Events",
        short_label: "events",
        summary: "Polls events from your primary Google Calendar.",
        transport_label: "poll",
        default_name: "Google Calendar Events",
        default_config: { calendarId: "primary", pollInterval: 15 },
        fields: [
          { key: "calendarId", label: "calendar", icon: "▤", kind: "text", placeholder: "primary" },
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
        request: {
          method: "GET",
          url: "https://www.googleapis.com/calendar/v3/calendars/{{urlencode.config.calendarId}}/events?singleEvents=true&maxResults=30",
        },
        items_path: "items",
        id_field: "id",
        variables: [
          { name: "Summary", type: "text", sample: "Design Review", path: "summary" },
          { name: "Start", type: "date", sample: "2026-12-27T10:00:00Z", path: "start.dateTime" },
          { name: "URL", type: "url", sample: "https://calendar.google.com/…", path: "htmlLink" },
        ],
      },
    ],
    outputs: [
      {
        id: "google_create_event_custom",
        label: "Create Calendar Event",
        short_label: "create event",
        summary: "Creates a new event on Google Calendar.",
        default_name: "Create Google Event",
        preview_kind: "event",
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
          { key: "calendarId", label: "calendar", icon: "▤", kind: "text", placeholder: "primary" },
          { key: "summary", label: "summary", icon: "T", kind: "text", placeholder: "{{param.title}}" },
          { key: "start", label: "start", icon: "◷", kind: "text", placeholder: "2026-12-27T10:00:00Z" },
          { key: "end", label: "end", icon: "◷", kind: "text", placeholder: "2026-12-27T11:00:00Z" },
        ],
        request: {
          method: "POST",
          url: "https://www.googleapis.com/calendar/v3/calendars/{{urlencode.config.calendarId}}/events",
          body_template:
            '{"summary":{{json.config.summary}},"description":{{json.config.body}},"start":{"dateTime":{{json.config.start}}},"end":{"dateTime":{{json.config.end}}}}',
        },
        returns: [
          { name: "Event ID", type: "id", sample: "evt_123", path: "id" },
          { name: "Event URL", type: "url", sample: "https://calendar.google.com/…", path: "htmlLink" },
        ],
      },
    ],
  },
  slack: {
    inputs: [
      {
        id: "slack_channel_messages_custom",
        label: "Slack Channel Messages",
        short_label: "messages",
        summary: "Polls recent messages from a Slack channel.",
        transport_label: "poll",
        default_name: "Slack Channel Feed",
        default_config: { channel: "", pollInterval: 10 },
        fields: [
          { key: "channel", label: "channel", icon: "#", kind: "text", placeholder: "C01234567" },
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
          url: "https://slack.com/api/conversations.history?channel={{urlencode.config.channel}}&limit=25",
        },
        items_path: "messages",
        id_field: "ts",
        variables: [
          { name: "Text", type: "markdown", sample: "Shipped v2!", path: "text" },
          { name: "Timestamp", type: "text", sample: "1700000000.000100", path: "ts" },
        ],
      },
    ],
    outputs: [
      {
        id: "slack_post_message_custom",
        label: "Post Slack Message",
        short_label: "post",
        summary: "Posts a message to a Slack channel.",
        default_name: "Post to Slack",
        preview_kind: "chat",
        body_label: "Message",
        body_mode: "markdown",
        default_config: { channel: "", body: "{{param.message}}" },
        fields: [
          { key: "channel", label: "channel", icon: "#", kind: "text", placeholder: "C01234567" },
        ],
        request: {
          method: "POST",
          url: "https://slack.com/api/chat.postMessage",
          body_template: '{"channel":{{json.config.channel}},"text":{{json.config.body}}}',
        },
        returns: [{ name: "Timestamp", type: "text", sample: "1700000000.000100", path: "ts" }],
      },
    ],
  },
};

/**
 * Forks an official/community integration pack into a working custom declarative manifest.
 * For native packs (`outlook`, `github`, `google`, `slack`) whose manifest `inputs`/`outputs`
 * are empty, populates functional declarative templates instead of leaving an empty broken shell.
 */
export function buildForkedPackManifest(p: IntegrationPackInfo): IntegrationPackManifest {
  const base = JSON.parse(JSON.stringify(p.manifest ?? {})) as IntegrationPackManifest;
  const nativeProv = (base.native_provider || "").trim().toLowerCase();
  const hasInputs = Array.isArray(base.inputs) && base.inputs.length > 0;
  const hasOutputs = Array.isArray(base.outputs) && base.outputs.length > 0;

  const cloned: IntegrationPackManifest = {
    ...base,
    id: `${p.id}_custom`,
    name: `${p.name} (Custom)`,
    tier: "custom",
  };
  delete cloned.native_provider;

  if (nativeProv && !hasInputs && !hasOutputs) {
    const tpl = NATIVE_FORK_TEMPLATES[nativeProv];
    if (tpl) {
      cloned.inputs = JSON.parse(JSON.stringify(tpl.inputs)) as Array<Record<string, unknown>>;
      cloned.outputs = JSON.parse(JSON.stringify(tpl.outputs)) as Array<Record<string, unknown>>;
    } else {
      const host = cloned.allowed_hosts?.[0] || "api.example.com";
      cloned.inputs = [
        {
          id: `${p.id}_custom_items`,
          label: `${p.name} Items`,
          short_label: "items",
          summary: `Poll items from ${p.name}.`,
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
          request: { method: "GET", url: `https://${host}/` },
          items_path: "items",
          id_field: "id",
          variables: [{ name: "Title", type: "text", sample: "Sample item", path: "title" }],
        },
      ];
      cloned.outputs = [];
    }
  }
  return cloned;
}

function packCounts(p: IntegrationPackInfo): { inputs: number; outputs: number } {
  if (p.manifest?.native_provider) {
    const ins = inputKindsForProvider(p.manifest.native_provider).filter((k) => k.provider !== "any").length;
    const outs = outputKindsForProvider(p.manifest.native_provider).filter((k) => k.provider !== "any").length;
    return { inputs: ins, outputs: outs };
  }
  return {
    inputs: Array.isArray(p.manifest?.inputs) ? p.manifest.inputs.length : 0,
    outputs: Array.isArray(p.manifest?.outputs) ? p.manifest.outputs.length : 0,
  };
}

export function IntegrationsHubView({
  server,
  workspaceId,
  canManage = true,
  onBack,
  onPacksChanged,
}: {
  server: SavedServer;
  workspaceId: number;
  canManage?: boolean;
  onBack?: () => void;
  onPacksChanged?: (packs: IntegrationPackInfo[]) => void;
}) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<"official" | "installed" | "community" | "custom">("official");
  const [packs, setPacks] = useState<IntegrationPackInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  // Community state
  const [commLoading, setCommLoading] = useState(false);
  const [commData, setCommData] = useState<CommunityRegistryResponse | null>(null);
  const [registryUrlInput, setRegistryUrlInput] = useState("");
  const [installUrl, setInstallUrl] = useState("");
  const [previewPack, setPreviewPack] = useState<{
    source_url: string;
    manifest: IntegrationPackManifest;
  } | null>(null);

  // Custom JSON state
  const [customJson, setCustomJson] = useState(STARTER_CUSTOM_MANIFEST);
  const [customErr, setCustomErr] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);

  const loadPacks = async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const res = await trackrApi.listIntegrations(server, workspaceId);
      const next = res.packs ?? [];
      setPacks(next);
      syncIntegrationPacksToCatalog(next);
      onPacksChanged?.(next);
    } catch {
      // older server without /integrations
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPacks();
  }, [server.id, workspaceId]);

  const loadCommunity = async (customUrl?: string) => {
    if (!workspaceId) return;
    setCommLoading(true);
    try {
      const urlArg = (customUrl !== undefined ? customUrl : registryUrlInput).trim() || undefined;
      const res = await trackrApi.listCommunityIntegrations(server, workspaceId, urlArg);
      setCommData(res);
      if (!registryUrlInput && res.registry_url) {
        setRegistryUrlInput(res.registry_url);
      }
    } catch {
      setCommData({ ok: false, offline: true, registry_url: registryUrlInput.trim(), entries: [] });
    } finally {
      setCommLoading(false);
    }
  };

  useEffect(() => {
    if (tab === "community" && !commData && !commLoading) {
      void loadCommunity();
    }
  }, [tab]);

  const normQ = query.trim().toLowerCase();
  const matches = (p: { id: string; name: string; description?: string; author?: string; category?: string }) => {
    if (!normQ) return true;
    return `${p.id} ${p.name} ${p.description ?? ""} ${p.author ?? ""} ${p.category ?? ""}`
      .toLowerCase()
      .includes(normQ);
  };

  const officialPacks = useMemo(
    () => packs.filter((p) => p.tier === "official").filter(matches),
    [packs, normQ],
  );
  const installedPacks = useMemo(
    () => packs.filter((p) => (p.tier === "official" ? p.enabled : p.installed)).filter(matches),
    [packs, normQ],
  );
  const communityEntries = useMemo<CommunityRegistryEntry[]>(
    () => (commData?.entries ?? []).filter(matches),
    [commData, normQ],
  );

  const handleToggleOfficial = async (p: IntegrationPackInfo) => {
    if (!canManage) return;
    setBusyId(p.id);
    setStatusMsg("");
    try {
      const res = await trackrApi.toggleOfficialIntegration(server, workspaceId, p.id, !p.enabled);
      void Haptics.selectionAsync();
      setStatusMsg(`${res.name} ${res.enabled ? "enabled" : "disabled"}.`);
      await loadPacks();
    } catch (err) {
      Alert.alert("Update failed", err instanceof Error ? err.message : "Could not toggle integration.");
    } finally {
      setBusyId(null);
    }
  };

  const handlePreviewUrl = async (targetUrl?: string) => {
    if (!canManage) return;
    const url = (targetUrl ?? installUrl).trim();
    if (!url) {
      setStatusMsg("Paste an https:// manifest JSON URL first.");
      return;
    }
    setBusyId("__url__");
    setStatusMsg("");
    setPreviewPack(null);
    try {
      const res = await trackrApi.installIntegrationFromUrl(server, workspaceId, url, true);
      if (res.manifest) {
        setPreviewPack({ source_url: res.source_url || url, manifest: res.manifest });
      }
    } catch (err) {
      Alert.alert("Preview failed", err instanceof Error ? err.message : "Could not fetch manifest.");
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmInstallUrl = async () => {
    if (!previewPack || !canManage) return;
    setBusyId("__install__");
    setStatusMsg("");
    try {
      const saved = await trackrApi.installIntegrationFromUrl(server, workspaceId, previewPack.source_url, false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setPreviewPack(null);
      setInstallUrl("");
      setStatusMsg(`Installed community integration “${saved.name}”.`);
      await loadPacks();
      setTab("installed");
    } catch (err) {
      Alert.alert("Install failed", err instanceof Error ? err.message : "Could not install pack.");
    } finally {
      setBusyId(null);
    }
  };

  const handleUninstall = (p: IntegrationPackInfo) => {
    if (!canManage) return;
    Alert.alert("Uninstall integration", `Remove “${p.name}” from this workspace?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Uninstall",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setBusyId(p.id);
            try {
              await trackrApi.deleteIntegrationPack(server, workspaceId, p.id);
              setStatusMsg(`Uninstalled “${p.name}”.`);
              await loadPacks();
            } catch (err) {
              Alert.alert("Uninstall failed", err instanceof Error ? err.message : "Could not uninstall.");
            } finally {
              setBusyId(null);
            }
          })();
        },
      },
    ]);
  };

  const forkToCustom = (p: IntegrationPackInfo) => {
    const cloned = buildForkedPackManifest(p);
    setCustomJson(JSON.stringify(cloned, null, 2));
    setCustomErr("");
    setStatusMsg(
      p.manifest?.native_provider
        ? `Forked “${p.name}” with declarative starter endpoints — customize and Save.`
        : `Forked “${p.name}” to Custom JSON — edit and Save.`,
    );
    setTab("custom");
  };

  const handleExportPackJson = async (id: string, manifestObj: unknown) => {
    const jsonText = JSON.stringify(manifestObj, null, 2);
    const filename = `${(id || "integration").replace(/[^a-zA-Z0-9_.-]+/g, "_")}.trackr-integration.json`;
    let out: File | null = null;
    try {
      if (await Sharing.isAvailableAsync()) {
        out = await writeTempExportFile("pack", filename, jsonText);
        await Sharing.shareAsync(out.uri, {
          mimeType: "application/json",
          dialogTitle: `Export ${filename}`,
        });
        setStatusMsg(`Exported ${filename}.`);
      } else {
        await Clipboard.setStringAsync(jsonText);
        setStatusMsg(`Copied ${filename} JSON to clipboard.`);
      }
      void Haptics.selectionAsync();
    } catch (err) {
      await Clipboard.setStringAsync(jsonText);
      setStatusMsg(
        err instanceof Error
          ? `Copied JSON to clipboard (share unavailable: ${err.message}).`
          : "Copied integration JSON to clipboard.",
      );
    } finally {
      cleanupTempExportFile(out);
    }
  };

  const handleImportJsonFromClipboard = async () => {
    try {
      const raw = (await Clipboard.getStringAsync()).trim();
      if (!raw) {
        setCustomErr("Clipboard is empty — copy a .trackr-integration.json manifest first.");
        return;
      }
      const parsed = JSON.parse(raw) as IntegrationPackManifest;
      if (!parsed || typeof parsed !== "object") {
        setCustomErr("Clipboard JSON must be an integration manifest object.");
        return;
      }
      setCustomJson(JSON.stringify(parsed, null, 2));
      setCustomErr("");
      setStatusMsg(
        `Imported “${parsed.name || parsed.id || "pack"}” from clipboard — review allowed_hosts and tap Save.`,
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setCustomErr(
        `Clipboard does not contain valid JSON: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  };

  const handleSaveCustom = async () => {
    if (!canManage) return;
    setCustomErr("");
    setStatusMsg("");
    let parsed: IntegrationPackManifest;
    try {
      parsed = JSON.parse(customJson) as IntegrationPackManifest;
    } catch (e) {
      setCustomErr(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (!parsed?.id || !/^[a-z0-9_-]{1,64}$/.test(parsed.id)) {
      setCustomErr("Manifest 'id' must be lowercase letters, digits, _ or -.");
      return;
    }
    if (!parsed.name?.trim()) {
      setCustomErr("Manifest 'name' is required.");
      return;
    }
    if (!Array.isArray(parsed.allowed_hosts) || parsed.allowed_hosts.length === 0) {
      setCustomErr("Manifest must declare a non-empty 'allowed_hosts' array.");
      return;
    }
    setSavingCustom(true);
    try {
      const saved = await trackrApi.saveIntegrationPack(server, workspaceId, parsed.id, {
        tier: "custom",
        enabled: true,
        manifest: parsed,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStatusMsg(`Saved custom integration “${saved.name}”.`);
      await loadPacks();
      setTab("installed");
    } catch (err) {
      setCustomErr(err instanceof Error ? err.message : "Could not save custom pack.");
    } finally {
      setSavingCustom(false);
    }
  };

  return (
    <View style={styles.root}>
      {onBack && (
        <Pressable style={styles.backBtn} onPress={onBack} hitSlop={8}>
          <Text style={[styles.backTxt, { color: theme.textSoft }]}>← Back to Connections</Text>
        </Pressable>
      )}

      {/* Sub-tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
        {(
          [
            { id: "official", label: `Official (${packs.filter((p) => p.tier === "official").length})` },
            {
              id: "installed",
              label: `Installed (${packs.filter((p) => (p.tier === "official" ? p.enabled : p.installed)).length})`,
            },
            { id: "community", label: "Community" },
            { id: "custom", label: "Custom" },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <Pressable
              key={t.id}
              style={[
                styles.tabPill,
                {
                  borderColor: active ? theme.accentBorder : theme.border,
                  backgroundColor: active ? theme.accentBg : theme.bgInput,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setTab(t.id);
              }}
            >
              <Text style={[styles.tabTxt, { color: active ? theme.accent : theme.textSoft }]}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {tab !== "custom" && (
        <TextInput
          style={[
            styles.searchInput,
            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
          ]}
          value={query}
          onChangeText={setQuery}
          placeholder="Filter integrations…"
          placeholderTextColor={theme.textDim}
          keyboardAppearance={theme.mode}
        />
      )}

      {statusMsg ? (
        <View style={[styles.statusNote, { borderLeftColor: theme.accent, backgroundColor: theme.bgInput }]}>
          <Text style={[styles.hintTxt, { color: theme.textSoft }]}>{statusMsg}</Text>
        </View>
      ) : null}

      {loading ? (
        <ActivityIndicator size="small" color={theme.accent} style={{ marginVertical: 14 }} />
      ) : null}

      {/* OFFICIAL TAB */}
      {tab === "official" && (
        <View style={[styles.listBlock, { borderTopColor: theme.border }]}>
          {officialPacks.map((p) => {
            const counts = packCounts(p);
            return (
              <View key={p.id} style={[styles.packRow, { borderBottomColor: theme.border }]}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.titleRow}>
                    <Text style={[styles.packName, { color: theme.text }]}>{p.name}</Text>
                    <View style={[styles.tagPill, { backgroundColor: theme.pillBg }]}>
                      <Text style={[styles.tagTxt, { color: theme.textSoft }]}>official</Text>
                    </View>
                    {p.manifest?.allow_local_network ? (
                      <View style={[styles.tokPill, { backgroundColor: theme.accentBg }]}>
                        <Text style={[styles.tokTxt, { color: theme.accent }]}>LAN</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{p.description}</Text>
                  <View style={styles.metaRow}>
                    <Text style={[styles.metaTxt, { color: theme.textDim }]}>
                      {counts.inputs} in · {counts.outputs} out
                    </Text>
                    {(p.manifest?.allowed_hosts ?? []).slice(0, 2).map((h) => (
                      <View key={h} style={[styles.tagPill, { backgroundColor: theme.bgInput }]}>
                        <Text style={[styles.tokTxt, { color: theme.textSoft }]}>{h}</Text>
                      </View>
                    ))}
                  </View>
                </View>
                <View style={styles.rightCol}>
                  <Switch
                    value={p.enabled}
                    disabled={!canManage || busyId === p.id}
                    onValueChange={() => void handleToggleOfficial(p)}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  />
                  {canManage && (
                    <Pressable onPress={() => forkToCustom(p)} hitSlop={6}>
                      <Text style={[styles.linkTxt, { color: theme.accent }]}>Fork</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* INSTALLED TAB */}
      {tab === "installed" && (
        <View style={[styles.listBlock, { borderTopColor: theme.border }]}>
          {installedPacks.length === 0 ? (
            <Text style={[styles.hintTxt, { color: theme.textMuted, paddingVertical: 14 }]}>
              No integrations enabled yet. Switch to Official or Community to add apps.
            </Text>
          ) : (
            installedPacks.map((p) => {
              const counts = packCounts(p);
              return (
                <View key={p.id} style={[styles.packRow, { borderBottomColor: theme.border }]}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.titleRow}>
                      <Text style={[styles.packName, { color: theme.text }]}>{p.name}</Text>
                      <View style={[styles.tagPill, { backgroundColor: theme.pillBg }]}>
                        <Text style={[styles.tagTxt, { color: theme.textSoft }]}>{p.tier}</Text>
                      </View>
                    </View>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{p.description}</Text>
                    <Text style={[styles.metaTxt, { color: theme.textDim }]}>
                      {counts.inputs} inputs · {counts.outputs} outputs
                      {Array.isArray(p.manifest?.starter_recipes) && p.manifest.starter_recipes.length > 0
                        ? ` · ${p.manifest.starter_recipes.length} starter recipes`
                        : ""}
                      {" · "}v{p.version || "1.0.0"}
                    </Text>
                  </View>
                  {canManage && (
                    <View style={styles.rightCol}>
                      {p.tier === "custom" ? (
                        <Pressable
                          onPress={() => {
                            setCustomJson(JSON.stringify(p.manifest, null, 2));
                            setTab("custom");
                          }}
                        >
                          <Text style={[styles.linkTxt, { color: theme.accent }]}>Edit</Text>
                        </Pressable>
                      ) : null}
                      <Pressable onPress={() => void handleExportPackJson(p.id, p.manifest)}>
                        <Text style={[styles.linkTxt, { color: theme.textSoft }]}>Export</Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          p.tier === "official" ? void handleToggleOfficial(p) : handleUninstall(p)
                        }
                      >
                        <Text style={[styles.linkTxt, { color: theme.err }]}>
                          {p.tier === "official" ? "Disable" : "Uninstall"}
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      )}

      {/* COMMUNITY TAB */}
      {tab === "community" && (
        <View style={{ gap: 10 }}>
          <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.bgInput }]}>
            <Text style={[styles.boxTitle, { color: theme.text }]}>
              Install Community Pack by HTTPS URL
            </Text>
            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
              Declarative JSON only — tokens stay strictly locked to allowed_hosts.
            </Text>
            <TextInput
              style={[
                styles.searchInput,
                {
                  backgroundColor: theme.bgCard,
                  borderColor: theme.border,
                  color: theme.text,
                  fontFamily: MONO_FONT,
                  fontSize: 12,
                },
              ]}
              value={installUrl}
              onChangeText={setInstallUrl}
              placeholder="https://raw.githubusercontent.com/…/integration.json"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
            />
            <Pressable
              style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              disabled={!canManage || busyId !== null}
              onPress={() => void handlePreviewUrl()}
            >
              <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                {busyId === "__url__" ? "Checking manifest…" : "Review & Install"}
              </Text>
            </Pressable>
          </View>

          {previewPack && (
            <View style={[styles.box, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}>
              <Text style={[styles.packName, { color: theme.text }]}>
                {previewPack.manifest.name} ({previewPack.manifest.id})
              </Text>
              <Text style={[styles.hintTxt, { color: theme.textSoft }]}>
                {previewPack.manifest.description || "Community integration pack."}
              </Text>
              <View style={styles.metaRow}>
                <Text style={[styles.metaTxt, { color: theme.textMuted }]}>Allowed domains:</Text>
                {(previewPack.manifest.allowed_hosts ?? []).map((h) => (
                  <View key={h} style={[styles.tokPill, { backgroundColor: theme.bgCard }]}>
                    <Text style={[styles.tokTxt, { color: theme.accent }]}>{h}</Text>
                  </View>
                ))}
              </View>
              <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                {(previewPack.manifest.inputs ?? []).length} inputs ·{" "}
                {(previewPack.manifest.outputs ?? []).length} outputs
                {previewPack.manifest.allow_local_network ? " · requests LAN access" : ""}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                <Pressable
                  style={[styles.outlineBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                  onPress={() => setPreviewPack(null)}
                >
                  <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={[styles.primaryBtn, { backgroundColor: theme.accent, flex: 1 }]}
                  disabled={busyId === "__install__"}
                  onPress={() => void handleConfirmInstallUrl()}
                >
                  <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                    {busyId === "__install__" ? "Installing…" : "Confirm & Install"}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.bgInput }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={[styles.boxTitle, { color: theme.text }]}>
                Community Directory ({communityEntries.length})
              </Text>
              <Pressable onPress={() => void loadCommunity(registryUrlInput)} hitSlop={8}>
                <Text style={[styles.linkTxt, { color: theme.accent }]}>
                  {commLoading ? "Loading…" : "↻ Refresh"}
                </Text>
              </Pressable>
            </View>
            <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              <TextInput
                style={[
                  styles.searchInput,
                  {
                    flex: 1,
                    backgroundColor: theme.bgCard,
                    borderColor: theme.border,
                    color: theme.text,
                    fontFamily: MONO_FONT,
                    fontSize: 11.5,
                  },
                ]}
                value={registryUrlInput}
                onChangeText={setRegistryUrlInput}
                placeholder="Custom registry URL (https://…/registry.json)"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                onSubmitEditing={() => void loadCommunity(registryUrlInput)}
                keyboardAppearance={theme.mode}
              />
              <Pressable
                style={[styles.outlineBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                disabled={commLoading}
                onPress={() => void loadCommunity(registryUrlInput)}
              >
                <Text style={[styles.outlineBtnTxt, { color: theme.accent }]}>Load</Text>
              </Pressable>
            </View>
          </View>

          {communityEntries.length === 0 ? (
            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
              {commLoading
                ? "Fetching community registry…"
                : "Community index is currently offline or empty. Paste any manifest URL above or author a pack under Custom."}
            </Text>
          ) : (
            <View style={[styles.listBlock, { borderTopColor: theme.border }]}>
              {communityEntries.map((e) => (
                <View key={e.id} style={[styles.packRow, { borderBottomColor: theme.border }]}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={[styles.packName, { color: theme.text }]}>{e.name}</Text>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{e.description}</Text>
                  </View>
                  <Pressable
                    style={[styles.outlineBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                    onPress={() => void handlePreviewUrl(e.manifest_url)}
                  >
                    <Text style={[styles.outlineBtnTxt, { color: theme.accent }]}>Review</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      {/* CUSTOM TAB */}
      {tab === "custom" && (
        <View style={{ gap: 8 }}>
          <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
            Paste or edit a declarative integration JSON pack. No code execution — tokens remain locked to allowed_hosts.
          </Text>
          {customErr ? (
            <View style={[styles.statusNote, { borderLeftColor: theme.err, backgroundColor: theme.errBg }]}>
              <Text style={[styles.hintTxt, { color: theme.err }]}>{customErr}</Text>
            </View>
          ) : null}
          <TextInput
            style={[
              styles.codeEditor,
              { backgroundColor: theme.bgCode, borderColor: theme.border, color: theme.text },
            ]}
            multiline
            textAlignVertical="top"
            autoCapitalize="none"
            autoCorrect={false}
            value={customJson}
            onChangeText={setCustomJson}
            keyboardAppearance={theme.mode}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Pressable
              style={[styles.outlineBtn, { borderColor: theme.border }]}
              onPress={() => void handleImportJsonFromClipboard()}
            >
              <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>Import JSON</Text>
            </Pressable>
            <Pressable
              style={[styles.outlineBtn, { borderColor: theme.border }]}
              onPress={() => {
                try {
                  const parsed = JSON.parse(customJson) as { id?: string };
                  void handleExportPackJson(parsed?.id || "custom_pack", parsed);
                } catch (e) {
                  setCustomErr(`Cannot export invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
                }
              }}
            >
              <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>Export JSON</Text>
            </Pressable>
            <Pressable
              style={[styles.outlineBtn, { borderColor: theme.border }]}
              onPress={() => {
                setCustomJson(STARTER_CUSTOM_MANIFEST);
                setCustomErr("");
              }}
            >
              <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>Reset starter</Text>
            </Pressable>
            <Pressable
              style={[styles.primaryBtn, { backgroundColor: theme.accent, flex: 1 }]}
              disabled={!canManage || savingCustom}
              onPress={() => void handleSaveCustom()}
            >
              <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                {savingCustom ? "Saving…" : "Save custom pack"}
              </Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 10 },
  backBtn: { paddingVertical: 4 },
  backTxt: { fontSize: 13, fontWeight: "500" },
  tabRow: { gap: 6 },
  tabPill: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  tabTxt: { fontSize: 12.5, fontWeight: "600" },
  searchInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  statusNote: {
    borderLeftWidth: 2,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  listBlock: { borderTopWidth: StyleSheet.hairlineWidth },
  packRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  packName: { fontSize: 14, fontWeight: "600" },
  hintTxt: { fontSize: 12, lineHeight: 17 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5, marginTop: 2 },
  metaTxt: { fontSize: 11 },
  rightCol: { alignItems: "flex-end", gap: 6 },
  linkTxt: { fontSize: 12, fontWeight: "600" },
  tagPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 99 },
  tagTxt: { fontSize: 10.5 },
  tokPill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  tokTxt: { fontFamily: MONO_FONT, fontSize: 10.5 },
  box: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 9, padding: 10, gap: 7 },
  boxTitle: { fontSize: 13, fontWeight: "600" },
  primaryBtn: {
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnTxt: { fontSize: 13, fontWeight: "600" },
  outlineBtn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineBtnTxt: { fontSize: 12.5, fontWeight: "500" },
  codeEditor: {
    minHeight: 220,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 10,
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    lineHeight: 17,
  },
});
