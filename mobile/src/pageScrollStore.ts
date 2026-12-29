import { useSyncExternalStore } from "react";

export interface PageHeaderStoreState {
  canEditToggle: boolean;
  bodyUnavailable: boolean;
  uploading: boolean;
  viewerCount: number;
  singleViewerName?: string;
  titleScrolledPast?: boolean;
}

const DEFAULT_HEADER_STATE: PageHeaderStoreState = {
  canEditToggle: false,
  bodyUnavailable: false,
  uploading: false,
  viewerCount: 0,
  titleScrolledPast: false,
};

let activeHeadingSlug = "";
const headingListeners = new Set<() => void>();

let pageHeaderState: PageHeaderStoreState = DEFAULT_HEADER_STATE;
const headerListeners = new Set<() => void>();

const NOOP_SUBSCRIBE = () => () => {};
const EMPTY_HEADING = () => "";

export function getActiveHeadingSlug(): string {
  return activeHeadingSlug;
}

export function setActiveHeadingSlugStore(slug: string): void {
  const next = slug || "";
  if (next === activeHeadingSlug) return;
  activeHeadingSlug = next;
  for (const fn of headingListeners) fn();
}

export function subscribeActiveHeadingSlug(listener: () => void): () => void {
  headingListeners.add(listener);
  return () => {
    headingListeners.delete(listener);
  };
}

/** Subscribes to active heading slug only when `enabled` is true (e.g. RightInspectorDrawer open). */
export function useActiveHeadingSlug(enabled = true): string {
  return useSyncExternalStore(
    enabled ? subscribeActiveHeadingSlug : NOOP_SUBSCRIBE,
    enabled ? getActiveHeadingSlug : EMPTY_HEADING,
    EMPTY_HEADING,
  );
}

export function getPageHeaderState(): PageHeaderStoreState {
  return pageHeaderState;
}

export function setPageHeaderStateStore(next: PageHeaderStoreState): void {
  const cur = pageHeaderState;
  if (
    cur.canEditToggle === next.canEditToggle &&
    cur.bodyUnavailable === next.bodyUnavailable &&
    cur.uploading === next.uploading &&
    cur.viewerCount === next.viewerCount &&
    cur.singleViewerName === next.singleViewerName &&
    Boolean(cur.titleScrolledPast) === Boolean(next.titleScrolledPast)
  ) {
    return;
  }
  pageHeaderState = next;
  for (const fn of headerListeners) fn();
}

export function subscribePageHeaderState(listener: () => void): () => void {
  headerListeners.add(listener);
  return () => {
    headerListeners.delete(listener);
  };
}

export function usePageHeaderState(): PageHeaderStoreState {
  return useSyncExternalStore(
    subscribePageHeaderState,
    getPageHeaderState,
    () => DEFAULT_HEADER_STATE,
  );
}

export function resetPageScrollStore(): void {
  setActiveHeadingSlugStore("");
  setPageHeaderStateStore(DEFAULT_HEADER_STATE);
}
