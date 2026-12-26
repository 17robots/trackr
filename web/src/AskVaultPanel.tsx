import { createEffect, createMemo, createSignal, For, onCleanup, Show, Switch, Match, type Element as SolidElement } from "solid-js";
import type {
  AiAskVaultInput,
  AiCitation,
  AiProviderConnection,
  AiProvidersResponse,
  AiResponse,
  TrackrNode,
} from "./api";
import {
  buildAskVaultHistory,
  parseAskVaultInline,
  parseAskVaultMarkdown,
  resolveSelectedAiConnection,
  type AskInlineToken,
  type AskMarkdownBlock,
} from "./askVaultHelpers";

export {
  buildAskVaultHistory,
  parseAskVaultInline,
  parseAskVaultMarkdown,
  resolveSelectedAiConnection,
  type AskInlineToken,
  type AskMarkdownBlock,
};

export interface ChatTurn {
  id: number;
  role: "user" | "assistant";
  content: string;
  citations?: AiCitation[];
  model?: string;
  connection?: string;
  error?: string;
}

export interface AskVaultPanelProps {
  currentNode: TrackrNode | null;
  allNodes: TrackrNode[];
  onLoadProviders: () => Promise<AiProvidersResponse>;
  onAskVault: (input: AiAskVaultInput & { signal?: AbortSignal }) => Promise<AiResponse>;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
  onInsertIntoNote?: (markdown: string) => void;
  onCreateNoteFromAnswer?: (title: string, markdown: string) => Promise<void> | void;
  onOpenAiSettings?: () => void;
}

function isAbortErr(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError") return true;
  return err instanceof Error && err.name === "AbortError";
}

export function AskVaultPanel(props: AskVaultPanelProps) {
  const [providers, setProviders] = createSignal<AiProviderConnection[]>([]);
  const [selectedConn, setSelectedConn] = createSignal("");
  const [modelOverride, setModelOverride] = createSignal("");
  const [includeCurrentPage, setIncludeCurrentPage] = createSignal(true);
  const [question, setQuestion] = createSignal("");
  const [turns, setTurns] = createSignal<ChatTurn[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [loadingProviders, setLoadingProviders] = createSignal(false);
  const [copiedId, setCopiedId] = createSignal<number | null>(null);
  let nextTurnId = 1;
  let abortCtrl: AbortController | null = null;

  onCleanup(() => {
    abortCtrl?.abort();
    abortCtrl = null;
  });

  const loadProviders = async () => {
    setLoadingProviders(true);
    try {
      const res = await props.onLoadProviders();
      const conns = res.connections ?? [];
      setProviders(conns);
      const next = resolveSelectedAiConnection(selectedConn(), res);
      if (next !== selectedConn()) {
        setSelectedConn(next);
        setModelOverride("");
      }
    } catch {
      setProviders([]);
      setSelectedConn("");
    } finally {
      setLoadingProviders(false);
    }
  };

  createEffect(
    () => props.currentNode?.workspace_id,
    () => {
      void loadProviders();
    },
  );

  const activeConn = createMemo(() => providers().find((c) => c.name === selectedConn()) ?? providers()[0] ?? null);

  const nodeByTitleLower = createMemo(() => {
    const map = new Map<string, TrackrNode>();
    for (const n of props.allNodes) {
      map.set(n.title.trim().toLowerCase(), n);
    }
    return map;
  });

  const openCitation = (target: string, id?: number, newTab = false) => {
    if (id && id > 0) {
      const found = props.allNodes.find((n) => n.id === id);
      if (found) {
        props.onOpenNode(found);
        return;
      }
    }
    const byTitle = nodeByTitleLower().get(target.trim().toLowerCase());
    if (byTitle && !newTab) {
      props.onOpenNode(byTitle);
      return;
    }
    props.onOpenWikilink(target, newTab);
  };

  const cancelAsk = () => {
    if (!abortCtrl) return;
    abortCtrl.abort();
    abortCtrl = null;
    setBusy(false);
  };

  const ask = async (rawPrompt?: string) => {
    const q = (rawPrompt ?? question()).trim();
    if (!q || busy()) return;
    if (!rawPrompt) setQuestion("");
    const priorHistory = buildAskVaultHistory(turns(), 8);

    const userTurn: ChatTurn = { id: nextTurnId++, role: "user", content: q };
    setTurns((prev) => [...prev, userTurn]);
    abortCtrl?.abort();
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    setBusy(true);
    try {
      const res = await props.onAskVault({
        connection: selectedConn() || undefined,
        model: modelOverride().trim() || undefined,
        question: q,
        active_node_id: includeCurrentPage() && props.currentNode ? props.currentNode.id : undefined,
        history: priorHistory,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      if (!res.ok) {
        setTurns((prev) => [
          ...prev,
          { id: nextTurnId++, role: "assistant", content: "", error: res.error || "AI request failed" },
        ]);
      } else {
        setTurns((prev) => [
          ...prev,
          {
            id: nextTurnId++,
            role: "assistant",
            content: res.answer || res.text || "",
            citations: res.citations ?? [],
            model: res.model,
            connection: res.connection,
          },
        ]);
      }
    } catch (err) {
      if (isAbortErr(err, ctrl.signal)) {
        setTurns((prev) => [...prev, { id: nextTurnId++, role: "assistant", content: "", error: "Cancelled" }]);
      } else {
        const msg = err instanceof Error ? err.message : "Could not reach AI provider";
        setTurns((prev) => [...prev, { id: nextTurnId++, role: "assistant", content: "", error: msg }]);
      }
    } finally {
      if (abortCtrl === ctrl) {
        abortCtrl = null;
        setBusy(false);
      }
    }
  };

  const renderInlineTokens = (tokens: AskInlineToken[]): SolidElement => (
    <For each={tokens}>
      {(tok) => (
        <Switch>
          <Match when={tok.kind === "text"}>
            <span>{(tok as Extract<AskInlineToken, { kind: "text" }>).value}</span>
          </Match>
          <Match when={tok.kind === "code"}>
            <code
              style={{
                padding: "1px 4px",
                "border-radius": "4px",
                background: "var(--surface-2, var(--bg-soft))",
                border: "1px solid var(--border)",
                "font-size": "11.5px",
                "font-family": "var(--font-mono, ui-monospace, SFMono-Regular, monospace)",
              }}
            >
              {(tok as Extract<AskInlineToken, { kind: "code" }>).value}
            </code>
          </Match>
          <Match when={tok.kind === "wikilink"}>
            {(() => {
              const wl = tok as Extract<AskInlineToken, { kind: "wikilink" }>;
              return (
                <button
                  type="button"
                  class="ask-vault-cite-link"
                  style={{
                    display: "inline",
                    padding: "1px 5px",
                    margin: "0 1px",
                    border: "1px solid var(--border)",
                    "border-radius": "4px",
                    background: "var(--accent-soft, rgba(99,102,241,0.12))",
                    color: "var(--accent)",
                    "font-size": "11.5px",
                    cursor: "pointer",
                  }}
                  onClick={(e) => openCitation(wl.target || wl.label, undefined, e.metaKey || e.ctrlKey)}
                  title={`Open [[${wl.target || wl.label}]]`}
                >
                  [[{wl.label}]]
                </button>
              );
            })()}
          </Match>
          <Match when={tok.kind === "link"}>
            {(() => {
              const lk = tok as Extract<AskInlineToken, { kind: "link" }>;
              return (
                <a
                  href={lk.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "var(--accent)", "text-decoration": "underline" }}
                >
                  {lk.label}
                </a>
              );
            })()}
          </Match>
          <Match when={tok.kind === "bold"}>
            <strong>{renderInlineTokens((tok as Extract<AskInlineToken, { kind: "bold" }>).children)}</strong>
          </Match>
          <Match when={tok.kind === "italic"}>
            <em>{renderInlineTokens((tok as Extract<AskInlineToken, { kind: "italic" }>).children)}</em>
          </Match>
          <Match when={tok.kind === "boldItalic"}>
            <strong>
              <em>{renderInlineTokens((tok as Extract<AskInlineToken, { kind: "boldItalic" }>).children)}</em>
            </strong>
          </Match>
          <Match when={tok.kind === "strike"}>
            <del>{renderInlineTokens((tok as Extract<AskInlineToken, { kind: "strike" }>).children)}</del>
          </Match>
        </Switch>
      )}
    </For>
  );

  const renderInlineWithBreaks = (text: string): SolidElement => {
    const lines = text.split("\n");
    return (
      <For each={lines}>
        {(line, idx) => (
          <>
            <Show when={idx() > 0}>
              <br />
            </Show>
            {renderInlineTokens(parseAskVaultInline(line))}
          </>
        )}
      </For>
    );
  };

  const renderMarkdownContent = (md: string): SolidElement => {
    const blocks = parseAskVaultMarkdown(md);
    const headingSizes: Record<number, string> = {
      1: "15px",
      2: "14px",
      3: "13px",
      4: "12.5px",
      5: "12px",
      6: "11.5px",
    };
    return (
      <div
        class="ask-vault-md"
        style={{ display: "flex", "flex-direction": "column", gap: "6px", "word-break": "break-word" }}
      >
        <For each={blocks}>
          {(blk) => (
            <Switch>
              <Match when={blk.kind === "heading"}>
                {(() => {
                  const h = blk as Extract<AskMarkdownBlock, { kind: "heading" }>;
                  return (
                    <div
                      role="heading"
                      aria-level={h.level}
                      style={{
                        "font-size": headingSizes[h.level] ?? "13px",
                        "font-weight": 650,
                        "line-height": 1.35,
                        "margin-top": "2px",
                      }}
                    >
                      {renderInlineTokens(parseAskVaultInline(h.text))}
                    </div>
                  );
                })()}
              </Match>
              <Match when={blk.kind === "code"}>
                {(() => {
                  const cb = blk as Extract<AskMarkdownBlock, { kind: "code" }>;
                  return (
                    <div
                      style={{
                        "border-radius": "6px",
                        border: "1px solid var(--border)",
                        background: "var(--surface-2, var(--bg-soft))",
                        overflow: "hidden",
                      }}
                    >
                      <Show when={cb.lang}>
                        <div
                          class="muted"
                          style={{
                            "font-size": "10px",
                            padding: "2px 8px",
                            "border-bottom": "1px solid var(--border)",
                            "font-family": "var(--font-mono, ui-monospace, SFMono-Regular, monospace)",
                          }}
                        >
                          {cb.lang}
                        </div>
                      </Show>
                      <pre
                        style={{
                          margin: 0,
                          padding: "8px",
                          "overflow-x": "auto",
                          "font-size": "11.5px",
                          "line-height": 1.45,
                          "font-family": "var(--font-mono, ui-monospace, SFMono-Regular, monospace)",
                        }}
                      >
                        <code>{cb.code}</code>
                      </pre>
                    </div>
                  );
                })()}
              </Match>
              <Match when={blk.kind === "blockquote"}>
                {(() => {
                  const bq = blk as Extract<AskMarkdownBlock, { kind: "blockquote" }>;
                  return (
                    <blockquote
                      style={{
                        margin: 0,
                        padding: "4px 8px",
                        "border-left": "3px solid var(--accent)",
                        background: "var(--surface-2, var(--bg-soft))",
                        "border-radius": "0 4px 4px 0",
                        color: "var(--text-muted)",
                      }}
                    >
                      {renderInlineWithBreaks(bq.text)}
                    </blockquote>
                  );
                })()}
              </Match>
              <Match when={blk.kind === "ul"}>
                {(() => {
                  const ul = blk as Extract<AskMarkdownBlock, { kind: "ul" }>;
                  return (
                    <ul style={{ margin: 0, "padding-left": "18px", display: "flex", "flex-direction": "column", gap: "3px" }}>
                      <For each={ul.items}>
                        {(item) => (
                          <li style={{ "list-style-type": item.checked !== undefined ? "none" : "disc" }}>
                            <Show when={item.checked !== undefined}>
                              <span style={{ "margin-right": "5px" }}>{item.checked ? "☑" : "☐"}</span>
                            </Show>
                            {renderInlineTokens(parseAskVaultInline(item.text))}
                          </li>
                        )}
                      </For>
                    </ul>
                  );
                })()}
              </Match>
              <Match when={blk.kind === "ol"}>
                {(() => {
                  const ol = blk as Extract<AskMarkdownBlock, { kind: "ol" }>;
                  return (
                    <ol
                      start={ol.start}
                      style={{ margin: 0, "padding-left": "20px", display: "flex", "flex-direction": "column", gap: "3px" }}
                    >
                      <For each={ol.items}>
                        {(item) => <li>{renderInlineTokens(parseAskVaultInline(item))}</li>}
                      </For>
                    </ol>
                  );
                })()}
              </Match>
              <Match when={blk.kind === "hr"}>
                <hr style={{ border: "none", "border-top": "1px solid var(--border)", margin: "4px 0" }} />
              </Match>
              <Match when={blk.kind === "paragraph"}>
                <p style={{ margin: 0 }}>
                  {renderInlineWithBreaks((blk as Extract<AskMarkdownBlock, { kind: "paragraph" }>).text)}
                </p>
              </Match>
            </Switch>
          )}
        </For>
      </div>
    );
  };

  const copyTurn = async (t: ChatTurn) => {
    try {
      await navigator.clipboard.writeText(t.content);
      setCopiedId(t.id);
      setTimeout(() => setCopiedId((cur) => (cur === t.id ? null : cur)), 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  const quickPrompts = createMemo(() => {
    const cur = props.currentNode?.title;
    return [
      cur ? `Summarize "${cur}" and link related vault notes` : "Summarize my recent notes",
      "What open tasks or deadlines are mentioned across my vault?",
      cur ? `What questions or gaps are missing from "${cur}"?` : "Find key decisions across my projects",
    ];
  });

  return (
    <div class="ask-vault-panel" style={{ display: "flex", "flex-direction": "column", height: "100%", gap: "10px" }}>
      <div class="ask-vault-top" style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
        <div style={{ display: "flex", "align-items": "center", "justify-content": "space-between", gap: "6px" }}>
          <span class="rs-section-title" style={{ margin: 0 }}>Ask Vault</span>
          <div style={{ display: "flex", "align-items": "center", gap: "4px" }}>
            <Show when={turns().length > 0}>
              <button type="button" class="btn-ghost xs" onClick={() => setTurns([])} title="Clear conversation">
                Clear
              </button>
            </Show>
            <Show when={props.onOpenAiSettings}>
              <button
                type="button"
                class="btn-ghost xs"
                onClick={() => props.onOpenAiSettings?.()}
                title="Configure Ollama, LM Studio, Claude, OpenAI, or Gemini"
              >
                Providers
              </button>
            </Show>
          </div>
        </div>

        <Show
          when={providers().length > 0}
          fallback={
            <div
              style={{
                padding: "10px 12px",
                "border-radius": "8px",
                border: "1px solid var(--border)",
                background: "var(--surface-2, var(--bg-soft))",
                display: "flex",
                "flex-direction": "column",
                gap: "6px",
              }}
            >
              <div style={{ "font-size": "12px", "font-weight": 600 }}>
                {loadingProviders() ? "Checking AI providers…" : "Connect a Local or BYOK AI Provider"}
              </div>
              <div class="muted" style={{ "font-size": "11.5px", "line-height": 1.45 }}>
                Use <strong>Ollama / LM Studio</strong> locally (100% private) or bring your own API key for{" "}
                <strong>Claude</strong>, <strong>OpenAI</strong>, or <strong>Gemini</strong>.
              </div>
              <Show when={props.onOpenAiSettings}>
                <button
                  type="button"
                  class="btn-primary xs"
                  style={{ "align-self": "flex-start" }}
                  onClick={() => props.onOpenAiSettings?.()}
                >
                  Connect AI Provider…
                </button>
              </Show>
            </div>
          }
        >
          <div style={{ display: "flex", gap: "6px", "align-items": "center" }}>
            <select
              class="input compact"
              style={{ flex: 1, "min-width": 0 }}
              value={selectedConn()}
              onChange={(e) => {
                setSelectedConn(e.currentTarget.value);
                setModelOverride("");
              }}
              aria-label="AI Provider Connection"
            >
              <For each={providers()}>
                {(c) => (
                  <option value={c.name}>
                    {c.name} ({c.provider} · {c.default_model})
                  </option>
                )}
              </For>
            </select>
            <input
              type="text"
              class="input-sm"
              style={{ width: "102px", "font-size": "11.5px" }}
              value={modelOverride()}
              onInput={(e) => setModelOverride(e.currentTarget.value)}
              placeholder={activeConn()?.default_model || "model"}
              title="Optional model override"
            />
          </div>
          <label
            style={{
              display: "flex",
              "align-items": "center",
              gap: "6px",
              "font-size": "11.5px",
              color: "var(--text-muted)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={includeCurrentPage()}
              onChange={(e) => setIncludeCurrentPage(e.currentTarget.checked)}
            />
            <span style={{ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>
              Include current note{props.currentNode ? `: ${props.currentNode.title}` : ""}
            </span>
          </label>
        </Show>
      </div>

      <div
        class="ask-vault-messages"
        style={{
          flex: 1,
          "overflow-y": "auto",
          display: "flex",
          "flex-direction": "column",
          gap: "10px",
          "padding-right": "2px",
        }}
      >
        <Show
          when={turns().length > 0}
          fallback={
            <div style={{ display: "flex", "flex-direction": "column", gap: "6px", "margin-top": "4px" }}>
              <div class="muted" style={{ "font-size": "11.5px" }}>
                Ask anything across your vault — answers include clickable <code>[[Page]]</code> citations.
              </div>
              <For each={quickPrompts()}>
                {(qp) => (
                  <button
                    type="button"
                    class="btn-ghost xs"
                    style={{
                      "text-align": "left",
                      "justify-content": "flex-start",
                      padding: "6px 8px",
                      border: "1px solid var(--border)",
                      "border-radius": "7px",
                      "white-space": "normal",
                      "line-height": 1.35,
                    }}
                    disabled={busy() || providers().length === 0}
                    onClick={() => void ask(qp)}
                  >
                    ✦ {qp}
                  </button>
                )}
              </For>
            </div>
          }
        >
          <For each={turns()}>
            {(turn) => (
              <div
                style={{
                  padding: "8px 10px",
                  "border-radius": "8px",
                  border: "1px solid var(--border)",
                  background: turn.role === "user" ? "var(--surface-2, var(--bg-soft))" : "var(--bg)",
                  "font-size": "12.5px",
                  "line-height": 1.5,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    "align-items": "center",
                    "justify-content": "space-between",
                    "margin-bottom": "4px",
                    "font-size": "10.5px",
                    color: "var(--text-muted)",
                  }}
                >
                  <strong>{turn.role === "user" ? "You" : "✦ Ask Vault"}</strong>
                  <Show when={turn.model}>
                    <span>{turn.model}</span>
                  </Show>
                </div>

                <Show
                  when={!turn.error}
                  fallback={
                    <div style={{ color: "var(--danger, #dc2626)", "font-size": "12px" }}>{turn.error}</div>
                  }
                >
                  <Show
                    when={turn.role === "assistant"}
                    fallback={
                      <div style={{ "white-space": "pre-wrap", "word-break": "break-word" }}>
                        {renderInlineWithBreaks(turn.content)}
                      </div>
                    }
                  >
                    {renderMarkdownContent(turn.content)}
                  </Show>

                  <Show when={turn.role === "assistant" && (turn.citations?.length ?? 0) > 0}>
                    <div style={{ "margin-top": "8px", "padding-top": "6px", "border-top": "1px solid var(--border)" }}>
                      <div class="muted" style={{ "font-size": "10.5px", "margin-bottom": "4px" }}>
                        Sources ({turn.citations!.length})
                      </div>
                      <div style={{ display: "flex", "flex-wrap": "wrap", gap: "4px" }}>
                        <For each={turn.citations!}>
                          {(c) => (
                            <button
                              type="button"
                              class="btn-ghost xs"
                              style={{
                                "font-size": "11px",
                                padding: "2px 6px",
                                border: "1px solid var(--border)",
                                "border-radius": "999px",
                              }}
                              title={c.snippet || c.title}
                              onClick={(e) => openCitation(c.title, c.id, e.metaKey || e.ctrlKey)}
                            >
                              ↗ {c.title}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <Show when={turn.role === "assistant" && turn.content.trim().length > 0}>
                    <div style={{ display: "flex", gap: "4px", "margin-top": "6px", "flex-wrap": "wrap" }}>
                      <Show when={props.onInsertIntoNote && props.currentNode}>
                        <button
                          type="button"
                          class="btn-ghost xs"
                          onClick={() => props.onInsertIntoNote?.(turn.content)}
                        >
                          Insert
                        </button>
                      </Show>
                      <Show when={props.onCreateNoteFromAnswer}>
                        <button
                          type="button"
                          class="btn-ghost xs"
                          onClick={() =>
                            void props.onCreateNoteFromAnswer?.(
                              `AI: ${turns().find((u) => u.id === turn.id - 1)?.content.slice(0, 48) || "Answer"}`,
                              turn.content,
                            )
                          }
                        >
                          New note
                        </button>
                      </Show>
                      <button type="button" class="btn-ghost xs" onClick={() => void copyTurn(turn)}>
                        {copiedId() === turn.id ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </Show>
                </Show>
              </div>
            )}
          </For>
        </Show>

        <Show when={busy()}>
          <div
            class="muted"
            style={{
              "font-size": "12px",
              padding: "6px 8px",
              display: "flex",
              "align-items": "center",
              "justify-content": "space-between",
              gap: "8px",
            }}
          >
            <span>✦ Searching vault &amp; thinking…</span>
            <button type="button" class="btn-ghost xs" onClick={cancelAsk} title="Cancel AI request">
              Stop
            </button>
          </div>
        </Show>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
        style={{ display: "flex", "flex-direction": "column", gap: "6px", "padding-top": "6px", "border-top": "1px solid var(--border)" }}
      >
        <textarea
          rows={2}
          class="input-sm"
          style={{ width: "100%", resize: "vertical", "font-size": "12px", "line-height": 1.4 }}
          placeholder={
            providers().length > 0
              ? "Ask your vault a question… (Enter to send)"
              : "Connect an AI provider first…"
          }
          value={question()}
          disabled={busy() || providers().length === 0}
          onInput={(e) => setQuestion(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask();
            }
          }}
        />
        <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center" }}>
          <span class="muted" style={{ "font-size": "10.5px" }}>
            {activeConn()?.allow_local ? "Local-first · private" : activeConn() ? `BYOK · ${activeConn()!.provider}` : ""}
          </span>
          <div style={{ display: "flex", "align-items": "center", gap: "6px" }}>
            <Show when={busy()}>
              <button type="button" class="btn-ghost xs" onClick={cancelAsk} title="Stop generation">
                Stop
              </button>
            </Show>
            <button
              type="submit"
              class="btn-primary xs"
              disabled={busy() || providers().length === 0 || !question().trim()}
            >
              {busy() ? "Thinking…" : "Ask Vault"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
