import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type {
  AiChatMessage,
  AiCitation,
  AiProviderConnection,
  AiProvidersResponse,
  AiResponse,
  TrackrNode,
} from "./api";

interface ChatTurn {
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
  onAskVault: (input: {
    connection?: string;
    model?: string;
    question: string;
    active_node_id?: number;
    history?: AiChatMessage[];
  }) => Promise<AiResponse>;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
  onInsertIntoNote?: (markdown: string) => void;
  onCreateNoteFromAnswer?: (title: string, markdown: string) => Promise<void> | void;
  onOpenAiSettings?: () => void;
}

/** Splits answer text into plain segments and clickable [[Page Title]] wikilink tokens. */
function splitWikilinkSegments(text: string): Array<{ kind: "text" | "link"; value: string; target?: string }> {
  const out: Array<{ kind: "text" | "link"; value: string; target?: string }> = [];
  const re = /\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ kind: "text", value: text.slice(last, m.index) });
    const target = (m[1] ?? "").trim();
    const label = (m[2] ?? target).trim();
    out.push({ kind: "link", value: label, target });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", value: text.slice(last) });
  return out;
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

  const loadProviders = async () => {
    setLoadingProviders(true);
    try {
      const res = await props.onLoadProviders();
      const conns = res.connections ?? [];
      setProviders(conns);
      if (!selectedConn()) {
        setSelectedConn(res.default_connection || conns[0]?.name || "");
      }
    } catch {
      setProviders([]);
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

  const ask = async (rawPrompt?: string) => {
    const q = (rawPrompt ?? question()).trim();
    if (!q || busy()) return;
    if (!rawPrompt) setQuestion("");
    const priorHistory: AiChatMessage[] = turns()
      .filter((t) => !t.error && t.content.trim().length > 0)
      .slice(-8)
      .map((t) => ({ role: t.role, content: t.content }));

    const userTurn: ChatTurn = { id: nextTurnId++, role: "user", content: q };
    setTurns((prev) => [...prev, userTurn]);
    setBusy(true);
    try {
      const res = await props.onAskVault({
        connection: selectedConn() || undefined,
        model: modelOverride().trim() || undefined,
        question: q,
        active_node_id: includeCurrentPage() && props.currentNode ? props.currentNode.id : undefined,
        history: priorHistory,
      });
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
      const msg = err instanceof Error ? err.message : "Could not reach AI provider";
      setTurns((prev) => [...prev, { id: nextTurnId++, role: "assistant", content: "", error: msg }]);
    } finally {
      setBusy(false);
    }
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
              class="input-sm"
              style={{ flex: 1, "min-width": 0, "font-size": "11.5px" }}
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
                  <div style={{ "white-space": "pre-wrap", "word-break": "break-word" }}>
                    <For each={splitWikilinkSegments(turn.content)}>
                      {(seg) =>
                        seg.kind === "link" ? (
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
                            onClick={(e) => openCitation(seg.target || seg.value, undefined, e.metaKey || e.ctrlKey)}
                            title={`Open [[${seg.target || seg.value}]]`}
                          >
                            [[{seg.value}]]
                          </button>
                        ) : (
                          <span>{seg.value}</span>
                        )
                      }
                    </For>
                  </div>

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
          <div class="muted" style={{ "font-size": "12px", padding: "6px 8px" }}>
            ✦ Searching vault & thinking…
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
          <button
            type="submit"
            class="btn-primary xs"
            disabled={busy() || providers().length === 0 || !question().trim()}
          >
            {busy() ? "Thinking…" : "Ask Vault"}
          </button>
        </div>
      </form>
    </div>
  );
}
