// How a canvas page keeps its text and its diagram in one body (body_md).
// Kept apart from canvasDiagram.ts so pageView.ts can read it without an import cycle.

/** An empty diagram, as serializeCanvasDocument writes it. */
const EMPTY_DIAGRAM = JSON.stringify({ nodes: [], edges: [] }, null, "\t");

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
