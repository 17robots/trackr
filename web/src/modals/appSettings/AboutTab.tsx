import { Show, createSignal } from "solid-js";
import {
  checkLatestGithubRelease,
  currentClientVersion,
  reloadFreshApp,
  type GithubReleaseCheck,
} from "../../app/versionWatcher";
import type { ShowItemFn } from "./types";

export interface AboutTabProps {
  onClose: () => void;
  onOpenShortcuts: () => void;
  showItem: ShowItemFn;
}

export function AboutTab(props: AboutTabProps) {
  const [checkingRelease, setCheckingRelease] = createSignal(false);
  const [releaseInfo, setReleaseInfo] = createSignal<GithubReleaseCheck | "error" | null>(null);
  const [miseCopied, setMiseCopied] = createSignal(false);

  function copyMiseCmd(text: string) {
    navigator.clipboard?.writeText(text).then(() => {
      setMiseCopied(true);
      window.setTimeout(() => setMiseCopied(false), 1800);
    }).catch(() => undefined);
  }

  return (
    <Show when={props.showItem("about", "about version update release reload shortcuts guide help")}>
      <div
        class="field"
        style="margin-top: 4px; display: flex; flex-direction: column; gap: 6px"
      >
        <div class="row" style="justify-content: space-between; align-items: center; gap: 8px">
          <span class="muted" style="font-size: 12px">
            Trackr {currentClientVersion() ? `v${currentClientVersion()}` : ""}
          </span>
          <div class="row" style="gap: 6px">
            <button
              type="button"
              class="btn compact"
              disabled={checkingRelease()}
              onClick={() => {
                setCheckingRelease(true);
                void checkLatestGithubRelease()
                  .then((res) => setReleaseInfo(res ?? "error"))
                  .finally(() => setCheckingRelease(false));
              }}
            >
              {checkingRelease() ? "Checking…" : "Check for updates"}
            </button>
            <button
              type="button"
              class="btn compact"
              title="Clear cached assets and reload the latest version from the server"
              onClick={() => void reloadFreshApp()}
            >
              ↻ Reload latest
            </button>
          </div>
        </div>
        <Show when={releaseInfo()}>
          {(info) => {
            const r = info();
            if (r === "error") {
              return (
                <div class="muted" style="font-size: 11.5px">
                  Could not reach GitHub Releases right now.
                </div>
              );
            }
            if (!r.newer) {
              return (
                <div class="muted" style="font-size: 11.5px">
                  ✓ You are up to date (latest release: v{r.version}).
                </div>
              );
            }
            const miseCmd = `mise use -g github:17robots/trackr@${r.version}`;
            return (
              <div style="font-size: 12px; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--accent); background: var(--subtle-bg); display: flex; flex-direction: column; gap: 4px">
                <div class="row" style="justify-content: space-between; gap: 6px">
                  <strong>New release available: v{r.version}</strong>
                  <a href={r.url} target="_blank" rel="noreferrer" style="color: var(--accent)">
                    Release notes ↗
                  </a>
                </div>
                <div class="row" style="gap: 6px; align-items: center">
                  <code style="font-size: 11px; flex: 1; overflow-x: auto">{miseCmd}</code>
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => copyMiseCmd(miseCmd)}
                  >
                    {miseCopied() ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            );
          }}
        </Show>
      </div>
      <div class="field" style="margin-top: 8px">
        <label><span>Help &amp; Keyboard Shortcuts</span></label>
        <div class="row" style="gap: 6px; flex-wrap: wrap">
          <button
            type="button"
            class="btn compact"
            onClick={() => {
              props.onClose();
              props.onOpenShortcuts();
            }}
          >
            Shortcuts &amp; Views Guide (?)
          </button>
        </div>
      </div>
    </Show>
  );
}
