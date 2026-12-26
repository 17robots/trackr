import type { TrackrNode } from "./api";
import type { ChronicleItem } from "./chronicleEngine";

/** Overlays a hydrated body onto a `body_omitted` node when present in the local hydration map. */
export function resolveNodeWithHydratedBody(
  node: TrackrNode,
  hydratedBodies: ReadonlyMap<number, string>,
): TrackrNode {
  const body = hydratedBodies.get(node.id);
  if (body === undefined) return node;
  if (!node.body_omitted && node.body_md === body) return node;
  return { ...node, body_md: body, body_omitted: false };
}

/** Matches Chronicle items against a search query across title, date, era, visible props, and hydrated bodies. */
export function matchChronicleSearchItems(
  items: readonly ChronicleItem[],
  query: string,
  visibleCols: readonly string[],
  hydratedBodies?: ReadonlyMap<number, string>,
  limit = 20,
): ChronicleItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, Math.min(14, limit));
  const out: ChronicleItem[] = [];
  for (const it of items) {
    const title = (it.node.title || "").toLowerCase();
    const date = it.dateLabel.toLowerCase();
    const era = it.era.toLowerCase();
    let matched = title.includes(q) || date.includes(q) || era.includes(q);
    if (!matched) {
      for (const col of visibleCols) {
        const v = it.node.props?.[col];
        if (v !== undefined && v !== null && String(v).toLowerCase().includes(q)) {
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      const body = hydratedBodies?.get(it.node.id) ?? it.node.body_md;
      if (body && body.toLowerCase().includes(q)) {
        matched = true;
      }
    }
    if (matched) {
      out.push(it);
      if (out.length >= limit) break;
    }
  }
  return out;
}
