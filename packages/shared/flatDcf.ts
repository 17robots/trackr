// Lossless flat `key = value` DCF parser & encoder shared between web and mobile.
// Uses a bounded LRU cache so repeated block config_dcf reads avoid re-parsing.

const FLAT_DCF_CACHE_MAX = 512;
const flatDcfCache = new Map<string, Record<string, string>>();

/** Lossless flat `key = value` parser for block `config_dcf` (bounded LRU cached). */
export function parseFlatDcf(text: string): Record<string, string> {
  if (!text) return {};
  const hit = flatDcfCache.get(text);
  if (hit) {
    flatDcfCache.delete(text);
    flatDcfCache.set(text, hit);
    return { ...hit };
  }
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      let decoded = "";
      for (let i = 1; i < rawVal.length - 1; i++) {
        const ch = rawVal[i];
        if (ch === "\\" && i + 1 < rawVal.length - 1) {
          const next = rawVal[++i];
          if (next === "n") decoded += "\n";
          else if (next === "t") decoded += "\t";
          else decoded += next;
        } else {
          decoded += ch;
        }
      }
      out[key] = decoded;
    } else {
      out[key] = rawVal;
    }
  }
  if (flatDcfCache.size >= FLAT_DCF_CACHE_MAX) {
    const first = flatDcfCache.keys().next().value;
    if (first !== undefined) flatDcfCache.delete(first);
  }
  flatDcfCache.set(text, out);
  return { ...out };
}

/** A DCF string literal: quoted, with backslashes and quotes escaped. */
export function quoteDcfString(v: string): string {
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Lossless flat `key = value` encoder for block `config_dcf`. */
export function encodeFlatDcf(map: Record<string, string>): string {
  return Object.entries(map)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => {
      const bare = /^[A-Za-z0-9_./-]+$/.test(v);
      if (bare) return `${k} = ${v}`;
      const escaped = v
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n");
      return `${k} = "${escaped}"`;
    })
    .join("\n");
}
