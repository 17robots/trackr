// Minimal registry for the workspace batched node-body loader (`client.getNodeBodies`).
// Split out of `reportStudio/evaluate.ts` so `App.tsx` can register the fetcher at boot
// without eagerly pulling `reportStudio/evaluate.ts` and `formulas.ts` into the entry chunk.

export type BatchBodyFetcher = (wsId: number, ids: readonly number[]) => Promise<Map<number, string>>;

let registeredBodyFetcher: BatchBodyFetcher | null = null;

/** Registers the workspace batched node-body loader for Report Studio & Chronicle. */
export function setNodeBodyFetcher(fn: BatchBodyFetcher | null): void {
  registeredBodyFetcher = fn;
}

export function getNodeBodyFetcher(): BatchBodyFetcher | null {
  return registeredBodyFetcher;
}
