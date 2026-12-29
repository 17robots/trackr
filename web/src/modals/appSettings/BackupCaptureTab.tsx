import { For, Show, createSignal, onSettled } from "solid-js";
import { formatFileSize, type BackupInfo, type VaultConnection } from "../../api";
import { IconScissors } from "../../Icons";
import { foreignBearerFor, isForeignUrl } from "../../servers";
import { OfflineStorageCard } from "../OfflineStorageCard";
import type { ShowItemFn } from "./types";

export interface BackupCaptureTabProps {
  vaults: VaultConnection[];
  activeUrl: string;
  connected: boolean;
  onClose: () => void;
  onConnectTo: (url: string, workspaceId?: number) => void;
  onExportBlueprint: () => void;
  onExportMarkdownVault?: () => void;
  onListBackups?: () => Promise<{ directory: string; backups: BackupInfo[] }>;
  onCreateBackup?: () => Promise<BackupInfo | null>;
  onDownloadBackup?: (filename: string) => Promise<void>;
  onOpenImport?: (source?: "obsidian" | "notion") => void;
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  showItem: ShowItemFn;
}

export function BackupCaptureTab(props: BackupCaptureTabProps) {
  const [backups, setBackups] = createSignal<BackupInfo[]>([]);
  const [backupDir, setBackupDir] = createSignal("");
  const [backingUp, setBackingUp] = createSignal(false);
  const [downloadingBackup, setDownloadingBackup] = createSignal<string | null>(null);
  const [restoringBackup, setRestoringBackup] = createSignal<string | null>(null);
  const [backupRestoreMsg, setBackupRestoreMsg] = createSignal("");
  const [clipCopied, setClipCopied] = createSignal<"" | "bookmarklet" | "cli" | "ios" | "mcp-json" | "mcp-cli">("");

  const mcpZeroConfigJson = () =>
    JSON.stringify(
      {
        mcpServers: {
          trackr: {
            command: "trackr",
            args: ["mcp"],
          },
        },
      },
      null,
      2,
    );
  const mcpInstallSnippet = "trackr mcp install";
  const isLocalMcpTarget = () => {
    const base = clipBaseUrl();
    return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(base);
  };

  const clipBaseUrl = () => {
    const raw = (props.activeUrl || "").trim().replace(/\/+$/, "");
    if (/^https?:\/\//i.test(raw)) return raw;
    if (typeof window !== "undefined") {
      return `${window.location.origin}${window.location.pathname.replace(/\/+$/, "")}`;
    }
    return "http://127.0.0.1:7331";
  };
  const clipBookmarkletHref = () => {
    const base = JSON.stringify(`${clipBaseUrl()}/#capture?`);
    return `javascript:(()=>{const u=new URLSearchParams({title:document.title,url:location.href,body:String(getSelection()||"").trim()});window.open(${base}+u.toString(),"_blank");})();`;
  };
  const clipCliSnippet = () => {
    const base = clipBaseUrl();
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(base);
    return isLocal
      ? `trackr capture "Quick note" --url "https://example.com"`
      : `trackr capture "Quick note" --server ${base} --token YOUR_API_KEY`;
  };
  const clipIosShortcutUrl = () =>
    `${clipBaseUrl()}/#capture?title=REPLACE_WITH_SHORTCUT_INPUT`;

  function copyClipText(kind: "bookmarklet" | "cli" | "ios" | "mcp-json" | "mcp-cli", text: string) {
    navigator.clipboard?.writeText(text).then(() => {
      setClipCopied(kind);
      window.setTimeout(() => setClipCopied((cur) => (cur === kind ? "" : cur)), 1800);
    }).catch(() => undefined);
  }

  async function refreshBackups() {
    if (!props.connected || !props.onListBackups) return;
    try {
      const res = await props.onListBackups();
      setBackupDir(res.directory || "");
      setBackups(res.backups ?? []);
    } catch {
      // older server without /api/v1/backups
    }
  }

  async function handleRestoreServerBackup(filename: string) {
    const cleanUrl = (props.activeUrl || "").trim().replace(/\/+$/, "");
    if (!cleanUrl || /^(local|relay):\/\//i.test(cleanUrl)) return;
    if (props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Restore database snapshot?",
        message: `Restore "${filename}" into this vault? Current unsaved changes since that snapshot will be replaced.`,
        confirmLabel: "Restore snapshot",
        danger: true,
      });
      if (!ok) return;
    }
    setRestoringBackup(filename);
    setBackupRestoreMsg("");
    try {
      const foreign = isForeignUrl(cleanUrl);
      const token = foreign ? foreignBearerFor(cleanUrl) : "";
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${cleanUrl}/api/v1/backups/${encodeURIComponent(filename)}/restore`, {
        method: "POST",
        headers,
        ...(foreign ? { credentials: "omit" as RequestCredentials } : {}),
      });
      if (res.ok) {
        setBackupRestoreMsg(`Restored "${filename}". Reloading vault…`);
        props.onConnectTo(props.activeUrl);
      } else if (res.status === 404 || res.status === 405 || res.status === 501) {
        setBackupRestoreMsg(
          `In-place restore is not enabled on this server version. Download "${filename}" and replace your vault .trackr file while the server is stopped.`,
        );
      } else {
        const text = await res.text().catch(() => "");
        setBackupRestoreMsg(text || `Restore failed (HTTP ${res.status}).`);
      }
    } catch (e) {
      setBackupRestoreMsg(e instanceof Error ? e.message : "Failed to restore backup snapshot.");
    } finally {
      setRestoringBackup((cur) => (cur === filename ? null : cur));
    }
  }

  onSettled(() => {
    void refreshBackups();
  });

  return (
    <>
      <Show when={props.showItem("data", "connect ai agents mcp claude cursor codex duet stdio json install doctor")}>
        <div class="field" style="margin-top: 10px" data-testid="mcp-setup-card">
          <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
            <span>Connect AI Agents (MCP)</span>
            <span class="muted" style="font-size: 11px; font-weight: 400">
              Claude · Cursor · Codex · Duet
            </span>
          </label>
          <div class="muted" style="font-size: 12px; line-height: 1.45; margin-bottom: 6px">
            {isLocalMcpTarget()
              ? "Zero-config local stdio MCP — Trackr automatically discovers your running desktop vault with no hardcoded port or token."
              : "Connect any MCP client with Trackr's stdio bridge. For remote servers with accounts, pass --url and an API key from Account → Security."}
          </div>
          <pre
            style="margin: 0 0 8px 0; padding: 8px 10px; border-radius: 6px; background: var(--subtle-bg); border: 1px solid var(--border); font-family: var(--font-mono); font-size: 11px; line-height: 1.45; overflow-x: auto"
          >
            {mcpZeroConfigJson()}
          </pre>
          <div class="row" style="gap: 6px; flex-wrap: wrap; align-items: center">
            <button
              type="button"
              class="btn compact primary"
              onClick={() => copyClipText("mcp-json", mcpZeroConfigJson())}
            >
              {clipCopied() === "mcp-json" ? "Copied MCP JSON" : "Copy MCP JSON"}
            </button>
            <button
              type="button"
              class="btn compact"
              onClick={() => copyClipText("mcp-cli", mcpInstallSnippet)}
            >
              {clipCopied() === "mcp-cli" ? "Copied CLI command" : "Copy `trackr mcp install`"}
            </button>
          </div>
          <div
            class="muted"
            style="font-size: 11px; font-family: var(--font-mono); margin-top: 6px; padding: 4px 7px; border-radius: 5px; background: var(--subtle-bg); overflow-x: auto; white-space: nowrap"
          >
            {mcpInstallSnippet}
          </div>
        </div>
      </Show>

      <Show when={props.connected && props.showItem("data", "web clipper bookmarklet cli capture ios shortcut")}>
        <div class="field" style="margin-top: 10px">
          <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
            <span>Web Clipper &amp; CLI Capture</span>
            <span class="muted" style="font-size: 11px; font-weight: 400">
              Drag button to bookmarks bar
            </span>
          </label>
          <div class="row" style="gap: 6px; flex-wrap: wrap; align-items: center">
            <a
              class="btn compact primary web-clipper-bookmarklet"
              href={clipBookmarkletHref()}
              onClick={(e) => {
                e.preventDefault();
                copyClipText("bookmarklet", clipBookmarkletHref());
              }}
              title="Drag to your browser bookmarks bar (or click to copy)"
            >
              <IconScissors size={13} /> Clip to Trackr
            </a>
            <button
              type="button"
              class="btn compact"
              onClick={() => copyClipText("bookmarklet", clipBookmarkletHref())}
            >
              {clipCopied() === "bookmarklet" ? "Copied bookmarklet" : "Copy bookmarklet"}
            </button>
            <button
              type="button"
              class="btn compact"
              onClick={() => copyClipText("cli", clipCliSnippet())}
            >
              {clipCopied() === "cli" ? "Copied CLI command" : "Copy CLI capture"}
            </button>
            <button
              type="button"
              class="btn compact"
              title="Copy URL template for an Apple iOS Shortcut (Open URLs action)"
              onClick={() => copyClipText("ios", clipIosShortcutUrl())}
            >
              {clipCopied() === "ios" ? "Copied iOS URL" : "Copy iOS Shortcut URL"}
            </button>
          </div>
          <div
            class="muted"
            style="font-size: 11px; font-family: var(--font-mono); margin-top: 5px; padding: 4px 7px; border-radius: 5px; background: var(--subtle-bg); overflow-x: auto; white-space: nowrap"
          >
            {clipCliSnippet()}
          </div>
        </div>
      </Show>

      <Show when={props.connected && (props.onCreateBackup || props.onExportMarkdownVault) && props.showItem("data", "backups snapshot export markdown zip portable")}>
        <div class="field" style="margin-top: 10px">
          <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
            <span>Backups &amp; Portable Export</span>
            <span class="muted" style="font-size: 11px; font-weight: 400">
              Auto-snapshots daily (keeps 7)
            </span>
          </label>
          <div class="row" style="gap: 6px; flex-wrap: wrap">
            <Show when={props.onCreateBackup}>
              <button
                type="button"
                class="btn compact"
                disabled={backingUp()}
                onClick={() => {
                  void (async () => {
                    setBackingUp(true);
                    try {
                      await props.onCreateBackup?.();
                      await refreshBackups();
                    } finally {
                      setBackingUp(false);
                    }
                  })();
                }}
              >
                {backingUp() ? "Snapshotting…" : "◎ Create DB Snapshot"}
              </button>
            </Show>
            <Show when={props.onExportMarkdownVault}>
              <button
                type="button"
                class="btn compact"
                onClick={() => props.onExportMarkdownVault?.()}
              >
                ⤓ Export Markdown Vault (.zip)
              </button>
            </Show>
          </div>
          <Show when={backups().length > 0}>
            <div
              class="muted"
              style="font-size: 11px; margin-top: 6px; display: flex; flex-direction: column; gap: 3px"
            >
              <Show when={backupDir()}>
                <div style="opacity: 0.72; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  Folder: {backupDir()}
                </div>
              </Show>
              <For each={backups().slice(0, 4)}>
                {(b) => (
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 6px; border-radius: 5px; background: var(--subtle-bg)">
                    <span style="font-family: var(--font-mono); font-size: 11px; overflow: hidden; text-overflow: ellipsis; flex: 1">
                      {b.filename}
                    </span>
                    <span style="flex-shrink: 0">{formatFileSize(b.size_bytes)}</span>
                    <Show when={props.onDownloadBackup}>
                      <button
                        type="button"
                        class="ghost-tool"
                        style="font-size: 11px; padding: 1px 6px; flex-shrink: 0"
                        disabled={downloadingBackup() === b.filename}
                        title={`Download ${b.filename}`}
                        onClick={() => {
                          setDownloadingBackup(b.filename);
                          void props.onDownloadBackup!(b.filename).finally(() =>
                            setDownloadingBackup((cur) => (cur === b.filename ? null : cur)),
                          );
                        }}
                      >
                        {downloadingBackup() === b.filename ? "…" : "⤓"}
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="ghost-tool"
                      style="font-size: 11px; padding: 1px 6px; flex-shrink: 0"
                      disabled={restoringBackup() === b.filename}
                      title={`Restore ${b.filename}`}
                      onClick={() => void handleRestoreServerBackup(b.filename)}
                    >
                      {restoringBackup() === b.filename ? "…" : "↺ Restore"}
                    </button>
                  </div>
                )}
              </For>
              <Show when={backupRestoreMsg()}>
                <div style="margin-top: 4px; color: var(--text-soft); line-height: 1.4">
                  {backupRestoreMsg()}
                </div>
              </Show>
            </div>
          </Show>
        </div>
      </Show>

      <Show when={props.showItem("data", "offline storage browser cache pending edits")}>
        <OfflineStorageCard
          activeUrl={props.activeUrl}
          vaults={props.vaults}
          onConnectTo={props.onConnectTo}
        />
      </Show>

      <Show when={props.showItem("data", "import obsidian notion export blueprint dcf")}>
        <div class="field" style="margin-top: 10px">
          <label><span>Import &amp; Blueprint</span></label>
          <div class="row" style="gap: 6px; flex-wrap: wrap">
            <Show when={props.onOpenImport}>
              <button
                type="button"
                class="btn compact"
                onClick={() => {
                  props.onClose();
                  props.onOpenImport?.("obsidian");
                }}
              >
                Import Obsidian / Notion…
              </button>
            </Show>
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                props.onClose();
                props.onExportBlueprint();
              }}
            >
              Export workspace.dcf
            </button>
          </div>
        </div>
      </Show>
    </>
  );
}
