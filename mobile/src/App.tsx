import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Dimensions,
  FlatList,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { trackrApi, TrackrHttpError } from "./api";
import { loadCachedSnapshot, saveCachedSnapshot, updateCachedNodeBody } from "./cache";
import { ConnectScreen } from "./ConnectScreen";
import {
  loadFavoriteIds,
  loadSavedServers,
  pickReachableServerUrl,
  saveFavoriteIds,
  saveSavedServers,
} from "./hosts";
import {
  IconCalendar,
  IconChevronDown,
  IconChevronRight,
  IconDatabase,
  IconFileText,
  IconMenu,
  IconPlus,
  IconSearch,
  IconSettings,
  IconStar,
  IconTrash,
  IconZap,
} from "./Icons";
import { PageScreen } from "./PageScreen";
import { QuickCaptureModal } from "./QuickCaptureModal";
import { SearchModal } from "./SearchModal";
import { SettingsModal } from "./SettingsModal";
import { ThemeProvider, useTheme } from "./theme";
import { TrashModal } from "./TrashModal";
import {
  isCollectionPage,
  isCollectionRow,
  isTemplateNode,
  isTrashedNode,
  todayIso,
  type Model,
  type ModelForm,
  type NewPageInput,
  type PageBlock,
  type PropValue,
  type SavedServer,
  type ServerVault,
  type TrackrNode,
  type Workspace,
} from "./types";

const DRAWER_WIDTH = Math.min(324, Math.round(Dimensions.get("window").width * 0.85));

type DrawerRow =
  | { kind: "section"; key: string; label: string; count?: number }
  | { kind: "fav"; key: string; node: TrackrNode }
  | {
      kind: "tree";
      key: string;
      node: TrackrNode;
      depth: number;
      hasChildren: boolean;
      expanded: boolean;
    }
  | { kind: "collection"; key: string; node: TrackrNode };

function TrackrMobileInner() {
  const { theme } = useTheme();
  const [booting, setBooting] = useState(true);
  const [servers, setServers] = useState<SavedServer[]>([]);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState("");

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

  // Navigation & UI state
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [loadingBodyId, setLoadingBodyId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [favoriteIds, setFavoriteIds] = useState<number[]>([]);
  const [isEditingPage, setIsEditingPage] = useState(false);

  // Modals & Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerAnim = useRef(new Animated.Value(0)).current;
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureParentId, setCaptureParentId] = useState<number | null>(null);
  const [captureBlock, setCaptureBlock] = useState<PageBlock | null>(null);

  const bodiesCacheRef = useRef<Record<string, string>>({});
  const activeServer = useMemo(
    () => servers.find((s) => s.id === activeServerId) ?? servers[0] ?? null,
    [servers, activeServerId],
  );
  const activeServerRef = useRef<SavedServer | null>(null);
  activeServerRef.current = activeServer;

  const activeWsIdRef = useRef<number>(0);
  activeWsIdRef.current = activeWsId;

  // Spring Drawer helpers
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

  const closeDrawer = useCallback(() => {
    Animated.timing(drawerAnim, {
      toValue: 0,
      duration: 165,
      useNativeDriver: true,
    }).start(() => setDrawerOpen(false));
  }, [drawerAnim]);

  const drawerPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, g) =>
          Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4 && g.dx < 0,
        onPanResponderMove: (_evt, g) => {
          const progress = Math.max(0, Math.min(1, 1 + g.dx / DRAWER_WIDTH));
          drawerAnim.setValue(progress);
        },
        onPanResponderRelease: (_evt, g) => {
          if (g.dx < -DRAWER_WIDTH * 0.28 || g.vx < -0.5) {
            closeDrawer();
          } else {
            openDrawer();
          }
        },
      }),
    [drawerAnim, closeDrawer, openDrawer],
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

  // Load vault data (offline snapshot first -> live bootstrap with failover)
  const loadVault = useCallback(
    async (server: SavedServer, wsId?: number, opts?: { silent?: boolean }) => {
      if (!opts?.silent) setRefreshing(true);
      setSyncError("");

      const favKey = `${server.id}:${server.activeVault}`;
      void loadFavoriteIds(favKey).then(setFavoriteIds);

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
        setSelectedNodeId((prev) => {
          if (prev && hydratedNodes.some((x) => x.id === prev && !isTrashedNode(x))) return prev;
          const first = hydratedNodes.find((x) => !isTrashedNode(x) && !isTemplateNode(x));
          return first?.id ?? null;
        });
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
        setWorkspaces(boot.workspaces ?? []);
        setActiveWsId(boot.workspace_id);
        setModels(boot.models ?? []);
        setFormsByModelId(boot.forms_by_model_id ?? {});
        setBlocks(boot.blocks ?? []);
        setNodes(nextNodes);
        setCollectionRowsByBlockId({});
        setSelectedNodeId((prev) => {
          if (prev && nextNodes.some((x) => x.id === prev && !isTrashedNode(x))) return prev;
          const first = nextNodes.find(
            (x) => !isTrashedNode(x) && !isTemplateNode(x) && x.parent_id === null,
          );
          return first?.id ?? nextNodes.find((x) => !isTrashedNode(x) && !isTemplateNode(x))?.id ?? null;
        });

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
          setSyncError("Session expired. Sign in again from Settings.");
        } else {
          setSyncError(
            cached
              ? "Offline mode (showing cached snapshot)"
              : err instanceof Error
                ? err.message
                : "Could not reach Trackr server",
          );
        }
      } finally {
        setRefreshing(false);
      }
    },
    [],
  );

  // Trigger vault load whenever active server or active vault changes
  useEffect(() => {
    if (booting || !activeServer) return;
    setSelectedNodeId(null);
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
  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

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

  const handleSavePatch = useCallback(
    async (
      nodeId: number,
      patch: { title?: string; body_md?: string; props?: Record<string, PropValue | null> },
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

      const updated = await trackrApi.updateNode(activeServer, activeWsId, nodeId, patch);
      bodiesCacheRef.current[String(updated.id)] = updated.body_md;
      setNodes((prev) =>
        prev.map((n) => (n.id === updated.id ? { ...updated, body_omitted: false } : n)),
      );
      void updateCachedNodeBody(activeServer.id, activeServer.activeVault, activeWsId, updated);
    },
    [activeServer, activeWsId],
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
        setSelectedNodeId(made.node.id);
      }
      void updateCachedNodeBody(activeServer.id, activeServer.activeVault, activeWsId, made.node);
      return made.node;
    },
    [activeServer, activeWsId, handleLoadCollectionRows],
  );

  const handleOpenOrCreateToday = useCallback(async () => {
    closeDrawer();
    const today = todayIso();
    const existing = nodes.find(
      (n) => !isTrashedNode(n) && !isTemplateNode(n) && n.title.trim() === today,
    );
    if (existing) {
      void Haptics.selectionAsync();
      setSelectedNodeId(existing.id);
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
        setSelectedNodeId(created.id);
      }
    } catch (err) {
      Alert.alert("Could not create Daily Note", err instanceof Error ? err.message : "Error");
    }
  }, [closeDrawer, nodes, handleCreatePage]);

  const handleOpenWikilink = useCallback(
    (target: string) => {
      const clean = target.trim().toLowerCase();
      if (!clean) return;
      const found = nodes.find(
        (n) => !isTrashedNode(n) && !isTemplateNode(n) && n.title.trim().toLowerCase() === clean,
      );
      if (found) {
        setSelectedNodeId(found.id);
        return;
      }
      Alert.alert("Page Not Found", `Create a new page titled "${target.trim()}"?`, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Create",
          onPress: () => {
            void handleCreatePage({ title: target.trim(), parent_id: selectedNode?.parent_id ?? null });
          },
        },
      ]);
    },
    [nodes, handleCreatePage, selectedNode?.parent_id],
  );

  const handleTrashNode = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        const step = await trackrApi.trashNode(activeServer, activeWsId, node.id);
        const updatedMap = new Map(step.nodes.map((n) => [n.id, n]));
        setNodes((prev) =>
          prev.map((n) => updatedMap.get(n.id) ?? (n.id === node.id ? { ...n, props: { ...n.props, _trashed: true } } : n)),
        );
        if (selectedNodeId === node.id) {
          const fallback = nodes.find(
            (n) => n.id !== node.id && !isTrashedNode(n) && !isTemplateNode(n),
          );
          setSelectedNodeId(fallback?.id ?? null);
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (err) {
        Alert.alert("Trash failed", err instanceof Error ? err.message : "Could not trash page");
      }
    },
    [activeServer, activeWsId, selectedNodeId, nodes],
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
        const next = prev.includes(nodeId)
          ? prev.filter((id) => id !== nodeId)
          : [nodeId, ...prev];
        void saveFavoriteIds(favKey, next);
        return next;
      });
    },
    [activeServer],
  );

  // Server & Vault management handlers
  const handleServerSaved = (srv: SavedServer) => {
    const filtered = servers.filter((s) => s.activeUrl !== srv.activeUrl);
    persistServers([srv, ...filtered], srv.id);
    setConnectModalOpen(false);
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

  // Build virtualized drawer rows (Favorites + Hierarchical Tree + Collections)
  const { drawerRows, trashedNodes } = useMemo(() => {
    const trashed: TrackrNode[] = [];
    const active: TrackrNode[] = [];
    for (const n of nodes) {
      if (isTrashedNode(n)) trashed.push(n);
      else if (!isTemplateNode(n)) active.push(n);
    }

    const byId = new Map(active.map((n) => [n.id, n]));
    const treeChildren = new Map<number | null, TrackrNode[]>();
    for (const n of active) {
      if (isCollectionRow(n)) continue;
      const pid = n.parent_id !== null && byId.has(n.parent_id) ? n.parent_id : null;
      const arr = treeChildren.get(pid) ?? [];
      arr.push(n);
      treeChildren.set(pid, arr);
    }
    for (const arr of treeChildren.values()) {
      arr.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    }

    const rows: DrawerRow[] = [];

    // Favorites
    const favNodes = favoriteIds
      .map((id) => byId.get(id))
      .filter((x): x is TrackrNode => Boolean(x));
    if (favNodes.length > 0) {
      rows.push({ kind: "section", key: "sec-fav", label: "FAVORITES", count: favNodes.length });
      for (const f of favNodes) {
        rows.push({ kind: "fav", key: `fav-${f.id}`, node: f });
      }
    }

    // Hierarchical Page Tree
    const roots = treeChildren.get(null) ?? [];
    rows.push({ kind: "section", key: "sec-pages", label: "PAGES", count: active.length });
    const visited = new Set<number>();
    const walk = (parentId: number | null, depth: number) => {
      const list = treeChildren.get(parentId) ?? [];
      for (const n of list) {
        if (visited.has(n.id)) continue;
        visited.add(n.id);
        const kids = treeChildren.get(n.id) ?? [];
        const isExp = Boolean(expandedIds[n.id]);
        rows.push({
          kind: "tree",
          key: `tree-${n.id}`,
          node: n,
          depth,
          hasChildren: kids.length > 0,
          expanded: isExp,
        });
        if (kids.length > 0 && isExp && depth < 5) {
          walk(n.id, depth + 1);
        }
      }
    };
    walk(null, 0);

    // Collections
    const collections = active
      .filter((n) => isCollectionPage(n))
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    if (collections.length > 0) {
      rows.push({
        kind: "section",
        key: "sec-colls",
        label: "COLLECTIONS",
        count: collections.length,
      });
      for (const c of collections) {
        rows.push({ kind: "collection", key: `coll-${c.id}`, node: c });
      }
    }

    return { drawerRows: rows, trashedNodes: trashed };
  }, [nodes, favoriteIds, expandedIds]);

  const drawerTranslateX = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-DRAWER_WIDTH, 0],
  });
  const backdropOpacity = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.55],
  });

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
    <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
      <StatusBar style={theme.mode === "light" ? "dark" : "light"} />

      {/* Sync / offline banner */}
      {syncError ? (
        <Pressable
          style={[
            styles.banner,
            { backgroundColor: theme.warnBg, borderBottomColor: theme.border },
          ]}
          onPress={() => void loadVault(activeServer, activeWsId || undefined)}
        >
          <Text style={[styles.bannerTxt, { color: theme.warn }]} numberOfLines={1}>
            {syncError} · Tap to retry
          </Text>
        </Pressable>
      ) : null}

      {/* Main Page Stage */}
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
          connected={connected}
          onRefresh={() => void loadVault(activeServer, activeWsId || undefined)}
          onOpenDrawer={openDrawer}
          onSelectNode={(n) => setSelectedNodeId(n.id)}
          onOpenWikilink={handleOpenWikilink}
          onToggleFavorite={handleToggleFavorite}
          onSavePatch={handleSavePatch}
          onTrashNode={(n) => void handleTrashNode(n)}
          onAddChildPage={(parent) => {
            setCaptureBlock(null);
            setCaptureParentId(parent.id);
            setCaptureOpen(true);
          }}
          onAddCollectionItem={(blk) => {
            setCaptureBlock(blk ?? null);
            setCaptureParentId(selectedNode.id);
            setCaptureOpen(true);
          }}
          onLoadCollectionRows={handleLoadCollectionRows}
          onEditingChange={setIsEditingPage}
        />
      ) : (
        <View style={styles.emptyStage}>
          <View style={[styles.emptyHeader, { borderBottomColor: theme.border }]}>
            <Pressable onPress={openDrawer} hitSlop={10} style={styles.iconBtn}>
              <IconMenu size={20} color={theme.text} />
            </Pressable>
            <Text style={[styles.emptyHeaderTitle, { color: theme.text }]} numberOfLines={1}>
              {activeServer.activeVaultTitle || activeServer.name}
            </Text>
            <Pressable onPress={() => setSearchOpen(true)} hitSlop={10} style={styles.iconBtn}>
              <IconSearch size={19} color={theme.textSoft} />
            </Pressable>
          </View>
          <View style={styles.emptyCenter}>
            {refreshing ? (
              <>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                  Loading vault...
                </Text>
              </>
            ) : (
              <>
                <IconDatabase size={32} color={theme.textDim} />
                <Text style={[styles.emptyHeading, { color: theme.text }]}>
                  {activeServer.activeVaultTitle || "Trackr"}
                </Text>
                <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                  Open the sidebar to browse pages, or capture a new note.
                </Text>
                <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                    onPress={() => {
                      setCaptureBlock(null);
                      setCaptureParentId(null);
                      setCaptureOpen(true);
                    }}
                  >
                    <IconPlus size={15} color={theme.accentText} />
                    <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.accentText }}>
                      New Page
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.outlineBtn, { borderColor: theme.borderStrong }]}
                    onPress={() => void handleOpenOrCreateToday()}
                  >
                    <IconCalendar size={15} color={theme.text} />
                    <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
                      Today
                    </Text>
                  </Pressable>
                </View>
              </>
            )}
          </View>
        </View>
      )}

      {/* Floating Quick Capture FAB */}
      {!isEditingPage && !drawerOpen && (
        <Pressable
          style={[styles.fab, { backgroundColor: theme.accent }]}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            setCaptureBlock(null);
            setCaptureParentId(selectedNode?.id ?? null);
            setCaptureOpen(true);
          }}
        >
          <IconPlus size={22} color={theme.accentText} strokeWidth={2.2} />
        </Pressable>
      )}

      {/* Spring Slide-Out Navigation Drawer */}
      {drawerOpen && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <Animated.View
            style={[styles.backdrop, { opacity: backdropOpacity }]}
            pointerEvents="auto"
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} />
          </Animated.View>

          <Animated.View
            {...drawerPanResponder.panHandlers}
            style={[
              styles.drawer,
              {
                width: DRAWER_WIDTH,
                backgroundColor: theme.bgCard,
                borderRightColor: theme.border,
                transform: [{ translateX: drawerTranslateX }],
              },
            ]}
          >
            {/* Vault Switcher Pill */}
            <View style={[styles.drawerHead, { borderBottomColor: theme.border }]}>
              <Pressable
                style={[
                  styles.vaultPill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  closeDrawer();
                  setSettingsOpen(true);
                }}
              >
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: connected ? theme.ok : theme.warn },
                  ]}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.vaultPillTitle, { color: theme.text }]} numberOfLines={1}>
                    {activeServer.activeVaultTitle || activeServer.name}
                  </Text>
                  <Text style={[styles.vaultPillSub, { color: theme.textMuted }]} numberOfLines={1}>
                    {activeServer.name}
                  </Text>
                </View>
                <IconChevronDown size={14} color={theme.textMuted} />
              </Pressable>

              <Pressable
                style={[styles.drawerIconBtn, { borderColor: theme.border }]}
                onPress={() => {
                  closeDrawer();
                  setSearchOpen(true);
                }}
              >
                <IconSearch size={16} color={theme.textSoft} />
              </Pressable>
            </View>

            {/* Workspace Switcher (when multiple workspaces exist) */}
            {workspaces.length > 1 && (
              <View style={[styles.wsStrip, { borderBottomColor: theme.border }]}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6 }}
                >
                  {workspaces.map((ws) => {
                    const active = ws.id === activeWsId;
                    return (
                      <Pressable
                        key={ws.id}
                        style={[
                          styles.wsPill,
                          {
                            borderColor: active ? theme.accent : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgElevated,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          if (ws.id !== activeWsId) {
                            void loadVault(activeServer, ws.id);
                          }
                        }}
                      >
                        <Text
                          style={[
                            styles.wsPillTxt,
                            { color: active ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {ws.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {/* Quick Actions: Today + Search + New */}
            <View style={[styles.quickRow, { borderBottomColor: theme.border }]}>
              <Pressable
                style={[styles.quickBtn, { backgroundColor: theme.bgElevated }]}
                onPress={() => void handleOpenOrCreateToday()}
              >
                <IconCalendar size={14} color={theme.accent} />
                <Text style={[styles.quickTxt, { color: theme.text }]}>Today</Text>
              </Pressable>
              <Pressable
                style={[styles.quickBtn, { backgroundColor: theme.bgElevated }]}
                onPress={() => {
                  closeDrawer();
                  setSearchOpen(true);
                }}
              >
                <IconSearch size={14} color={theme.textSoft} />
                <Text style={[styles.quickTxt, { color: theme.text }]}>Search</Text>
              </Pressable>
              <Pressable
                style={[styles.quickBtn, { backgroundColor: theme.accentBg }]}
                onPress={() => {
                  closeDrawer();
                  setCaptureBlock(null);
                  setCaptureParentId(null);
                  setCaptureOpen(true);
                }}
              >
                <IconZap size={14} color={theme.accent} />
                <Text style={[styles.quickTxt, { color: theme.accent }]}>New</Text>
              </Pressable>
            </View>

            {/* Virtualized Page Tree */}
            <FlatList
              data={drawerRows}
              keyExtractor={(item) => item.key}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingVertical: 8, paddingBottom: 20 }}
              renderItem={({ item }) => {
                if (item.kind === "section") {
                  return (
                    <View style={styles.drawerSectionHead}>
                      <Text style={[styles.drawerSectionTxt, { color: theme.textMuted }]}>
                        {item.label}
                      </Text>
                      {item.count !== undefined && (
                        <Text style={[styles.drawerSectionCount, { color: theme.textDim }]}>
                          {item.count}
                        </Text>
                      )}
                    </View>
                  );
                }

                if (item.kind === "fav") {
                  const active = item.node.id === selectedNodeId;
                  return (
                    <Pressable
                      style={[
                        styles.treeRow,
                        active && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedNodeId(item.node.id);
                        closeDrawer();
                      }}
                    >
                      <IconStar size={14} color={theme.warn} filled />
                      <Text
                        style={[
                          styles.treeTitle,
                          { color: active ? theme.accent : theme.text },
                        ]}
                        numberOfLines={1}
                      >
                        {item.node.title || "Untitled"}
                      </Text>
                    </Pressable>
                  );
                }

                if (item.kind === "collection") {
                  const active = item.node.id === selectedNodeId;
                  return (
                    <Pressable
                      style={[
                        styles.treeRow,
                        active && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedNodeId(item.node.id);
                        closeDrawer();
                      }}
                    >
                      <IconDatabase size={14} color={theme.accent} />
                      <Text
                        style={[
                          styles.treeTitle,
                          { color: active ? theme.accent : theme.text },
                        ]}
                        numberOfLines={1}
                      >
                        {item.node.title || "Untitled"}
                      </Text>
                    </Pressable>
                  );
                }

                const active = item.node.id === selectedNodeId;
                return (
                  <View
                    style={[
                      styles.treeRow,
                      { paddingLeft: 10 + item.depth * 16 },
                      active && { backgroundColor: theme.accentBg },
                    ]}
                  >
                    {item.hasChildren ? (
                      <Pressable
                        hitSlop={8}
                        style={styles.chevBtn}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setExpandedIds((prev) => ({
                            ...prev,
                            [item.node.id]: !prev[item.node.id],
                          }));
                        }}
                      >
                        {item.expanded ? (
                          <IconChevronDown size={13} color={theme.textMuted} />
                        ) : (
                          <IconChevronRight size={13} color={theme.textMuted} />
                        )}
                      </Pressable>
                    ) : (
                      <View style={styles.chevBtn} />
                    )}

                    <Pressable
                      style={styles.treeMainTap}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedNodeId(item.node.id);
                        closeDrawer();
                      }}
                    >
                      {isCollectionPage(item.node) ? (
                        <IconDatabase
                          size={14}
                          color={active ? theme.accent : theme.textMuted}
                        />
                      ) : (
                        <IconFileText
                          size={14}
                          color={active ? theme.accent : theme.textMuted}
                        />
                      )}
                      <Text
                        style={[
                          styles.treeTitle,
                          { color: active ? theme.accent : theme.textSoft },
                          active && { fontWeight: "600" },
                        ]}
                        numberOfLines={1}
                      >
                        {item.node.title || "Untitled"}
                      </Text>
                    </Pressable>
                  </View>
                );
              }}
            />

            {/* Drawer Footer: Trash & Settings */}
            <View style={[styles.drawerFoot, { borderTopColor: theme.border }]}>
              <Pressable
                style={styles.footBtn}
                onPress={() => {
                  closeDrawer();
                  setTrashOpen(true);
                }}
              >
                <IconTrash size={15} color={theme.textMuted} />
                <Text style={[styles.footTxt, { color: theme.textSoft }]}>Trash</Text>
                {trashedNodes.length > 0 && (
                  <View style={[styles.badge, { backgroundColor: theme.bgElevated }]}>
                    <Text style={[styles.badgeTxt, { color: theme.textMuted }]}>
                      {trashedNodes.length}
                    </Text>
                  </View>
                )}
              </Pressable>

              <Pressable
                style={styles.footBtn}
                onPress={() => {
                  closeDrawer();
                  setSettingsOpen(true);
                }}
              >
                <IconSettings size={15} color={theme.textMuted} />
                <Text style={[styles.footTxt, { color: theme.textSoft }]}>Settings</Text>
              </Pressable>
            </View>
          </Animated.View>
        </View>
      )}

      {/* Modals */}
      <QuickCaptureModal
        visible={captureOpen}
        nodes={nodes}
        blocks={blocks}
        models={models}
        formsByModelId={formsByModelId}
        defaultParentId={captureParentId}
        defaultCollectionBlock={captureBlock}
        onClose={() => setCaptureOpen(false)}
        onSubmit={handleCreatePage}
      />

      <SearchModal
        visible={searchOpen}
        server={activeServer}
        workspaceId={activeWsId}
        nodes={nodes}
        onClose={() => setSearchOpen(false)}
        onSelectNode={(n) => setSelectedNodeId(n.id)}
      />

      <SettingsModal
        visible={settingsOpen}
        servers={servers}
        activeServer={activeServer}
        connected={connected}
        onClose={() => setSettingsOpen(false)}
        onSelectServer={handleSelectServer}
        onSwitchVault={handleSwitchVault}
        onAddServer={() => setConnectModalOpen(true)}
        onRemoveServer={handleRemoveServer}
        onServerUrlUpdated={handleServerUrlUpdated}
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

      <Modal
        visible={connectModalOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setConnectModalOpen(false)}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
          <ConnectScreen
            servers={servers}
            activeServerId={activeServerId}
            connected={connected}
            onSelectServer={handleSelectServer}
            onServerSaved={handleServerSaved}
            onRemoveServer={handleRemoveServer}
            onServerUrlUpdated={handleServerUrlUpdated}
            onClose={() => setConnectModalOpen(false)}
          />
        </SafeAreaView>
      </Modal>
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
  banner: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bannerTxt: { fontSize: 12, fontWeight: "600", textAlign: "center" },
  emptyStage: { flex: 1 },
  emptyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  emptyHeaderTitle: { fontSize: 15.5, fontWeight: "600", flex: 1, textAlign: "center" },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 10,
  },
  emptyHeading: { fontSize: 19, fontWeight: "700" },
  emptySub: { fontSize: 13.5, textAlign: "center", lineHeight: 20 },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  outlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  fab: {
    position: "absolute",
    right: 18,
    bottom: 22,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.32,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "#000",
  },
  drawer: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRightWidth: 1,
  },
  drawerHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  vaultPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    minWidth: 0,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  vaultPillTitle: { fontSize: 13.5, fontWeight: "700" },
  vaultPillSub: { fontSize: 11 },
  drawerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  wsStrip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  wsPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  wsPillTxt: { fontSize: 12, fontWeight: "600" },
  quickRow: {
    flexDirection: "row",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  quickBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 8,
    borderRadius: 9,
  },
  quickTxt: { fontSize: 12.5, fontWeight: "600" },
  drawerSectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 5,
  },
  drawerSectionTxt: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7 },
  drawerSectionCount: { fontSize: 10.5, fontFamily: "monospace" },
  treeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    marginHorizontal: 6,
  },
  chevBtn: {
    width: 20,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  treeMainTap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  treeTitle: { flex: 1, fontSize: 13.5 },
  drawerFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  footBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 8,
  },
  footTxt: { fontSize: 13, fontWeight: "600" },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  badgeTxt: { fontSize: 11, fontFamily: "monospace" },
});
