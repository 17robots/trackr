import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import type { TrackrClient } from "./api";

export interface InboxNotification {
  id: number;
  workspace_id: number;
  recipient: string;
  actor: string;
  kind: string;
  node_id: number | null;
  title: string;
  body: string;
  read_at: string;
  unread: boolean;
  created_at: string;
}

function formatRelTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function NotificationsBell(props: {
  client: () => TrackrClient;
  workspaceId: number | null;
  connected: boolean;
  onOpenNodeId: (nodeId: number) => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [unreadCount, setUnreadCount] = createSignal(0);
  const [items, setItems] = createSignal<InboxNotification[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [pos, setPos] = createSignal<{ top: number; right: number }>({ top: 44, right: 12 });
  let btnRef: HTMLButtonElement | undefined;
  let popRef: HTMLDivElement | undefined;

  async function refresh() {
    const wsId = props.workspaceId;
    if (!wsId || !props.connected) {
      setUnreadCount(0);
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const res = await props.client().listNotifications(wsId, { limit: 40 });
      setUnreadCount(res.unread_count ?? 0);
      setItems(res.notifications ?? []);
    } catch {
      // Quietly ignore on local/offline/older servers without notifications endpoint.
    } finally {
      setLoading(false);
    }
  }

  createEffect(
    () => [props.workspaceId, props.connected] as const,
    ([wsId, conn]) => {
      if (wsId && conn) void refresh();
    },
  );

  onSettled(() => {
    const onNotify = () => void refresh();
    const onDocClick = (e: MouseEvent) => {
      if (!open()) return;
      const t = e.target as Node | null;
      if (btnRef?.contains(t) || popRef?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (open() && e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("trackr:notify", onNotify);
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("trackr:notify", onNotify);
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey, true);
    };
  });

  function toggleOpen() {
    if (open()) {
      setOpen(false);
      return;
    }
    if (btnRef) {
      const r = btnRef.getBoundingClientRect();
      setPos({
        top: Math.min(window.innerHeight - 120, Math.round(r.bottom + 6)),
        right: Math.max(8, Math.round(window.innerWidth - r.right)),
      });
    }
    setOpen(true);
    void refresh();
  }

  async function handleSelect(item: InboxNotification) {
    setOpen(false);
    const wsId = props.workspaceId;
    if (item.unread && wsId) {
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, unread: false } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      void props.client().markNotificationRead(wsId, item.id).catch(() => {});
    }
    if (item.node_id) {
      props.onOpenNodeId(item.node_id);
    }
  }

  async function handleMarkAllRead() {
    const wsId = props.workspaceId;
    if (!wsId) return;
    setItems((prev) => prev.map((x) => ({ ...x, unread: false })));
    setUnreadCount(0);
    await props.client().markAllNotificationsRead(wsId).catch(() => {});
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        class={open() ? "tabbar-icon-btn notif-bell-btn active" : "tabbar-icon-btn notif-bell-btn"}
        title={unreadCount() > 0 ? `Inbox (${unreadCount()} unread)` : "Inbox & @mentions"}
        aria-label="Notifications inbox"
        aria-expanded={open() ? "true" : "false"}
        onClick={toggleOpen}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.85"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        <Show when={unreadCount() > 0}>
          <span class="notif-bell-badge">{unreadCount() > 9 ? "9+" : unreadCount()}</span>
        </Show>
      </button>

      <Show when={open()}>
        <Portal>
          <div
            ref={popRef}
            class="base-popover notif-inbox-popover"
            role="dialog"
            aria-label="Notifications inbox"
            style={{ top: `${pos().top}px`, right: `${pos().right}px` }}
          >
            <div class="notif-inbox-head">
              <strong>Inbox</strong>
              <Show when={unreadCount() > 0}>
                <button type="button" class="btn compact" onClick={() => void handleMarkAllRead()}>
                  Mark all read
                </button>
              </Show>
            </div>
            <div class="notif-inbox-list">
              <Show
                when={items().length > 0}
                fallback={
                  <div class="notif-inbox-empty">
                    {loading() ? "Loading…" : "No notifications yet. Mention someone with @username to notify them."}
                  </div>
                }
              >
                <For each={items()}>
                  {(item) => (
                    <button
                      type="button"
                      class={item.unread ? "notif-inbox-row unread" : "notif-inbox-row"}
                      onClick={() => void handleSelect(item)}
                    >
                      <span class="notif-inbox-dot" aria-hidden="true" />
                      <span class="notif-inbox-main">
                        <span class="notif-inbox-title">{item.title}</span>
                        <Show when={item.body}>
                          <span class="notif-inbox-body">{item.body}</span>
                        </Show>
                        <span class="notif-inbox-time">{formatRelTime(item.created_at)}</span>
                      </span>
                    </button>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </Portal>
      </Show>
    </>
  );
}
