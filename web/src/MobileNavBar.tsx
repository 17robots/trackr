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
  onOpenDaily?: () => void;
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
          onClick={() => props.onToggleDrawer()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
              <line x1="4" y1="6.5" x2="20" y2="6.5" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="17.5" x2="15" y2="17.5" />
            </svg>
          </span>
          <span class="mobile-nav-label">Pages</span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn"
          aria-label="Search"
          onClick={() => props.onOpenSearch()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
              <circle cx="11" cy="11" r="6.5" />
              <line x1="16" y1="16" x2="20.5" y2="20.5" />
            </svg>
          </span>
          <span class="mobile-nav-label">Search</span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn mobile-nav-capture"
          aria-label="Quick Capture"
          onClick={() => props.onOpenCapture()}
        >
          <span class="mobile-nav-capture-pill" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </span>
          <span class="mobile-nav-label">Capture</span>
        </button>

        <Show when={props.onOpenDaily}>
          <button
            type="button"
            class="mobile-nav-btn"
            aria-label="Daily Note"
            onClick={() => props.onOpenDaily?.()}
          >
            <span class="mobile-nav-icon" aria-hidden="true">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
                <line x1="8" y1="3" x2="8" y2="6.5" />
                <line x1="16" y1="3" x2="16" y2="6.5" />
                <line x1="3.5" y1="10" x2="20.5" y2="10" />
                <circle cx="12" cy="15" r="1.4" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span class="mobile-nav-label">Daily</span>
          </button>
        </Show>

        <button
          type="button"
          class="mobile-nav-btn"
          aria-label="Vaults & Settings"
          onClick={() => props.onOpenVault()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">
            <span class={props.connected && props.isOnline ? "status-dot online" : "status-dot"} />
          </span>
          <span class="mobile-nav-label">{props.vaultName || "Vault"}</span>
        </button>
      </nav>
    </div>
  );
}
