import { createSignal, For, Show } from "solid-js";
import { resolveBlobUrl, type TrackrNode } from "../api";
import { writeClipboardText } from "../clipboardText";
import {
  highlightCodeLine,
  parseWikilinkRef,
  tokenizeInline,
  type FootnoteDef,
} from "../markdownHelpers";
import { renderMathHtml } from "../mathRender";

/* ============================================================================
 * Pure Reading Mode Renderer (used when user switches to Reading mode)
 * ============================================================================ */

export function InlineRich(props: {
  text: string;
  allNodes?: TrackrNode[];
  blobBaseUrl?: string;
  footnoteDefs?: Map<string, FootnoteDef>;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
  onJumpToHeading?: (heading: string) => void;
  onClickTag?: (tag: string) => void;
  onOpenLightbox?: (src: string, alt: string) => void;
}) {
  function targetExists(rawTarget: string): boolean {
    const ref = parseWikilinkRef(rawTarget);
    if (!ref.page) return true;
    const low = ref.page.toLowerCase();
    return (props.allNodes ?? []).some((n) => n.title.trim().toLowerCase() === low);
  }

  return (
    <For each={tokenizeInline(props.text)}>
      {(tok) => {
        if (tok.kind === "comment") return null;
        if (tok.kind === "bolditalic") {
          return (
            <strong>
              <em>{tok.text}</em>
            </strong>
          );
        }
        if (tok.kind === "bold") return <strong>{tok.text}</strong>;
        if (tok.kind === "italic") return <em>{tok.text}</em>;
        if (tok.kind === "strike") return <del class="md-strike">{tok.text}</del>;
        if (tok.kind === "highlight") return <mark class="md-highlight">{tok.text}</mark>;
        if (tok.kind === "code") return <code class="md-code">{tok.text}</code>;
        if (tok.kind === "math") {
          return <span class="md-math-inline" innerHTML={renderMathHtml(tok.expr)} />;
        }
        if (tok.kind === "footnote") {
          const def = props.footnoteDefs?.get(tok.id);
          return (
            <sup
              class={def ? "md-footnote-ref" : "md-footnote-ref missing"}
              title={def ? def.text : `Footnote [^${tok.id}]`}
              onClick={(e) => {
                e.stopPropagation();
                const el = document.getElementById(`md-fn-${tok.id}`);
                el?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            >
              [{tok.id}]
            </sup>
          );
        }
        if (tok.kind === "tag") {
          return (
            <button
              type="button"
              class="md-tag-pill"
              title={`Search #${tok.tag}`}
              onClick={(e) => {
                e.stopPropagation();
                props.onClickTag?.(tok.tag);
              }}
            >
              #{tok.tag}
            </button>
          );
        }
        if (tok.kind === "image") {
          const src = resolveBlobUrl(props.blobBaseUrl, tok.src);
          return (
            <img
              class="md-preview-img"
              src={src}
              alt={tok.alt || "Image"}
              loading="lazy"
              title="Click to zoom"
              onClick={(e) => {
                e.stopPropagation();
                props.onOpenLightbox?.(src, tok.alt);
              }}
            />
          );
        }
        if (tok.kind === "wikilink" || tok.kind === "transclusion") {
          const target = tok.target;
          const label = tok.kind === "transclusion" ? `¶ ${tok.alias}` : tok.label;
          const exists = () => targetExists(target);
          return (
            <button
              type="button"
              class={exists() ? "md-wikilink" : "md-wikilink missing"}
              title={
                exists()
                  ? `Open "${target}" (Ctrl/⌘-click for new tab)`
                  : `Create & open "${target}" (Ctrl/⌘-click for new tab)`
              }
              onClick={(e) => {
                e.stopPropagation();
                const ref = parseWikilinkRef(target);
                if (!ref.page && ref.heading) {
                  props.onJumpToHeading?.(ref.heading);
                } else {
                  props.onOpenWikilink?.(target, e.ctrlKey || e.metaKey);
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  props.onOpenWikilink?.(target, true);
                }
              }}
            >
              {label}
            </button>
          );
        }
        if (tok.kind === "link" || tok.kind === "autolink") {
          const href =
            tok.kind === "link" ? resolveBlobUrl(props.blobBaseUrl, tok.href) : tok.href;
          const label =
            tok.kind === "link"
              ? tok.label
              : tok.href.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
          return (
            <a
              class="md-link"
              href={href}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
            >
              {label}
            </a>
          );
        }
        return <>{tok.text}</>;
      }}
    </For>
  );
}

export function CodeBlockPreview(props: { lang: string; code: string }) {
  const [copied, setCopied] = createSignal(false);
  const lines = () => props.code.split("\n");
  return (
    <pre class="md-pre">
      <div class="md-pre-head">
        <span class="md-pre-lang">{props.lang || "code"}</span>
        <button
          type="button"
          class={copied() ? "cm-md-copy-btn copied" : "cm-md-copy-btn"}
          title="Copy code block"
          onClick={(e) => {
            e.stopPropagation();
            void writeClipboardText(props.code).then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1400);
            });
          }}
        >
          {copied() ? "✓ Copied" : "Copy"}
        </button>
      </div>
      <code>
        <For each={lines()}>
          {(ln, idx) => (
            <>
              <For each={highlightCodeLine(ln, props.lang)}>
                {(tok) =>
                  tok.kind === "plain" ? (
                    <>{tok.text}</>
                  ) : (
                    <span class={`cm-tok-${tok.kind}`}>{tok.text}</span>
                  )
                }
              </For>
              <Show when={idx() < lines().length - 1}>{"\n"}</Show>
            </>
          )}
        </For>
      </code>
    </pre>
  );
}
