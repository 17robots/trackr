import { For, Show, createSignal, onSettled } from "solid-js";
import { TrackrClient, type VaultConnection, type Workspace } from "../api";
import { normalizeVaultUrl } from "../workspacePrefs";

export interface VaultSwitcherPopoverProps {
  vaults: VaultConnection[];
  activeUrl: string;
  connected: boolean;
  workspace: Workspace | null;
  serverWorkspaces: Workspace[];
  onClose: () => void;
  onConnectTo: (url: string, workspaceId?: number) => void;
  onOpenVaultSettings: () => void;
}

interface RemoteServerState {
  status: "loading" | "online" | "offline";
  workspaces: Workspace[];
}

export function VaultSwitcherPopover(props: VaultSwitcherPopoverProps) {
  const [remoteByUrl, setRemoteByUrl] = createSignal<Record<string, RemoteServerState>>({});

  // Fetch workspace lists for any non-active saved servers when the popover opens
  onSettled(() => {
    const activeNorm = normalizeVaultUrl(props.activeUrl);
    const others = props.vaults.filter((v) => normalizeVaultUrl(v.url) !== activeNorm);
    if (others.length === 0) return;

    const initial: Record<string, RemoteServerState> = {};
    for (const v of others) {
      initial[normalizeVaultUrl(v.url)] = { status: "loading", workspaces: [] };
    }
    setRemoteByUrl(initial);

    let cancelled = false;
    for (const v of others) {
      const norm = normalizeVaultUrl(v.url);
      void Promise.race([
        new TrackrClient(norm).meta(),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error("timeout")), 2500),
        ),
      ])
        .then((meta) => {
          if (cancelled) return;
          setRemoteByUrl((prev) => ({
            ...prev,
            [norm]: { status: "online", workspaces: meta.workspaces ?? [] },
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setRemoteByUrl((prev) => ({
            ...prev,
            [norm]: { status: "offline", workspaces: [] },
          }));
        });
    }
    return () => {
      cancelled = true;
    };
  });

  return (
    <div class="vault-popover">
      <div class="vault-switcher-scroll">
        <Show
          when={props.vaults.length > 0}
          fallback={
            <div class="muted" style="font-size: 12px; padding: 6px 4px">
              No servers saved yet.
            </div>
          }
        >
          <For each={props.vaults}>
            {(v) => {
              const norm = () => normalizeVaultUrl(v.url);
              const isActiveServer = () => normalizeVaultUrl(props.activeUrl) === norm();
              const remote = () => remoteByUrl()[norm()];
              const isOnline = () =>
                isActiveServer() ? props.connected : remote()?.status === "online";
              const workspaces = (): Workspace[] =>
                isActiveServer()
                  ? props.connected
                    ? props.serverWorkspaces
                    : []
                  : (remote()?.workspaces ?? []);

              return (
                <div class="vault-server-group">
                  <div class="vault-server-heading">
                    <span class={isOnline() ? "status-dot online" : "status-dot"} />
                    <span class="vault-server-heading-label" title={v.url}>
                      {v.label}
                    </span>
                    <span class="vault-server-heading-host">
                      {v.url.replace(/^https?:\/\//, "")}
                    </span>
                  </div>

                  <Show
                    when={workspaces().length > 0}
                    fallback={
                      <button
                        type="button"
                        class="tree-item"
                        onClick={() => {
                          props.onClose();
                          props.onConnectTo(v.url);
                        }}
                      >
                        <span class="tree-label muted">
                          {isActiveServer()
                            ? props.connected
                              ? "No vaults on server"
                              : "Reconnect to server…"
                            : remote()?.status === "loading"
                              ? "Loading vaults…"
                              : "Connect to server"}
                        </span>
                      </button>
                    }
                  >
                    <For each={workspaces()}>
                      {(w) => {
                        const isCur = () => isActiveServer() && props.workspace?.id === w.id;
                        return (
                          <button
                            type="button"
                            class={isCur() ? "tree-item active" : "tree-item"}
                            onClick={() => {
                              props.onClose();
                              if (!isCur()) {
                                props.onConnectTo(v.url, w.id);
                              }
                            }}
                          >
                            <span class="tree-label">{w.name}</span>
                            <Show when={isCur()}>
                              <span class="popover-check">✓</span>
                            </Show>
                          </button>
                        );
                      }}
                    </For>
                  </Show>
                </div>
              );
            }}
          </For>
        </Show>
      </div>

      <div class="vault-popover-footer">
        <button
          type="button"
          class="tree-item vault-settings-link"
          onClick={() => {
            props.onClose();
            props.onOpenVaultSettings();
          }}
        >
          <span class="muted">≡</span>
          <span class="tree-label">Vault Settings</span>
        </button>
      </div>
    </div>
  );
}
