// Lightweight, zero-dependency, offline-first Mermaid SVG renderer for Trackr.
// Supports flowchart/graph (TD/TB/LR/RL/BT), sequenceDiagram, stateDiagram, and pie.

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

type NodeShape = "rect" | "round" | "stadium" | "diamond" | "circle";

interface FlowNode {
  id: string;
  label: string;
  shape: NodeShape;
}

interface FlowEdge {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
  thick: boolean;
  arrow: boolean;
}

const FLOW_PALETTE = [
  "#60a5fa",
  "#34d399",
  "#f472b6",
  "#fbbf24",
  "#a78bfa",
  "#22d3ee",
  "#fb923c",
  "#f87171",
];

function parseNodeToken(raw: string): FlowNode | null {
  const s = raw.trim();
  if (!s) return null;
  if (s === "[*]") return { id: "__start_end__", label: "", shape: "circle" };

  // Order matters: longest delimiters first
  const patterns: Array<[RegExp, NodeShape]> = [
    [/^([A-Za-z0-9_.-]+)\(\((.+)\)\)$/, "circle"],
    [/^([A-Za-z0-9_.-]+)\(\[(.+)\]\)$/, "stadium"],
    [/^([A-Za-z0-9_.-]+)\[\[(.+)\]\]$/, "rect"],
    [/^([A-Za-z0-9_.-]+)\[\((.+)\)\]$/, "round"],
    [/^([A-Za-z0-9_.-]+)\{(.+)\}$/, "diamond"],
    [/^([A-Za-z0-9_.-]+)\((.+)\)$/, "round"],
    [/^([A-Za-z0-9_.-]+)\[(.+)\]$/, "rect"],
    [/^([A-Za-z0-9_.-]+)$/, "rect"],
  ];

  for (const [re, shape] of patterns) {
    const m = s.match(re);
    if (m) {
      return {
        id: m[1],
        label: m[2] !== undefined ? unquote(m[2]) : m[1],
        shape,
      };
    }
  }
  return null;
}

function renderFlowchartSvg(lines: string[], direction: string): string {
  const dir = direction.toUpperCase();
  const horizontal = dir === "LR" || dir === "RL";
  const reversed = dir === "RL" || dir === "BT";

  const nodes = new Map<string, FlowNode>();
  const order: string[] = [];
  const edges: FlowEdge[] = [];

  const upsertNode = (n: FlowNode) => {
    const existing = nodes.get(n.id);
    if (!existing) {
      nodes.set(n.id, n);
      order.push(n.id);
    } else if (existing.label === existing.id && n.label !== n.id) {
      existing.label = n.label;
      existing.shape = n.shape;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/%%.*$/, "").trim();
    if (!line || /^(subgraph|end|classDef|class|style|linkStyle|click)\b/i.test(line)) continue;

    // Match edge forms: A -->|label| B, A -- label --> B, A -.-> B, A ==> B, A --- B
    const edgeRe =
      /^(.+?)\s*(?:--\s*([^->|]+?)\s*(-->|---|-\.->|==>)|(-->|---|-\.->|==>)(?:\|([^|]+)\|)?)\s*(.+)$/;
    const em = line.match(edgeRe);
    if (em) {
      const left = parseNodeToken(em[1]);
      const right = parseNodeToken(em[6]);
      const op = (em[3] || em[4] || "-->").trim();
      const label = unquote(em[2] || em[5] || "");
      if (left && right) {
        upsertNode(left);
        upsertNode(right);
        edges.push({
          from: left.id,
          to: right.id,
          label,
          dashed: op.includes("."),
          thick: op.includes("="),
          arrow: op.includes(">"),
        });
        continue;
      }
    }

    const solo = parseNodeToken(line);
    if (solo) upsertNode(solo);
  }

  if (nodes.size === 0) return "";

  // Assign layers via longest-path BFS from roots (cycle-safe)
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of order) {
    indeg.set(id, 0);
    adj.set(id, []);
  }
  for (const e of edges) {
    adj.get(e.from)?.push(e.to);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }

  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const id of order) {
    if ((indeg.get(id) ?? 0) === 0) {
      layer.set(id, 0);
      queue.push(id);
    }
  }
  if (queue.length === 0 && order.length > 0) {
    layer.set(order[0], 0);
    queue.push(order[0]);
  }

  let guard = 0;
  while (queue.length > 0 && guard < order.length * 6) {
    guard++;
    const cur = queue.shift()!;
    const curL = layer.get(cur) ?? 0;
    for (const nxt of adj.get(cur) ?? []) {
      const prev = layer.get(nxt);
      if (prev === undefined || (prev < curL + 1 && curL + 1 < order.length)) {
        layer.set(nxt, curL + 1);
        queue.push(nxt);
      }
    }
  }
  for (const id of order) {
    if (!layer.has(id)) layer.set(id, 0);
  }

  const maxLayer = Math.max(0, ...Array.from(layer.values()));
  if (reversed) {
    for (const id of order) layer.set(id, maxLayer - (layer.get(id) ?? 0));
  }

  const layers: FlowNode[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const id of order) {
    layers[layer.get(id) ?? 0].push(nodes.get(id)!);
  }

  const nodeW = (n: FlowNode) =>
    n.shape === "circle"
      ? 42
      : Math.max(96, Math.min(220, n.label.length * 7.6 + 34));
  const nodeH = (n: FlowNode) => (n.shape === "diamond" ? 54 : n.shape === "circle" ? 42 : 40);

  const gapMain = horizontal ? 74 : 58;
  const gapCross = horizontal ? 24 : 28;
  const pad = 24;

  const pos = new Map<string, { x: number; y: number; w: number; h: number }>();

  if (!horizontal) {
    const layerWidths = layers.map(
      (grp) => grp.reduce((s, n) => s + nodeW(n), 0) + Math.max(0, grp.length - 1) * gapCross,
    );
    const totalW = Math.max(240, ...layerWidths) + pad * 2;
    let y = pad;
    for (let li = 0; li < layers.length; li++) {
      const grp = layers[li];
      const maxH = Math.max(40, ...grp.map(nodeH));
      let x = (totalW - layerWidths[li]) / 2;
      for (const n of grp) {
        const w = nodeW(n);
        const h = nodeH(n);
        pos.set(n.id, { x, y: y + (maxH - h) / 2, w, h });
        x += w + gapCross;
      }
      y += maxH + gapMain;
    }
    const totalH = Math.max(110, y - gapMain + pad);
    return buildFlowSvgMarkup(nodes, edges, pos, totalW, totalH, false);
  } else {
    const layerHeights = layers.map(
      (grp) => grp.reduce((s, n) => s + nodeH(n), 0) + Math.max(0, grp.length - 1) * gapCross,
    );
    const totalH = Math.max(120, ...layerHeights) + pad * 2;
    let x = pad;
    for (let li = 0; li < layers.length; li++) {
      const grp = layers[li];
      const maxW = Math.max(96, ...grp.map(nodeW));
      let y = (totalH - layerHeights[li]) / 2;
      for (const n of grp) {
        const w = nodeW(n);
        const h = nodeH(n);
        pos.set(n.id, { x: x + (maxW - w) / 2, y, w, h });
        y += h + gapCross;
      }
      x += maxW + gapMain;
    }
    const totalW = Math.max(260, x - gapMain + pad);
    return buildFlowSvgMarkup(nodes, edges, pos, totalW, totalH, true);
  }
}

function buildFlowSvgMarkup(
  nodes: Map<string, FlowNode>,
  edges: FlowEdge[],
  pos: Map<string, { x: number; y: number; w: number; h: number }>,
  width: number,
  height: number,
  horizontal: boolean,
): string {
  const edgeEls: string[] = [];
  for (const e of edges) {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) continue;
    const ax = a.x + a.w / 2;
    const ay = a.y + a.h / 2;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;

    let x1 = ax;
    let y1 = ay;
    let x2 = bx;
    let y2 = by;

    if (horizontal) {
      if (bx >= ax) {
        x1 = a.x + a.w;
        x2 = b.x;
      } else {
        x1 = a.x;
        x2 = b.x + b.w;
      }
    } else {
      if (by >= ay) {
        y1 = a.y + a.h;
        y2 = b.y;
      } else {
        y1 = a.y;
        y2 = b.y + b.h;
      }
    }

    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const d = horizontal
      ? `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
      : `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
    const dash = e.dashed ? ` stroke-dasharray="5 4"` : "";
    const sw = e.thick ? "2.5" : "1.6";
    const marker = e.arrow ? ` marker-end="url(#mmd-arrow)"` : "";
    edgeEls.push(
      `<path d="${d}" fill="none" stroke="var(--muted)" stroke-width="${sw}"${dash}${marker} />`,
    );
    if (e.label) {
      const lw = Math.max(32, e.label.length * 6.8 + 14);
      edgeEls.push(
        `<rect x="${mx - lw / 2}" y="${my - 10}" width="${lw}" height="20" rx="5" fill="var(--surface)" stroke="var(--border)" stroke-width="1" />`,
        `<text x="${mx}" y="${my + 3.5}" text-anchor="middle" font-size="11" fill="var(--text-soft)">${escXml(e.label)}</text>`,
      );
    }
  }

  const nodeEls: string[] = [];
  for (const n of nodes.values()) {
    const p = pos.get(n.id);
    if (!p) continue;
    const cx = p.x + p.w / 2;
    const cy = p.y + p.h / 2;
    if (n.shape === "diamond") {
      const pts = `${cx},${p.y} ${p.x + p.w},${cy} ${cx},${p.y + p.h} ${p.x},${cy}`;
      nodeEls.push(
        `<polygon points="${pts}" fill="var(--surface-2)" stroke="var(--accent)" stroke-width="1.6" />`,
      );
    } else if (n.shape === "circle") {
      const r = Math.min(p.w, p.h) / 2;
      const fill = n.id === "__start_end__" ? "var(--accent)" : "var(--surface-2)";
      nodeEls.push(
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="var(--accent)" stroke-width="1.6" />`,
      );
    } else {
      const rx = n.shape === "stadium" ? p.h / 2 : n.shape === "round" ? 10 : 6;
      nodeEls.push(
        `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${rx}" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5" />`,
      );
    }
    if (n.label) {
      const display = n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label;
      nodeEls.push(
        `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12.5" font-weight="500" fill="var(--text)">${escXml(display)}</text>`,
      );
    }
  }

  return `<svg class="md-mermaid-svg" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" role="img" aria-label="Mermaid flowchart">
  <defs>
    <marker id="mmd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--muted)" />
    </marker>
  </defs>
  ${edgeEls.join("\n  ")}
  ${nodeEls.join("\n  ")}
</svg>`;
}

function renderSequenceSvg(lines: string[]): string {
  const participants: Array<{ id: string; label: string }> = [];
  const pIndex = new Map<string, number>();
  const ensureP = (id: string, label?: string) => {
    const clean = id.trim();
    if (!clean) return -1;
    if (!pIndex.has(clean)) {
      pIndex.set(clean, participants.length);
      participants.push({ id: clean, label: label?.trim() || clean });
    } else if (label?.trim()) {
      participants[pIndex.get(clean)!].label = label.trim();
    }
    return pIndex.get(clean)!;
  };

  interface SeqMsg {
    from: number;
    to: number;
    text: string;
    dashed: boolean;
  }
  const msgs: SeqMsg[] = [];

  for (const raw of lines) {
    const line = raw.replace(/%%.*$/, "").trim();
    if (!line) continue;
    const pm = line.match(/^(?:participant|actor)\s+([^\s]+)(?:\s+as\s+(.+))?$/i);
    if (pm) {
      ensureP(pm[1], pm[2]);
      continue;
    }
    const mm = line.match(/^([^:-]+?)\s*(-->>|->>|-->|->|--x|-x)\s*([^:]+?)\s*:\s*(.*)$/);
    if (mm) {
      const fi = ensureP(mm[1]);
      const ti = ensureP(mm[3]);
      if (fi >= 0 && ti >= 0) {
        msgs.push({
          from: fi,
          to: ti,
          text: mm[4].trim(),
          dashed: mm[2].startsWith("--"),
        });
      }
    }
  }

  if (participants.length === 0) return "";
  const colW = 152;
  const padX = 32;
  const topY = 20;
  const boxH = 34;
  const rowH = 42;
  const width = Math.max(260, participants.length * colW + padX * 2);
  const bodyH = Math.max(1, msgs.length) * rowH + 26;
  const height = topY + boxH + bodyH + boxH + 20;
  const cxOf = (idx: number) => padX + idx * colW + colW / 2;

  const els: string[] = [];
  for (let i = 0; i < participants.length; i++) {
    const cx = cxOf(i);
    const w = Math.min(132, Math.max(78, participants[i].label.length * 7.5 + 24));
    const botY = topY + boxH + bodyH;
    els.push(
      `<line x1="${cx}" y1="${topY + boxH}" x2="${cx}" y2="${botY}" stroke="var(--border-strong)" stroke-dasharray="4 4" stroke-width="1.3" />`,
      `<rect x="${cx - w / 2}" y="${topY}" width="${w}" height="${boxH}" rx="7" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5" />`,
      `<text x="${cx}" y="${topY + 21}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--text)">${escXml(participants[i].label)}</text>`,
      `<rect x="${cx - w / 2}" y="${botY}" width="${w}" height="${boxH}" rx="7" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5" />`,
      `<text x="${cx}" y="${botY + 21}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--text)">${escXml(participants[i].label)}</text>`,
    );
  }

  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const y = topY + boxH + 26 + i * rowH;
    const x1 = cxOf(m.from);
    const x2 = cxOf(m.to);
    const dash = m.dashed ? ` stroke-dasharray="5 4"` : "";
    if (m.from === m.to) {
      els.push(
        `<path d="M ${x1} ${y - 6} H ${x1 + 42} V ${y + 12} H ${x1}" fill="none" stroke="var(--accent)" stroke-width="1.6"${dash} marker-end="url(#mmd-seq-arrow)" />`,
        `<text x="${x1 + 48}" y="${y + 6}" font-size="11.5" fill="var(--text-soft)">${escXml(m.text)}</text>`,
      );
    } else {
      const mx = (x1 + x2) / 2;
      els.push(
        `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="var(--accent)" stroke-width="1.6"${dash} marker-end="url(#mmd-seq-arrow)" />`,
        `<text x="${mx}" y="${y - 7}" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">${escXml(m.text)}</text>`,
      );
    }
  }

  return `<svg class="md-mermaid-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Mermaid sequence diagram">
  <defs>
    <marker id="mmd-seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
    </marker>
  </defs>
  ${els.join("\n  ")}
</svg>`;
}

function renderPieSvg(lines: string[]): string {
  let title = "";
  const slices: Array<{ label: string; value: number }> = [];
  for (const raw of lines) {
    const line = raw.replace(/%%.*$/, "").trim();
    if (!line) continue;
    const tm = line.match(/^title\s+(.+)$/i);
    if (tm) {
      title = tm[1].trim();
      continue;
    }
    const sm = line.match(/^"([^"]+)"\s*:\s*([0-9]+(?:\.[0-9]+)?)$/);
    if (sm) {
      const val = Number(sm[2]);
      if (Number.isFinite(val) && val > 0) slices.push({ label: sm[1], value: val });
    }
  }
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (total <= 0) return "";

  const r = 74;
  const cx = 104;
  const cy = title ? 116 : 96;
  const legendX = 210;
  const width = 420;
  const height = Math.max(cy + r + 24, (title ? 46 : 24) + slices.length * 24 + 16);

  const els: string[] = [];
  if (title) {
    els.push(
      `<text x="${width / 2}" y="22" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">${escXml(title)}</text>`,
    );
  }

  let angle = -Math.PI / 2;
  for (let i = 0; i < slices.length; i++) {
    const sl = slices[i];
    const frac = sl.value / total;
    const sweep = frac * Math.PI * 2;
    const color = FLOW_PALETTE[i % FLOW_PALETTE.length];
    if (slices.length === 1) {
      els.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" />`);
    } else {
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(angle + sweep);
      const y2 = cy + r * Math.sin(angle + sweep);
      const large = sweep > Math.PI ? 1 : 0;
      els.push(
        `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${color}" stroke="var(--surface)" stroke-width="1.5" />`,
      );
    }
    angle += sweep;

    const ly = (title ? 52 : 30) + i * 24;
    const pct = Math.round(frac * 100);
    els.push(
      `<rect x="${legendX}" y="${ly - 10}" width="12" height="12" rx="3" fill="${color}" />`,
      `<text x="${legendX + 18}" y="${ly}" font-size="12" fill="var(--text-soft)">${escXml(sl.label)} (${pct}%)</text>`,
    );
  }

  return `<svg class="md-mermaid-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Mermaid pie chart">
  ${els.join("\n  ")}
</svg>`;
}

export interface MermaidRenderResult {
  svg: string | null;
  error: string | null;
}

/** Renders supported Mermaid diagram code synchronously to clean themed SVG. */
export function renderMermaidSvg(code: string): MermaidRenderResult {
  const rawLines = code.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("%%"));
  if (rawLines.length === 0) return { svg: null, error: "Empty mermaid diagram" };
  const head = rawLines[0];
  const rest = rawLines.slice(1);

  const flowM = head.match(/^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/i);
  if (flowM || /^(?:flowchart|graph)$/i.test(head)) {
    const svg = renderFlowchartSvg(rest, flowM ? flowM[1] : "TD");
    return svg ? { svg, error: null } : { svg: null, error: "Add nodes or edges (e.g. A[Start] --> B[Done])" };
  }
  if (/^sequenceDiagram\b/i.test(head)) {
    const svg = renderSequenceSvg(rest);
    return svg ? { svg, error: null } : { svg: null, error: "Add messages (e.g. Alice->>Bob: Hello)" };
  }
  if (/^stateDiagram(?:-v2)?\b/i.test(head)) {
    const normalized = rest.map((l) => {
      const m = l.match(/^(.+?)\s*-->\s*([^:]+?)(?:\s*:\s*(.+))?$/);
      if (!m) return l;
      const lbl = m[3]?.trim();
      return lbl ? `${m[1].trim()} -->|${lbl}| ${m[2].trim()}` : `${m[1].trim()} --> ${m[2].trim()}`;
    });
    const svg = renderFlowchartSvg(normalized, "TD");
    return svg ? { svg, error: null } : { svg: null, error: "Add state transitions (e.g. [*] --> Active)" };
  }
  if (/^pie\b/i.test(head)) {
    const inlineTitle = head.match(/^pie(?:\s+showData)?\s+title\s+(.+)$/i);
    const svg = renderPieSvg(inlineTitle ? [`title ${inlineTitle[1]}`, ...rest] : rest);
    return svg ? { svg, error: null } : { svg: null, error: 'Add slices (e.g. "Done" : 75)' };
  }

  return {
    svg: null,
    error: `Diagram type "${head.split(/\s+/)[0]}" — supported: flowchart/graph, sequenceDiagram, stateDiagram, pie`,
  };
}
