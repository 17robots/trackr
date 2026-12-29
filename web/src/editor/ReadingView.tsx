import { createEffect, createMemo, createSignal, For, Show, type Element as SolidElement } from "solid-js";
import { getNodeTitleSet, resolveBlobUrl, type TrackrNode } from "../api";
import { writeClipboardText } from "../clipboardText";
import {
  extractDocumentHeadings,
  extractFootnoteDefs,
  formatRelativeDateChip,
  highlightCodeLine,
  parseImageAltWidth,
  parseMarkdownBlocks,
  followWikilink,
  parseWikilinkRef,
  stripInlineColorMarkup,
  tokenizeInline,
  type FootnoteDef,
} from "../markdownHelpers";
import { renderMathHtml } from "../mathRender";
import {
  classifyRichMediaUrl,
  fetchBookmarkUnfurl,
  getCachedBookmarkUnfurl,
  resolveExternalEmbed,
  type BookmarkUnfurl,
  type ExternalEmbedInfo,
} from "../mediaEmbeds";
import { isSafeEmbedPdfUrl, safeMediaUrl, safeUrl } from "../urlSafety";
import { parseWikiImageEmbed, resolveRichTransclusionData } from "./transclusion";
import { exportCanvasToSvg, isCanvasPageNode, parseCanvasDocument } from "../canvasDiagram";
import { IconMusic } from "../Icons";

/* ============================================================================
 * Pure Reading Mode Renderer (used when user switches to Reading mode)
 * ============================================================================ */

function WebBookmarkCard(props: { embed: ExternalEmbedInfo; apiBaseUrl?: string }) {
  const [meta, setMeta] = createSignal<BookmarkUnfurl | null>(
    getCachedBookmarkUnfurl(props.embed.sourceUrl) ?? null,
  );
  const [favErr, setFavErr] = createSignal(false);
  const [thumbErr, setThumbErr] = createSignal(false);

  createEffect(
    () => props.embed.sourceUrl,
    (url) => {
      setFavErr(false);
      setThumbErr(false);
      const cached = getCachedBookmarkUnfurl(url);
      if (cached !== undefined) {
        setMeta(cached);
        return;
      }
      let alive = true;
      void fetchBookmarkUnfurl(url, props.apiBaseUrl).then((res) => {
        if (alive && res) setMeta(res);
      });
      return () => {
        alive = false;
      };
    },
  );

  const resolvedTitle = () => {
    const m = meta();
    if (!props.embed.hasCustomTitle && m?.title) return m.title;
    return props.embed.title;
  };
  const resolvedFavicon = () => {
    const f = meta()?.favicon;
    return !favErr() && f && /^https?:\/\//i.test(f) ? f : "";
  };
  const resolvedThumb = () => {
    const img = meta()?.image;
    return !thumbErr() && img && /^https?:\/\//i.test(img) ? img : "";
  };

  return (
    <div class="md-bookmark-card" onClick={(e) => e.stopPropagation()}>
      <a
        class="md-bookmark-main"
        href={props.embed.sourceUrl}
        target="_blank"
        rel="noreferrer"
      >
        <div class="md-bookmark-title">{resolvedTitle()}</div>
        <Show when={meta()?.description}>
          <div class="md-bookmark-desc">{meta()!.description}</div>
        </Show>
        <div class="md-bookmark-meta">
          <Show when={resolvedFavicon()}>
            <img
              class="md-bookmark-favicon"
              src={resolvedFavicon()}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setFavErr(true)}
            />
          </Show>
          <span class="md-bookmark-meta-text">
            {meta()?.site_name
              ? `${meta()!.site_name} · ${props.embed.hostname}`
              : `${props.embed.hostname} · ${props.embed.sourceUrl}`}
          </span>
        </div>
      </a>
      <Show when={resolvedThumb()}>
        <img
          class="md-bookmark-thumb"
          src={resolvedThumb()}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setThumbErr(true)}
        />
      </Show>
    </div>
  );
}

function InlineRich(props: {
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
    return getNodeTitleSet(props.allNodes).has(ref.page.trim().toLowerCase());
  }

  return (
    <For each={tokenizeInline(props.text)}>
      {(tok) => {
        if (tok.kind === "comment") return null;
        if (tok.kind === "color") {
          return <span class={`md-color-${tok.color}`}>{tok.text}</span>;
        }
        if (tok.kind === "bg") {
          return <mark class={`md-bg-${tok.color}`}>{tok.text}</mark>;
        }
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
        if (tok.kind === "date") {
          const info = formatRelativeDateChip(tok.iso);
          return (
            <span class={`md-date-chip tone-${info.tone}`} title={tok.iso}>
              📅 {info.label}
            </span>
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
          const resolved = resolveBlobUrl(props.blobBaseUrl, tok.src);
          const mediaKind = classifyRichMediaUrl(tok.src, tok.alt);
          if (mediaKind === "audio") {
            const src = safeMediaUrl(resolved, "audio");
            if (!src) return <span>{tok.alt || "Audio"}</span>;
            return (
              <div class="md-media-card" onClick={(e) => e.stopPropagation()}>
                <div class="md-media-head">
                  <span style="display: inline-flex; align-items: center; gap: 5px"><IconMusic size={13} /> {tok.alt || "Audio"}</span>
                  <a class="md-link" href={src} target="_blank" rel="noreferrer">Open ↗</a>
                </div>
                <audio class="md-audio-player" controls preload="metadata" src={src} />
              </div>
            );
          }
          if (mediaKind === "video") {
            const src = safeMediaUrl(resolved, "video");
            if (!src) return <span>{tok.alt || "Video"}</span>;
            return (
              <div class="md-media-card" onClick={(e) => e.stopPropagation()}>
                <video class="md-video-player" controls playsinline preload="metadata" src={src} />
              </div>
            );
          }
          if (mediaKind === "pdf") {
            const src = safeMediaUrl(resolved, "pdf");
            if (!src) return <span>{tok.alt || "PDF Document"}</span>;
            const embedSafe = isSafeEmbedPdfUrl(src) && isSafeEmbedPdfUrl(tok.src);
            return (
              <div class="md-media-card md-pdf-card" onClick={(e) => e.stopPropagation()}>
                <div class="md-media-head">
                  <span>▤ {tok.alt || "PDF Document"}</span>
                  <a class="md-link" href={src} target="_blank" rel="noreferrer">Open PDF ↗</a>
                </div>
                <Show when={embedSafe}>
                  <iframe
                    class="md-pdf-embed"
                    src={src}
                    title={tok.alt || "PDF Document"}
                    loading="lazy"
                    sandbox="allow-same-origin"
                    referrerpolicy="no-referrer"
                  />
                </Show>
              </div>
            );
          }
          const extEmbed = resolveExternalEmbed(tok.src, tok.alt);
          if (extEmbed) {
            if (extEmbed.kind === "bookmark") {
              return <WebBookmarkCard embed={extEmbed} apiBaseUrl={props.blobBaseUrl} />;
            }
            return (
              <div
                class={`md-media-card md-ext-embed-card is-${extEmbed.provider}`}
                onClick={(e) => e.stopPropagation()}
              >
                <div class="md-media-head">
                  <span class="md-ext-embed-label">
                    <span class="md-ext-embed-provider">{extEmbed.providerLabel}</span>
                    <Show when={extEmbed.title && extEmbed.title !== extEmbed.providerLabel}>
                      {extEmbed.title}
                    </Show>
                  </span>
                  <a class="md-link" href={extEmbed.sourceUrl} target="_blank" rel="noreferrer">
                    Open ↗
                  </a>
                </div>
                <div class={`md-ext-embed-frame aspect-${extEmbed.aspect.replace("/", "-")}`}>
                  <iframe
                    src={extEmbed.embedUrl}
                    title={extEmbed.title}
                    loading="lazy"
                    allowfullscreen
                    referrerpolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                    sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
                  />
                </div>
              </div>
            );
          }
          const src = safeMediaUrl(resolved, "image");
          const parsedImg = parseImageAltWidth(tok.alt);
          if (!src) return <span>{parsedImg.alt || "Image"}</span>;
          return (
            <img
              class="md-preview-img"
              src={src}
              alt={parsedImg.alt || "Image"}
              style={parsedImg.width ? { width: `${parsedImg.width}px` } : undefined}
              loading="lazy"
              decoding="async"
              title="Click to zoom"
              onClick={(e) => {
                e.stopPropagation();
                props.onOpenLightbox?.(src, parsedImg.alt);
              }}
            />
          );
        }
        if (tok.kind === "wikilink" || tok.kind === "transclusion") {
          if (tok.kind === "transclusion") {
            const wikiImg = parseWikiImageEmbed(tok.target, tok.alias, props.blobBaseUrl);
            if (wikiImg) {
              const src = safeMediaUrl(wikiImg.src, "image");
              if (!src) return <span>{wikiImg.alt || "Image"}</span>;
              const imgStyle: Record<string, string> = {};
              if (wikiImg.width) imgStyle.width = `${wikiImg.width}px`;
              if (wikiImg.height) imgStyle.height = `${wikiImg.height}px`;
              return (
                <img
                  class="md-preview-img"
                  src={src}
                  alt={wikiImg.alt || "Image"}
                  style={Object.keys(imgStyle).length > 0 ? imgStyle : undefined}
                  loading="lazy"
                  decoding="async"
                  title="Click to zoom"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onOpenLightbox?.(src, wikiImg.alt);
                  }}
                />
              );
            }
          }
          const target = tok.target;
          const label = tok.kind === "transclusion" ? `¶ ${tok.alias}` : tok.label;
          const exists = () => targetExists(target);
          return (
            <button
              type="button"
              class={exists() ? "md-wikilink" : "md-wikilink missing"}
              data-target={target}
              title={
                exists()
                  ? `Open "${target}" (Ctrl/⌘-click for new tab)`
                  : `Create & open "${target}" (Ctrl/⌘-click for new tab)`
              }
              onClick={(e) => {
                e.stopPropagation();
                followWikilink(target, e.ctrlKey || e.metaKey, props.onOpenWikilink, props.onJumpToHeading);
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
          const rawHref =
            tok.kind === "link" ? resolveBlobUrl(props.blobBaseUrl, tok.href) : tok.href;
          const href = safeUrl(rawHref, false);
          const label =
            tok.kind === "link"
              ? tok.label
              : tok.href.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
          if (!href) {
            return <span class="md-link-unsafe">{label}</span>;
          }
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

let readingMermaidRenderer: typeof import("../mermaidRender").renderMermaidSvg | null = null;

function CodeBlockPreview(props: { lang: string; code: string }) {
  const [copied, setCopied] = createSignal(false);
  const [showSource, setShowSource] = createSignal(false);
  const [mermaidReady, setMermaidReady] = createSignal(Boolean(readingMermaidRenderer));
  const lines = createMemo(() => props.code.split("\n"));
  const isMermaid = () => props.lang.trim().toLowerCase() === "mermaid";
  const mermaidRes = createMemo(() => {
    if (!isMermaid()) return null;
    if (!readingMermaidRenderer) {
      void import("../mermaidRender").then((m) => {
        readingMermaidRenderer = m.renderMermaidSvg;
        setMermaidReady(true);
      });
      return null;
    }
    void mermaidReady();
    return readingMermaidRenderer(props.code);
  });

  return (
    <Show
      when={!isMermaid() || showSource() || !mermaidRes()?.svg}
      fallback={
        <div class="md-mermaid-card" onClick={(e) => e.stopPropagation()}>
          <div class="md-pre-head">
            <span class="md-pre-lang">mermaid</span>
            <div class="row" style="gap: 4px">
              <button
                type="button"
                class="cm-md-copy-btn"
                onClick={() => setShowSource(true)}
              >
                Source
              </button>
              <button
                type="button"
                class={copied() ? "cm-md-copy-btn copied" : "cm-md-copy-btn"}
                onClick={() => {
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
          </div>
          <div class="md-mermaid-body" innerHTML={mermaidRes()!.svg!} />
        </div>
      }
    >
    <pre class={props.lang.trim() ? "md-pre has-lang" : "md-pre"}>
      <div class="md-pre-head">
        <Show when={props.lang.trim()}>
          <span class="md-pre-lang">{props.lang.trim()}</span>
        </Show>
        <div class="row md-pre-actions" style="gap: 4px">
          <Show when={isMermaid() && mermaidRes()?.svg}>
            <button
              type="button"
              class="cm-md-copy-btn"
              onClick={(e) => {
                e.stopPropagation();
                setShowSource(false);
              }}
            >
              Diagram
            </button>
          </Show>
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
    </Show>
  );
}

/** Reading mode: the whole document rendered as static Markdown. */
export interface MarkdownPreviewProps {
  value: string;
  pageTitle?: string;
  expanded?: boolean;
  /** A preview that can't be edited (a peek): no double-click to edit, task boxes locked. */
  readOnly?: boolean;
  allNodes?: TrackrNode[];
  blobBaseUrl?: string;
  renderEmbed?: (
    blockId: number,
    nav: { exitUp: () => void; exitDown: () => void },
  ) => SolidElement;
  onModeChange: (next: "live") => void;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
  onClickTag?: (tag: string) => void;
  onJumpToHeading: (heading: string) => void;
  onOpenLightbox: (src: string, alt: string) => void;
  onToggleTask: (lineIdx: number) => void;
  onToggleCalloutFold: (lineIdx: number) => void;
}

export function MarkdownPreview(props: MarkdownPreviewProps) {
  const blocks = createMemo(() => parseMarkdownBlocks(props.value));
  const fnDefs = createMemo(() => extractFootnoteDefs(props.value));
  const [copiedHeading, setCopiedHeading] = createSignal<string | null>(null);
  let copyTimer: number | undefined;
  const copyHeadingLink = (headingText: string) => {
    const clean = stripInlineColorMarkup(headingText).trim();
    const blockIdMatch = clean.match(/\s+\^([A-Za-z0-9-]+)$/);
    const ref = blockIdMatch
      ? props.pageTitle
        ? `[[${props.pageTitle}#^${blockIdMatch[1]}]]`
        : `[[#^${blockIdMatch[1]}]]`
      : props.pageTitle
        ? `[[${props.pageTitle}#${clean}]]`
        : `[[#${clean}]]`;
    void writeClipboardText(ref);
    setCopiedHeading(clean);
    if (copyTimer !== undefined) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => setCopiedHeading(null), 1400);
  };
  return (
    <div
      class={props.expanded ? "md-preview expanded" : "md-preview"}
      onDblClick={() => {
        if (!props.readOnly) props.onModeChange("live");
      }}
      title={props.readOnly ? undefined : "Double-click or press ⌘E to edit in Live Preview"}
    >
      <Show
        when={blocks().length > 0}
        fallback={
          <Show
            when={!props.readOnly}
            fallback={<div class="muted" style="padding: 6px 0">No text yet</div>}
          >
            <div
              class="muted"
              style="padding: 6px 0; cursor: text"
              onClick={() => props.onModeChange("live")}
            >
              Empty document — click to start writing in Live Preview...
            </div>
          </Show>
        }
      >
        <For each={blocks()}>
          {(blk) => {
            if (blk.kind === "heading") {
              const cleanHeading = stripInlineColorMarkup(blk.text).trim();
              const isCopied = () => copiedHeading() === cleanHeading;
              return (
                <div class={`md-h md-h${blk.level}`} data-heading-slug={blk.slug}>
                  <InlineRich
                    text={blk.text}
                    allNodes={props.allNodes}
                    blobBaseUrl={props.blobBaseUrl}
                    footnoteDefs={fnDefs()}
                    onOpenWikilink={props.onOpenWikilink}
                    onJumpToHeading={(h) => props.onJumpToHeading(h)}
                    onClickTag={props.onClickTag}
                    onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                  />
                  <button
                    type="button"
                    class={isCopied() ? "md-heading-link-btn copied" : "md-heading-link-btn"}
                    title={
                      isCopied()
                        ? "Copied link!"
                        : `Copy link (${props.pageTitle ? `[[${props.pageTitle}#${cleanHeading}]]` : `[[#${cleanHeading}]]`})`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      copyHeadingLink(blk.text);
                    }}
                  >
                    {isCopied() ? "✓" : "#"}
                  </button>
                </div>
              );
            }
            if (blk.kind === "task") {
              return (
                <label
                  class={blk.indent > 0 ? "md-task md-list-nested" : "md-task"}
                  style={blk.indent > 0 ? { "--md-indent": String(blk.indent) } : undefined}
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={blk.checked}
                    disabled={props.readOnly}
                    onChange={() => props.onToggleTask(blk.lineIdx)}
                  />
                  <span class={blk.checked ? "md-task-done" : ""}>
                    <InlineRich
                      text={blk.text}
                      allNodes={props.allNodes}
                      blobBaseUrl={props.blobBaseUrl}
                      footnoteDefs={fnDefs()}
                      onOpenWikilink={props.onOpenWikilink}
                      onJumpToHeading={(h) => props.onJumpToHeading(h)}
                      onClickTag={props.onClickTag}
                      onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                    />
                  </span>
                </label>
              );
            }
            if (blk.kind === "bullet") {
              return (
                <div
                  class={blk.indent > 0 ? "md-bullet md-list-nested" : "md-bullet"}
                  style={blk.indent > 0 ? { "--md-indent": String(blk.indent) } : undefined}
                >
                  <span class="md-dot">•</span>
                  <span>
                    <InlineRich
                      text={blk.text}
                      allNodes={props.allNodes}
                      blobBaseUrl={props.blobBaseUrl}
                      footnoteDefs={fnDefs()}
                      onOpenWikilink={props.onOpenWikilink}
                      onJumpToHeading={(h) => props.onJumpToHeading(h)}
                      onClickTag={props.onClickTag}
                      onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                    />
                  </span>
                </div>
              );
            }
            if (blk.kind === "ordered") {
              return (
                <div
                  class={blk.indent > 0 ? "md-ordered md-list-nested" : "md-ordered"}
                  style={blk.indent > 0 ? { "--md-indent": String(blk.indent) } : undefined}
                >
                  <span class="md-ol-num">{blk.num}.</span>
                  <span>
                    <InlineRich
                      text={blk.text}
                      allNodes={props.allNodes}
                      blobBaseUrl={props.blobBaseUrl}
                      footnoteDefs={fnDefs()}
                      onOpenWikilink={props.onOpenWikilink}
                      onJumpToHeading={(h) => props.onJumpToHeading(h)}
                      onClickTag={props.onClickTag}
                      onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                    />
                  </span>
                </div>
              );
            }
            if (blk.kind === "callout") {
              const isFolded = () => blk.fold === "closed";
              return (
                <div class={`md-callout callout-${blk.tone}`}>
                  <div
                    class={blk.lines.length > 0 ? "md-callout-title clickable" : "md-callout-title"}
                    onClick={(e) => {
                      if (blk.lines.length === 0) return;
                      e.stopPropagation();
                      props.onToggleCalloutFold(blk.lineIdx);
                    }}
                    title={
                      blk.lines.length > 0
                        ? isFolded()
                          ? "Click to expand callout"
                          : "Click to collapse callout"
                        : undefined
                    }
                  >
                    <Show when={blk.lines.length > 0}>
                      <span class="md-callout-fold-chevron">
                        {isFolded() ? "▸" : "▾"}
                      </span>
                    </Show>
                    <span class="md-callout-icon">{blk.icon}</span>
                    <span>{blk.title}</span>
                  </div>
                  <Show when={blk.lines.length > 0 && !isFolded()}>
                    <div class="md-callout-body">
                      <For each={blk.lines}>
                        {(ln) => (
                          <div class="md-callout-line">
                            <InlineRich
                              text={ln}
                              allNodes={props.allNodes}
                              blobBaseUrl={props.blobBaseUrl}
                              footnoteDefs={fnDefs()}
                              onOpenWikilink={props.onOpenWikilink}
                              onJumpToHeading={(h) => props.onJumpToHeading(h)}
                              onClickTag={props.onClickTag}
                              onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                            />
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              );
            }
            if (blk.kind === "toggle") {
              return (
                <details class="md-toggle-block" open={blk.open} onClick={(e) => e.stopPropagation()}>
                  <summary class="md-toggle-summary">
                    <InlineRich
                      text={blk.summary}
                      allNodes={props.allNodes}
                      blobBaseUrl={props.blobBaseUrl}
                      footnoteDefs={fnDefs()}
                      onOpenWikilink={props.onOpenWikilink}
                      onJumpToHeading={(h) => props.onJumpToHeading(h)}
                      onClickTag={props.onClickTag}
                      onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                    />
                  </summary>
                  <div class="md-toggle-body">
                    <For each={blk.body.split(/\r?\n/).filter((l) => l.trim().length > 0)}>
                      {(ln) => (
                        <div class="md-toggle-line">
                          <InlineRich
                            text={ln}
                            allNodes={props.allNodes}
                            blobBaseUrl={props.blobBaseUrl}
                            footnoteDefs={fnDefs()}
                            onOpenWikilink={props.onOpenWikilink}
                            onJumpToHeading={(h) => props.onJumpToHeading(h)}
                            onClickTag={props.onClickTag}
                            onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                          />
                        </div>
                      )}
                    </For>
                  </div>
                </details>
              );
            }
            if (blk.kind === "toc") {
              const hs = extractDocumentHeadings(props.value);
              const minLvl = hs.length > 0 ? Math.min(...hs.map((h) => h.level)) : 1;
              return (
                <div class="md-toc-block" onClick={(e) => e.stopPropagation()}>
                  <div class="md-toc-title">Table of contents</div>
                  <Show
                    when={hs.length > 0}
                    fallback={<div class="muted" style="font-size: 12px">No headings yet</div>}
                  >
                    <div class="md-toc-list">
                      <For each={hs}>
                        {(h) => (
                          <button
                            type="button"
                            class="md-toc-item"
                            style={{ "padding-left": `${Math.max(0, h.level - minLvl) * 14 + 6}px` }}
                            onClick={() => props.onJumpToHeading(h.text)}
                          >
                            {stripInlineColorMarkup(h.text)}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              );
            }
            if (blk.kind === "math") {
              return (
                <div class="md-math-block">
                  <div class="md-math-block-inner" innerHTML={renderMathHtml(blk.expr)} />
                </div>
              );
            }
            if (blk.kind === "transclusion") {
              const wikiImg = parseWikiImageEmbed(blk.target, blk.alias, props.blobBaseUrl);
              if (wikiImg) {
                const src = safeMediaUrl(wikiImg.src, "image");
                if (!src) return <div class="muted">{wikiImg.alt || "Image"}</div>;
                const imgStyle: Record<string, string> = {};
                if (wikiImg.width) imgStyle.width = `${wikiImg.width}px`;
                if (wikiImg.height) imgStyle.height = `${wikiImg.height}px`;
                return (
                  <div class="md-wiki-image-block" onClick={(e) => e.stopPropagation()}>
                    <img
                      class="md-preview-img"
                      src={src}
                      alt={wikiImg.alt || "Image"}
                      style={Object.keys(imgStyle).length > 0 ? imgStyle : undefined}
                      loading="lazy"
                      decoding="async"
                      title="Click to zoom"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onOpenLightbox(src, wikiImg.alt);
                      }}
                    />
                  </div>
                );
              }
              const resolved = resolveRichTransclusionData(
                blk.target,
                blk.alias,
                props.allNodes ?? [],
              );
              return (
                <div
                  class={
                    resolved.exists ? "md-transclusion-card" : "md-transclusion-card missing"
                  }
                  onClick={(e) => e.stopPropagation()}
                >
                  <div class="md-transclusion-head">
                    <button
                      type="button"
                      class="md-transclusion-title"
                      onClick={(e) =>
                        followWikilink(blk.target, e.ctrlKey || e.metaKey, props.onOpenWikilink, props.onJumpToHeading)
                      }
                    >
                      {resolved.resolvedTitle}
                    </button>
                    <button
                      type="button"
                      class="ghost-tool"
                      title={`Open "${blk.target}"`}
                      onClick={(e) =>
                        followWikilink(blk.target, e.ctrlKey || e.metaKey, props.onOpenWikilink, props.onJumpToHeading)
                      }
                    >
                      ↗
                    </button>
                  </div>
                  <div class="md-transclusion-body">
                    <Show
                      when={resolved.exists}
                      fallback={
                        <div class="muted">
                          Note "{blk.target}" not found — click title to create.
                        </div>
                      }
                    >
                      <Show
                        when={!(resolved.sourceNode && isCanvasPageNode(resolved.sourceNode))}
                        fallback={
                          <div
                            class="cd-transclusion-svg-wrap"
                            title={`Click to open "${resolved.resolvedTitle}"`}
                            onClick={(e) =>
                              followWikilink(blk.target, e.ctrlKey || e.metaKey, props.onOpenWikilink, props.onJumpToHeading)
                            }
                            innerHTML={exportCanvasToSvg(
                              parseCanvasDocument(resolved.sourceNode!.body_md),
                              {
                                theme:
                                  document.documentElement.dataset.theme === "light" ||
                                  document.documentElement.dataset.theme === "paper"
                                    ? "light"
                                    : "dark",
                                padding: 28,
                              },
                            )}
                          />
                        }
                      >
                        <Show
                          when={resolved.excerptLines.length > 0}
                          fallback={<div class="muted">(Empty note)</div>}
                        >
                          <For each={resolved.excerptLines}>
                            {(ln) => (
                              <div class="md-transclusion-line">
                                <InlineRich
                                  text={ln}
                                  allNodes={props.allNodes}
                                  blobBaseUrl={props.blobBaseUrl}
                                  onOpenWikilink={props.onOpenWikilink}
                                  onJumpToHeading={(h) => props.onJumpToHeading(h)}
                                  onClickTag={props.onClickTag}
                                  onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                                />
                              </div>
                            )}
                          </For>
                        </Show>
                      </Show>
                    </Show>
                  </div>
                </div>
              );
            }
            if (blk.kind === "table") {
              return (
                <div class="md-table-wrap">
                  <table class="md-table">
                    <thead>
                      <tr>
                        <For each={blk.headers}>
                          {(h, colIdx) => (
                            <th style={{ "text-align": blk.alignments[colIdx()] ?? "left" }}>
                              <InlineRich
                                text={h}
                                allNodes={props.allNodes}
                                blobBaseUrl={props.blobBaseUrl}
                                footnoteDefs={fnDefs()}
                                onOpenWikilink={props.onOpenWikilink}
                                onJumpToHeading={(hd) => props.onJumpToHeading(hd)}
                                onClickTag={props.onClickTag}
                                onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                              />
                            </th>
                          )}
                        </For>
                      </tr>
                    </thead>
                    <Show when={blk.rows.length > 0}>
                      <tbody>
                        <For each={blk.rows}>
                          {(row) => (
                            <tr>
                              <For each={row}>
                                {(cell, colIdx) => (
                                  <td
                                    style={{ "text-align": blk.alignments[colIdx()] ?? "left" }}
                                  >
                                    <InlineRich
                                      text={cell}
                                      allNodes={props.allNodes}
                                      blobBaseUrl={props.blobBaseUrl}
                                      footnoteDefs={fnDefs()}
                                      onOpenWikilink={props.onOpenWikilink}
                                      onJumpToHeading={(hd) => props.onJumpToHeading(hd)}
                                      onClickTag={props.onClickTag}
                                      onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                                    />
                                  </td>
                                )}
                              </For>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </Show>
                  </table>
                </div>
              );
            }
            if (blk.kind === "quote") {
              return (
                <blockquote class="md-quote">
                  <InlineRich
                    text={blk.text}
                    allNodes={props.allNodes}
                    blobBaseUrl={props.blobBaseUrl}
                    footnoteDefs={fnDefs()}
                    onOpenWikilink={props.onOpenWikilink}
                    onJumpToHeading={(h) => props.onJumpToHeading(h)}
                    onClickTag={props.onClickTag}
                    onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                  />
                </blockquote>
              );
            }
            if (blk.kind === "code") {
              return <CodeBlockPreview lang={blk.lang} code={blk.code} />;
            }
            if (blk.kind === "footnotes") {
              return (
                <section class="md-footnotes" onClick={(e) => e.stopPropagation()}>
                  <div class="md-footnotes-head">Footnotes</div>
                  <For each={blk.defs}>
                    {(def) => (
                      <div class="md-footnote-item" id={`md-fn-${def.id}`}>
                        <span class="md-footnote-id">[{def.id}]</span>
                        <span>
                          <InlineRich
                            text={def.text}
                            allNodes={props.allNodes}
                            blobBaseUrl={props.blobBaseUrl}
                            onOpenWikilink={props.onOpenWikilink}
                            onJumpToHeading={(h) => props.onJumpToHeading(h)}
                            onClickTag={props.onClickTag}
                            onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                          />
                        </span>
                      </div>
                    )}
                  </For>
                </section>
              );
            }
            if (blk.kind === "embed") {
              return (
                <Show when={props.renderEmbed}>
                  <div class="cm-embed-slot preview-embed-slot">
                    {props.renderEmbed!(blk.blockId, {
                      exitUp: () => {},
                      exitDown: () => {},
                    })}
                  </div>
                </Show>
              );
            }
            if (blk.kind === "hr") {
              return <hr class="md-hr" />;
            }
            return (
              <p class="md-p">
                <InlineRich
                  text={blk.text}
                  allNodes={props.allNodes}
                  blobBaseUrl={props.blobBaseUrl}
                  footnoteDefs={fnDefs()}
                  onOpenWikilink={props.onOpenWikilink}
                  onJumpToHeading={(h) => props.onJumpToHeading(h)}
                  onClickTag={props.onClickTag}
                  onOpenLightbox={(src, alt) => props.onOpenLightbox(src, alt)}
                />
              </p>
            );
          }}
        </For>
      </Show>
    </div>
  );
}
