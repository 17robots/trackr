export interface MobileTab {
  id: string;
  nodeId: number | null;
  backStack: number[];
  forwardStack?: number[];
  expandedBlockId?: number | null;
}

const MAX_HISTORY_DEPTH = 25;

export function pushTabHistory(tab: MobileTab, nextNodeId: number): MobileTab {
  if (tab.nodeId === nextNodeId) {
    return tab.expandedBlockId != null ? { ...tab, expandedBlockId: null } : tab;
  }
  const nextBack =
    tab.nodeId !== null
      ? [...tab.backStack.slice(-(MAX_HISTORY_DEPTH - 1)), tab.nodeId]
      : tab.backStack;
  return {
    ...tab,
    nodeId: nextNodeId,
    backStack: nextBack,
    forwardStack: [],
    expandedBlockId: null,
  };
}

export function stepTabBack(
  tab: MobileTab,
  opts: {
    isValidNode: (nodeId: number) => boolean;
    collapseExpandedBlock?: boolean;
    fallbackParentId?: number | null;
  },
): MobileTab {
  if (opts.collapseExpandedBlock && tab.expandedBlockId != null) {
    return { ...tab, expandedBlockId: null };
  }

  const nextBack = [...tab.backStack];
  let prevNodeId: number | null = null;
  let foundValid = false;
  while (nextBack.length > 0) {
    const candidate = nextBack.pop();
    if (candidate === undefined) break;
    if (opts.isValidNode(candidate)) {
      prevNodeId = candidate;
      foundValid = true;
      break;
    }
  }

  if (!foundValid) {
    if (
      opts.fallbackParentId != null &&
      opts.fallbackParentId !== tab.nodeId &&
      opts.isValidNode(opts.fallbackParentId)
    ) {
      const nextForward =
        tab.nodeId !== null
          ? [...(tab.forwardStack ?? []).slice(-(MAX_HISTORY_DEPTH - 1)), tab.nodeId]
          : (tab.forwardStack ?? []);
      return {
        ...tab,
        nodeId: opts.fallbackParentId,
        backStack: nextBack,
        forwardStack: nextForward,
        expandedBlockId: null,
      };
    }
    return nextBack.length === tab.backStack.length ? tab : { ...tab, backStack: nextBack };
  }

  const nextForward =
    tab.nodeId !== null
      ? [...(tab.forwardStack ?? []).slice(-(MAX_HISTORY_DEPTH - 1)), tab.nodeId]
      : (tab.forwardStack ?? []);

  return {
    ...tab,
    nodeId: prevNodeId,
    backStack: nextBack,
    forwardStack: nextForward,
    expandedBlockId: null,
  };
}

export function stepTabForward(
  tab: MobileTab,
  opts: {
    isValidNode: (nodeId: number) => boolean;
  },
): MobileTab {
  const curForward = tab.forwardStack ?? [];
  if (curForward.length === 0) return tab;

  const nextForward = [...curForward];
  let nextNodeId: number | null = null;
  let foundValid = false;
  while (nextForward.length > 0) {
    const candidate = nextForward.pop();
    if (candidate === undefined) break;
    if (opts.isValidNode(candidate)) {
      nextNodeId = candidate;
      foundValid = true;
      break;
    }
  }

  if (!foundValid) {
    return nextForward.length === curForward.length ? tab : { ...tab, forwardStack: nextForward };
  }

  const nextBack =
    tab.nodeId !== null
      ? [...tab.backStack.slice(-(MAX_HISTORY_DEPTH - 1)), tab.nodeId]
      : tab.backStack;

  return {
    ...tab,
    nodeId: nextNodeId,
    backStack: nextBack,
    forwardStack: nextForward,
    expandedBlockId: null,
  };
}

export function pruneTabHistory(
  tab: MobileTab,
  keep: (nodeId: number) => boolean,
  fallbackNodeId?: number | null,
): MobileTab {
  const nodeRemoved = tab.nodeId !== null && !keep(tab.nodeId);
  return {
    ...tab,
    nodeId: nodeRemoved ? (fallbackNodeId ?? null) : tab.nodeId,
    backStack: (tab.backStack ?? []).filter(keep),
    forwardStack: (tab.forwardStack ?? []).filter(keep),
  };
}

export function remapTabHistoryId(tab: MobileTab, oldId: number, newId: number): MobileTab {
  return {
    ...tab,
    nodeId: tab.nodeId === oldId ? newId : tab.nodeId,
    backStack: (tab.backStack ?? []).map((id) => (id === oldId ? newId : id)),
    forwardStack: (tab.forwardStack ?? []).map((id) => (id === oldId ? newId : id)),
  };
}

export function hasValidHistoryEntry(
  stack: number[] | undefined,
  isValidNode: (nodeId: number) => boolean,
): boolean {
  if (!stack || stack.length === 0) return false;
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (isValidNode(stack[i])) return true;
  }
  return false;
}
