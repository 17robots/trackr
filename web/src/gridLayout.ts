// Row layout helpers shared by the body rows and their drag and drop.

export type DropZone = "above" | "below" | "left" | "right";

/** Equal column widths out of 12 for a row of `count` columns. */
export function evenWidths(count: number): number[] {
  if (count <= 1) return [12];
  if (count === 2) return [6, 6];
  if (count === 3) return [4, 4, 4];
  return [3, 3, 3, 3];
}
