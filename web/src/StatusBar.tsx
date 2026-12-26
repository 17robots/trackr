import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js";
import { computeBacklinks, type ModelForm, type TrackrNode } from "./api";
import { isCanvasPageNode } from "./canvasDiagram";
import { CURSOR_POS_EVENT, type CursorPosDetail } from "./editor/editorCommands";
import { isCollectionPage } from "./pageView";
import type { RightSidebarTab } from "./RightSidebar";
import { computeMarkdownStats } from "./vaultGraph";

export interface StatusBarProps {
  currentNode: TrackrNode | null;
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  rightSidebarOpen: boolean;
  rightSidebarTab: RightSidebarTab;
  onToggleBacklinks: () => void;
  readableLineLength: boolean;
  onToggleReadableLineLength: () => void;
  vimMode?: boolean;
}

export function StatusBar(props: StatusBarProps) {
  const [cursor, setCursor] = createSignal<{
    line: number;
    col: number;
    nodeId: number | null;
    vimMode: string | null;
  }>({ line: 1, col: 1, nodeId: null, vimMode: null });

  if (typeof window !== "undefined") {
    const onCursorPos = (ev: Event) => {
      const detail = (ev as CustomEvent<CursorPosDetail>).detail;
      if (!detail || typeof detail.line !== "number" || typeof detail.col !== "number") return;
      const cur = cursor();
      const nextNodeId = detail.nodeId ?? null;
      const nextVim = detail.vimMode ?? null;
      if (
        cur.line === detail.line &&
        cur.col === detail.col &&
        cur.nodeId === nextNodeId &&
        cur.vimMode === nextVim
      ) {
        return;
      }
      setCursor({
        line: detail.line,
        col: detail.col,
        nodeId: nextNodeId,
        vimMode: nextVim,
      });
    };
    window.addEventListener(CURSOR_POS_EVENT, onCursorPos);
    onCleanup(() => window.removeEventListener(CURSOR_POS_EVENT, onCursorPos));
  }

  createEffect(
    () => props.currentNode?.id ?? null,
    (nodeId) => {
      const cur = cursor();
      if (cur.nodeId !== nodeId) {
        setCursor({ line: 1, col: 1, nodeId, vimMode: null });
      }
    },
  );

  const isTextPage = createMemo(() => {
    const n = props.currentNode;
    return Boolean(n && !isCanvasPageNode(n) && !isCollectionPage(n));
  });

  const stats = createMemo(() => {
    const n = props.currentNode;
    if (!n || !isTextPage()) return null;
    return computeMarkdownStats(n.body_md || "");
  });

  const backlinkCount = createMemo(() => {
    const n = props.currentNode;
    if (!n) return 0;
    return computeBacklinks(n, props.allNodes, props.formsByModel).length;
  });

  const backlinksActive = () =>
    props.rightSidebarOpen && props.rightSidebarTab === "backlinks";

  return (
    <footer class="workspace-status-bar" aria-label="Workspace status bar">
      <div class="status-bar-left">
        <Show when={props.vimMode && isTextPage() && cursor().vimMode}>
          {(vm) => (
            <span class={`status-bar-vim mode-${vm().toLowerCase()}`} title="Vim mode">
              {vm()}
            </span>
          )}
        </Show>
        <Show when={isTextPage()}>
          <span class="status-bar-item status-bar-mono" title="Cursor position">
            Ln {cursor().line}, Col {cursor().col}
          </span>
        </Show>
      </div>

      <div class="status-bar-right">
        <Show when={props.currentNode}>
          <button
            type="button"
            class={backlinksActive() ? "status-bar-btn active" : "status-bar-btn"}
            title={
              backlinksActive()
                ? "Hide Backlinks inspector"
                : "Show Backlinks inspector"
            }
            onClick={() => props.onToggleBacklinks()}
          >
            {backlinkCount()} {backlinkCount() === 1 ? "backlink" : "backlinks"}
          </button>
        </Show>

        <Show when={stats()}>
          {(st) => (
            <>
              <span class="status-bar-sep" aria-hidden="true">·</span>
              <span
                class="status-bar-item status-bar-mono"
                title={`${st().words.toLocaleString()} words, ${st().chars.toLocaleString()} characters`}
              >
                {st().words.toLocaleString()} {st().words === 1 ? "word" : "words"} ·{" "}
                {st().chars.toLocaleString()} {st().chars === 1 ? "char" : "chars"}
              </span>
              <Show when={st().readingMinutes > 0}>
                <span class="status-bar-sep" aria-hidden="true">·</span>
                <span class="status-bar-item" title="Estimated reading time (~200 wpm)">
                  ~{st().readingMinutes} min read
                </span>
              </Show>
            </>
          )}
        </Show>

        <span class="status-bar-sep" aria-hidden="true">·</span>
        <button
          type="button"
          class={props.readableLineLength ? "status-bar-btn active" : "status-bar-btn"}
          title={
            props.readableLineLength
              ? "Readable line length ON (~740px) — click for full width"
              : "Full width ON — click for readable line length (~740px)"
          }
          aria-pressed={props.readableLineLength ? "true" : "false"}
          onClick={() => props.onToggleReadableLineLength()}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <line x1="2.5" y1="3" x2="2.5" y2="13" />
            <line x1="13.5" y1="3" x2="13.5" y2="13" />
            <line x1="5" y1="5.5" x2="11" y2="5.5" />
            <line x1="5" y1="8" x2="11" y2="8" />
            <line x1="5" y1="10.5" x2="9.5" y2="10.5" />
          </svg>
          <span>{props.readableLineLength ? "Readable width" : "Full width"}</span>
        </button>
      </div>
    </footer>
  );
}
