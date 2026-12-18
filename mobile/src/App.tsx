import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { trackrApi, TrackrHttpError } from "./api";
import { AutomationInputsSheet } from "./BlockWidgets";
import { BottomSheet } from "./BottomSheet";
import { loadCachedSnapshot, saveCachedSnapshot, updateCachedNodeBody } from "./cache";
import { ConnectScreen } from "./ConnectScreen";
import {
  loadFavoriteIds,
  loadRecentIds,
  loadSavedServers,
  pickReachableServerUrl,
  saveFavoriteIds,
  saveRecentIds,
  saveSavedServers,
} from "./hosts";
import {
  IconAlertCircle,
  IconCalendar,
  IconCheck,
  IconClock,
  IconDatabase,
  IconFileText,
  IconPlus,
  IconSearch,
} from "./Icons";
import { MobileNavBar } from "./MobileNavBar";
import { KnowledgeGraphModal } from "./PageExtrasModals";
import { PageScreen } from "./PageScreen";
import { PageSettingsModal } from "./PageSettingsModal";
import { QuickCaptureModal } from "./QuickCaptureModal";
import { SearchModal } from "./SearchModal";
import { ServerAdminModal } from "./ServerAdminModal";
import { SettingsModal } from "./SettingsModal";
import { DRAWER_WIDTH, SidebarDrawer } from "./SidebarDrawer";
import {
  enqueueMutation,
  removeMutation,
  useLiveDeltaSync,
  type QueuedMutation,
  type SyncConflict,
} from "./syncEngine";
import { TabBar, type MobileTab, type SaveStatus } from "./TabBar";
import { ThemeProvider, useTheme } from "./theme";
import { TrashModal } from "./TrashModal";
import {
  ActivityFeedModal,
  CommandPaletteModal,
  ConflictDiffModal,
  VaultHealthModal,
} from "./WorkspaceToolsModals";
import {
  automationNeedsInputs,
  encodeFlatDcf,
  formatRelativeDate,
  isCollectionBlock,
  isCollectionPage,
  isTemplateNode,
  isTrashedNode,
  parseAutomationBlock,
  parseFlatDcf,
  todayIso,
  type Automation,
  type Model,
  type ModelForm,
  type NewPageInput,
  type PageBlock,
  type PageView,
  type PropValue,
  type SavedServer,
  type ServerVault,
  type TrackrNode,
  type Workspace,
} from "./types";
import { VaultSwitcherSheet } from "./VaultSwitcherSheet";

let tabCounter = 1;
function makeTabId(): string {
  tabCounter += 1;
  return `tab-${Date.now().toString(36)}-${tabCounter}`;
}

function createInitialTab(nodeId: number | null = null): MobileTab {
  return { id: makeTabId(), nodeId, backStack: [] };
}

function TrackrMobileInner() {
  const { theme } = useTheme();
  const [booting, setBooting] = useState(true);
  const [servers, setServers] = useState<SavedServer[]>([]);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [pageSaveStatus, setPageSaveStatus] = useState<SaveStatus>("idle");

  // Vault / workspace data
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWsId, setActiveWsId] = useState<number>(0);
  const [nodes, setNodes] = useState<TrackrNode[]>([]);
  const [blocks, setBlocks] = useState<PageBlock[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [formsByModelId, setFormsByModelId] = useState<Record<string, ModelForm>>({});
  const [collectionRowsByBlockId, setCollectionRowsByBlockId] = useState<
    Record<number, TrackrNode[]>
  >({});

  // Multi-tab state
  const [tabs, setTabs] = useState<MobileTab[]>(() => [createInitialTab(null)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);

  // Navigation & Sidebar UI state
  const [loadingBodyId, setLoadingBodyId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [favoriteIds, setFavoriteIds] = useState<number[]>([]);
  const [recentIds, setRecentIds] = useState<number[]>([]);
  const [isEditingPage, setIsEditingPage] = useState(false);

  // Drawer & Bottom Sheets
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerAnim = useRef(new Animated.Value(0)).current;
  const [searchOpen, setSearchOpen] = useState(false);
  const [vaultSheetOpen, setVaultSheetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pageSettingsNodeId, setPageSettingsNodeId] = useState<number | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [vaultHealthOpen, setVaultHealthOpen] = useState(false);
  const [serverAdminOpen, setServerAdminOpen] = useState(false);
  const [activeConflict, setActiveConflict] = useState<{
    conflict: SyncConflict;
    mutation: QueuedMutation;
  } | null>(null);
  const [initialEventSeq, setInitialEventSeq] = useState<number>(0);
  const [connectSheetOpen, setConnectSheetOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureParentId, setCaptureParentId] = useState<number | null>(null);
  const [captureBlock, setCaptureBlock] = useState<PageBlock | null>(null);
  const [captureModel, setCaptureModel] = useState<string | null>(null);
  const [captureInitialProps, setCaptureInitialProps] = useState<Record<string, PropValue> | null>(
    null,
  );

  // Automation execution & toast feedback
  const [runningAutomationKey, setRunningAutomationKey] = useState<string | null>(null);
  const [pendingAutomation, setPendingAutomation] = useState<{
    automation: Automation;
    itemId?: number;
    itemIds?: number[];
  } | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "error" | "info" } | null>(
    null,
  );
  const toastAnim = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchingBodyIdsRef = useRef<Set<number>>(new Set());

  const bodiesCacheRef = useRef<Record<string, string>>({});
  const saveStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeServer = useMemo(
    () => servers.find((s) => s.id === activeServerId) ?? servers[0] ?? null,
    [servers, activeServerId],
  );
  const activeServerRef = useRef<SavedServer | null>(null);
  activeServerRef.current = activeServer;

  const activeWsIdRef = useRef<number>(0);
  activeWsIdRef.current = activeWsId;

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWsId) ?? workspaces[0] ?? null,
    [workspaces, activeWsId],
  );

  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );

  const selectedNodeId = activeTab?.nodeId ?? null;
  const selectedNode = useMemo(
    () => (selectedNodeId !== null ? nodesById.get(selectedNodeId) ?? null : null),
    [nodesById, selectedNodeId],
  );

  // Build ancestor breadcrumbs for the active page
  const breadcrumbs = useMemo(() => {
    if (!selectedNode) return [];
    const chain: TrackrNode[] = [];
    const seen = new Set<number>([selectedNode.id]);
    let curPid = selectedNode.parent_id;
    while (curPid !== null && !seen.has(curPid)) {
      const parent = nodesById.get(curPid);
      if (!parent || isTrashedNode(parent)) break;
      seen.add(parent.id);
      chain.unshift(parent);
      curPid = parent.parent_id;
    }
    return chain;
  }, [selectedNode, nodesById]);

  const handleSaveStatusChange = useCallback((status: SaveStatus) => {
    if (saveStatusTimerRef.current) {
      clearTimeout(saveStatusTimerRef.current);
      saveStatusTimerRef.current = null;
    }
    setPageSaveStatus(status);
    if (status === "saved") {
      saveStatusTimerRef.current = setTimeout(() => {
        setPageSaveStatus((cur) => (cur === "saved" ? "idle" : cur));
      }, 1800);
    }
  }, []);

  const showToast = useCallback(
    (message: string, tone: "ok" | "error" | "info" = "info") => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast({ message, tone });
      Animated.timing(toastAnim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
      toastTimerRef.current = setTimeout(() => {
        Animated.timing(toastAnim, {
          toValue: 0,
          duration: 200,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished) setToast(null);
        });
      }, 2800);
    },
    [toastAnim],
  );

  // Record a page visit in recentIds
  const recordRecent = useCallback(
    (nodeId: number) => {
      const srv = activeServerRef.current;
      if (!srv) return;
      const scopeKey = `${srv.id}:${srv.activeVault}`;
      setRecentIds((prev) => {
        const next = [nodeId, ...prev.filter((id) => id !== nodeId)].slice(0, 12);
        void saveRecentIds(scopeKey, next);
        return next;
      });
    },
    [],
  );

  const dismissRecent = useCallback((nodeId: number) => {
    const srv = activeServerRef.current;
    if (!srv) return;
    const scopeKey = `${srv.id}:${srv.activeVault}`;
    setRecentIds((prev) => {
      const next = prev.filter((id) => id !== nodeId);
      void saveRecentIds(scopeKey, next);
      return next;
    });
  }, []);

  // Tab navigation helpers
  const openNodeInCurrentTab = useCallback(
    (nodeId: number) => {
      recordRecent(nodeId);
      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== activeTabId) return t;
          if (t.nodeId === nodeId) return t;
          const nextStack =
            t.nodeId !== null ? [...t.backStack.slice(-24), t.nodeId] : t.backStack;
          return { ...t, nodeId, backStack: nextStack };
        }),
      );
    },
    [activeTabId, recordRecent],
  );

  const openNodeInNewTab = useCallback(
    (nodeId: number) => {
      recordRecent(nodeId);
      const nextTab = createInitialTab(nodeId);
      setTabs((prev) => [...prev, nextTab]);
      setActiveTabId(nextTab.id);
    },
    [recordRecent],
  );

  const openBlankNewTab = useCallback(() => {
    const nextTab = createInitialTab(null);
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
  }, []);

  const closeTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) {
          const fresh = createInitialTab(null);
          setActiveTabId(fresh.id);
          return [fresh];
        }
        const idx = prev.findIndex((t) => t.id === tabId);
        const remaining = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          const nextActive = remaining[Math.max(0, idx - 1)] ?? remaining[0];
          if (nextActive) setActiveTabId(nextActive.id);
        }
        return remaining;
      });
    },
    [activeTabId],
  );

  const goBackInActiveTab = useCallback(() => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTabId || t.backStack.length === 0) return t;
        const nextStack = [...t.backStack];
        const prevNodeId = nextStack.pop() ?? null;
        return { ...t, nodeId: prevNodeId, backStack: nextStack };
      }),
    );
  }, [activeTabId]);

  // Spring Drawer helpers + live left-edge swipe gesture
  const openDrawer = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDrawerOpen(true);
    Animated.spring(drawerAnim, {
      toValue: 1,
      useNativeDriver: true,
      damping: 26,
      stiffness: 290,
      mass: 0.75,
    }).start();
  }, [drawerAnim]);

  const snapDrawerOpen = useCallback(() => {
    setDrawerOpen(true);
    Animated.spring(drawerAnim, {
      toValue: 1,
      useNativeDriver: true,
      damping: 26,
      stiffness: 290,
      mass: 0.75,
    }).start();
  }, [drawerAnim]);

  const closeDrawer = useCallback(() => {
    Animated.timing(drawerAnim, {
      toValue: 0,
      duration: 165,
      useNativeDriver: true,
    }).start(() => setDrawerOpen(false));
  }, [drawerAnim]);

  const toggleDrawer = useCallback(() => {
    if (drawerOpen) closeDrawer();
    else openDrawer();
  }, [drawerOpen, closeDrawer, openDrawer]);

  const edgeSwipeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, g) =>
          !drawerOpen && g.dx > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
        onPanResponderGrant: () => {
          setDrawerOpen(true);
        },
        onPanResponderMove: (_evt, g) => {
          const progress = Math.max(0, Math.min(1, g.dx / DRAWER_WIDTH));
          drawerAnim.setValue(progress);
        },
        onPanResponderRelease: (_evt, g) => {
          if (g.dx > DRAWER_WIDTH * 0.25 || g.vx > 0.45) {
            snapDrawerOpen();
          } else {
            closeDrawer();
          }
        },
        onPanResponderTerminate: () => {
          closeDrawer();
        },
      }),
    [drawerOpen, drawerAnim, snapDrawerOpen, closeDrawer],
  );

  // Initial load from SecureStore
  useEffect(() => {
    void loadSavedServers().then(({ servers: list, activeId }) => {
      setServers(list);
      setActiveServerId(activeId);
      setBooting(false);
    });
  }, []);

  const persistServers = useCallback((nextServers: SavedServer[], nextActiveId: string | null) => {
    setServers(nextServers);
    setActiveServerId(nextActiveId);
    void saveSavedServers(nextServers, nextActiveId);
  }, []);

  // Ensure the active tab points to a valid node on first load
  const ensureDefaultNodeSelected = useCallback((list: TrackrNode[]) => {
    const first =
      list.find((x) => !isTrashedNode(x) && !isTemplateNode(x) && x.parent_id === null) ??
      list.find((x) => !isTrashedNode(x) && !isTemplateNode(x)) ??
      null;
    if (!first) return;
    setTabs((prev) => {
      const hasValid = prev.some(
        (t) => t.nodeId !== null && list.some((n) => n.id === t.nodeId && !isTrashedNode(n)),
      );
      if (hasValid) return prev;
      return prev.map((t, idx) => (idx === 0 ? { ...t, nodeId: first.id } : t));
    });
  }, []);

  // Load vault data (offline snapshot first -> live bootstrap with failover)
  const loadVault = useCallback(
    async (server: SavedServer, wsId?: number, opts?: { silent?: boolean }) => {
      if (!opts?.silent) setRefreshing(true);

      const scopeKey = `${server.id}:${server.activeVault}`;
      void loadFavoriteIds(scopeKey).then(setFavoriteIds);
      void loadRecentIds(scopeKey).then(setRecentIds);

      // 1. Instant offline snapshot hydration
      const cached = await loadCachedSnapshot(server.id, server.activeVault, wsId);
      if (cached) {
        bodiesCacheRef.current = { ...cached.bodiesById };
        const hydratedNodes = cached.bootstrap.nodes.map((n) => {
          const b = cached.bodiesById[String(n.id)];
          return b !== undefined ? { ...n, body_md: b, body_omitted: false } : n;
        });
        setWorkspaces(cached.bootstrap.workspaces ?? []);
        setActiveWsId(cached.bootstrap.workspace_id);
        setModels(cached.bootstrap.models ?? []);
        setFormsByModelId(cached.bootstrap.forms_by_model_id ?? {});
        setBlocks(cached.bootstrap.blocks ?? []);
        setNodes(hydratedNodes);
        ensureDefaultNodeSelected(hydratedNodes);
      }

      // 2. Live network fetch (with URL failover if needed)
      let currentServer = server;
      try {
        let boot;
        try {
          boot = await trackrApi.bootstrap(currentServer, wsId, "auto");
        } catch (firstErr) {
          if (firstErr instanceof TrackrHttpError && firstErr.status === 401) {
            throw firstErr;
          }
          if (currentServer.urls.length > 1) {
            const best = await pickReachableServerUrl(
              currentServer.urls,
              currentServer.token || undefined,
            );
            if (best && best.url !== currentServer.activeUrl) {
              currentServer = { ...currentServer, activeUrl: best.url };
              setServers((prev) => {
                const updated = prev.map((s) =>
                  s.id === currentServer.id ? { ...s, activeUrl: best.url } : s,
                );
                void saveSavedServers(updated, currentServer.id);
                return updated;
              });
              boot = await trackrApi.bootstrap(currentServer, wsId, "auto");
            } else {
              throw firstErr;
            }
          } else {
            throw firstErr;
          }
        }

        const mergedBodies: Record<string, string> = { ...bodiesCacheRef.current };
        const nextNodes = (boot.nodes ?? []).map((n) => {
          if (!n.body_omitted) {
            mergedBodies[String(n.id)] = n.body_md;
            return n;
          }
          const localBody = mergedBodies[String(n.id)];
          return localBody !== undefined ? { ...n, body_md: localBody } : n;
        });
        bodiesCacheRef.current = mergedBodies;

        setConnected(true);
        setPendingOfflineCount(0);
        setWorkspaces(boot.workspaces ?? []);
        setActiveWsId(boot.workspace_id);
        setInitialEventSeq(boot.event_seq ?? 0);
        setModels(boot.models ?? []);
        setFormsByModelId(boot.forms_by_model_id ?? {});
        setBlocks(boot.blocks ?? []);
        setNodes(nextNodes);
        setCollectionRowsByBlockId({});
        ensureDefaultNodeSelected(nextNodes);

        void saveCachedSnapshot(
          currentServer.id,
          currentServer.activeVault,
          boot,
          mergedBodies,
          boot.workspace_id,
        );

        // Silently refresh vaults list for multi-vault servers
        if (currentServer.mode === "vaults") {
          void trackrApi
            .listVaults(currentServer.activeUrl, currentServer.token || undefined)
            .then((res) => {
              if (Array.isArray(res.vaults) && res.vaults.length > 0) {
                setServers((prev) => {
                  const updated = prev.map((s) =>
                    s.id === currentServer.id ? { ...s, vaults: res.vaults } : s,
                  );
                  void saveSavedServers(updated, currentServer.id);
                  return updated;
                });
              }
            })
            .catch(() => {});
        }
      } catch (err) {
        setConnected(false);
        if (err instanceof TrackrHttpError && err.status === 401) {
          Alert.alert("Session expired", "Sign in again from Vaults & Settings.");
        }
      } finally {
        setRefreshing(false);
      }
    },
    [ensureDefaultNodeSelected],
  );

  // Trigger vault load whenever active server or active vault changes
  useEffect(() => {
    if (booting || !activeServer) return;
    const freshTab = createInitialTab(null);
    setTabs([freshTab]);
    setActiveTabId(freshTab.id);
    void loadVault(activeServer, undefined);
  }, [booting, activeServer?.id, activeServer?.activeVault, loadVault]);

  // Refresh when returning to foreground
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && activeServerRef.current) {
        void loadVault(activeServerRef.current, activeWsIdRef.current || undefined, {
          silent: true,
        });
      }
    });
    return () => sub.remove();
  }, [loadVault]);

  // Lazy load full page body whenever selectedNode has body_omitted
  useEffect(() => {
    if (!selectedNode || !activeServer || activeWsId <= 0) return;
    if (!selectedNode.body_omitted) return;
    let cancelled = false;
    setLoadingBodyId(selectedNode.id);
    void trackrApi
      .getNode(activeServer, activeWsId, selectedNode.id)
      .then((fresh) => {
        if (cancelled) return;
        bodiesCacheRef.current[String(fresh.id)] = fresh.body_md;
        setNodes((prev) =>
          prev.map((n) => (n.id === fresh.id ? { ...fresh, body_omitted: false } : n)),
        );
        void updateCachedNodeBody(activeServer.id, activeServer.activeVault, activeWsId, fresh);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingBodyId((cur) => (cur === selectedNode.id ? null : cur));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedNode?.id, selectedNode?.body_omitted, activeServer, activeWsId]);

  const handleLoadCollectionRows = useCallback(
    (blockId: number) => {
      if (!activeServer || activeWsId <= 0) return;
      void trackrApi
        .collectionRows(activeServer, activeWsId, blockId)
        .then((res) => {
          setCollectionRowsByBlockId((prev) => ({ ...prev, [blockId]: res.nodes ?? [] }));
        })
        .catch(() => {});
    },
    [activeServer, activeWsId],
  );

  const handleEnsureNodeBody = useCallback(
    (nodeId: number) => {
      if (!activeServer || activeWsId <= 0) return;
      if (fetchingBodyIdsRef.current.has(nodeId)) return;
      fetchingBodyIdsRef.current.add(nodeId);
      void trackrApi
        .getNode(activeServer, activeWsId, nodeId)
        .then((fresh) => {
          bodiesCacheRef.current[String(fresh.id)] = fresh.body_md;
          setNodes((prev) =>
            prev.map((n) => (n.id === fresh.id ? { ...fresh, body_omitted: false } : n)),
          );
          void updateCachedNodeBody(activeServer.id, activeServer.activeVault, activeWsId, fresh);
        })
        .catch(() => {})
        .finally(() => {
          fetchingBodyIdsRef.current.delete(nodeId);
        });
    },
    [activeServer, activeWsId],
  );

  const executeAutomation = useCallback(
    async (
      automationId: number,
      itemId?: number,
      inputs?: Record<string, string>,
      token?: string,
    ) => {
      if (!activeServer || activeWsId <= 0) return;
      const runKey = `${automationId}:${itemId ?? 0}`;
      setRunningAutomationKey(runKey);
      try {
        const body: { item_id?: number; inputs?: Record<string, string>; token?: string } = {};
        if (itemId && itemId > 0) body.item_id = itemId;
        if (inputs && Object.keys(inputs).length > 0) body.inputs = inputs;
        if (token) body.token = token;
        const run = await trackrApi.runAutomation(activeServer, activeWsId, automationId, body);
        setPendingAutomation(null);
        if (run.status === "error") {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast(run.summary || "Automation failed", "error");
        } else {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          const notifyStep = run.steps?.find((s) => s.kind === "notify" && s.message);
          showToast(
            notifyStep?.message || run.summary || `${run.automation_name || "Automation"} ran`,
            "ok",
          );
        }
        // Silently refresh workspace so created/updated items appear immediately
        void loadVault(activeServer, activeWsId, { silent: true });
      } catch (err) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showToast(
          err instanceof Error ? err.message : "Could not run automation",
          "error",
        );
      } finally {
        setRunningAutomationKey((cur) => (cur === runKey ? null : cur));
      }
    },
    [activeServer, activeWsId, loadVault, showToast],
  );

  const executeBulkAutomation = useCallback(
    async (
      automationId: number,
      itemIds: number[],
      inputs?: Record<string, string>,
      token?: string,
    ) => {
      if (!activeServer || activeWsId <= 0 || itemIds.length === 0) return;
      if (itemIds.length === 1) {
        await executeAutomation(automationId, itemIds[0], inputs, token);
        return;
      }
      const runKey = `${automationId}:bulk`;
      setRunningAutomationKey(runKey);
      let okCount = 0;
      let failCount = 0;
      let autoName = "Automation";
      try {
        for (const id of itemIds) {
          try {
            const body: { item_id?: number; inputs?: Record<string, string>; token?: string } = {
              item_id: id,
            };
            if (inputs && Object.keys(inputs).length > 0) body.inputs = inputs;
            if (token) body.token = token;
            const run = await trackrApi.runAutomation(activeServer, activeWsId, automationId, body);
            if (run.automation_name) autoName = run.automation_name;
            if (run.status === "error") failCount += 1;
            else okCount += 1;
          } catch {
            failCount += 1;
          }
        }
        setPendingAutomation(null);
        if (failCount === 0) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast(`“${autoName}” ran on ${okCount} items`, "ok");
        } else if (okCount > 0) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          showToast(`“${autoName}”: ${okCount} succeeded, ${failCount} failed`, "info");
        } else {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast(`“${autoName}” failed on ${failCount} items`, "error");
        }
        void loadVault(activeServer, activeWsId, { silent: true });
      } finally {
        setRunningAutomationKey((cur) => (cur === runKey ? null : cur));
      }
    },
    [activeServer, activeWsId, executeAutomation, loadVault, showToast],
  );

  const triggerAutomation = useCallback(
    (automationId: number, itemId?: number) => {
      const blk = blocks.find((b) => b.id === automationId && b.kind === "automation");
      const parsed = blk ? parseAutomationBlock(blk) : null;
      if (parsed && automationNeedsInputs(parsed)) {
        setPendingAutomation({ automation: parsed, itemId });
        return;
      }
      void executeAutomation(automationId, itemId);
    },
    [blocks, executeAutomation],
  );

  const triggerBulkAutomation = useCallback(
    (automationId: number, itemIds: number[]) => {
      if (itemIds.length === 0) return;
      if (itemIds.length === 1) {
        triggerAutomation(automationId, itemIds[0]);
        return;
      }
      const blk = blocks.find((b) => b.id === automationId && b.kind === "automation");
      const parsed = blk ? parseAutomationBlock(blk) : null;
      if (parsed && automationNeedsInputs(parsed)) {
        setPendingAutomation({ automation: parsed, itemIds });
        return;
      }
      void executeBulkAutomation(automationId, itemIds);
    },
    [blocks, executeBulkAutomation, triggerAutomation],
  );

  const handleCreateBlock = useCallback(
    async (
      containerId: number,
      kind: string,
      configDcf: string,
      embedInBody = false,
    ) => {
      if (!activeServer || activeWsId <= 0) return;
      const saved = await trackrApi.upsertBlock(activeServer, activeWsId, {
        container_id: containerId,
        kind,
        config_dcf: configDcf,
      });
      setBlocks((prev) => [...prev.filter((b) => b.id !== saved.id), saved]);
      if (embedInBody) {
        const host = nodesById.get(containerId);
        if (host) {
          const marker = `:::trackr-embed ${saved.id}:::`;
          const base = (host.body_md || "").trimEnd();
          const nextBody = base ? `${base}\n\n${marker}\n` : `${marker}\n`;
          await handleSavePatch(host.id, { body_md: nextBody });
        }
      }
      if (isCollectionBlock(saved)) {
        handleLoadCollectionRows(saved.id);
      }
      showToast(`Added ${kind} block`, "ok");
    },
    [activeServer, activeWsId, nodesById, handleLoadCollectionRows, showToast],
  );

  const handleUpdateBlock = useCallback(
    async (nextBlock: PageBlock) => {
      if (!activeServer || activeWsId <= 0) return;
      setBlocks((prev) => prev.map((b) => (b.id === nextBlock.id ? nextBlock : b)));
      try {
        const saved = await trackrApi.upsertBlock(activeServer, activeWsId, {
          id: nextBlock.id,
          container_id: nextBlock.container_id,
          kind: nextBlock.kind,
          config_dcf: nextBlock.config_dcf,
        });
        setBlocks((prev) => prev.map((b) => (b.id === saved.id ? saved : b)));
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to update block", "error");
        void loadVault(activeServer, activeWsId, { silent: true });
      }
    },
    [activeServer, activeWsId, loadVault, showToast],
  );

  const handleTrashBlock = useCallback(
    async (blk: PageBlock) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        const step = await trackrApi.trashBlock(activeServer, activeWsId, blk.id);
        const removedIds = new Set(step.blocks.length > 0 ? step.blocks : [blk.id]);
        setBlocks((prev) => prev.filter((b) => !removedIds.has(b.id)));
        if (step.nodes.length > 0) {
          const updatedMap = new Map(step.nodes.map((n) => [n.id, n]));
          setNodes((prev) =>
            prev.map((n) => {
              const u = updatedMap.get(n.id);
              if (!u) return n;
              bodiesCacheRef.current[String(u.id)] = u.body_md;
              return { ...u, body_omitted: false };
            }),
          );
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast("Removed from page", "info");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to remove block", "error");
      }
    },
    [activeServer, activeWsId, showToast],
  );

  const handleSavePatch = useCallback(
    async (
      nodeId: number,
      patch: {
        title?: string;
        body_md?: string;
        view_mode?: string;
        parent_id?: number | null;
        props?: Record<string, PropValue | null>;
      },
    ) => {
      if (!activeServer || activeWsId <= 0) return;
      // Optimistic local update
      setNodes((prev) =>
        prev.map((n) => {
          if (n.id !== nodeId) return n;
          const nextProps = { ...n.props };
          if (patch.props) {
            for (const [k, v] of Object.entries(patch.props)) {
              if (v === null) delete nextProps[k];
              else nextProps[k] = v;
            }
          }
          return {
            ...n,
            title: patch.title !== undefined ? patch.title : n.title,
            body_md: patch.body_md !== undefined ? patch.body_md : n.body_md,
            view_mode: patch.view_mode !== undefined ? patch.view_mode : n.view_mode,
            parent_id: patch.parent_id !== undefined ? patch.parent_id : n.parent_id,
            props: nextProps,
            body_omitted: false,
          };
        }),
      );
      setCollectionRowsByBlockId((prev) => {
        const next = { ...prev };
        for (const [bid, list] of Object.entries(next)) {
          if (list.some((r) => r.id === nodeId)) {
            next[Number(bid)] = list.map((r) => {
              if (r.id !== nodeId) return r;
              const nextProps = { ...r.props };
              if (patch.props) {
                for (const [k, v] of Object.entries(patch.props)) {
                  if (v === null) delete nextProps[k];
                  else nextProps[k] = v;
                }
              }
              return {
                ...r,
                title: patch.title !== undefined ? patch.title : r.title,
                body_md: patch.body_md !== undefined ? patch.body_md : r.body_md,
                props: nextProps,
              };
            });
          }
        }
        return next;
      });

      try {
        const updated = await trackrApi.updateNode(activeServer, activeWsId, nodeId, patch);
        bodiesCacheRef.current[String(updated.id)] = updated.body_md;
        setConnected(true);
        setNodes((prev) =>
          prev.map((n) => (n.id === updated.id ? { ...updated, body_omitted: false } : n)),
        );
        void updateCachedNodeBody(activeServer.id, activeServer.activeVault, activeWsId, updated);
      } catch (err) {
        const existingNode = nodesById.get(nodeId);
        await enqueueMutation({
          type: "updateNode",
          serverId: activeServer.id,
          vault: activeServer.activeVault,
          wsId: activeWsId,
          nodeId,
          baseUpdatedAt: existingNode?.updated_at,
          payload: patch,
        });
        setPendingOfflineCount((c) => c + 1);
        throw err;
      }
    },
    [activeServer, activeWsId, nodesById],
  );

  const handleCreatePage = useCallback(
    async (input: NewPageInput): Promise<TrackrNode | null> => {
      if (!activeServer || activeWsId <= 0) return null;
      const made = await trackrApi.createPage(activeServer, activeWsId, input);
      const newNodes = [made.node, ...made.pages];
      for (const n of newNodes) {
        bodiesCacheRef.current[String(n.id)] = n.body_md;
      }
      setNodes((prev) => {
        const ids = new Set(newNodes.map((x) => x.id));
        return [...prev.filter((x) => !ids.has(x.id)), ...newNodes];
      });
      if (made.blocks.length > 0) {
        setBlocks((prev) => [...prev, ...made.blocks]);
      }
      if (input.collection_block) {
        handleLoadCollectionRows(input.collection_block);
      } else {
        openNodeInCurrentTab(made.node.id);
      }
      void updateCachedNodeBody(activeServer.id, activeServer.activeVault, activeWsId, made.node);
      showToast(`Created "${made.node.title || "Untitled"}"`, "ok");
      return made.node;
    },
    [activeServer, activeWsId, handleLoadCollectionRows, openNodeInCurrentTab, showToast],
  );

  const handleChangePageView = useCallback(
    async (node: TrackrNode, target: PageView) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        await handleSavePatch(node.id, { view_mode: target });
        if (target === "collection") {
          const hasCol = blocks.some(
            (b) => b.container_id === node.id && isCollectionBlock(b),
          );
          if (!hasCol) {
            const createdBlk = await trackrApi.upsertBlock(activeServer, activeWsId, {
              container_id: node.id,
              kind: "collection",
              config_dcf: encodeFlatDcf({ title: node.title || "Collection" }),
            });
            setBlocks((prev) => [...prev, createdBlk]);
            handleLoadCollectionRows(createdBlk.id);
          }
        }
        showToast(`Switched view to ${target}`, "ok");
      } catch (err) {
        Alert.alert("Could not change view", err instanceof Error ? err.message : "Error");
      }
    },
    [activeServer, activeWsId, blocks, handleSavePatch, handleLoadCollectionRows, showToast],
  );

  const handleSaveAsTemplate = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        const made = await trackrApi.createPage(activeServer, activeWsId, {
          title: `${node.title || "Untitled"} (Template)`,
          body_md: node.body_md,
          view_mode: node.view_mode,
          models: node.models,
          props: { ...node.props, _page_template: true },
        });
        setNodes((prev) => [...prev, made.node]);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast(`Saved "${made.node.title}" as template`, "ok");
      } catch (err) {
        Alert.alert("Template failed", err instanceof Error ? err.message : "Error");
      }
    },
    [activeServer, activeWsId, showToast],
  );

  const handleBulkImport = useCallback(
    async (
      entries: Array<{ title: string; body_md: string; props: Record<string, PropValue> }>,
      opts: { parentId: number; targetModel?: string; targetCollectionTag?: string },
    ) => {
      if (!activeServer || activeWsId <= 0) return;
      const created: TrackrNode[] = [];
      for (const e of entries) {
        const props: Record<string, PropValue> = { ...e.props };
        if (opts.targetCollectionTag) props._collection = opts.targetCollectionTag;
        const made = await trackrApi.createPage(activeServer, activeWsId, {
          title: e.title,
          parent_id: opts.parentId,
          body_md: e.body_md,
          models: opts.targetModel ? [opts.targetModel] : undefined,
          props,
        });
        created.push(made.node);
      }
      if (created.length > 0) {
        setNodes((prev) => [...prev, ...created]);
        showToast(`Imported ${created.length} ${created.length === 1 ? "item" : "items"}`, "ok");
      }
    },
    [activeServer, activeWsId, showToast],
  );

  const handleOpenOrCreateToday = useCallback(async () => {
    closeDrawer();
    const today = todayIso();
    const existing = nodes.find(
      (n) => !isTrashedNode(n) && !isTemplateNode(n) && n.title.trim() === today,
    );
    if (existing) {
      void Haptics.selectionAsync();
      openNodeInCurrentTab(existing.id);
      return;
    }
    try {
      const created = await handleCreatePage({
        title: today,
        body_md: `## ${today}\n\n- [ ] `,
        props: { Date: today },
      });
      if (created) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        openNodeInCurrentTab(created.id);
      }
    } catch (err) {
      Alert.alert("Could not create Daily Note", err instanceof Error ? err.message : "Error");
    }
  }, [closeDrawer, nodes, handleCreatePage, openNodeInCurrentTab]);

  const handleRunButtonBlock = useCallback(
    (blk: PageBlock) => {
      const cfg = parseFlatDcf(blk.config_dcf);
      const action = (cfg.action || "create").trim();
      if (action === "automation" && Number(cfg.automation_id || 0) > 0) {
        triggerAutomation(Number(cfg.automation_id), blk.container_id);
        return;
      }
      if (action === "daily") {
        void handleOpenOrCreateToday();
        return;
      }
      if (action === "open" && Number(cfg.target_node_id || 0) > 0) {
        const target = nodesById.get(Number(cfg.target_node_id));
        if (target && !isTrashedNode(target)) {
          openNodeInCurrentTab(target.id);
        } else {
          showToast("Target page not found", "error");
        }
        return;
      }
      const host = nodesById.get(blk.container_id) ?? selectedNode;
      setCaptureBlock(null);
      setCaptureParentId(host?.id ?? null);
      setCaptureModel((cfg.model || "").trim() || null);
      setCaptureInitialProps(null);
      setCaptureOpen(true);
    },
    [triggerAutomation, handleOpenOrCreateToday, nodesById, openNodeInCurrentTab, selectedNode, showToast],
  );

  const handleOpenWikilink = useCallback(
    (target: string) => {
      const clean = target.trim().toLowerCase();
      if (!clean) return;
      const found = nodes.find(
        (n) => !isTrashedNode(n) && !isTemplateNode(n) && n.title.trim().toLowerCase() === clean,
      );
      if (found) {
        openNodeInCurrentTab(found.id);
        return;
      }
      Alert.alert("Page Not Found", `Create a new page titled "${target.trim()}"?`, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Create",
          onPress: () => {
            void handleCreatePage({
              title: target.trim(),
              parent_id: selectedNode?.parent_id ?? null,
            });
          },
        },
      ]);
    },
    [nodes, handleCreatePage, selectedNode?.parent_id, openNodeInCurrentTab],
  );

  const handleTrashNode = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        const step = await trackrApi.trashNode(activeServer, activeWsId, node.id);
        const updatedMap = new Map(step.nodes.map((n) => [n.id, n]));
        setNodes((prev) =>
          prev.map(
            (n) =>
              updatedMap.get(n.id) ??
              (n.id === node.id ? { ...n, props: { ...n.props, _trashed: true } } : n),
          ),
        );
        setCollectionRowsByBlockId((prev) => {
          const next: Record<number, TrackrNode[]> = {};
          for (const [k, list] of Object.entries(prev)) {
            next[Number(k)] = list.filter((r) => r.id !== node.id);
          }
          return next;
        });
        // Update any tab showing the trashed node
        const fallback = nodes.find(
          (n) => n.id !== node.id && !isTrashedNode(n) && !isTemplateNode(n),
        );
        setTabs((prev) =>
          prev.map((t) =>
            t.nodeId === node.id ? { ...t, nodeId: fallback?.id ?? null } : t,
          ),
        );
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast(`Moved "${node.title || "Untitled"}" to Trash`, "info");
      } catch (err) {
        Alert.alert("Trash failed", err instanceof Error ? err.message : "Could not trash page");
      }
    },
    [activeServer, activeWsId, nodes, showToast],
  );

  const handleRestoreNode = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        const res = await trackrApi.restoreNode(activeServer, activeWsId, node.id);
        const updatedMap = new Map(res.nodes.map((n) => [n.id, n]));
        setNodes((prev) => prev.map((n) => updatedMap.get(n.id) ?? n));
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (err) {
        Alert.alert("Restore failed", err instanceof Error ? err.message : "Error");
      }
    },
    [activeServer, activeWsId],
  );

  const handlePurgeNode = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        await trackrApi.purgeNode(activeServer, activeWsId, node.id);
        setNodes((prev) => prev.filter((n) => n.id !== node.id));
      } catch (err) {
        Alert.alert("Delete failed", err instanceof Error ? err.message : "Error");
      }
    },
    [activeServer, activeWsId],
  );

  const handleEmptyTrash = useCallback(async () => {
    if (!activeServer || activeWsId <= 0) return;
    try {
      await trackrApi.emptyTrash(activeServer, activeWsId);
      setNodes((prev) => prev.filter((n) => !isTrashedNode(n)));
    } catch (err) {
      Alert.alert("Empty trash failed", err instanceof Error ? err.message : "Error");
    }
  }, [activeServer, activeWsId]);

  const handleToggleFavorite = useCallback(
    (nodeId: number) => {
      if (!activeServer) return;
      const favKey = `${activeServer.id}:${activeServer.activeVault}`;
      setFavoriteIds((prev) => {
        const removing = prev.includes(nodeId);
        const next = removing ? prev.filter((id) => id !== nodeId) : [nodeId, ...prev];
        void saveFavoriteIds(favKey, next);
        showToast(removing ? "Removed from Favorites" : "Pinned to Favorites", "info");
        return next;
      });
    },
    [activeServer, showToast],
  );

  // Server & Vault management handlers
  const handleServerSaved = (srv: SavedServer) => {
    const filtered = servers.filter((s) => s.activeUrl !== srv.activeUrl);
    persistServers([srv, ...filtered], srv.id);
    setConnectSheetOpen(false);
  };

  const handleSelectServer = (srv: SavedServer) => {
    persistServers(servers, srv.id);
  };

  const handleRemoveServer = (serverId: string) => {
    const next = servers.filter((s) => s.id !== serverId);
    const nextActive = activeServerId === serverId ? next[0]?.id ?? null : activeServerId;
    persistServers(next, nextActive);
  };

  const handleServerUrlUpdated = (serverId: string, url: string) => {
    const next = servers.map((s) => (s.id === serverId ? { ...s, activeUrl: url } : s));
    persistServers(next, activeServerId);
  };

  const handleSwitchVault = (vault: ServerVault) => {
    if (!activeServer) return;
    const next = servers.map((s) =>
      s.id === activeServer.id
        ? { ...s, activeVault: vault.name, activeVaultTitle: vault.title || vault.name }
        : s,
    );
    persistServers(next, activeServer.id);
  };

  const trashedNodes = useMemo(
    () => nodes.filter((n) => isTrashedNode(n)),
    [nodes],
  );

  const recentOrUpdatedNodes = useMemo(() => {
    const active = nodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
    const recList = recentIds
      .map((id) => nodesById.get(id))
      .filter((x): x is TrackrNode => x !== undefined && !isTrashedNode(x) && !isTemplateNode(x));
    if (recList.length > 0) return recList.slice(0, 8);
    return [...active]
      .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
      .slice(0, 8);
  }, [nodes, recentIds, nodesById]);

  const liveSync = useLiveDeltaSync({
    server: activeServer,
    wsId: activeWsId > 0 ? activeWsId : null,
    initialSeq: initialEventSeq,
    enabled: Boolean(activeServer && activeWsId > 0 && !booting),
    isEditing: isEditingPage,
    onDeltaNodes: (changedNodes, deletedIds) => {
      const delSet = new Set(deletedIds);
      const changedMap = new Map(changedNodes.map((n) => [n.id, n]));
      setNodes((prev) => {
        const seen = new Set<number>();
        const next: TrackrNode[] = [];
        for (const old of prev) {
          if (delSet.has(old.id)) continue;
          const upd = changedMap.get(old.id);
          if (upd) {
            seen.add(old.id);
            next.push(
              upd.body_omitted && !old.body_omitted && old.updated_at === upd.updated_at
                ? { ...upd, body_md: old.body_md, body_omitted: false }
                : upd,
            );
          } else {
            next.push(old);
          }
        }
        for (const upd of changedNodes) {
          if (!seen.has(upd.id) && !delSet.has(upd.id)) next.push(upd);
        }
        return next;
      });
    },
    onFullRefresh: () => {
      if (activeServer && activeWsId > 0) {
        void loadVault(activeServer, activeWsId, { silent: true });
      }
    },
    onNodeSynced: (synced) => {
      setNodes((prev) =>
        prev.map((n) => (n.id === synced.id ? { ...synced, body_omitted: false } : n)),
      );
    },
    onConflict: (conflict, mutation) => {
      setActiveConflict({ conflict, mutation });
    },
    onOnlineChange: (online) => {
      setConnected(online);
    },
  });

  useEffect(() => {
    setPendingOfflineCount(liveSync.pendingCount);
  }, [liveSync.pendingCount]);

  useEffect(() => {
    if (initialEventSeq > 0) {
      liveSync.setCursorSeq(initialEventSeq);
    }
  }, [initialEventSeq]);

  const allAutomations = useMemo(
    () =>
      blocks
        .filter((b) => b.kind === "automation")
        .map(parseAutomationBlock)
        .filter((a): a is Automation => a !== null),
    [blocks],
  );

  const effectiveSaveStatus: SaveStatus = !connected
    ? "offline"
    : pageSaveStatus;

  const navVaultLabel =
    activeWorkspace?.name || activeServer?.activeVaultTitle || activeServer?.name || "Vault";

  if (booting) {
    return (
      <SafeAreaView style={[styles.centerWrap, { backgroundColor: theme.bg }]}>
        <StatusBar style={theme.mode === "light" ? "dark" : "light"} />
        <ActivityIndicator size="small" color={theme.accent} />
      </SafeAreaView>
    );
  }

  if (!activeServer) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
        <StatusBar style={theme.mode === "light" ? "dark" : "light"} />
        <ConnectScreen
          servers={servers}
          activeServerId={activeServerId}
          connected={connected}
          onSelectServer={handleSelectServer}
          onServerSaved={handleServerSaved}
          onRemoveServer={handleRemoveServer}
          onServerUrlUpdated={handleServerUrlUpdated}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top"]}>
      <StatusBar style={theme.mode === "light" ? "dark" : "light"} />

      {/* Slim Trackr Mobile Top Bar + Tab Count Box */}
      <TabBar
        tabs={tabs}
        activeTabId={activeTabId}
        activeTitle={selectedNode ? selectedNode.title || "Untitled" : "New tab"}
        breadcrumbs={breadcrumbs}
        canGoBack={(activeTab?.backStack.length ?? 0) > 0}
        saveStatus={effectiveSaveStatus}
        resolveNode={(id) => (id !== null ? nodesById.get(id) ?? null : null)}
        onToggleSidebar={toggleDrawer}
        onGoBack={goBackInActiveTab}
        onOpenBreadcrumb={(crumb) => openNodeInCurrentTab(crumb.id)}
        onActivateTab={(tabId) => setActiveTabId(tabId)}
        onCloseTab={closeTab}
        onNewTab={openBlankNewTab}
        onRetryConnect={() => void loadVault(activeServer, activeWsId || undefined)}
      />

      {/* Main Workspace Stage (with left-edge swipe strip to pull Sidebar open) */}
      <View style={styles.workspaceStage}>
        {selectedNode ? (
          <PageScreen
            server={activeServer}
            workspaceId={activeWsId}
            node={selectedNode}
            allNodes={nodes}
            blocks={blocks}
            models={models}
            formsByModelId={formsByModelId}
            collectionRowsByBlockId={collectionRowsByBlockId}
            loadingBody={loadingBodyId === selectedNode.id}
            refreshing={refreshing}
            isFavorite={favoriteIds.includes(selectedNode.id)}
            runningAutomationKey={runningAutomationKey}
            onRefresh={() => void loadVault(activeServer, activeWsId || undefined)}
            onSelectNode={(n) => openNodeInCurrentTab(n.id)}
            onOpenNodeNewTab={(n) => openNodeInNewTab(n.id)}
            onOpenWikilink={handleOpenWikilink}
            onToggleFavorite={handleToggleFavorite}
            onSavePatch={handleSavePatch}
            onTrashNode={(n) => void handleTrashNode(n)}
            onAddChildPage={(parent) => {
              setCaptureBlock(null);
              setCaptureParentId(parent.id);
              setCaptureModel(null);
              setCaptureInitialProps(null);
              setCaptureOpen(true);
            }}
            onAddCollectionItem={(blk, initialProps) => {
              setCaptureBlock(blk ?? null);
              setCaptureParentId(selectedNode.id);
              setCaptureModel(null);
              setCaptureInitialProps(initialProps ?? null);
              setCaptureOpen(true);
            }}
            onLoadCollectionRows={handleLoadCollectionRows}
            onEnsureNodeBody={handleEnsureNodeBody}
            onRunButtonBlock={handleRunButtonBlock}
            onRunRowAutomation={(autoId, rowNode) => triggerAutomation(autoId, rowNode.id)}
            onRunBulkAutomation={triggerBulkAutomation}
            onUpdateBlock={handleUpdateBlock}
            onCreateBlock={handleCreateBlock}
            onTrashBlock={(blk) => void handleTrashBlock(blk)}
            onOpenPageSettings={(n) => setPageSettingsNodeId(n.id)}
            onOpenGraph={() => setGraphOpen(true)}
            onChangePageView={handleChangePageView}
            onSaveAsTemplate={handleSaveAsTemplate}
            onNotify={(msg) => showToast(msg, "ok")}
            onEditingChange={setIsEditingPage}
            onSaveStatusChange={handleSaveStatusChange}
          />
        ) : (
          /* Trackr Blank / New Tab Picker View */
          <ScrollView contentContainerStyle={styles.newTabScroll}>
            {refreshing && nodes.length === 0 ? (
              <View style={styles.emptyCenter}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>Loading vault...</Text>
              </View>
            ) : (
              <>
                <View style={styles.newTabHero}>
                  <Text style={[styles.newTabHeading, { color: theme.text }]}>
                    {navVaultLabel}
                  </Text>
                  <Text style={[styles.newTabSub, { color: theme.textMuted }]}>
                    Pick a page, start a new note, or jump to today.
                  </Text>
                </View>

                <View style={styles.newTabActions}>
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                    onPress={() => {
                      setCaptureBlock(null);
                      setCaptureParentId(null);
                      setCaptureModel(null);
                      setCaptureInitialProps(null);
                      setCaptureOpen(true);
                    }}
                  >
                    <IconPlus size={15} color={theme.accentText} />
                    <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                      New page
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.outlineBtn,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgCard },
                    ]}
                    onPress={() => void handleOpenOrCreateToday()}
                  >
                    <IconCalendar size={15} color={theme.text} />
                    <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>Daily</Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.outlineBtn,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgCard },
                    ]}
                    onPress={() => setSearchOpen(true)}
                  >
                    <IconSearch size={15} color={theme.text} />
                    <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>Search</Text>
                  </Pressable>
                </View>

                {recentOrUpdatedNodes.length > 0 && (
                  <View style={{ gap: 6, marginTop: 8 }}>
                    <View style={styles.recentHead}>
                      <IconClock size={13} color={theme.textMuted} />
                      <Text style={[styles.recentHeadTxt, { color: theme.textMuted }]}>
                        Recent pages
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.recentCard,
                        { backgroundColor: theme.bgCard, borderColor: theme.border },
                      ]}
                    >
                      {recentOrUpdatedNodes.map((n, idx) => (
                        <Pressable
                          key={n.id}
                          style={[
                            styles.recentRow,
                            idx > 0 && {
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: theme.rowSep,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            openNodeInCurrentTab(n.id);
                          }}
                        >
                          {isCollectionPage(n) ? (
                            <IconDatabase size={14} color={theme.accent} />
                          ) : (
                            <IconFileText size={14} color={theme.textMuted} />
                          )}
                          <Text
                            style={[styles.recentRowTitle, { color: theme.text }]}
                            numberOfLines={1}
                          >
                            {n.title || "Untitled"}
                          </Text>
                          <Text style={[styles.recentRowMeta, { color: theme.textMuted }]}>
                            {formatRelativeDate(n.updated_at)}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                )}
              </>
            )}
          </ScrollView>
        )}

        {/* Invisible 20px left-edge swipe catcher for pulling SidebarDrawer open */}
        {!drawerOpen && (
          <View
            {...edgeSwipeResponder.panHandlers}
            style={styles.leftEdgeSwipeCatcher}
            pointerEvents="box-only"
          />
        )}

        {/* Sleek Floating Toast Banner above MobileNavBar */}
        {toast && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.toastWrap,
              {
                opacity: toastAnim,
                transform: [
                  {
                    translateY: toastAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [12, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <View
              style={[
                styles.toastPill,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor:
                    toast.tone === "error"
                      ? theme.err
                      : toast.tone === "ok"
                        ? theme.ok
                        : theme.borderStrong,
                },
              ]}
            >
              {toast.tone === "error" ? (
                <IconAlertCircle size={15} color={theme.err} />
              ) : (
                <IconCheck
                  size={14}
                  color={toast.tone === "ok" ? theme.ok : theme.accent}
                  strokeWidth={2.4}
                />
              )}
              <Text style={[styles.toastTxt, { color: theme.text }]} numberOfLines={2}>
                {toast.message}
              </Text>
            </View>
          </Animated.View>
        )}
      </View>

      {/* Trackr 5-Button Bottom Navigation Bar (auto-hides on keyboard or inline editing) */}
      <MobileNavBar
        drawerOpen={drawerOpen}
        connected={connected}
        pendingOfflineCount={pendingOfflineCount}
        vaultName={navVaultLabel}
        hidden={isEditingPage}
        onToggleDrawer={toggleDrawer}
        onOpenSearch={() => {
          closeDrawer();
          setPaletteOpen(true);
        }}
        onOpenCapture={() => {
          closeDrawer();
          setCaptureBlock(null);
          setCaptureParentId(selectedNode?.id ?? null);
          setCaptureModel(null);
          setCaptureInitialProps(null);
          setCaptureOpen(true);
        }}
        onOpenDaily={() => void handleOpenOrCreateToday()}
        onOpenVault={() => {
          closeDrawer();
          setVaultSheetOpen(true);
        }}
        onRetrySync={() => void loadVault(activeServer, activeWsId || undefined)}
      />

      {/* Trackr Slide-Over Sidebar Drawer */}
      <SidebarDrawer
        visible={drawerOpen}
        drawerAnim={drawerAnim}
        nodes={nodes}
        currentPageId={selectedNodeId}
        favoriteIds={favoriteIds}
        recentIds={recentIds}
        expandedIds={expandedIds}
        trashCount={trashedNodes.length}
        connected={connected}
        activeServer={activeServer}
        activeWorkspace={activeWorkspace}
        onClose={closeDrawer}
        onSnapOpen={snapDrawerOpen}
        onOpenNode={(n) => openNodeInCurrentTab(n.id)}
        onOpenNodeNewTab={(n) => openNodeInNewTab(n.id)}
        onToggleFavorite={handleToggleFavorite}
        onDismissRecent={dismissRecent}
        onToggleExpanded={(id) =>
          setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
        }
        onNewPage={(parent) => {
          setCaptureBlock(null);
          setCaptureParentId(parent?.id ?? null);
          setCaptureModel(null);
          setCaptureInitialProps(null);
          setCaptureOpen(true);
        }}
        onOpenPageSettings={(n) => setPageSettingsNodeId(n.id)}
        onRenamePage={async (n, nextTitle) => {
          await handleSavePatch(n.id, { title: nextTitle });
        }}
        onTrashPage={(n) => void handleTrashNode(n)}
        onOpenTrash={() => setTrashOpen(true)}
        onOpenVaultSwitcher={() => setVaultSheetOpen(true)}
      />

      {/* Bottom Sheets */}
      <VaultSwitcherSheet
        visible={vaultSheetOpen}
        servers={servers}
        activeServer={activeServer}
        workspaces={workspaces}
        activeWsId={activeWsId}
        connected={connected}
        onClose={() => setVaultSheetOpen(false)}
        onSwitchVault={handleSwitchVault}
        onSwitchWorkspace={(wsId) => void loadVault(activeServer, wsId)}
        onSelectServer={handleSelectServer}
        onServerUrlUpdated={handleServerUrlUpdated}
        onAddServer={() => setConnectSheetOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenServerAdmin={() => setServerAdminOpen(true)}
        onOpenGraph={() => setGraphOpen(true)}
        onOpenActivity={() => setActivityOpen(true)}
        onOpenVaultHealth={() => setVaultHealthOpen(true)}
        onRemoveServer={handleRemoveServer}
        onRefreshVault={() => void loadVault(activeServer, activeWsId || undefined)}
      />

      <QuickCaptureModal
        visible={captureOpen}
        nodes={nodes}
        blocks={blocks}
        models={models}
        formsByModelId={formsByModelId}
        defaultParentId={captureParentId}
        defaultCollectionBlock={captureBlock}
        defaultModel={captureModel}
        defaultInitialProps={captureInitialProps}
        onClose={() => setCaptureOpen(false)}
        onSubmit={handleCreatePage}
      />

      <AutomationInputsSheet
        automation={pendingAutomation?.automation ?? null}
        itemCount={pendingAutomation?.itemIds?.length}
        running={Boolean(
          pendingAutomation &&
            (runningAutomationKey ===
              `${pendingAutomation.automation.id}:${pendingAutomation.itemId ?? 0}` ||
              runningAutomationKey === `${pendingAutomation.automation.id}:bulk`),
        )}
        onClose={() => setPendingAutomation(null)}
        onSubmit={(inputs, token) => {
          if (!pendingAutomation) return;
          if (pendingAutomation.itemIds && pendingAutomation.itemIds.length > 0) {
            void executeBulkAutomation(
              pendingAutomation.automation.id,
              pendingAutomation.itemIds,
              inputs,
              token,
            );
            return;
          }
          void executeAutomation(
            pendingAutomation.automation.id,
            pendingAutomation.itemId,
            inputs,
            token,
          );
        }}
      />

      <SearchModal
        visible={searchOpen}
        server={activeServer}
        workspaceId={activeWsId}
        nodes={nodes}
        onClose={() => setSearchOpen(false)}
        onSelectNode={(n) => openNodeInCurrentTab(n.id)}
        onOpenNodeNewTab={(n) => openNodeInNewTab(n.id)}
      />

      <PageSettingsModal
        visible={pageSettingsNodeId !== null}
        server={activeServer}
        workspaceId={activeWsId}
        page={pageSettingsNodeId !== null ? nodesById.get(pageSettingsNodeId) ?? null : null}
        allNodes={nodes}
        allBlocks={blocks}
        models={models}
        formsByModelId={formsByModelId}
        runningAutomationKey={runningAutomationKey}
        onClose={() => setPageSettingsNodeId(null)}
        onOpenNode={(n) => openNodeInCurrentTab(n.id)}
        onSavePatch={handleSavePatch}
        onChangePageView={handleChangePageView}
        onSaveAsTemplate={handleSaveAsTemplate}
        onTrashNode={(n) => void handleTrashNode(n)}
        onUpdateBlock={handleUpdateBlock}
        onCreateBlock={(cid, kind, dcf) => handleCreateBlock(cid, kind, dcf, false)}
        onTrashBlock={(blk) => void handleTrashBlock(blk)}
        onRunAutomation={(autoId) => triggerAutomation(autoId)}
        onBulkImport={handleBulkImport}
        onRefreshVault={() => loadVault(activeServer, activeWsId || undefined)}
        onNotify={(msg) => showToast(msg, "ok")}
      />

      <CommandPaletteModal
        visible={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        nodes={nodes}
        blocks={blocks}
        automations={allAutomations}
        activeNodeId={selectedNodeId}
        vaultTitle={navVaultLabel}
        onOpenNode={(n, inNewTab) =>
          inNewTab ? openNodeInNewTab(n.id) : openNodeInCurrentTab(n.id)
        }
        onNewPage={() => {
          setCaptureBlock(null);
          setCaptureParentId(selectedNode?.id ?? null);
          setCaptureModel(null);
          setCaptureInitialProps(null);
          setCaptureOpen(true);
        }}
        onDailyNote={() => void handleOpenOrCreateToday()}
        onPageSettings={selectedNode ? () => setPageSettingsNodeId(selectedNode.id) : undefined}
        onOpenGraph={() => setGraphOpen(true)}
        onOpenActivity={() => setActivityOpen(true)}
        onOpenVaultHealth={() => setVaultHealthOpen(true)}
        onOpenTrash={() => setTrashOpen(true)}
        onOpenServerAdmin={() => setServerAdminOpen(true)}
        onOpenAppSettings={() => setSettingsOpen(true)}
        onSwitchVault={() => setVaultSheetOpen(true)}
        onRunAutomation={(auto) => triggerAutomation(auto.id, selectedNode?.id)}
      />

      <KnowledgeGraphModal
        visible={graphOpen}
        onClose={() => setGraphOpen(false)}
        allNodes={nodes}
        currentNodeId={selectedNodeId}
        onOpenNode={(n) => openNodeInCurrentTab(n.id)}
      />

      <ActivityFeedModal
        visible={activityOpen}
        onClose={() => setActivityOpen(false)}
        server={activeServer}
        wsId={activeWsId}
        nodes={nodes}
        onOpenNode={(n) => openNodeInCurrentTab(n.id)}
      />

      <VaultHealthModal
        visible={vaultHealthOpen}
        onClose={() => setVaultHealthOpen(false)}
        allNodes={nodes}
        allBlocks={blocks}
        onOpenNode={(n) => openNodeInCurrentTab(n.id)}
        onCreatePage={async (title) => {
          await handleCreatePage({ title, body_md: "" });
        }}
      />

      <ConflictDiffModal
        visible={activeConflict !== null}
        conflict={activeConflict?.conflict ?? null}
        onClose={() => setActiveConflict(null)}
        onResolve={async (choice, c) => {
          if (activeConflict) {
            await removeMutation(activeConflict.mutation.id);
          }
          if (choice === "local") {
            await handleSavePatch(c.nodeId, { body_md: c.localBody });
            showToast("Kept your version", "ok");
          } else if (choice === "remote") {
            setNodes((prev) =>
              prev.map((n) =>
                n.id === c.nodeId
                  ? {
                      ...n,
                      body_md: c.remoteBody,
                      updated_at: c.remoteUpdatedAt,
                      body_omitted: false,
                    }
                  : n,
              ),
            );
            showToast("Kept server version", "info");
          } else {
            const merged = `${c.remoteBody}\n\n---\n\n${c.localBody}`;
            await handleSavePatch(c.nodeId, { body_md: merged });
            showToast("Saved merged version", "ok");
          }
          setActiveConflict(null);
          void liveSync.refreshPendingCount();
        }}
      />

      <ServerAdminModal
        visible={serverAdminOpen}
        onClose={() => setServerAdminOpen(false)}
        server={activeServer}
        onVaultsChanged={(nextVaults) => {
          if (!activeServer) return;
          const next = servers.map((s) =>
            s.id === activeServer.id ? { ...s, vaults: nextVaults } : s,
          );
          persistServers(next, activeServer.id);
        }}
        onSwitchVault={handleSwitchVault}
        onSignedOut={() => {
          if (activeServer) handleRemoveServer(activeServer.id);
        }}
      />

      <SettingsModal
        visible={settingsOpen}
        servers={servers}
        activeServer={activeServer}
        connected={connected}
        onClose={() => setSettingsOpen(false)}
        onSelectServer={handleSelectServer}
        onSwitchVault={handleSwitchVault}
        onAddServer={() => setConnectSheetOpen(true)}
        onRemoveServer={handleRemoveServer}
        onServerUrlUpdated={handleServerUrlUpdated}
        onOpenServerAdmin={() => setServerAdminOpen(true)}
        onCacheCleared={() => {
          bodiesCacheRef.current = {};
        }}
      />

      <TrashModal
        visible={trashOpen}
        trashedNodes={trashedNodes}
        onClose={() => setTrashOpen(false)}
        onRestore={(n) => void handleRestoreNode(n)}
        onPurge={(n) => void handlePurgeNode(n)}
        onEmptyTrash={() => void handleEmptyTrash()}
      />

      <BottomSheet
        visible={connectSheetOpen}
        onClose={() => setConnectSheetOpen(false)}
        heightFraction={0.9}
      >
        <ConnectScreen
          servers={servers}
          activeServerId={activeServerId}
          connected={connected}
          onSelectServer={handleSelectServer}
          onServerSaved={handleServerSaved}
          onRemoveServer={handleRemoveServer}
          onServerUrlUpdated={handleServerUrlUpdated}
          onClose={() => setConnectSheetOpen(false)}
        />
      </BottomSheet>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <TrackrMobileInner />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  centerWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  workspaceStage: { flex: 1, position: "relative" },
  leftEdgeSwipeCatcher: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: 20,
    zIndex: 10,
  },
  emptyCenter: {
    paddingVertical: 64,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  emptySub: { fontSize: 13.5, textAlign: "center" },
  newTabScroll: {
    padding: 18,
    gap: 16,
  },
  newTabHero: {
    gap: 4,
    paddingTop: 12,
  },
  newTabHeading: {
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  newTabSub: {
    fontSize: 13.5,
  },
  newTabActions: {
    flexDirection: "row",
    gap: 8,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 40,
    borderRadius: 9,
  },
  primaryBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  outlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
  },
  outlineBtnTxt: { fontSize: 13.5, fontWeight: "500" },
  recentHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 2,
  },
  recentHeadTxt: { fontSize: 12, fontWeight: "600" },
  recentCard: {
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
  },
  recentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  recentRowTitle: { flex: 1, fontSize: 14.5, fontWeight: "500" },
  recentRowMeta: { fontSize: 11.5 },
  toastWrap: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 14,
    alignItems: "center",
    zIndex: 40,
  },
  toastPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 11,
    borderWidth: 1,
    maxWidth: "100%",
    shadowColor: "#000",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 10,
  },
  toastTxt: {
    fontSize: 13.5,
    fontWeight: "500",
    flexShrink: 1,
  },
});
