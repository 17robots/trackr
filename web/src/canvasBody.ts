// How a canvas page keeps its text and its diagram in one body (body_md).
// Kept apart from canvasDiagram.ts so pageView.ts can read it without an import cycle.

/** An empty diagram, as serializeCanvasDocument writes it. */
const EMPTY_DIAGRAM = JSON.stringify({ nodes: [], edges: [] }, null, "\t");

/** Returns an empty JSON Canvas 1.0 document string without loading full `canvasDiagram.ts`. */
export function emptyCanvasJson(): string {
  return EMPTY_DIAGRAM;
}

// A canvas page's body is its Markdown text with the diagram after it in a
// fenced block. A body that is only the diagram's JSON (every canvas page saved
// before canvas pages had text) reads as a diagram with no text, and a canvas
// page with no text still saves its diagram that way.
const CANVAS_FENCE_OPEN = "```trackr-canvas";
const CANVAS_FENCE_CLOSE = "```";

/** A canvas page's body as its text and its diagram's JSON. */
export function splitCanvasBody(body: string): { prose: string; diagram: string } {
  const lines = body.split("\n");
  // The last opening fence: the text above may hold fences of its own. JSON keeps
  // newlines inside strings escaped, so a bare closing fence can't be in the diagram.
  let open = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() === CANVAS_FENCE_OPEN) {
      open = i;
      break;
    }
  }
  if (open >= 0) {
    let close = open + 1;
    while (close < lines.length && lines[close].trim() !== CANVAS_FENCE_CLOSE) close += 1;
    const above = lines.slice(0, open).join("\n").trim();
    const below = lines.slice(close + 1).join("\n").trim();
    const prose = above && below ? `${above}\n\n${below}` : above || below;
    return { prose, diagram: lines.slice(open + 1, close).join("\n") };
  }
  if (body.trim().startsWith("{")) {
    // Text appended after an older diagram-only body (an API append) is text, not
    // part of the diagram: the diagram ends at the last "}" line that closes it.
    if (parses(body)) return { prose: "", diagram: body };
    for (let end = lines.length - 1; end > 0; end -= 1) {
      if (lines[end].trim() !== "}") continue;
      const diagram = lines.slice(0, end + 1).join("\n");
      if (parses(diagram)) return { prose: lines.slice(end + 1).join("\n").trim(), diagram };
    }
    return { prose: "", diagram: body };
  }
  return { prose: body, diagram: "" };
}

function parses(json: string): boolean {
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
}

/** The body for a canvas page's text and diagram; just the JSON when there is no text. */
export function joinCanvasBody(prose: string, diagram: string): string {
  const text = prose.trim();
  if (!text) return diagram;
  const json = diagram.trim() ? diagram.trim() : EMPTY_DIAGRAM;
  return `${text}\n\n${CANVAS_FENCE_OPEN}\n${json}\n${CANVAS_FENCE_CLOSE}\n`;
}

export function canvasFileDisplayTitle(filePath: string): string {
  const leaf = (filePath || "").split("/").pop() || filePath || "Untitled";
  return leaf.replace(/\.(md|markdown|canvas)$/i, "").trim() || "Untitled";
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif)(?:[?#].*)?$/i;

/** Returns true if a file card path or URL points to an image asset. */
export function isCanvasImagePath(path: string): boolean {
  const clean = (path || "").trim();
  if (!clean) return false;
  return IMAGE_EXT_RE.test(clean) || /^data:image\//i.test(clean);
}

interface RawCanvasNodeLike {
  type?: unknown;
  text?: unknown;
  file?: unknown;
  subpath?: unknown;
  label?: unknown;
  url?: unknown;
}

interface RawCanvasEdgeLike {
  label?: unknown;
}

function parseRawCanvasJson(raw: string): { nodes: RawCanvasNodeLike[]; edges: RawCanvasEdgeLike[] } {
  if (!raw || !raw.trim()) return { nodes: [], edges: [] };
  const { diagram } = splitCanvasBody(raw);
  const src = diagram.trim();
  if (!src) return { nodes: [], edges: [] };
  try {
    const parsed = JSON.parse(src) as { nodes?: unknown; edges?: unknown };
    return {
      nodes: Array.isArray(parsed?.nodes) ? (parsed.nodes as RawCanvasNodeLike[]) : [],
      edges: Array.isArray(parsed?.edges) ? (parsed.edges as RawCanvasEdgeLike[]) : [],
    };
  } catch {
    return { nodes: [], edges: [] };
  }
}

/** Lightweight counts for canvas header stats & empty check without importing full canvasDiagram.ts. */
export function canvasQuickStats(rawDiagramJson: string): {
  cards: number;
  groups: number;
  edges: number;
  totalNodes: number;
} {
  const { nodes, edges } = parseRawCanvasJson(rawDiagramJson);
  let cards = 0;
  let groups = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i]?.type === "group") groups++;
    else cards++;
  }
  return { cards, groups, edges: edges.length, totalNodes: nodes.length };
}

/** Lightweight summary lines for transcluded canvas cards without importing full `canvasDiagram.ts`. */
export function canvasSummaryLines(rawBody: string, maxItems = 6): string[] {
  const { nodes, edges } = parseRawCanvasJson(rawBody);
  const lines: string[] = [
    `❖ Spatial diagram · ${nodes.length} ${nodes.length === 1 ? "card" : "cards"}, ${edges.length} ${edges.length === 1 ? "link" : "links"}`,
  ];
  for (let i = 0; i < nodes.length && i < maxItems; i++) {
    const cn = nodes[i];
    const raw =
      (typeof cn.text === "string" && cn.text) ||
      (typeof cn.label === "string" && cn.label) ||
      (typeof cn.file === "string" && cn.file) ||
      (typeof cn.url === "string" && cn.url) ||
      "";
    const firstLine = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (firstLine) lines.push(`• ${firstLine}`);
  }
  return lines;
}

const CANVAS_WIKILINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;

/**
 * Extract human-readable text from a canvas page (prose + cards + groups + edge labels)
 * so global search indexes meaningful content instead of raw JSON keys or hex colors.
 */
export function extractCanvasSearchableText(rawBody: string): string {
  if (!rawBody || !rawBody.trim()) return "";
  const { prose, diagram } = splitCanvasBody(rawBody);
  const parts: string[] = [];
  if (prose.trim()) parts.push(prose.trim());
  if (diagram.trim()) {
    const doc = parseRawCanvasJson(diagram);
    for (const n of doc.nodes) {
      if (n.type === "text" && typeof n.text === "string" && n.text.trim()) parts.push(n.text.trim());
      else if (n.type === "file" && typeof n.file === "string" && n.file.trim()) {
        const title = canvasFileDisplayTitle(n.file);
        parts.push(typeof n.subpath === "string" && n.subpath ? `${title} ${n.subpath}` : title);
      } else if (n.type === "group" && typeof n.label === "string" && n.label.trim()) {
        parts.push(n.label.trim());
      } else if (n.type === "link" && typeof n.url === "string" && n.url.trim()) {
        parts.push(n.url.trim());
      }
    }
    for (const e of doc.edges) {
      if (typeof e.label === "string" && e.label.trim()) parts.push(e.label.trim());
    }
  }
  return parts.join("\n");
}

/**
 * Extract all vault page titles referenced by a canvas page:
 * linked `file` cards (excluding images) + `[[wikilinks]]` inside text cards and prose.
 */
export function extractCanvasLinkedTitles(rawBody: string): string[] {
  if (!rawBody || !rawBody.trim()) return [];
  const { prose, diagram } = splitCanvasBody(rawBody);
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(clean);
    }
  };
  const scanWikilinks = (text: string) => {
    if (!text || !text.includes("[[")) return;
    CANVAS_WIKILINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CANVAS_WIKILINK_RE.exec(text)) !== null) {
      const target = m[1].trim();
      if (target && !isCanvasImagePath(target)) push(target);
    }
  };
  scanWikilinks(prose);
  if (diagram.trim()) {
    const doc = parseRawCanvasJson(diagram);
    for (const n of doc.nodes) {
      if (n.type === "file" && typeof n.file === "string" && n.file.trim() && !isCanvasImagePath(n.file)) {
        push(canvasFileDisplayTitle(n.file));
      } else if (n.type === "text" && typeof n.text === "string" && n.text) {
        scanWikilinks(n.text);
      }
    }
  }
  return out;
}
