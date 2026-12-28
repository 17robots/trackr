import { Show } from "solid-js";

export interface MobileNavBarProps {
  drawerOpen: boolean;
  connected: boolean;
  isOnline: boolean;
  pendingOfflineCount: number;
  vaultName: string;
  onToggleDrawer: () => void;
  onOpenSearch: () => void;
  onOpenCapture: () => void;
  onOpenVault: () => void;
  onFlushOffline?: () => void;
}

export function MobileNavBar(props: MobileNavBarProps) {
  return (
    <div class="mobile-nav-wrap">
      <Show when={!props.isOnline || props.pendingOfflineCount > 0}>
        <div class="mobile-offline-strip">
          <span>
            {!props.isOnline
              ? props.pendingOfflineCount > 0
                ? `Offline · ${props.pendingOfflineCount} change${props.pendingOfflineCount === 1 ? "" : "s"} queued`
                : "Offline · showing cached notes"
              : `${props.pendingOfflineCount} offline change${props.pendingOfflineCount === 1 ? "" : "s"} waiting`}
          </span>
          <Show when={props.isOnline && props.pendingOfflineCount > 0 && props.onFlushOffline}>
            <button type="button" class="btn compact" onClick={() => props.onFlushOffline?.()}>
              Sync now
            </button>
          </Show>
        </div>
      </Show>

      <nav class="mobile-bottom-bar" aria-label="Mobile navigation">
        <button
          type="button"
          class={props.drawerOpen ? "mobile-nav-btn active" : "mobile-nav-btn"}
          aria-label="Pages"
          title="Pages"
          onClick={() => props.onToggleDrawer()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round">
              <line x1="4" y1="6.5" x2="20" y2="6.5" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="17.5" x2="15" y2="17.5" />
            </svg>
          </span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn"
          aria-label="Search"
          title="Search"
          onClick={() => props.onOpenSearch()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round">
              <circle cx="11" cy="11" r="6.5" />
              <line x1="16" y1="16" x2="20.5" y2="20.5" />
            </svg>
          </span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn mobile-nav-capture"
          aria-label="New page or item"
          title="New page or item"
          onClick={() => props.onOpenCapture()}
        >
          <span class="mobile-nav-capture-pill" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn"
          aria-label="Vaults & Settings"
          title={props.vaultName ? `${props.vaultName} — Vaults & Settings` : "Vaults & Settings"}
          onClick={() => props.onOpenVault()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span class={props.connected && props.isOnline ? "mobile-nav-status-dot online" : "mobile-nav-status-dot"} />
          </span>
        </button>
      </nav>
    </div>
  );
}
