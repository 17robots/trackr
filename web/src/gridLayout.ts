import type { ContainerBlock } from "./api";

export type DropZone = "above" | "below" | "left" | "right";
export type LayoutColumn = ContainerBlock[];
export type LayoutRow = LayoutColumn[];

export function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function groupIntoLayout(blocks: ContainerBlock[]): LayoutRow[] {
  const byY = new Map<number, ContainerBlock[]>();
  for (const b of blocks) {
    const list = byY.get(b.y) ?? [];
    list.push(b);
    byY.set(b.y, list);
  }
  return Array.from(byY.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, rowList]) => {
      const byX = new Map<number, ContainerBlock[]>();
      for (const b of rowList) {
        const col = byX.get(b.x) ?? [];
        col.push(b);
        byX.set(b.x, col);
      }
      return Array.from(byX.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, col]) => [...col].sort((a, b) => a.h - b.h || a.id - b.id));
    });
}

/** Equal column widths out of 12 for a row of `count` columns. */
export function evenWidths(count: number): number[] {
  if (count <= 1) return [12];
  if (count === 2) return [6, 6];
  if (count === 3) return [4, 4, 4];
  return [3, 3, 3, 3];
}
