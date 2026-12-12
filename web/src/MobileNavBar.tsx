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
  onOpenDaily: () => void;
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
                ? `Offline · ${props.pendingOfflineCount} capture${props.pendingOfflineCount === 1 ? "" : "s"} queued`
                : "Offline · showing cached notes"
              : `${props.pendingOfflineCount} offline capture${props.pendingOfflineCount === 1 ? "" : "s"} waiting`}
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
          <span class="mobile-nav-icon" aria-hidden="true">☰</span>
          <span class="mobile-nav-label">Pages</span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn"
          aria-label="Search"
          onClick={() => props.onOpenSearch()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">⌕</span>
          <span class="mobile-nav-label">Search</span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn mobile-nav-capture"
          aria-label="Quick Capture"
          onClick={() => props.onOpenCapture()}
        >
          <span class="mobile-nav-capture-pill" aria-hidden="true">+</span>
          <span class="mobile-nav-label">Capture</span>
        </button>

        <button
          type="button"
          class="mobile-nav-btn"
          aria-label="Daily Note"
          onClick={() => props.onOpenDaily()}
        >
          <span class="mobile-nav-icon" aria-hidden="true">☀</span>
          <span class="mobile-nav-label">Daily</span>
        </button>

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
