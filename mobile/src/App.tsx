import * as Clipboard from "expo-clipboard";
import { Directory, File, Paths } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  Keyboard,
  Linking,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getLastBootstrapEtag,
  MAX_BATCH_BODY_FETCH,
  primeBootstrapEtagCache,
  trackrApi,
  TrackrHttpError,
} from "./api";
import { AutomationInputsSheet } from "./BlockWidgets";
import { BottomSheet, useSheetMounted } from "./BottomSheet";
import {
  appendCachedDelta,
  clearServerOfflineData,
  compactCachedSnapshot,
  deleteCachedNodeBody,
  loadCachedNodeBody,
  loadCachedSnapshot,
  loadDeferredPerNodeBodies,
  loadPersistedTabs,
  migrateServerOfflineData,
  pruneCachedNodeBodies,
  saveCachedSnapshot,
  savePersistedTabs,
  scheduleCachedSnapshotSave,
  updateCachedNodeBody,
} from "./cache";
import {
  clearNodeBodies,
  deleteNodeBody,
  getNodeBody,
  getNodeBodyEntry,
  hasNodeBody,
  isBodyOnlyNodePatch,
  pinNodeIds,
  resolveEffectiveNodeBody,
  setNodeBodiesBatch,
  setNodeBody,
  stripNodeBodyForState,
} from "./nodeBodyStore";
import { ConnectScreen } from "./ConnectScreen";
import { computeTwoWayMirrorDeltas } from "./databaseDepth";
import {
  clearServerMetaRecords,
  ensureLocalServer,
  isLocalServer,
  loadFavoriteIds,
  loadLastWorkspaceId,
  loadRecentIds,
  loadSavedServers,
  pickReachableServerUrl,
  saveFavoriteIds,
  saveLastWorkspaceId,
  saveRecentIds,
  saveSavedServers,
  updateServerUrls,
} from "./hosts";
import {
  createLocalBlock,
  createLocalNode,
  createLocalWorkspace,
  deleteLocalBlock,
  deleteLocalModel,
  deleteLocalWorkspace,
  emptyLocalTrash,
  loadLocalVaultData,
  promoteLocalModelsGlobal,
  purgeLocalNode,
  renameLocalModelField,
  renameLocalWorkspace,
  restoreLocalNode,
  saveLocalModel,
  trashLocalNode,
  updateLocalBlock,
  updateLocalNode,
} from "./localVaultStore";
import {
  IconAlertCircle,
  IconCalendar,
  IconCanvas,
  IconCheck,
  IconCheckSquare,
  IconClock,
  IconDatabase,
  IconEdit,
  IconEye,
  IconFileText,
  IconInspector,
  IconMoreHorizontal,
  IconPlus,
  IconSearch,
  IconZap,
} from "./Icons";
import { MobileNavBar } from "./MobileNavBar";
import { OpenTasksModal } from "./OpenTasksModal";
import { PageSkeleton } from "./Skeleton";
import { slugifyHeading } from "./MarkdownView";
import {
  mergeNotesContent,
  parseAliases,
  parseWikilinkTarget,
  rewriteIncomingWikilinks,
} from "./markdownUtils";
import { clearLocalSnapMetaCache, KnowledgeGraphModal } from "./PageExtrasModals";
import { PageScreen, type PageHeaderActions } from "./PageScreen";
import { resetPageScrollStore, usePageHeaderState } from "./pageScrollStore";
import { PageSettingsModal, type PageSettingsTab } from "./PageSettingsModal";
import type { ModelEditorSavePayload } from "./ModelEditorModal";
import { ModelsManagerModal } from "./modals/ModelsManagerModal";
import { NewItemModal } from "./NewItemModal";
import { NotificationsModal } from "./NotificationsModal";
import { RunReportModal } from "./RunReportModal";
import { SearchModal } from "./SearchModal";
import { ServerAdminModal } from "./ServerAdminModal";
import { SettingsModal } from "./SettingsModal";
import type { NewRowTemplateData } from "./CollectionView";
import { RightInspectorDrawer } from "./RightInspectorDrawer";
import { SidebarDrawer } from "./SidebarDrawer";
import {
  allocateTempNodeId,
  applyQueuedMutationsToWorkspace,
  buildOfflineOptimisticPageNode,
  canApplyBootDelta,
  enqueueMutation,
  fetchEventsDelta,
  filterDeltaForProtectedNodes,
  getCachedMutationQueueSync,
  isNetworkOrTransientError,
  isTempNodeId,
  loadMutationQueue,
  QueuePersistenceError,
  reconcileDeltaBlocks,
  removeMutation,
  requeueConflictMutations,
  useLiveDeltaSync,
  type QueuedMutation,
  type SyncConflict,
} from "./syncEngine";
import {
  hasValidHistoryEntry,
  pruneTabHistory,
  pushTabHistory,
  remapTabHistoryId,
  stepTabBack,
  stepTabForward,
} from "./tabHistory";
import { TabBar, type MobileTab, type SaveStatus } from "./TabBar";
import { ThemeProvider, useTheme } from "./theme";
import { TrashModal } from "./TrashModal";
import {
  ActivityFeedModal,
  BookmarksModal,
  CommandPaletteModal,
  ConflictDiffModal,
  normalizeBookmarks,
  VaultHealthModal,
  WorkspaceAutomationsModal,
  type BookmarkItem,
  type LegacyOrTypedBookmark,
} from "./WorkspaceToolsModals";
import {
  automationNeedsInputs,
  encodeFlatDcf,
  formatRelativeDate,
  isBackingList,
  isCanvasPage,
  isCollectionBlock,
  isCollectionPage,
  isLegacyTemplateNode,
  isTemplateNode,
  isTrashedNode,
  parseAutomationBlock,
  parseCheckboxValue,
  parseCollectionFields,
  parseDefaultPageTemplateNodeId,
  parseFlatDcf,
  parseNodeAliases,
  resolveAutoDefaultTemplateId,
  setActiveTemplatesFolder,
  TEMPLATE_MARKER_PROPS,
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
  type VaultMetaIndex,
  type Workspace,
  type WorkspaceBootstrapResponse,
} from "./types";
import { buildVaultMetaIndex, updateVaultMetaIndex } from "./vaultIndex";
import { VaultSwitcherSheet } from "./VaultSwitcherSheet";

function metaScopeKey(serverId: string, vault: string): string {
  return `${serverId}::${vault}`;
}

const MAX_CACHED_COLLECTION_BLOCKS = 6;
const EMPTY_BODIES_RECORD: Record<string, string> = {};

function stripBootstrapBodies(boot: WorkspaceBootstrapResponse): WorkspaceBootstrapResponse {
  return {
    ...boot,
    nodes: (boot.nodes ?? []).map((n) =>
      n.body_md || !n.body_omitted ? { ...n, body_md: "", body_omitted: true } : n,
    ),
  };
}

interface ConnectedTabBarProps {
  tabs: MobileTab[];
  activeTabId: string;
  activeTitle: string;
  breadcrumbs: TrackrNode[];
  saveStatus: SaveStatus;
  saveError: string | null;
  isPageOpen: boolean;
  tabsSheetOpen: boolean;
  onCloseTabsSheet: () => void;
  isEditingPage: boolean;
  pageHeaderActionsRef: React.MutableRefObject<PageHeaderActions | null>;
  onOpenInspector: () => void;
  resolveNode: (id: number | null) => TrackrNode | null;
  onToggleSidebar: () => void;
  onOpenBreadcrumb: (crumb: TrackrNode) => void;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
  onNewTab: () => void;
  onRetryConnect: () => void;
  onPressSaveError: () => void;
}

/** Subscribes to `pageScrollStore` in isolation so scrolling past the page title never re-renders root `App`. */
const ConnectedTabBar = memo(function ConnectedTabBar({
  tabs,
  activeTabId,
  activeTitle,
  breadcrumbs,
  saveStatus,
  saveError,
  isPageOpen,
  tabsSheetOpen,
  onCloseTabsSheet,
  isEditingPage,
  pageHeaderActionsRef,
  onOpenInspector,
  resolveNode,
  onToggleSidebar,
  onOpenBreadcrumb,
  onActivateTab,
  onCloseTab,
  onCloseOtherTabs,
  onNewTab,
  onRetryConnect,
  onPressSaveError,
}: ConnectedTabBarProps) {
  const { theme } = useTheme();
  const pageHeaderState = usePageHeaderState();
  const handleScrollToTop = useCallback(
    () => pageHeaderActionsRef.current?.scrollToTop(),
    [pageHeaderActionsRef],
  );

  return (
    <TabBar
      tabs={tabs}
      activeTabId={activeTabId}
      activeTitle={activeTitle}
      breadcrumbs={breadcrumbs}
      saveStatus={saveStatus}
      saveError={saveError}
      isPageOpen={isPageOpen}
      titleScrolledPast={Boolean(pageHeaderState.titleScrolledPast)}
      tabsSheetOpen={tabsSheetOpen}
      onCloseTabsSheet={onCloseTabsSheet}
      headerRightControls={
        isPageOpen ? (
          <>
            {pageHeaderState.viewerCount > 0 && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 6,
                  paddingVertical: 2.5,
                  borderRadius: 999,
                  backgroundColor: theme.okBg,
                }}
              >
                <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: theme.ok }} />
                <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.ok }}>
                  {pageHeaderState.viewerCount === 1
                    ? pageHeaderState.singleViewerName || "1"
                    : `${pageHeaderState.viewerCount}`}
                </Text>
              </View>
            )}
            {pageHeaderState.uploading && (
              <ActivityIndicator size="small" color={theme.accent} />
            )}
            {pageHeaderState.canEditToggle ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isEditingPage ? "Done editing page" : "Edit page"}
                style={({ pressed }) => [
                  {
                    minWidth: 44,
                    height: 44,
                    paddingHorizontal: isEditingPage ? 10 : 0,
                    borderRadius: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                  },
                  isEditingPage && { backgroundColor: theme.accentBg },
                  pageHeaderState.bodyUnavailable && !isEditingPage && { opacity: 0.45 },
                  pressed && { opacity: 0.7 },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  pageHeaderActionsRef.current?.toggleEdit();
                }}
              >
                {isEditingPage ? (
                  <>
                    <IconEye size={16} color={theme.accent} />
                    <Text style={{ fontSize: 13, fontWeight: "600", color: theme.accent }}>Done</Text>
                  </>
                ) : (
                  <IconEdit size={18} color={theme.textSoft} />
                )}
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Page Inspector"
                style={({ pressed }) => [
                  {
                    width: 44,
                    height: 44,
                    borderRadius: 10,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                  pressed && { opacity: 0.7 },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenInspector();
                }}
              >
                <IconInspector size={19} color={theme.textSoft} />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Page menu"
              style={({ pressed }) => [
                {
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  alignItems: "center",
                  justifyContent: "center",
                },
                pressed && { opacity: 0.7 },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                pageHeaderActionsRef.current?.openMenu();
              }}
            >
              <IconMoreHorizontal size={20} color={theme.textSoft} />
            </Pressable>
          </>
        ) : undefined
      }
      resolveNode={resolveNode}
      onToggleSidebar={onToggleSidebar}
      onOpenBreadcrumb={onOpenBreadcrumb}
      onActivateTab={onActivateTab}
      onCloseTab={onCloseTab}
      onCloseOtherTabs={onCloseOtherTabs}
      onNewTab={onNewTab}
      onRetryConnect={onRetryConnect}
      onPressSaveError={onPressSaveError}
      onScrollToTop={handleScrollToTop}
    />
  );
});

const BOOKMARKS_META_FILE = "bookmarks_v1.json";

function getBookmarksFile(): File {
  const dir = new Directory(Paths.document, "trackr-meta");
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return new File(dir, BOOKMARKS_META_FILE);
}

async function loadScopedBookmarks(scopeKey: string): Promise<LegacyOrTypedBookmark[]> {
  try {
    const file = getBookmarksFile();
    if (!file.exists) return [];
    const raw = await file.text();
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, LegacyOrTypedBookmark[]>;
    const list = parsed?.[scopeKey];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function saveScopedBookmarks(scopeKey: string, items: BookmarkItem[]): Promise<void> {
  try {
    const file = getBookmarksFile();
    let all: Record<string, BookmarkItem[]> = {};
    if (file.exists) {
      const raw = await file.text().catch(() => "");
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, BookmarkItem[]>;
        if (parsed && typeof parsed === "object") all = parsed;
      }
    }
    all[scopeKey] = items;
    file.write(JSON.stringify(all));
  } catch {
    // Non-fatal persistence error
  }
}

function escapeRegExpForLink(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function maskNonProseForMentionLink(body: string): string {
  if (!body) return "";
  const blank = (m: string) => " ".repeat(m.length);
  return body
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/`[^`\n]+`/g, blank)
    .replace(/!?\[\[[^\]]+\]\]/g, blank)
    .replace(/!\[[^\]]*\]\([^)]+\)/g, blank)
    .replace(/\[[^\]]+\]\([^)]+\)/g, blank)
    .replace(/https?:\/\/\S+/gi, blank);
}

function linkFirstUnlinkedOccurrence(
  body: string,
  matchedText: string,
  targetTitle: string,
): { body: string; changed: boolean } {
  const cleanMatch = (matchedText || "").trim();
  const cleanTarget = (targetTitle || "").trim();
  if (!body || !cleanMatch || !cleanTarget) return { body, changed: false };
  const masked = maskNonProseForMentionLink(body);
  const esc = escapeRegExpForLink(cleanMatch);
  const startsWord = /^[A-Za-z0-9_]/.test(cleanMatch);
  const endsWord = /[A-Za-z0-9_]$/.test(cleanMatch);
  const pre = startsWord ? "(?<![A-Za-z0-9_])" : "";
  const post = endsWord ? "(?![A-Za-z0-9_])" : "";
  const re = new RegExp(`${pre}${esc}${post}`, "i");
  const hit = re.exec(masked);
  if (!hit) return { body, changed: false };
  const origSlice = body.slice(hit.index, hit.index + hit[0].length);
  const wikilink =
    origSlice.trim().toLowerCase() === cleanTarget.toLowerCase()
      ? `[[${cleanTarget}]]`
      : `[[${cleanTarget}|${origSlice}]]`;
  const nextBody =
    body.slice(0, hit.index) + wikilink + body.slice(hit.index + hit[0].length);
  return { body: nextBody, changed: true };
}

let tabCounter = 1;
function makeTabId(): string {
  tabCounter += 1;
  return `tab-${Date.now().toString(36)}-${tabCounter}`;
}

function createInitialTab(nodeId: number | null = null): MobileTab {
  return { id: makeTabId(), nodeId, backStack: [], forwardStack: [], expandedBlockId: null };
}

function TrackrMobileInner() {
  const { theme, dailyNotesEnabled } = useTheme();
  const [booting, setBooting] = useState(true);
  const [servers, setServers] = useState<SavedServer[]>([]);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pageSaveStatus, setPageSaveStatus] = useState<SaveStatus>("idle");
  const [pageSaveError, setPageSaveError] = useState<string | null>(null);
  const [statusStripExpanded, setStatusStripExpanded] = useState(false);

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
  const [bodyFetchFailedId, setBodyFetchFailedId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [favoriteIds, setFavoriteIds] = useState<number[]>([]);
  const [recentIds, setRecentIds] = useState<number[]>([]);
  const [isEditingPage, setIsEditingPage] = useState(false);
  const [autoEditNodeId, setAutoEditNodeId] = useState<number | null>(null);
  const [quickCaptureNodeId, setQuickCaptureNodeId] = useState<number | null>(null);

  // Drawer & Bottom Sheets
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tabsSheetOpen, setTabsSheetOpen] = useState(false);
  const [drawerDragging, setDrawerDragging] = useState(false);
  const drawerAnim = useRef(new Animated.Value(0)).current;
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState("");
  const [vaultSheetOpen, setVaultSheetOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const refreshUnreadNotifications = useCallback(() => {
    const srv = activeServerRef.current;
    const ws = activeWsIdRef.current;
    if (!srv || ws <= 0 || isLocalServer(srv)) return;
    void trackrApi
      .listNotifications(srv, ws, true)
      .then((res) => setUnreadNotifications(res.unread_count ?? 0))
      .catch(() => {});
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pageSettingsNodeId, setPageSettingsNodeId] = useState<number | null>(null);
  const [pageSettingsInitialTab, setPageSettingsInitialTab] = useState<PageSettingsTab>("general");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [scrollToHeadingReq, setScrollToHeadingReq] = useState<{
    slug: string;
    text: string;
    nonce: number;
  } | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [vaultHealthOpen, setVaultHealthOpen] = useState(false);
  const [workspaceAutomationsOpen, setWorkspaceAutomationsOpen] = useState(false);
  const [modelsManagerState, setModelsManagerState] = useState<{
    open: boolean;
    openNew?: boolean;
    editModelName?: string | null;
  }>({ open: false });
  const [runReportBlock, setRunReportBlock] = useState<PageBlock | null>(null);
  const [serverAdminOpen, setServerAdminOpen] = useState(false);
  const [conflictQueue, setConflictQueue] = useState<
    Array<{ conflict: SyncConflict; mutation: QueuedMutation }>
  >([]);
  const [dismissedConflicts, setDismissedConflicts] = useState<
    Array<{ conflict: SyncConflict; mutation: QueuedMutation }>
  >([]);
  const activeConflict = conflictQueue[0] ?? null;
  const [authExpired, setAuthExpired] = useState(false);
  const [initialEventSeq, setInitialEventSeq] = useState<number>(0);
  const [bootMetaSig, setBootMetaSig] = useState<string | undefined>(undefined);
  const [attachmentNodeIds, setAttachmentNodeIds] = useState<Set<number> | null>(null);
  const [connectSheetOpen, setConnectSheetOpen] = useState(false);
  const [connectReauthServer, setConnectReauthServer] = useState<SavedServer | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [openTasksOpen, setOpenTasksOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const lastRootBackPressRef = useRef<number>(0);
  const insets = useSafeAreaInsets();
  const tabsHydratedScopeRef = useRef<string>("");

  // Smooth BottomSheet exit animations without keeping closed heavy modals permanently mounted
  const captureMounted = useSheetMounted(captureOpen);
  const searchMounted = useSheetMounted(searchOpen);
  const paletteMounted = useSheetMounted(paletteOpen);
  const settingsMounted = useSheetMounted(settingsOpen);
  const trashMounted = useSheetMounted(trashOpen);
  const openTasksMounted = useSheetMounted(openTasksOpen);
  const connectSheetMounted = useSheetMounted(connectSheetOpen);
  const workspaceAutomationsMounted = useSheetMounted(workspaceAutomationsOpen);
  const notificationsMounted = useSheetMounted(notificationsOpen);
  const vaultSheetMounted = useSheetMounted(vaultSheetOpen);
  const [captureParentId, setCaptureParentId] = useState<number | null>(null);
  const [captureBlock, setCaptureBlock] = useState<PageBlock | null>(null);
  const [captureModel, setCaptureModel] = useState<string | null>(null);
  const [captureInitialProps, setCaptureInitialProps] = useState<Record<string, PropValue> | null>(
    null,
  );
  const [captureInitialTitle, setCaptureInitialTitle] = useState<string | null>(null);
  const [captureInitialBody, setCaptureInitialBody] = useState<string | null>(null);

  // Automation execution & toast feedback
  const [runningAutomationKey, setRunningAutomationKey] = useState<string | null>(null);
  const [pendingAutomation, setPendingAutomation] = useState<{
    automation: Automation;
    itemId?: number;
    itemIds?: number[];
  } | null>(null);
  const pendingAutomationMounted = useSheetMounted(Boolean(pendingAutomation));
  const [toast, setToast] = useState<{
    message: string;
    tone: "ok" | "error" | "info";
    action?: { label: string; onPress: () => void };
  } | null>(null);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modalTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchingBodyIdsRef = useRef<Set<number>>(new Set());
  const hydratingPromisesRef = useRef<Map<number, Promise<TrackrNode | null>>>(new Map());
  const pendingBodyBatchIdsRef = useRef<Set<number>>(new Set());
  const pendingBodyBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requestScrollToHeading = useCallback(
    (headingOrSubpath: string, explicitSlug?: string) => {
      const clean = (headingOrSubpath || "").replace(/^#/, "").trim();
      if (!clean && !explicitSlug) return;
      const slug = explicitSlug || slugifyHeading(clean) || clean.toLowerCase();
      setScrollToHeadingReq({
        slug,
        text: clean || slug,
        nonce: Date.now() + Math.random(),
      });
    },
    [],
  );

  const deferAfterModalClose = useCallback((fn: () => void, delayMs = 260) => {
    if (modalTransitionTimerRef.current) clearTimeout(modalTransitionTimerRef.current);
    modalTransitionTimerRef.current = setTimeout(() => {
      modalTransitionTimerRef.current = null;
      fn();
    }, delayMs);
  }, []);

  useEffect(
    () => () => {
      if (modalTransitionTimerRef.current) {
        clearTimeout(modalTransitionTimerRef.current);
        modalTransitionTimerRef.current = null;
      }
    },
    [],
  );

  const saveStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // MOB-BUG-04: Monotonic scope epoch so stale async responses from previous vault/ws are ignored
  const scopeEpochRef = useRef(0);
  const lastBootstrapRef = useRef<WorkspaceBootstrapResponse | null>(null);
  const blocksRef = useRef<PageBlock[]>([]);
  blocksRef.current = blocks;
  const nodesRef = useRef<TrackrNode[]>([]);
  nodesRef.current = nodes;
  const tabsRef = useRef<MobileTab[]>(tabs);
  tabsRef.current = tabs;
  const collectionRowsByBlockIdRef = useRef<Record<number, TrackrNode[]>>({});
  collectionRowsByBlockIdRef.current = collectionRowsByBlockId;
  const collectionRowsLruRef = useRef<number[]>([]);
  const setCappedCollectionRows = useCallback((blockId: number, rowNodes: TrackrNode[]) => {
    const lru = collectionRowsLruRef.current.filter((id) => id !== blockId);
    lru.push(blockId);
    const openNodeIds = new Set(
      tabsRef.current
        .map((t) => t.nodeId)
        .filter((id): id is number => typeof id === "number" && id > 0),
    );
    const pinnedBlockIds = new Set<number>([blockId]);
    for (const blk of blocksRef.current) {
      if (openNodeIds.has(blk.container_id)) pinnedBlockIds.add(blk.id);
    }
    setCollectionRowsByBlockId((prev) => {
      const next: Record<number, TrackrNode[]> = { ...prev, [blockId]: rowNodes };
      if (Object.keys(next).length > MAX_CACHED_COLLECTION_BLOCKS) {
        for (const candidate of [...lru]) {
          if (Object.keys(next).length <= MAX_CACHED_COLLECTION_BLOCKS) break;
          if (pinnedBlockIds.has(candidate)) continue;
          delete next[candidate];
          const idx = lru.indexOf(candidate);
          if (idx >= 0) lru.splice(idx, 1);
        }
      }
      collectionRowsLruRef.current = lru;
      return next;
    });
  }, []);
  const blockSaveSeqRef = useRef<Map<number, number>>(new Map());
  const blockSaveChainRef = useRef<Map<number, Promise<unknown>>>(new Map());
  const nodeSaveSeqRef = useRef<Map<number, number>>(new Map());
  const nodeSaveChainRef = useRef<Map<number, Promise<unknown>>>(new Map());
  const dailyNoteInFlightRef = useRef(false);
  const refreshPendingCountRef = useRef<(() => Promise<number>) | null>(null);
  const activePageFlushRef = useRef<(() => void) | null>(null);
  const pageHeaderActionsRef = useRef<PageHeaderActions | null>(null);
  const { width: winWidth } = useWindowDimensions();
  const drawerWidth = Math.min(320, Math.round(winWidth * 0.85));
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;
  const drawerDraggingRef = useRef(drawerDragging);
  drawerDraggingRef.current = drawerDragging;
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;

  // MOB-BUG-13: Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (saveStatusTimerRef.current) clearTimeout(saveStatusTimerRef.current);
    };
  }, []);

  const activeServer = useMemo(
    () => servers.find((s) => s.id === activeServerId) ?? servers[0] ?? null,
    [servers, activeServerId],
  );
  const activeServerRef = useRef<SavedServer | null>(null);
  activeServerRef.current = activeServer;

  const isViewer = useMemo(() => {
    if (!activeServer?.activeVault) return false;
    const v = activeServer.vaults?.find((x) => x.name === activeServer.activeVault);
    return v?.role === "viewer";
  }, [activeServer]);

  const isVaultOwner = useMemo(() => {
    if (!activeServer) return false;
    if (activeServer.mode === "single") return true;
    const v = activeServer.vaults?.find((x) => x.name === activeServer.activeVault);
    return !v?.role || v.role === "owner" || v.role === "admin";
  }, [activeServer]);

  const activeWsIdRef = useRef<number>(0);
  activeWsIdRef.current = activeWsId;

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWsId) ?? workspaces[0] ?? null,
    [workspaces, activeWsId],
  );

  const templatesNodeId = useMemo<number | null>(() => {
    const raw = (parseFlatDcf(activeWorkspace?.settings_dcf || "").templates_node_id ?? "").trim();
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [activeWorkspace?.settings_dcf]);

  // Synchronously update active Templates folder descendant lookup before any index or view reads `isTemplateNode`.
  useMemo(() => {
    setActiveTemplatesFolder(templatesNodeId, nodes);
  }, [templatesNodeId, nodes]);

  const defaultPageTemplateNodeId = useMemo<number | null>(
    () => parseDefaultPageTemplateNodeId(activeWorkspace?.settings_dcf, nodes),
    [activeWorkspace?.settings_dcf, nodes],
  );
  const defaultPageTemplateNodeIdRef = useRef<number | null>(defaultPageTemplateNodeId);
  defaultPageTemplateNodeIdRef.current = defaultPageTemplateNodeId;

  const prevVaultIndexRef = useRef<{
    nodes: TrackrNode[];
    templatesNodeId: number | null;
    index: VaultMetaIndex;
  } | null>(null);
  const vaultMetaIndex = useMemo(() => {
    const prev = prevVaultIndexRef.current;
    const next =
      prev && prev.templatesNodeId === templatesNodeId
        ? updateVaultMetaIndex(prev.index, prev.nodes, nodes)
        : buildVaultMetaIndex(nodes);
    prevVaultIndexRef.current = { nodes, templatesNodeId, index: next };
    return next;
  }, [nodes, templatesNodeId]);
  const nodesById = vaultMetaIndex.byId;

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );

  const selectedNodeId = activeTab?.nodeId ?? null;
  const selectedNodeIdRef = useRef<number | null>(selectedNodeId);
  selectedNodeIdRef.current = selectedNodeId;
  const selectedNode = useMemo(() => {
    if (selectedNodeId === null) return null;
    const n = nodesById.get(selectedNodeId) ?? null;
    return n && !isTrashedNode(n) ? n : null;
  }, [nodesById, selectedNodeId]);
  const selectedNodeRef = useRef<TrackrNode | null>(selectedNode);
  selectedNodeRef.current = selectedNode;

  const activeExpandedBlock = useMemo(() => {
    const expId = activeTab?.expandedBlockId ?? null;
    if (expId == null || !selectedNode) return null;
    const blk = blocks.find((b) => b.id === expId && b.container_id === selectedNode.id);
    return blk && isCollectionBlock(blk) ? blk : null;
  }, [activeTab?.expandedBlockId, selectedNode, blocks]);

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

  const handleSaveStatusChange = useCallback((status: SaveStatus, errorMessage?: string) => {
    if (saveStatusTimerRef.current) {
      clearTimeout(saveStatusTimerRef.current);
      saveStatusTimerRef.current = null;
    }
    setPageSaveStatus(status);
    if (status === "error") {
      setPageSaveError(errorMessage?.trim() || "Could not save changes to the server.");
    } else {
      setPageSaveError(null);
    }
    if (status === "saved") {
      saveStatusTimerRef.current = setTimeout(() => {
        setPageSaveStatus((cur) => (cur === "saved" ? "idle" : cur));
      }, 1800);
    }
  }, []);

  const showToast = useCallback(
    (
      message: string,
      tone: "ok" | "error" | "info" = "info",
      action?: { label: string; onPress: () => void },
    ) => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast({ message, tone, action });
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
      }, action ? 4500 : 2800);
    },
    [toastAnim],
  );

  // Debounced recentIds persistence (500ms, flushed immediately on AppState background/unmount)
  const pendingRecentSaveRef = useRef<{ scopeKey: string; ids: number[] } | null>(null);
  const recentSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushPendingRecentSave = useCallback(() => {
    if (recentSaveTimerRef.current) {
      clearTimeout(recentSaveTimerRef.current);
      recentSaveTimerRef.current = null;
    }
    const pending = pendingRecentSaveRef.current;
    if (pending) {
      pendingRecentSaveRef.current = null;
      void saveRecentIds(pending.scopeKey, pending.ids);
    }
  }, []);

  const scheduleSaveRecentIds = useCallback((scopeKey: string, ids: number[]) => {
    pendingRecentSaveRef.current = { scopeKey, ids };
    if (recentSaveTimerRef.current) {
      clearTimeout(recentSaveTimerRef.current);
    }
    recentSaveTimerRef.current = setTimeout(() => {
      recentSaveTimerRef.current = null;
      const pending = pendingRecentSaveRef.current;
      if (pending) {
        pendingRecentSaveRef.current = null;
        void saveRecentIds(pending.scopeKey, pending.ids);
      }
    }, 500);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        flushPendingRecentSave();
        const srv = activeServerRef.current;
        const ws = activeWsIdRef.current;
        if (srv && !isLocalServer(srv) && ws > 0) {
          void compactCachedSnapshot(srv.id, srv.activeVault, ws, srv.username);
        }
      }
    });
    return () => {
      sub.remove();
      flushPendingRecentSave();
    };
  }, [flushPendingRecentSave]);

  // Record a page visit in recentIds
  const recordRecent = useCallback(
    (nodeId: number) => {
      const srv = activeServerRef.current;
      if (!srv) return;
      const scopeKey = metaScopeKey(srv.id, srv.activeVault);
      setRecentIds((prev) => {
        const next = [nodeId, ...prev.filter((id) => id !== nodeId)].slice(0, 12);
        scheduleSaveRecentIds(scopeKey, next);
        return next;
      });
    },
    [scheduleSaveRecentIds],
  );

  const dismissRecent = useCallback(
    (nodeId: number) => {
      const srv = activeServerRef.current;
      if (!srv) return;
      const scopeKey = metaScopeKey(srv.id, srv.activeVault);
      setRecentIds((prev) => {
        const next = prev.filter((id) => id !== nodeId);
        scheduleSaveRecentIds(scopeKey, next);
        return next;
      });
    },
    [scheduleSaveRecentIds],
  );

  // Tab navigation helpers
  const isNavigableHistoryNode = useCallback(
    (id: number) => {
      const candNode = nodesById.get(id);
      return Boolean(candNode && !isTrashedNode(candNode) && !isBackingList(candNode));
    },
    [nodesById],
  );

  const openNodeInCurrentTab = useCallback(
    (nodeId: number) => {
      recordRecent(nodeId);
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTabId ? pushTabHistory(t, nodeId) : t)),
      );
    },
    [activeTabId, recordRecent],
  );

  const setExpandedBlockInActiveTab = useCallback(
    (blockId: number | null) => {
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTabId ? { ...t, expandedBlockId: blockId } : t)),
      );
    },
    [activeTabId],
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
      if (tabs.length <= 1) {
        const fresh = createInitialTab(null);
        setTabs([fresh]);
        setActiveTabId(fresh.id);
        return;
      }
      const idx = tabs.findIndex((t) => t.id === tabId);
      const remaining = tabs.filter((t) => t.id !== tabId);
      setTabs(remaining);
      if (tabId === activeTabId) {
        const nextActive = remaining[Math.max(0, idx - 1)] ?? remaining[0];
        if (nextActive) setActiveTabId(nextActive.id);
      }
    },
    [tabs, activeTabId],
  );

  const goBackInActiveTab = useCallback(() => {
    const parentFallbackId =
      breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1].id : null;
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTabId) return t;
        const canCollapseExpanded =
          t.expandedBlockId != null &&
          t.nodeId != null &&
          blocks.some(
            (b) =>
              b.id === t.expandedBlockId &&
              b.container_id === t.nodeId &&
              isCollectionBlock(b),
          );
        return stepTabBack(t, {
          isValidNode: isNavigableHistoryNode,
          collapseExpandedBlock: canCollapseExpanded,
          fallbackParentId: parentFallbackId,
        });
      }),
    );
  }, [activeTabId, blocks, breadcrumbs, isNavigableHistoryNode]);

  const goForwardInActiveTab = useCallback(() => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId
          ? stepTabForward(t, { isValidNode: isNavigableHistoryNode })
          : t,
      ),
    );
  }, [activeTabId, isNavigableHistoryNode]);

  const canGoBackInActiveTab = useMemo(() => {
    if (activeExpandedBlock !== null) return true;
    if (hasValidHistoryEntry(activeTab?.backStack, isNavigableHistoryNode)) return true;
    if (breadcrumbs.length > 0) {
      const parentId = breadcrumbs[breadcrumbs.length - 1].id;
      return parentId !== activeTab?.nodeId && isNavigableHistoryNode(parentId);
    }
    return false;
  }, [activeExpandedBlock, activeTab?.backStack, activeTab?.nodeId, breadcrumbs, isNavigableHistoryNode]);

  const canGoForwardInActiveTab = useMemo(
    () => hasValidHistoryEntry(activeTab?.forwardStack, isNavigableHistoryNode),
    [activeTab?.forwardStack, isNavigableHistoryNode],
  );

  // Spring Drawer helpers + live left-edge swipe gesture
  const openDrawer = useCallback(() => {
    Keyboard.dismiss();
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
    Keyboard.dismiss();
    setDrawerOpen(true);
    Animated.spring(drawerAnim, {
      toValue: 1,
      useNativeDriver: true,
      damping: 26,
      stiffness: 290,
      mass: 0.75,
    }).start();
  }, [drawerAnim]);

  const closeDrawer = useCallback(
    (force?: boolean) => {
      if (!force && !drawerOpenRef.current && !drawerDraggingRef.current) return;
      drawerDraggingRef.current = false;
      setDrawerDragging(false);
      Animated.timing(drawerAnim, {
        toValue: 0,
        duration: 165,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          drawerOpenRef.current = false;
          setDrawerOpen(false);
        }
      });
    },
    [drawerAnim],
  );

  const toggleDrawer = useCallback(() => {
    if (drawerOpen) closeDrawer();
    else openDrawer();
  }, [drawerOpen, closeDrawer, openDrawer]);

  const hasEmbeddedCollection = useMemo(() => {
    if (!selectedNode) return false;
    return blocks.some((b) => b.container_id === selectedNode.id && isCollectionBlock(b));
  }, [selectedNode, blocks]);

  // TM9: Disable edge swipe catchers during active text editing, Canvas view/pan,
  // and horizontal table/collection views so full-width content touches and OS back work freely.
  const edgeSwipeDisabled =
    isEditingPage ||
    Boolean(activeExpandedBlock) ||
    Boolean(selectedNode && (isCanvasPage(selectedNode) || isCollectionPage(selectedNode))) ||
    hasEmbeddedCollection;
  const edgeSwipeDisabledRef = useRef(edgeSwipeDisabled);
  edgeSwipeDisabledRef.current = edgeSwipeDisabled;

  const edgeSwipeResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          !edgeSwipeDisabledRef.current &&
          !drawerOpenRef.current &&
          g.dx > 6 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.15,
        onMoveShouldSetPanResponderCapture: (_evt, g) =>
          !edgeSwipeDisabledRef.current &&
          !drawerOpenRef.current &&
          g.dx > 10 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          drawerAnim.stopAnimation();
          setDrawerDragging(true);
        },
        onPanResponderMove: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          const progress = Math.max(0, Math.min(1, g.dx / w));
          drawerAnim.setValue(progress);
        },
        onPanResponderRelease: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          setDrawerDragging(false);
          if (g.dx > w * 0.22 || g.vx > 0.35) {
            snapDrawerOpen();
          } else {
            closeDrawer(true);
          }
        },
        onPanResponderTerminate: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          setDrawerDragging(false);
          if (g.dx > w * 0.22 || g.vx > 0.35) {
            snapDrawerOpen();
          } else {
            closeDrawer(true);
          }
        },
      }),
    [drawerAnim, snapDrawerOpen, closeDrawer],
  );

  // Right-edge swipe Inspector Drawer (Outline / Backlinks / Links / Comments)
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [rightDrawerDragging, setRightDrawerDragging] = useState(false);
  const rightDrawerAnim = useRef(new Animated.Value(0)).current;
  const rightDrawerOpenRef = useRef(false);
  rightDrawerOpenRef.current = rightDrawerOpen;
  const rightDrawerDraggingRef = useRef(false);
  rightDrawerDraggingRef.current = rightDrawerDragging;
  const rightDrawerWidth = Math.min(350, Math.round(winWidth * 0.86));
  const rightDrawerWidthRef = useRef(rightDrawerWidth);
  rightDrawerWidthRef.current = rightDrawerWidth;

  const snapRightDrawerOpen = useCallback(() => {
    Keyboard.dismiss();
    setRightDrawerOpen(true);
    Animated.spring(rightDrawerAnim, {
      toValue: 1,
      useNativeDriver: true,
      damping: 26,
      stiffness: 290,
      mass: 0.75,
    }).start();
  }, [rightDrawerAnim]);

  const closeRightDrawer = useCallback(
    (force?: boolean) => {
      if (!force && !rightDrawerOpenRef.current && !rightDrawerDraggingRef.current) return;
      rightDrawerDraggingRef.current = false;
      setRightDrawerDragging(false);
      Animated.timing(rightDrawerAnim, {
        toValue: 0,
        duration: 165,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          rightDrawerOpenRef.current = false;
          setRightDrawerOpen(false);
        }
      });
    },
    [rightDrawerAnim],
  );

  const rightEdgeSwipeResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          !edgeSwipeDisabledRef.current &&
          !rightDrawerOpenRef.current &&
          g.dx < -6 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.15,
        onMoveShouldSetPanResponderCapture: (_evt, g) =>
          !edgeSwipeDisabledRef.current &&
          !rightDrawerOpenRef.current &&
          g.dx < -10 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          rightDrawerAnim.stopAnimation();
          setRightDrawerDragging(true);
        },
        onPanResponderMove: (_evt, g) => {
          const w = Math.max(200, rightDrawerWidthRef.current);
          const progress = Math.max(0, Math.min(1, -g.dx / w));
          rightDrawerAnim.setValue(progress);
        },
        onPanResponderRelease: (_evt, g) => {
          const w = Math.max(200, rightDrawerWidthRef.current);
          setRightDrawerDragging(false);
          if (-g.dx > w * 0.22 || -g.vx > 0.35) {
            snapRightDrawerOpen();
          } else {
            closeRightDrawer(true);
          }
        },
        onPanResponderTerminate: (_evt, g) => {
          const w = Math.max(200, rightDrawerWidthRef.current);
          setRightDrawerDragging(false);
          if (-g.dx > w * 0.22 || -g.vx > 0.35) {
            snapRightDrawerOpen();
          } else {
            closeRightDrawer(true);
          }
        },
      }),
    [rightDrawerAnim, snapRightDrawerOpen, closeRightDrawer],
  );

  // Pull-Down Quick Switcher on the top bar (swipe down > 34px)
  const topBarPullResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          g.dy > 14 && Math.abs(g.dy) > Math.abs(g.dx) * 1.4,
        onPanResponderRelease: (_evt, g) => {
          if (g.dy > 34 || g.vy > 0.5) {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setSearchInitialQuery("");
            setSearchOpen(true);
          }
        },
      }),
    [],
  );

  // Android hardware Back button: exit edit mode, close drawers, pop back-stack, or double-back to exit
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (rightDrawerOpen) {
        closeRightDrawer();
        return true;
      }
      if (tabsSheetOpen) {
        setTabsSheetOpen(false);
        return true;
      }
      if (drawerOpen) {
        closeDrawer();
        return true;
      }
      if (isEditingPage) {
        Keyboard.dismiss();
        pageHeaderActionsRef.current?.toggleEdit();
        return true;
      }
      if (activeExpandedBlock !== null || (activeTab?.backStack.length ?? 0) > 0) {
        goBackInActiveTab();
        return true;
      }
      const now = Date.now();
      if (now - lastRootBackPressRef.current < 2000) {
        return false;
      }
      lastRootBackPressRef.current = now;
      showToast("Press back again to exit", "info");
      return true;
    });
    return () => sub.remove();
  }, [
    rightDrawerOpen,
    closeRightDrawer,
    tabsSheetOpen,
    drawerOpen,
    closeDrawer,
    isEditingPage,
    activeExpandedBlock,
    activeTab?.backStack.length,
    goBackInActiveTab,
    showToast,
  ]);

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
    const isUsable = (x: TrackrNode) =>
      !isTrashedNode(x) && !isTemplateNode(x) && !isBackingList(x);
    const first =
      list.find((x) => isUsable(x) && x.parent_id === null) ??
      list.find(isUsable) ??
      null;
    if (!first) return;
    setTabs((prev) => {
      const hasValid = prev.some(
        (t) =>
          t.nodeId !== null &&
          list.some((n) => n.id === t.nodeId && !isTrashedNode(n) && !isBackingList(n)),
      );
      if (hasValid) return prev;
      return prev.map((t, idx) => (idx === 0 ? { ...t, nodeId: first.id } : t));
    });
  }, []);

  // Load vault data (offline snapshot first -> live bootstrap with failover)
  const loadVault = useCallback(
    async (server: SavedServer, wsId?: number, opts?: { silent?: boolean; resetScope?: boolean }) => {
      if (opts?.silent) {
        const curSrv = activeServerRef.current;
        const curWs = activeWsIdRef.current;
        if (
          !curSrv ||
          curSrv.id !== server.id ||
          curSrv.activeVault !== server.activeVault ||
          (wsId !== undefined && curWs > 0 && wsId !== curWs)
        ) {
          return;
        }
      }
      const epoch = opts?.silent ? scopeEpochRef.current : ++scopeEpochRef.current;
      const isStale = () => epoch !== scopeEpochRef.current;

      // MOB-SEC-04: Clear previous server/vault in-memory state immediately when switching scopes
      if (opts?.resetScope) {
        activePageFlushRef.current?.();
        clearNodeBodies();
        lastBootstrapRef.current = null;
        collectionRowsLruRef.current = [];
        fetchingBodyIdsRef.current.clear();
        pendingBodyBatchIdsRef.current.clear();
        if (pendingBodyBatchTimerRef.current) {
          clearTimeout(pendingBodyBatchTimerRef.current);
          pendingBodyBatchTimerRef.current = null;
        }
        setLoadingBodyId(null);
        // Preserve any queued conflicts that belong to the target vault/workspace we are switching into
        const matchesTargetScope = (item: { mutation: QueuedMutation }) =>
          item.mutation.serverId === server.id &&
          item.mutation.vault === server.activeVault &&
          (wsId === undefined || item.mutation.wsId === wsId);
        setConflictQueue((prev) => prev.filter(matchesTargetScope));
        setDismissedConflicts((prev) => prev.filter(matchesTargetScope));
        setAuthExpired(false);
        setWorkspaces([]);
        setActiveWsId(0);
        setInitialEventSeq(0);
        setBootMetaSig(undefined);
        setAttachmentNodeIds(null);
        setNodes([]);
        setBlocks([]);
        setModels([]);
        setFormsByModelId({});
        setCollectionRowsByBlockId({});
        setFavoriteIds([]);
        setRecentIds([]);
        setBookmarks([]);
      }

      if (!opts?.silent) setRefreshing(true);

      // MOB-BUG-01 + Cold-start parallelization: start lastWorkspaceId read immediately
      // in parallel with favorites/recents/bookmarks (per-file locks in hosts.ts)
      const lastWsPromise =
        wsId === undefined
          ? loadLastWorkspaceId(server.id, server.activeVault)
          : Promise.resolve(wsId);

      const scopeKey = metaScopeKey(server.id, server.activeVault);
      void loadFavoriteIds(scopeKey).then((ids) => {
        if (!isStale()) setFavoriteIds(ids);
      });
      void loadRecentIds(scopeKey).then((ids) => {
        if (!isStale()) setRecentIds(ids);
      });
      void loadScopedBookmarks(scopeKey).then((raw) => {
        if (!isStale()) setBookmarks(normalizeBookmarks(raw));
      });

      let resolvedWsId = wsId;
      if (resolvedWsId === undefined) {
        const savedWs = await lastWsPromise;
        if (savedWs && savedWs > 0) resolvedWsId = savedWs;
      }

      // 0. Local-only device vault (`local://device`): zero network required
      if (isLocalServer(server)) {
        try {
          const boot = await loadLocalVaultData(resolvedWsId);
          if (isStale()) return;
          setNodeBodiesBatch(
            boot.nodes
              .filter((n) => !n.body_omitted && typeof n.body_md === "string")
              .map((n) => ({ id: n.id, body: n.body_md, updatedAt: n.updated_at || "" })),
          );
          lastBootstrapRef.current = stripBootstrapBodies(boot);
          setConnected(true);
          setAuthExpired(false);
          setWorkspaces(boot.workspaces ?? []);
          setActiveWsId(boot.workspace_id);
          void saveLastWorkspaceId(server.id, server.activeVault, boot.workspace_id);
          setInitialEventSeq(boot.event_seq ?? 0);
          setModels(boot.models ?? []);
          setFormsByModelId(boot.forms_by_model_id ?? {});
          setBlocks(boot.blocks ?? []);
          setNodes(boot.nodes ?? []);
          const localWs =
            (boot.workspaces ?? []).find((w) => w.id === boot.workspace_id) ??
            (boot.workspaces ?? [])[0] ??
            null;
          const localTplIdRaw = Number(
            (parseFlatDcf(localWs?.settings_dcf || "").templates_node_id ?? "").trim(),
          );
          const localTplId =
            Number.isFinite(localTplIdRaw) && localTplIdRaw > 0 ? localTplIdRaw : null;
          setActiveTemplatesFolder(localTplId, boot.nodes ?? []);
          const localHasScoped = (boot.models ?? []).some((m) => m.scope_node_id != null);
          const localLegacyTemplates = (boot.nodes ?? []).filter(
            (n) => isLegacyTemplateNode(n) && !isTrashedNode(n),
          );
          if (localHasScoped || localLegacyTemplates.length > 0) {
            void (async () => {
              try {
                let changed = false;
                if (localHasScoped) {
                  const res = await promoteLocalModelsGlobal(boot.workspace_id);
                  if (res.promoted > 0) changed = true;
                }
                if (localLegacyTemplates.length > 0 && !isStale()) {
                  let folderId =
                    localTplId &&
                    (boot.nodes ?? []).some((n) => n.id === localTplId && !isTrashedNode(n))
                      ? localTplId
                      : null;
                  if (!folderId) {
                    const existing = (boot.nodes ?? []).find(
                      (n) =>
                        n.parent_id === null &&
                        !isTrashedNode(n) &&
                        !isLegacyTemplateNode(n) &&
                        (n.title || "").trim().toLowerCase() === "templates",
                    );
                    if (existing) {
                      folderId = existing.id;
                    } else {
                      const made = await createLocalNode(boot.workspace_id, {
                        title: "Templates",
                        parent_id: null,
                        body_md: "",
                        view_mode: "text",
                      });
                      folderId = made.node.id;
                    }
                    const prefs = parseFlatDcf(localWs?.settings_dcf || "");
                    prefs.templates_node_id = String(folderId);
                    await renameLocalWorkspace(boot.workspace_id, {
                      settings_dcf: encodeFlatDcf(prefs),
                    });
                    changed = true;
                  }
                  for (const lt of localLegacyTemplates) {
                    if (isStale() || lt.id === folderId) continue;
                    await updateLocalNode(boot.workspace_id, lt.id, {
                      parent_id: folderId,
                      props: { _page_template: null, _template_collection: null },
                    });
                    changed = true;
                  }
                }
                if (changed && !isStale()) {
                  const fresh = await loadLocalVaultData(boot.workspace_id);
                  if (!isStale()) {
                    setWorkspaces(fresh.workspaces ?? []);
                    setModels(fresh.models ?? []);
                    setFormsByModelId(fresh.forms_by_model_id ?? {});
                    setNodes(fresh.nodes ?? []);
                  }
                }
              } catch {
                // Best-effort local migration
              }
            })();
          }
          const tabScope = `${server.id}::${server.activeVault}::${boot.workspace_id}`;
          if (tabsHydratedScopeRef.current !== tabScope) {
            tabsHydratedScopeRef.current = tabScope;
            const persisted = await loadPersistedTabs(server.id, server.activeVault, boot.workspace_id);
            if (!isStale() && persisted && persisted.tabs.length > 0) {
              const validIds = new Set(
                boot.nodes
                  .filter((n) => !isTrashedNode(n) && !isBackingList(n))
                  .map((n) => n.id),
              );
              const restoredTabs = persisted.tabs.map((t) =>
                pruneTabHistory(t, (id) => validIds.has(id), null),
              );
              if (restoredTabs.some((t) => t.nodeId !== null)) {
                setTabs(restoredTabs);
                setActiveTabId(
                  restoredTabs.some((t) => t.id === persisted.activeTabId)
                    ? persisted.activeTabId
                    : restoredTabs[0].id,
                );
              } else {
                ensureDefaultNodeSelected(boot.nodes);
              }
            } else if (!isStale()) {
              ensureDefaultNodeSelected(boot.nodes);
            }
          } else {
            ensureDefaultNodeSelected(boot.nodes);
          }
        } finally {
          if (!isStale() && !opts?.silent) setRefreshing(false);
        }
        return;
      }

      // 1. Load cached snapshot + mutation queue FIRST (fast local disk read) to hydrate UI,
      // prime bootstrapEtagCache, and read cached `event_seq` + `meta_sig` BEFORE firing network boot.
      let currentServer = server;
      const pendingQueuePromise = loadMutationQueue().catch(() => [] as QueuedMutation[]);
      const cachedUpdatedAtById = new Map<number, string>();
      let cachedSnap: Awaited<ReturnType<typeof loadCachedSnapshot>> = null;
      let cachedPendingQueue: QueuedMutation[] = [];

      if (!opts?.silent) {
        const [cached, pendingQueue] = await Promise.all([
          loadCachedSnapshot(server.id, server.activeVault, resolvedWsId, server.username, {
            deferPerNodeBodies: true,
          }),
          pendingQueuePromise,
        ]);
        if (isStale()) return;
        cachedSnap = cached;
        cachedPendingQueue = pendingQueue;
        if (cached) {
          for (const cn of cached.bootstrap.nodes ?? []) {
            if (cn.updated_at) cachedUpdatedAtById.set(cn.id, cn.updated_at);
          }
          if (cached.etag) {
            primeBootstrapEtagCache(
              server,
              cached.bootstrap.workspace_id || resolvedWsId,
              "0",
              cached.etag,
              cached.bootstrap,
            );
            if (resolvedWsId === undefined) {
              primeBootstrapEtagCache(server, undefined, "0", cached.etag, cached.bootstrap);
            }
          }
          lastBootstrapRef.current = stripBootstrapBodies(cached.bootstrap);
          setBootMetaSig(cached.bootstrap.meta_sig);
          setAttachmentNodeIds(
            Array.isArray(cached.bootstrap.attachment_node_ids)
              ? new Set(cached.bootstrap.attachment_node_ids)
              : null,
          );
          const overlaid = applyQueuedMutationsToWorkspace(
            cached.bootstrap.nodes,
            cached.bootstrap.blocks ?? [],
            { ...(cached.bodiesById ?? {}) },
            pendingQueue,
            {
              serverId: server.id,
              vault: server.activeVault,
              wsId: cached.bootstrap.workspace_id,
            },
          );
          const cachedNodeUpdatedById = new Map<number, string>();
          for (const cn of overlaid.nodes) {
            cachedNodeUpdatedById.set(cn.id, cn.updated_at || "");
          }
          const initialBodyBatch: Array<{ id: number; body: string; updatedAt: string }> = [];
          for (const [idStr, bodyVal] of Object.entries(overlaid.bodiesById)) {
            const nid = Number(idStr);
            if (Number.isFinite(nid)) {
              initialBodyBatch.push({
                id: nid,
                body: bodyVal,
                updatedAt: cachedNodeUpdatedById.get(nid) ?? "",
              });
            }
          }
          if (initialBodyBatch.length > 0) {
            setNodeBodiesBatch(initialBodyBatch);
          }
          const strippedCachedNodes = overlaid.nodes.map(stripNodeBodyForState);
          const cachedWs =
            (cached.bootstrap.workspaces ?? []).find((w) => w.id === cached.bootstrap.workspace_id) ??
            (cached.bootstrap.workspaces ?? [])[0] ??
            null;
          const cachedTplIdRaw = Number(
            (parseFlatDcf(cachedWs?.settings_dcf || "").templates_node_id ?? "").trim(),
          );
          const cachedTplId =
            Number.isFinite(cachedTplIdRaw) &&
            cachedTplIdRaw > 0 &&
            strippedCachedNodes.some((n) => n.id === cachedTplIdRaw && !isTrashedNode(n))
              ? cachedTplIdRaw
              : null;
          // Register Templates folder BEFORE ensureDefaultNodeSelected so template pages are never auto-selected
          setActiveTemplatesFolder(cachedTplId, strippedCachedNodes);
          setWorkspaces(cached.bootstrap.workspaces ?? []);
          setActiveWsId(cached.bootstrap.workspace_id);
          setInitialEventSeq(cached.bootstrap.event_seq ?? 0);
          setModels(cached.bootstrap.models ?? []);
          setFormsByModelId(cached.bootstrap.forms_by_model_id ?? {});
          setBlocks(overlaid.blocks);
          setNodes(strippedCachedNodes);
          const tabScope = `${server.id}::${server.activeVault}::${cached.bootstrap.workspace_id}`;
          if (tabsHydratedScopeRef.current !== tabScope) {
            tabsHydratedScopeRef.current = tabScope;
            const persisted = await loadPersistedTabs(
              server.id,
              server.activeVault,
              cached.bootstrap.workspace_id,
            );
            if (!isStale() && persisted && persisted.tabs.length > 0) {
              const validIds = new Set(
                strippedCachedNodes
                  .filter((n) => !isTrashedNode(n) && !isBackingList(n))
                  .map((n) => n.id),
              );
              const restoredTabs = persisted.tabs.map((t) =>
                pruneTabHistory(t, (id) => validIds.has(id), null),
              );
              if (restoredTabs.some((t) => t.nodeId !== null)) {
                setTabs(restoredTabs);
                setActiveTabId(
                  restoredTabs.some((t) => t.id === persisted.activeTabId)
                    ? persisted.activeTabId
                    : restoredTabs[0].id,
                );
              } else {
                ensureDefaultNodeSelected(strippedCachedNodes);
              }
            } else if (!isStale()) {
              ensureDefaultNodeSelected(strippedCachedNodes);
            }
          } else {
            ensureDefaultNodeSelected(strippedCachedNodes);
          }
          // Hydrate per-node .txt body cache files asynchronously into the LRU-capped external
          // nodeBodyStore WITHOUT cloning nodes[] or triggering a full tree re-render cascade.
          void loadDeferredPerNodeBodies(
            server.id,
            server.activeVault,
            cached.bootstrap.workspace_id,
            server.username,
            cached,
          ).then((extraBodies) => {
            if (isStale()) return;
            const batch: Array<{ id: number; body: string; updatedAt: string }> = [];
            for (const [idStr, bodyVal] of Object.entries(extraBodies)) {
              const nid = Number(idStr);
              if (!Number.isFinite(nid)) continue;
              if (hasNodeBody(nid)) continue;
              batch.push({
                id: nid,
                body: bodyVal,
                updatedAt: cachedUpdatedAtById.get(nid) ?? "",
              });
            }
            if (batch.length > 0) {
              setNodeBodiesBatch(batch);
            }
          });
        }
      }

      const withFailover = async <T,>(fn: (srv: SavedServer) => Promise<T>): Promise<T | null> => {
        try {
          return await fn(currentServer);
        } catch (firstErr) {
          if (firstErr instanceof TrackrHttpError && firstErr.status === 401) {
            throw firstErr;
          }
          if (currentServer.urls.length > 1 && isNetworkOrTransientError(firstErr)) {
            const best = await pickReachableServerUrl(
              currentServer.urls,
              currentServer.token || undefined,
              {
                currentUrl: currentServer.activeUrl,
                allowHttpDowngrade: Boolean(currentServer.allowCleartextFallback),
              },
            );
            if (isStale()) return null;
            if (best && best.url !== currentServer.activeUrl) {
              currentServer = { ...currentServer, activeUrl: best.url };
              setServers((prev) => {
                const updated = prev.map((s) =>
                  s.id === currentServer.id ? { ...s, activeUrl: best.url } : s,
                );
                void saveSavedServers(updated, currentServer.id);
                return updated;
              });
              return await fn(currentServer);
            }
          }
          throw firstErr;
        }
      };

      // 2. Network boot: attempt Delta-on-Boot first when cached snapshot has event_seq > 0 and meta_sig;
      // otherwise fall back to full metadata-only bootstrap (with If-None-Match already primed).
      try {
        const cachedWsId = cachedSnap?.bootstrap.workspace_id ?? 0;
        const cachedSeq = cachedSnap?.bootstrap.event_seq ?? 0;
        const cachedMetaSig = cachedSnap?.bootstrap.meta_sig;
        const canTryBootDelta = Boolean(
          !opts?.silent &&
            cachedSnap &&
            cachedWsId > 0 &&
            (resolvedWsId === undefined || cachedWsId === resolvedWsId) &&
            cachedSeq > 0 &&
            cachedMetaSig,
        );

        if (canTryBootDelta && cachedSnap) {
          let bootDelta: Awaited<ReturnType<typeof fetchEventsDelta>> | null = null;
          try {
            bootDelta = await withFailover((srv) => fetchEventsDelta(srv, cachedWsId, cachedSeq));
          } catch (deltaErr) {
            if (
              deltaErr instanceof TrackrHttpError &&
              (deltaErr.status === 404 || deltaErr.status === 405 || deltaErr.status === 501)
            ) {
              bootDelta = null;
            } else {
              throw deltaErr;
            }
          }
          if (isStale()) return;

          if (bootDelta && canApplyBootDelta(cachedSeq, cachedMetaSig, bootDelta)) {
            const rawDeltaNodes = Array.isArray(bootDelta.nodes) ? bootDelta.nodes : [];
            const rawDeltaDeleted = Array.isArray(bootDelta.deleted_ids) ? bootDelta.deleted_ids : [];
            const deltaBlocks = Array.isArray(bootDelta.updated_blocks) ? bootDelta.updated_blocks : [];
            const deltaDeletedBlocks = Array.isArray(bootDelta.deleted_block_ids)
              ? bootDelta.deleted_block_ids
              : [];
            const { safeChangedNodes, safeDeletedIds } = filterDeltaForProtectedNodes(
              rawDeltaNodes,
              rawDeltaDeleted,
              cachedPendingQueue,
              { serverId: currentServer.id, vault: currentServer.activeVault, wsId: cachedWsId },
            );

            for (const delId of safeDeletedIds) {
              deleteNodeBody(delId);
              deleteCachedNodeBody(
                currentServer.id,
                currentServer.activeVault,
                cachedWsId,
                delId,
                currentServer.username,
              );
            }
            const bootDeltaBodyBatch: Array<{ id: number; body: string; updatedAt: string }> = [];
            for (const upd of safeChangedNodes) {
              if (!upd.body_omitted && typeof upd.body_md === "string") {
                bootDeltaBodyBatch.push({
                  id: upd.id,
                  body: upd.body_md,
                  updatedAt: upd.updated_at || "",
                });
                void updateCachedNodeBody(
                  currentServer.id,
                  currentServer.activeVault,
                  cachedWsId,
                  upd,
                  currentServer.username,
                );
              }
            }
            if (bootDeltaBodyBatch.length > 0) {
              setNodeBodiesBatch(bootDeltaBodyBatch);
            }

            if (safeChangedNodes.length > 0 || safeDeletedIds.length > 0) {
              const delSet = new Set(safeDeletedIds);
              const changedMap = new Map(
                safeChangedNodes.map((n) => [n.id, stripNodeBodyForState(n)]),
              );
              setNodes((prev) => {
                const seen = new Set<number>();
                const next: TrackrNode[] = [];
                for (const old of prev) {
                  if (delSet.has(old.id)) continue;
                  const upd = changedMap.get(old.id);
                  if (upd) {
                    seen.add(old.id);
                    next.push(upd);
                  } else {
                    next.push(old);
                  }
                }
                for (const upd of changedMap.values()) {
                  if (!seen.has(upd.id) && !delSet.has(upd.id)) next.push(upd);
                }
                return next;
              });
              const removedOrTrashed = new Set<number>(safeDeletedIds);
              for (const upd of safeChangedNodes) {
                if (isTrashedNode(upd)) removedOrTrashed.add(upd.id);
              }
              if (removedOrTrashed.size > 0) {
                const fallback = nodesRef.current.find(
                  (n) =>
                    !removedOrTrashed.has(n.id) &&
                    !isTrashedNode(n) &&
                    !isTemplateNode(n) &&
                    !isBackingList(n),
                );
                setTabs((prev) =>
                  prev.map((t) =>
                    pruneTabHistory(t, (id) => !removedOrTrashed.has(id), fallback?.id ?? null),
                  ),
                );
              }
            }

            if (deltaBlocks.length > 0 || deltaDeletedBlocks.length > 0) {
              setBlocks((prev) => reconcileDeltaBlocks(prev, deltaBlocks, deltaDeletedBlocks));
            }

            const nextSeq =
              typeof bootDelta.seq === "number" && Number.isFinite(bootDelta.seq) && bootDelta.seq >= 0
                ? bootDelta.seq
                : cachedSeq;
            const nextMetaSig = bootDelta.meta_sig ?? cachedMetaSig;
            if (lastBootstrapRef.current) {
              lastBootstrapRef.current = {
                ...lastBootstrapRef.current,
                event_seq: nextSeq,
                ...(nextMetaSig !== undefined ? { meta_sig: nextMetaSig } : {}),
              };
            }
            if (
              safeChangedNodes.length > 0 ||
              safeDeletedIds.length > 0 ||
              deltaBlocks.length > 0 ||
              deltaDeletedBlocks.length > 0 ||
              nextSeq !== cachedSeq
            ) {
              void appendCachedDelta(
                currentServer.id,
                currentServer.activeVault,
                cachedWsId,
                {
                  upsertNodes: safeChangedNodes,
                  deleteNodeIds: safeDeletedIds,
                  upsertBlocks: deltaBlocks,
                  deleteBlockIds: deltaDeletedBlocks,
                  eventSeq: nextSeq,
                  metaSig: nextMetaSig,
                  updatedAt: new Date().toISOString(),
                },
                currentServer.username,
              );
            }

            setConnected(true);
            setAuthExpired(false);
            setInitialEventSeq(nextSeq);
            setBootMetaSig(nextMetaSig);
            void saveLastWorkspaceId(currentServer.id, currentServer.activeVault, cachedWsId);

            if (currentServer.mode === "vaults") {
              void trackrApi
                .listVaults(currentServer.activeUrl, currentServer.token || undefined)
                .then((res) => {
                  if (isStale()) return;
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
            return;
          }
        }

        const boot = await withFailover((srv) => trackrApi.bootstrap(srv, resolvedWsId, "0"));
        if (!boot || isStale()) return;

        const pendingAfterBoot = await pendingQueuePromise;
        if (isStale()) return;
        const liveBodyBatch: Array<{ id: number; body: string; updatedAt: string }> = [];
        const baseLiveNodes = (boot.nodes ?? []).map((n) => {
          if (!n.body_omitted && typeof n.body_md === "string") {
            liveBodyBatch.push({ id: n.id, body: n.body_md, updatedAt: n.updated_at || "" });
            return stripNodeBodyForState(n);
          }
          return n;
        });
        const overlaidLive = applyQueuedMutationsToWorkspace(
          baseLiveNodes,
          boot.blocks ?? [],
          {},
          pendingAfterBoot,
          {
            serverId: currentServer.id,
            vault: currentServer.activeVault,
            wsId: boot.workspace_id,
          },
        );
        const nextNodes = overlaidLive.nodes.map(stripNodeBodyForState);
        const nextBlocks = overlaidLive.blocks;
        const nextUpdatedById = new Map<number, string>();
        for (const n of nextNodes) nextUpdatedById.set(n.id, n.updated_at || "");
        for (const [idStr, bodyVal] of Object.entries(overlaidLive.bodiesById)) {
          const nid = Number(idStr);
          if (Number.isFinite(nid)) {
            liveBodyBatch.push({
              id: nid,
              body: bodyVal,
              updatedAt: nextUpdatedById.get(nid) ?? "",
            });
          }
        }
        if (liveBodyBatch.length > 0) {
          setNodeBodiesBatch(liveBodyBatch);
        }
        lastBootstrapRef.current = stripBootstrapBodies({
          ...boot,
          nodes: nextNodes,
          blocks: nextBlocks,
        });

        setConnected(true);
        setAuthExpired(false);
        // MOB-BUG-06: Do NOT reset pendingOfflineCount to 0 here; liveSync.pendingCount is the source of truth
        setWorkspaces(boot.workspaces ?? []);
        setActiveWsId(boot.workspace_id);
        setInitialEventSeq(boot.event_seq ?? 0);
        setBootMetaSig(boot.meta_sig);
        setAttachmentNodeIds(
          Array.isArray(boot.attachment_node_ids) ? new Set(boot.attachment_node_ids) : null,
        );
        setModels(boot.models ?? []);
        setFormsByModelId(boot.forms_by_model_id ?? {});
        setBlocks(nextBlocks);
        setNodes(nextNodes);
        const liveWs =
          (boot.workspaces ?? []).find((w) => w.id === boot.workspace_id) ??
          (boot.workspaces ?? [])[0] ??
          null;
        const liveTplIdRaw = Number(
          (parseFlatDcf(liveWs?.settings_dcf || "").templates_node_id ?? "").trim(),
        );
        const liveTplId =
          Number.isFinite(liveTplIdRaw) &&
          liveTplIdRaw > 0 &&
          nextNodes.some((n) => n.id === liveTplIdRaw && !isTrashedNode(n))
            ? liveTplIdRaw
            : null;
        setActiveTemplatesFolder(liveTplId, nextNodes);

        // One-time safe migration: promote legacy scoped models to global and
        // move legacy `_page_template` pages into the root `Templates` folder.
        const remoteHasScoped = (boot.models ?? []).some((m) => m.scope_node_id != null);
        const remoteLegacyTemplates = nextNodes.filter(
          (n) => isLegacyTemplateNode(n) && !isTrashedNode(n),
        );
        const remoteVaultInfo = currentServer.vaults.find(
          (v) => v.name === currentServer.activeVault,
        );
        const remoteIsViewer = currentServer.mode === "vaults" && remoteVaultInfo?.role === "viewer";
        if (!remoteIsViewer && (remoteHasScoped || remoteLegacyTemplates.length > 0)) {
          void (async () => {
            try {
              if (remoteHasScoped) {
                const res = await trackrApi.promoteModelsGlobal(currentServer, boot.workspace_id);
                if (!isStale() && res.promoted > 0) {
                  const freshBoot = await trackrApi.bootstrap(
                    currentServer,
                    boot.workspace_id,
                    "0",
                  );
                  if (!isStale()) {
                    setModels(freshBoot.models ?? []);
                    setFormsByModelId(freshBoot.forms_by_model_id ?? {});
                  }
                }
              }
              if (remoteLegacyTemplates.length > 0 && !isStale()) {
                let folderId = liveTplId;
                if (!folderId) {
                  const existingFolder = nextNodes.find(
                    (n) =>
                      n.parent_id === null &&
                      !isTrashedNode(n) &&
                      !isLegacyTemplateNode(n) &&
                      (n.title || "").trim().toLowerCase() === "templates",
                  );
                  if (existingFolder) {
                    folderId = existingFolder.id;
                  } else {
                    const createdFolder = await trackrApi.createPage(
                      currentServer,
                      boot.workspace_id,
                      {
                        title: "Templates",
                        parent_id: null,
                        body_md: "",
                        view_mode: "text",
                      },
                    );
                    if (isStale()) return;
                    folderId = createdFolder.node.id;
                    setNodes((prev) =>
                      prev.some((x) => x.id === createdFolder.node.id)
                        ? prev
                        : [...prev, createdFolder.node],
                    );
                  }
                  const prefs = parseFlatDcf(liveWs?.settings_dcf || "");
                  prefs.templates_node_id = String(folderId);
                  const updatedWs = await trackrApi.updateWorkspace(
                    currentServer,
                    boot.workspace_id,
                    { settings_dcf: encodeFlatDcf(prefs) },
                  );
                  if (!isStale()) {
                    setWorkspaces((prev) =>
                      prev.map((w) => (w.id === updatedWs.id ? updatedWs : w)),
                    );
                  }
                }
                for (const lt of remoteLegacyTemplates) {
                  if (isStale() || lt.id === folderId) continue;
                  const updated = await trackrApi.updateNode(
                    currentServer,
                    boot.workspace_id,
                    lt.id,
                    {
                      parent_id: folderId,
                      props: { _page_template: null, _template_collection: null },
                    },
                  );
                  if (!isStale()) {
                    setNodes((prev) =>
                      prev.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)),
                    );
                  }
                }
              }
            } catch {
              // Read-only / offline vault: leave legacy items readable as-is.
            }
          })();
        }
        // MOB-PERF-03: Avoid flashing empty on silent refresh, but refresh loaded collection rows
        // in the background so synced changes (new rows, moved rows, updated block queries) appear live.
        if (!opts?.silent) {
          collectionRowsLruRef.current = [];
          setCollectionRowsByBlockId({});
        } else {
          const liveBlockIds = new Set((boot.blocks ?? []).filter(isCollectionBlock).map((b) => b.id));
          const loadedBlockIds = Object.keys(collectionRowsByBlockIdRef.current)
            .map(Number)
            .filter((bid) => Number.isFinite(bid) && bid > 0);
          const staleIds = loadedBlockIds.filter((bid) => !liveBlockIds.has(bid));
          if (staleIds.length > 0) {
            const staleSet = new Set(staleIds);
            collectionRowsLruRef.current = collectionRowsLruRef.current.filter(
              (id) => !staleSet.has(id),
            );
            setCollectionRowsByBlockId((prev) => {
              const next = { ...prev };
              for (const bid of staleIds) delete next[bid];
              return next;
            });
          }
          const visibleNodeId = selectedNodeIdRef.current;
          const visibleBlockIds = new Set(
            nextBlocks
              .filter((b) => b.container_id === visibleNodeId && isCollectionBlock(b))
              .map((b) => b.id),
          );
          for (const bid of loadedBlockIds) {
            if (!liveBlockIds.has(bid) || !visibleBlockIds.has(bid)) continue;
            void trackrApi
              .collectionRows(currentServer, boot.workspace_id, bid)
              .then((res) => {
                if (isStale()) return;
                setCappedCollectionRows(bid, res.nodes ?? []);
              })
              .catch(() => {});
          }
        }
        ensureDefaultNodeSelected(nextNodes);

        // MOB-BUG-01: Persist lastWorkspaceId & schedule background metadata-only snapshot save without blocking paint
        void saveLastWorkspaceId(currentServer.id, currentServer.activeVault, boot.workspace_id);
        const latestEtag = getLastBootstrapEtag(currentServer, boot.workspace_id, "0");
        scheduleCachedSnapshotSave(
          currentServer.id,
          currentServer.activeVault,
          lastBootstrapRef.current,
          EMPTY_BODIES_RECORD,
          boot.workspace_id,
          currentServer.username,
          450,
          latestEtag,
        );

        // Silently refresh vaults list for multi-vault servers
        if (currentServer.mode === "vaults") {
          void trackrApi
            .listVaults(currentServer.activeUrl, currentServer.token || undefined)
            .then((res) => {
              if (isStale()) return;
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
        if (isStale()) return;
        setConnected(false);
        if (err instanceof TrackrHttpError && err.status === 401) {
          setAuthExpired(true);
          Alert.alert(
            "Session expired",
            "Sign in again to resume syncing without losing offline edits.",
            [
              { text: "Later", style: "cancel" },
              {
                text: "Sign in again",
                onPress: () => {
                  setConnectReauthServer(currentServer);
                  setConnectSheetOpen(true);
                },
              },
            ],
          );
        }
      } finally {
        if (!isStale()) setRefreshing(false);
      }
    },
    [ensureDefaultNodeSelected],
  );

  // Trigger vault load whenever active server or active vault changes
  // (MOB-PERF-03: Removed duplicate AppState loadVault listener — useLiveDeltaSync handles foreground resume)
  useEffect(() => {
    if (booting || !activeServer) return;
    const freshTab = createInitialTab(null);
    setTabs([freshTab]);
    setActiveTabId(freshTab.id);
    void loadVault(activeServer, undefined, { resetScope: true });
  }, [booting, activeServer?.id, activeServer?.activeVault, loadVault]);

  // Ensure isEditingPage & header state reset whenever PageScreen unmounts (blank tab, closed tab, vault switch)
  useEffect(() => {
    if (!selectedNode) {
      setIsEditingPage(false);
      resetPageScrollStore();
    }
  }, [selectedNode]);

  const handleLoadCollectionRows = useCallback(
    (blockId: number) => {
      if (!activeServer || activeWsId <= 0) return;
      const epoch = scopeEpochRef.current;
      void trackrApi
        .collectionRows(activeServer, activeWsId, blockId)
        .then((res) => {
          if (epoch !== scopeEpochRef.current) return;
          setCappedCollectionRows(blockId, res.nodes ?? []);
        })
        .catch(() => {});
    },
    [activeServer, activeWsId, setCappedCollectionRows],
  );

  const hydrateNodeBody = useCallback(
    async (nodeId: number): Promise<TrackrNode | null> => {
      const existing = nodesRef.current.find((n) => n.id === nodeId);
      if (isTempNodeId(nodeId)) return existing ?? null;
      if (existing && hasNodeBody(nodeId, existing.updated_at)) {
        const cachedBody = getNodeBody(nodeId) ?? "";
        return { ...existing, body_md: cachedBody, body_omitted: false };
      }
      if (existing && !existing.body_omitted) {
        setNodeBody(existing.id, existing.body_md, existing.updated_at || "");
        return existing;
      }
      const srv = activeServerRef.current;
      const wsId = activeWsIdRef.current;
      if (!srv || wsId <= 0) return existing ?? null;
      const inFlight = hydratingPromisesRef.current.get(nodeId);
      if (inFlight) return inFlight;

      const epoch = scopeEpochRef.current;
      fetchingBodyIdsRef.current.add(nodeId);
      const promise = (async (): Promise<TrackrNode | null> => {
        // When offline, resolve directly from per-node disk cache instead of blocking behind a network timeout.
        if (!connectedRef.current) {
          const diskBody = await loadCachedNodeBody(
            srv.id,
            srv.activeVault,
            wsId,
            nodeId,
            srv.username,
          );
          if (epoch !== scopeEpochRef.current) return null;
          if (diskBody !== null) {
            const upd = existing?.updated_at || "";
            setNodeBody(nodeId, diskBody, upd);
            return existing ? { ...existing, body_md: diskBody, body_omitted: false } : null;
          }
        }
        try {
          const fresh = await trackrApi.getNode(srv, wsId, nodeId);
          if (epoch !== scopeEpochRef.current) return null;
          const hydrated: TrackrNode = { ...fresh, body_omitted: false };
          setNodeBody(hydrated.id, hydrated.body_md, hydrated.updated_at || "");
          void updateCachedNodeBody(
            srv.id,
            srv.activeVault,
            wsId,
            hydrated,
            srv.username,
          );
          return hydrated;
        } catch {
          if (epoch !== scopeEpochRef.current) return null;
          // Offline / RAM-evicted fallback: try restoring from per-node disk cache body_*.txt
          const diskBody = await loadCachedNodeBody(
            srv.id,
            srv.activeVault,
            wsId,
            nodeId,
            srv.username,
          );
          if (diskBody !== null && epoch === scopeEpochRef.current) {
            const upd = existing?.updated_at || "";
            setNodeBody(nodeId, diskBody, upd);
            return existing ? { ...existing, body_md: diskBody, body_omitted: false } : null;
          }
          return null;
        }
      })().finally(() => {
        fetchingBodyIdsRef.current.delete(nodeId);
        hydratingPromisesRef.current.delete(nodeId);
      });
      hydratingPromisesRef.current.set(nodeId, promise);
      return promise;
    },
    [],
  );

  // Lazy load full page body whenever selectedNode has body_omitted and isn't already in nodeBodyStore.
  // Routed through hydrateNodeBody so it deduplicates cleanly against in-flight Back/Forward prefetches
  // and writes into nodeBodyStore without cloning nodes[].
  useEffect(() => {
    if (!selectedNode || !activeServer || activeWsId <= 0 || isTempNodeId(selectedNode.id)) return;
    if (!selectedNode.body_omitted || hasNodeBody(selectedNode.id, selectedNode.updated_at)) {
      setBodyFetchFailedId((cur) => (cur === selectedNode.id ? null : cur));
      return;
    }
    const epoch = scopeEpochRef.current;
    let cancelled = false;
    setBodyFetchFailedId((cur) => (cur === selectedNode.id ? null : cur));
    setLoadingBodyId(selectedNode.id);
    void hydrateNodeBody(selectedNode.id)
      .then((hydrated) => {
        if (cancelled || epoch !== scopeEpochRef.current) return;
        if (!hydrated) {
          setBodyFetchFailedId(selectedNode.id);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBodyId((cur) => (cur === selectedNode.id ? null : cur));
      });
    return () => {
      cancelled = true;
    };
  }, [
    selectedNode?.id,
    selectedNode?.body_omitted,
    selectedNode?.updated_at,
    activeServer,
    activeWsId,
    hydrateNodeBody,
  ]);

  const hydrateNodeBodies = useCallback(
    async (nodeIds: number[]): Promise<void> => {
      const srv = activeServerRef.current;
      const wsId = activeWsIdRef.current;
      if (!srv || wsId <= 0 || nodeIds.length === 0) return;

      const byId = new Map<number, TrackrNode>();
      for (const n of nodesRef.current) byId.set(n.id, n);

      const toFetch: number[] = [];
      const seen = new Set<number>();
      for (const id of nodeIds) {
        if (isTempNodeId(id) || id <= 0 || seen.has(id)) continue;
        if (fetchingBodyIdsRef.current.has(id) || hydratingPromisesRef.current.has(id)) continue;
        const existing = byId.get(id);
        if (existing && (!existing.body_omitted || hasNodeBody(id, existing.updated_at))) continue;
        if (!existing && hasNodeBody(id)) continue;
        seen.add(id);
        toFetch.push(id);
        if (toFetch.length >= MAX_BATCH_BODY_FETCH) break;
      }
      if (toFetch.length === 0) return;

      const epoch = scopeEpochRef.current;
      for (const id of toFetch) fetchingBodyIdsRef.current.add(id);
      try {
        const results = await trackrApi.fetchNodeBodies(srv, wsId, toFetch, {
          maxIds: MAX_BATCH_BODY_FETCH,
        });
        if (epoch !== scopeEpochRef.current || results.length === 0) return;
        const storeBatch: Array<{ id: number; body: string; updatedAt: string }> = [];
        const bodyWritePromises: Array<Promise<void>> = [];
        for (const item of results) {
          const existing = byId.get(item.id);
          const updatedAt = item.node?.updated_at || existing?.updated_at || "";
          storeBatch.push({ id: item.id, body: item.body_md, updatedAt });
          const toCache: TrackrNode | null = item.node
            ? { ...item.node, body_omitted: false }
            : existing
              ? { ...existing, body_md: item.body_md, body_omitted: false }
              : null;
          if (toCache) {
            bodyWritePromises.push(
              updateCachedNodeBody(
                srv.id,
                srv.activeVault,
                wsId,
                toCache,
                srv.username,
                { skipPrune: true },
              ),
            );
          }
        }
        // Write all hydrated bodies into the external LRU-capped nodeBodyStore in ONE pass
        // (zero setNodes(...) cascade into App / PageScreen / CollectionView!).
        setNodeBodiesBatch(storeBatch);
        if (bodyWritePromises.length > 0) {
          void Promise.all(bodyWritePromises).then(() => {
            pruneCachedNodeBodies(srv.id, srv.activeVault, wsId, srv.username);
          });
        }
      } catch {
        // non-fatal
      } finally {
        for (const id of toFetch) fetchingBodyIdsRef.current.delete(id);
      }
    },
    [],
  );

  const handleEnsureNodeBodies = useCallback(
    (nodeIds: number[]) => {
      if (nodeIds.length === 0) return;
      void hydrateNodeBodies(nodeIds);
    },
    [hydrateNodeBodies],
  );

  const handleEnsureNodeBody = useCallback(
    (nodeId: number) => {
      if (isTempNodeId(nodeId) || nodeId <= 0) return;
      if (fetchingBodyIdsRef.current.has(nodeId) || hydratingPromisesRef.current.has(nodeId)) return;
      pendingBodyBatchIdsRef.current.add(nodeId);
      if (pendingBodyBatchTimerRef.current) return;
      pendingBodyBatchTimerRef.current = setTimeout(() => {
        pendingBodyBatchTimerRef.current = null;
        const batch = Array.from(pendingBodyBatchIdsRef.current).slice(0, MAX_BATCH_BODY_FETCH);
        pendingBodyBatchIdsRef.current.clear();
        if (batch.length === 1) {
          void hydrateNodeBody(batch[0]);
        } else if (batch.length > 1) {
          void hydrateNodeBodies(batch);
        }
      }, 24);
    },
    [hydrateNodeBody, hydrateNodeBodies],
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
    (automationId: number, itemId?: number, opts?: { filename?: string }) => {
      const blk = blocks.find((b) => b.id === automationId && b.kind === "automation");
      const parsed = blk ? parseAutomationBlock(blk) : null;
      if (parsed && automationNeedsInputs(parsed)) {
        setPendingAutomation({ automation: parsed, itemId });
        return;
      }
      const inputs = opts?.filename ? { filename: opts.filename } : undefined;
      void executeAutomation(automationId, itemId, inputs);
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

  const handleSavePatch = useCallback(
    async (
      nodeId: number,
      patch: {
        title?: string;
        body_md?: string;
        view_mode?: string;
        parent_id?: number | null;
        models?: string[];
        props?: Record<string, PropValue | null>;
      },
      opts?: {
        baseUpdatedAtOverride?: string;
        resolveConflict?: boolean;
      },
    ) => {
      if (!activeServer || activeWsId <= 0) return;
      const srv = activeServer;
      const wsId = activeWsId;
      const epoch = scopeEpochRef.current;
      const existingNodeBefore = nodesById.get(nodeId);
      // Capture pre-edit body & freshest updatedAt BEFORE optimistic setNodeBody so offline 3-way mergeText3 has accurate baseBody/baseUpdatedAt.
      const hasPrevBody = Boolean(
        existingNodeBefore && (hasNodeBody(nodeId) || !existingNodeBefore.body_omitted),
      );
      const prevBody = hasPrevBody ? resolveEffectiveNodeBody(existingNodeBefore) : undefined;
      const storeUpdatedAtBefore = getNodeBodyEntry(nodeId)?.updatedAt || "";
      const effectiveBaseUpdatedAt =
        storeUpdatedAtBefore &&
        (!existingNodeBefore?.updated_at || storeUpdatedAtBefore > existingNodeBefore.updated_at)
          ? storeUpdatedAtBefore
          : existingNodeBefore?.updated_at;
      const bodyOnlyPatch = isBodyOnlyNodePatch(patch);
      const seq = (nodeSaveSeqRef.current.get(nodeId) ?? 0) + 1;
      nodeSaveSeqRef.current.set(nodeId, seq);
      // Optimistic local update (including frame-0 Two-Way Relation mirroring)
      const mirrorDeltas =
        existingNodeBefore && patch.props
          ? computeTwoWayMirrorDeltas(existingNodeBefore, patch.props, nodesById, blocksRef.current)
          : new Map<number, Record<string, PropValue>>();
      if (patch.body_md !== undefined) {
        setNodeBody(nodeId, patch.body_md, effectiveBaseUpdatedAt ?? "");
      }
      if (!bodyOnlyPatch) {
        setNodes((prev) =>
          prev.map((n) => {
            if (n.id === nodeId) {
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
                view_mode: patch.view_mode !== undefined ? patch.view_mode : n.view_mode,
                parent_id: patch.parent_id !== undefined ? patch.parent_id : n.parent_id,
                models: patch.models !== undefined ? patch.models : n.models,
                props: nextProps,
              };
            }
            const delta = mirrorDeltas.get(n.id);
            return delta ? { ...n, props: { ...n.props, ...delta } } : n;
          }),
        );
        setCollectionRowsByBlockId((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [bid, list] of Object.entries(next)) {
            if (list.some((r) => r.id === nodeId || mirrorDeltas.has(r.id))) {
              changed = true;
              next[Number(bid)] = list.map((r) => {
                if (r.id === nodeId) {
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
                    models: patch.models !== undefined ? patch.models : r.models,
                    props: nextProps,
                  };
                }
                const delta = mirrorDeltas.get(r.id);
                return delta ? { ...r, props: { ...r.props, ...delta } } : r;
              });
            }
          }
          return changed ? next : prev;
        });
      }

      const prevChain = nodeSaveChainRef.current.get(nodeId) ?? Promise.resolve();
      const job = prevChain
        .catch(() => undefined)
        .then(async () => {
          if (isLocalServer(srv)) {
            const updated = await updateLocalNode(wsId, nodeId, patch);
            if (epoch !== scopeEpochRef.current) return;
            setNodeBody(updated.id, updated.body_md, updated.updated_at || "");
            if (!bodyOnlyPatch) {
              const strippedUpdated = stripNodeBodyForState(updated);
              setNodes((prev) => prev.map((n) => (n.id === updated.id ? strippedUpdated : n)));
            }
            return;
          }
          // Offline-created temp node: coalesce edit directly into its queued createPage mutation
          // without hitting the server with a negative ID.
          if (isTempNodeId(nodeId)) {
            const sameScope = epoch === scopeEpochRef.current;
            const existingNode =
              existingNodeBefore ?? (sameScope ? nodesRef.current.find((n) => n.id === nodeId) : undefined);
            if (sameScope && patch.body_md !== undefined) {
              setNodeBody(nodeId, patch.body_md, existingNode?.updated_at ?? "");
            }
            try {
              await enqueueMutation({
                type: "updateNode",
                serverId: srv.id,
                vault: srv.activeVault,
                wsId,
                nodeId,
                payload: patch,
              });
            } catch (qErr) {
              if (sameScope) {
                showToast(
                  qErr instanceof Error ? qErr.message : "Could not save offline edit to storage",
                  "error",
                );
              }
              throw qErr;
            }
            if (existingNode) {
              const nextProps = { ...existingNode.props };
              if (patch.props) {
                for (const [k, v] of Object.entries(patch.props)) {
                  if (v === null) delete nextProps[k];
                  else nextProps[k] = v;
                }
              }
              const offlineNode: TrackrNode = {
                ...existingNode,
                title: patch.title !== undefined ? patch.title : existingNode.title,
                body_md: patch.body_md !== undefined ? patch.body_md : (prevBody ?? resolveEffectiveNodeBody(existingNode)),
                view_mode: patch.view_mode !== undefined ? patch.view_mode : existingNode.view_mode,
                parent_id: patch.parent_id !== undefined ? patch.parent_id : existingNode.parent_id,
                models: patch.models !== undefined ? patch.models : existingNode.models,
                props: nextProps,
                body_omitted: false,
              };
              void updateCachedNodeBody(srv.id, srv.activeVault, wsId, offlineNode, srv.username);
              if (sameScope && lastBootstrapRef.current) {
                void appendCachedDelta(
                  srv.id,
                  srv.activeVault,
                  wsId,
                  {
                    upsertNodes: [offlineNode],
                    updatedAt: offlineNode.updated_at || new Date().toISOString(),
                  },
                  srv.username,
                );
              }
            }
            if (sameScope) {
              void refreshPendingCountRef.current?.();
            }
            return;
          }

          try {
            const updated = await trackrApi.updateNode(srv, wsId, nodeId, patch);
            void updateCachedNodeBody(
              srv.id,
              srv.activeVault,
              wsId,
              updated,
              srv.username,
            );
            if (lastBootstrapRef.current) {
              void appendCachedDelta(
                srv.id,
                srv.activeVault,
                wsId,
                {
                  upsertNodes: [updated],
                  updatedAt: updated.updated_at || new Date().toISOString(),
                },
                srv.username,
              );
            }
            if (epoch !== scopeEpochRef.current) return;
            setConnected(true);
            // Ignore stale out-of-order server response when a newer local patch is already queued
            if (nodeSaveSeqRef.current.get(updated.id) !== seq) return;
            setNodeBody(updated.id, updated.body_md, updated.updated_at || "");
            if (!bodyOnlyPatch) {
              const strippedUpdated = stripNodeBodyForState(updated);
              setNodes((prev) =>
                prev.map((n) => (n.id === updated.id ? strippedUpdated : n)),
              );
              setCollectionRowsByBlockId((prev) => {
                let changed = false;
                const next = { ...prev };
                for (const [bid, list] of Object.entries(next)) {
                  if (list.some((r) => r.id === updated.id)) {
                    changed = true;
                    next[Number(bid)] = list.map((r) =>
                      r.id === updated.id ? strippedUpdated : r,
                    );
                  }
                }
                return changed ? next : prev;
              });
            }

            // Auto-update incoming [[wikilinks]] across loaded notes when a page is renamed
            const oldTitle = (existingNodeBefore?.title || "").trim();
            const newTitle = (patch.title ?? "").trim();
            if (patch.title !== undefined && oldTitle && newTitle && oldTitle !== newTitle) {
              void (async () => {
                const updates: Array<{ id: number; body_md: string }> = [];
                for (const other of nodesRef.current) {
                  if (other.id === nodeId || isTrashedNode(other) || isBackingList(other)) continue;
                  const otherBody = resolveEffectiveNodeBody(other);
                  if (!otherBody || !otherBody.includes("[[")) continue;
                  const res = rewriteIncomingWikilinks(otherBody, oldTitle, newTitle);
                  if (res.changed) {
                    updates.push({ id: other.id, body_md: res.body });
                  }
                }
                if (updates.length === 0 || epoch !== scopeEpochRef.current) return;
                let updatedCount = 0;
                for (const u of updates) {
                  try {
                    const savedOther = await trackrApi.updateNode(srv, wsId, u.id, {
                      body_md: u.body_md,
                    });
                    if (epoch !== scopeEpochRef.current) return;
                    setNodeBody(savedOther.id, savedOther.body_md, savedOther.updated_at || "");
                    void updateCachedNodeBody(
                      srv.id,
                      srv.activeVault,
                      wsId,
                      savedOther,
                      srv.username,
                    );
                    updatedCount += 1;
                  } catch {
                    // Continue updating remaining referencing notes
                  }
                }
                if (updatedCount > 0 && epoch === scopeEpochRef.current) {
                  showToast(
                    `Updated links in ${updatedCount} ${updatedCount === 1 ? "note" : "notes"}`,
                    "ok",
                  );
                }
              })();
            }
          } catch (err) {
            // MOB-BUG-06: Only enqueue offline mutation on network / transient 5xx / 408 / 429 errors
            if (isNetworkOrTransientError(err)) {
              const sameScope = epoch === scopeEpochRef.current;
              const existingNode = existingNodeBefore ?? (sameScope ? nodesRef.current.find((n) => n.id === nodeId) : undefined);
              if (sameScope && patch.body_md !== undefined) {
                setNodeBody(nodeId, patch.body_md, effectiveBaseUpdatedAt ?? existingNode?.updated_at ?? "");
              }
              if (existingNode) {
                const nextProps = { ...existingNode.props };
                if (patch.props) {
                  for (const [k, v] of Object.entries(patch.props)) {
                    if (v === null) delete nextProps[k];
                    else nextProps[k] = v;
                  }
                }
                const nextBodyOmitted =
                  patch.body_md !== undefined ? false : existingNode.body_omitted && !hasPrevBody;
                const offlineNode: TrackrNode = {
                  ...existingNode,
                  title: patch.title !== undefined ? patch.title : existingNode.title,
                  body_md: patch.body_md !== undefined ? patch.body_md : (prevBody ?? existingNode.body_md),
                  view_mode: patch.view_mode !== undefined ? patch.view_mode : existingNode.view_mode,
                  parent_id: patch.parent_id !== undefined ? patch.parent_id : existingNode.parent_id,
                  models: patch.models !== undefined ? patch.models : existingNode.models,
                  props: nextProps,
                  body_omitted: nextBodyOmitted,
                };
                if (patch.body_md !== undefined || hasPrevBody) {
                  void updateCachedNodeBody(
                    srv.id,
                    srv.activeVault,
                    wsId,
                    offlineNode,
                    srv.username,
                  );
                }
                if (sameScope && lastBootstrapRef.current) {
                  void appendCachedDelta(
                    srv.id,
                    srv.activeVault,
                    wsId,
                    {
                      upsertNodes: [offlineNode],
                      updatedAt: offlineNode.updated_at || new Date().toISOString(),
                    },
                    srv.username,
                  );
                }
              }
              try {
                await enqueueMutation({
                  type: "updateNode",
                  serverId: srv.id,
                  vault: srv.activeVault,
                  wsId,
                  nodeId,
                  baseUpdatedAt: opts?.baseUpdatedAtOverride ?? effectiveBaseUpdatedAt,
                  baseBody: prevBody,
                  baseProps: existingNode?.props ? { ...existingNode.props } : undefined,
                  resolveConflict: opts?.resolveConflict,
                  payload: patch,
                });
              } catch (qErr) {
                if (sameScope) {
                  showToast(
                    qErr instanceof Error
                      ? qErr.message
                      : "Could not save offline edit to device storage",
                    "error",
                  );
                }
                throw qErr;
              }
              if (sameScope) {
                void refreshPendingCountRef.current?.();
                setConnected(false);
              }
            } else if (epoch === scopeEpochRef.current) {
              showToast(err instanceof Error ? err.message : "Save rejected by server", "error");
              void loadVault(srv, wsId, { silent: true });
            }
            throw err;
          }
        });
      nodeSaveChainRef.current.set(nodeId, job);
      return job;
    },
    [activeServer, activeWsId, nodesById, showToast, loadVault],
  );

  // MOB-BUG-05: Adopt saved.page from server instead of manually appending duplicate embed markers
  const handleCreateBlock = useCallback(
    async (
      containerId: number,
      kind: string,
      configDcf: string,
      embedInBody = false,
    ) => {
      if (!activeServer || activeWsId <= 0) return;
      const srv = activeServer;
      const wsId = activeWsId;
      const epoch = scopeEpochRef.current;
      const saved = isLocalServer(srv)
        ? await createLocalBlock(wsId, {
            container_id: containerId,
            kind,
            config_dcf: configDcf,
          })
        : await trackrApi.upsertBlock(srv, wsId, {
            container_id: containerId,
            kind,
            config_dcf: configDcf,
          });
      if (saved.page) {
        void updateCachedNodeBody(
          srv.id,
          srv.activeVault,
          wsId,
          saved.page,
          srv.username,
        );
      }
      if (epoch !== scopeEpochRef.current) return;
      setBlocks((prev) => [...prev.filter((b) => b.id !== saved.id), saved]);
      if (saved.page) {
        const updatedPage = saved.page;
        setNodeBody(updatedPage.id, updatedPage.body_md, updatedPage.updated_at || "");
        setNodes((prev) =>
          prev.map((n) => (n.id === updatedPage.id ? { ...updatedPage, body_omitted: false } : n)),
        );
      } else if (embedInBody) {
        const host = nodesRef.current.find((n) => n.id === containerId) ?? nodesById.get(containerId);
        const marker = `:::trackr-embed ${saved.id}:::`;
        const hostBody = host ? (getNodeBody(host.id) ?? host.body_md ?? "") : "";
        if (host && !hostBody.includes(marker)) {
          const base = hostBody.trimEnd();
          const nextBody = base ? `${base}\n\n${marker}\n` : `${marker}\n`;
          await handleSavePatch(host.id, { body_md: nextBody }).catch(() => {});
        }
      }
      if (isCollectionBlock(saved)) {
        handleLoadCollectionRows(saved.id);
      }
      showToast(`Added ${kind} block`, "ok");
    },
    [activeServer, activeWsId, nodesById, handleLoadCollectionRows, handleSavePatch, showToast],
  );

  const handleUpdateBlock = useCallback(
    async (nextBlock: PageBlock) => {
      if (!activeServer || activeWsId <= 0) return;
      const srv = activeServer;
      const wsId = activeWsId;
      const epoch = scopeEpochRef.current;
      const seq = (blockSaveSeqRef.current.get(nextBlock.id) ?? 0) + 1;
      blockSaveSeqRef.current.set(nextBlock.id, seq);

      setBlocks((prev) => {
        const nextBlocks = prev.map((b) => (b.id === nextBlock.id ? nextBlock : b));
        if (!isLocalServer(srv) && lastBootstrapRef.current) {
          void appendCachedDelta(
            srv.id,
            srv.activeVault,
            wsId,
            { upsertBlocks: [nextBlock], updatedAt: new Date().toISOString() },
            srv.username,
          );
        }
        return nextBlocks;
      });

      const prevChain = blockSaveChainRef.current.get(nextBlock.id) ?? Promise.resolve();
      const savePayload = {
        id: nextBlock.id,
        container_id: nextBlock.container_id,
        kind: nextBlock.kind,
        config_dcf: nextBlock.config_dcf,
      };
      const job = prevChain
        .catch(() => undefined)
        .then(async () => {
          try {
            const saved = isLocalServer(srv)
              ? await updateLocalBlock(wsId, nextBlock.id, {
                  kind: savePayload.kind,
                  config_dcf: savePayload.config_dcf,
                })
              : await trackrApi.upsertBlock(srv, wsId, savePayload);
            if (epoch !== scopeEpochRef.current) return;
            setConnected(true);
            if (blockSaveSeqRef.current.get(saved.id) !== seq) return;
            setBlocks((prev) => {
              const nextBlocks = prev.map((b) => (b.id === saved.id ? saved : b));
              if (!isLocalServer(srv) && epoch === scopeEpochRef.current && lastBootstrapRef.current) {
                void appendCachedDelta(
                  srv.id,
                  srv.activeVault,
                  wsId,
                  { upsertBlocks: [saved], updatedAt: new Date().toISOString() },
                  srv.username,
                );
              }
              return nextBlocks;
            });
          } catch (err) {
            if (isNetworkOrTransientError(err)) {
              try {
                await enqueueMutation({
                  type: "upsertBlock",
                  serverId: srv.id,
                  vault: srv.activeVault,
                  wsId,
                  payload: savePayload,
                });
              } catch (qErr) {
                if (epoch === scopeEpochRef.current) {
                  showToast(
                    qErr instanceof Error
                      ? qErr.message
                      : "Could not save offline block edit to device storage",
                    "error",
                  );
                }
                throw qErr;
              }
              if (epoch === scopeEpochRef.current) {
                void refreshPendingCountRef.current?.();
                setConnected(false);
              }
            } else if (
              epoch === scopeEpochRef.current &&
              blockSaveSeqRef.current.get(nextBlock.id) === seq
            ) {
              showToast(err instanceof Error ? err.message : "Failed to update block", "error");
              void loadVault(srv, wsId, { silent: true });
              throw err;
            }
          }
        });
      blockSaveChainRef.current.set(nextBlock.id, job);
      void job.finally(() => {
        if (blockSaveChainRef.current.get(nextBlock.id) === job) {
          blockSaveChainRef.current.delete(nextBlock.id);
        }
      });
      await job;
    },
    [activeServer, activeWsId, loadVault, showToast],
  );

  const handleTrashBlock = useCallback(
    async (blk: PageBlock) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        if (isLocalServer(activeServer)) {
          await deleteLocalBlock(activeWsId, blk.id);
          setBlocks((prev) => prev.filter((b) => b.id !== blk.id));
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast("Removed from page", "info");
          return;
        }
        const step = await trackrApi.trashBlock(activeServer, activeWsId, blk.id);
        const removedIds = new Set(step.blocks.length > 0 ? step.blocks : [blk.id]);
        setBlocks((prev) => prev.filter((b) => !removedIds.has(b.id)));
        if (step.nodes.length > 0) {
          const updatedMap = new Map(step.nodes.map((n) => [n.id, n]));
          setNodes((prev) =>
            prev.map((n) => {
              const u = updatedMap.get(n.id);
              if (!u) return n;
              setNodeBody(u.id, u.body_md, u.updated_at || "");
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

  // Parity handlers: Bulk Set Property, Bulk Move, Bulk Trash, Save Schema as Model, Promote Block, Insert Template, Create Canvas Child, Workspace CRUD
  const handleBulkUpdateRowProps = useCallback(
    async (rowIds: number[], propsPatch: Record<string, PropValue | null>) => {
      if (!activeServer || activeWsId <= 0 || rowIds.length === 0) return;
      let ok = 0;
      for (const id of rowIds) {
        try {
          await handleSavePatch(id, { props: propsPatch });
          ok += 1;
        } catch {
          // continue remaining rows
        }
      }
      if (ok > 0) showToast(`Updated ${ok} items`, "ok");
    },
    [activeServer, activeWsId, handleSavePatch, showToast],
  );

  const handleBulkMoveRows = useCallback(
    async (rowIds: number[], targetParentId: number | null) => {
      if (!activeServer || activeWsId <= 0 || rowIds.length === 0) return;
      try {
        if (isLocalServer(activeServer)) {
          for (const id of rowIds) {
            await updateLocalNode(activeWsId, id, { parent_id: targetParentId });
          }
        } else if (targetParentId !== null) {
          await trackrApi.movePages(activeServer, activeWsId, rowIds, { page: targetParentId });
        } else {
          for (const id of rowIds) {
            await trackrApi.updateNode(activeServer, activeWsId, id, { parent_id: null });
          }
        }
        showToast(`Moved ${rowIds.length} items`, "ok");
        void loadVault(activeServer, activeWsId, { silent: true });
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Move failed", "error");
      }
    },
    [activeServer, activeWsId, loadVault, showToast],
  );

  const handleBulkTrashRows = useCallback(
    async (rowIds: number[]) => {
      if (!activeServer || activeWsId <= 0 || rowIds.length === 0) return;
      try {
        if (isLocalServer(activeServer)) {
          for (const id of rowIds) {
            await trashLocalNode(activeWsId, id);
          }
        } else {
          await trackrApi.trashItems(activeServer, activeWsId, { nodeIds: rowIds });
        }
        const idSet = new Set(rowIds);
        setNodes((prev) =>
          prev.map((n) => (idSet.has(n.id) ? { ...n, props: { ...n.props, _trashed: true } } : n)),
        );
        setCollectionRowsByBlockId((prev) => {
          const next: Record<number, TrackrNode[]> = {};
          for (const [k, list] of Object.entries(prev)) {
            next[Number(k)] = list.filter((r) => !idSet.has(r.id));
          }
          return next;
        });
        const fallback = nodesRef.current.find(
          (n) => !idSet.has(n.id) && !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n),
        );
        setTabs((prev) =>
          prev.map((t) => pruneTabHistory(t, (id) => !idSet.has(id), fallback?.id ?? null)),
        );
        showToast(`Moved ${rowIds.length} items to Trash`, "info");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Trash failed", "error");
      }
    },
    [activeServer, activeWsId, showToast],
  );

  const handleSaveSchemaAsModel = useCallback(
    async (name: string, schemaDcf: string) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        if (isLocalServer(activeServer)) {
          await saveLocalModel(activeWsId, {
            name,
            schema_dcf: schemaDcf,
            scope_node_id: null,
          });
        } else {
          await trackrApi.upsertModel(activeServer, activeWsId, {
            name,
            schema_dcf: schemaDcf,
            scope_node_id: null,
          });
        }
        showToast(`Saved model "${name}"`, "ok");
        void loadVault(activeServer, activeWsId, { silent: true });
      } catch (err) {
        Alert.alert("Save Model failed", err instanceof Error ? err.message : "Error");
      }
    },
    [activeServer, activeWsId, loadVault, showToast],
  );

  const handleSaveModel = useCallback(
    async (payload: ModelEditorSavePayload) => {
      if (!activeServer || activeWsId <= 0) return;
      if (isLocalServer(activeServer)) {
        await saveLocalModel(activeWsId, {
          name: payload.name,
          schema_dcf: payload.schema_dcf,
          scope_node_id: null,
        });
        if (payload.renames && payload.renames.length > 0) {
          for (const r of payload.renames) {
            await renameLocalModelField(activeWsId, payload.name, r.from, r.to);
          }
        }
      } else {
        await trackrApi.upsertModel(activeServer, activeWsId, {
          name: payload.name,
          schema_dcf: payload.schema_dcf,
          scope_node_id: null,
        });
        if (payload.renames && payload.renames.length > 0) {
          for (const r of payload.renames) {
            await trackrApi.renameModelField(activeServer, activeWsId, payload.name, r.from, r.to);
          }
        }
      }
      await loadVault(activeServer, activeWsId, { silent: true });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(`Saved model "${payload.name}"`, "ok");
    },
    [activeServer, activeWsId, loadVault, showToast],
  );

  const handleDeleteModel = useCallback(
    async (m: Model) => {
      if (!activeServer || activeWsId <= 0) return;
      if (isLocalServer(activeServer)) {
        await deleteLocalModel(activeWsId, m.id);
      } else {
        await trackrApi.deleteModelById(activeServer, activeWsId, m.id);
      }
      await loadVault(activeServer, activeWsId, { silent: true });
      showToast(`Deleted model "${m.name}"`, "info");
    },
    [activeServer, activeWsId, loadVault, showToast],
  );

  const handlePromoteBlock = useCallback(
    async (blk: PageBlock) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        const res = await trackrApi.promoteBlock(activeServer, activeWsId, blk.id);
        showToast("Promoted collection to standalone page", "ok");
        await loadVault(activeServer, activeWsId, { silent: true });
        if (res?.id) openNodeInCurrentTab(res.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Promote failed", "error");
      }
    },
    [activeServer, activeWsId, loadVault, openNodeInCurrentTab, showToast],
  );

  const handleInsertTemplate = useCallback(
    async (targetNode: TrackrNode, templateId: number) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        const res = await trackrApi.insertTemplate(activeServer, activeWsId, targetNode.id, templateId);
        const insertedPages = Array.isArray(res.pages) ? res.pages : [];
        if (res.node || insertedPages.length > 0) {
          const allUpdated: TrackrNode[] = [
            ...(res.node ? [{ ...res.node, body_omitted: false }] : []),
            ...insertedPages.map((p) => ({ ...p, body_omitted: false })),
          ];
          setNodeBodiesBatch(
            allUpdated.map((p) => ({ id: p.id, body: p.body_md, updatedAt: p.updated_at || "" })),
          );
          setNodes((prev) => {
            const byId = new Map(allUpdated.map((p) => [p.id, p]));
            const updated = prev.map((n) => byId.get(n.id) ?? n);
            const existingIds = new Set(prev.map((n) => n.id));
            const brandNew = allUpdated.filter((p) => !existingIds.has(p.id));
            return brandNew.length > 0 ? [...updated, ...brandNew] : updated;
          });
        }
        if (Array.isArray(res.blocks) && res.blocks.length > 0) {
          setBlocks((prev) => {
            const ids = new Set(res.blocks!.map((b) => b.id));
            return [...prev.filter((b) => !ids.has(b.id)), ...res.blocks!];
          });
        }
        showToast("Inserted template", "ok");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not insert template", "error");
      }
    },
    [activeServer, activeWsId, showToast],
  );

  const handleCreateWorkspace = useCallback(
    async (name: string) => {
      if (!activeServer) return;
      const ws = isLocalServer(activeServer)
        ? await createLocalWorkspace(name)
        : await trackrApi.createWorkspace(activeServer, name);
      setWorkspaces((prev) => [...prev, ws]);
      showToast(`Created workspace "${ws.name}"`, "ok");
      void loadVault(activeServer, ws.id, { resetScope: true });
    },
    [activeServer, loadVault, showToast],
  );

  const handleRenameWorkspace = useCallback(
    async (wsTarget: Workspace, name: string) => {
      if (!activeServer) return;
      const ws = isLocalServer(activeServer)
        ? await renameLocalWorkspace(wsTarget.id, { name })
        : await trackrApi.updateWorkspace(activeServer, wsTarget.id, { name });
      setWorkspaces((prev) => prev.map((w) => (w.id === ws.id ? ws : w)));
      showToast(`Renamed workspace to "${ws.name}"`, "ok");
    },
    [activeServer, showToast],
  );

  const handleDeleteWorkspace = useCallback(
    async (wsTarget: Workspace) => {
      if (!activeServer) return;
      if (isLocalServer(activeServer)) {
        const res = await deleteLocalWorkspace(wsTarget.id);
        if (!res.deleted) {
          showToast("Cannot delete the last workspace", "error");
          return;
        }
      } else {
        await trackrApi.deleteWorkspace(activeServer, wsTarget.id);
      }
      const remaining = workspaces.filter((w) => w.id !== wsTarget.id);
      setWorkspaces(remaining);
      showToast("Deleted workspace", "info");
      if (wsTarget.id === activeWsId && remaining[0]) {
        void loadVault(activeServer, remaining[0].id, { resetScope: true });
      }
    },
    [activeServer, workspaces, activeWsId, loadVault, showToast],
  );

  const handleCreatePage = useCallback(
    async (input: NewPageInput): Promise<TrackrNode | null> => {
      if (!activeServer || activeWsId <= 0) return null;
      if (isViewer) {
        showToast("Read-only access — cannot create pages", "error");
        return null;
      }
      const srv = activeServer;
      const wsId = activeWsId;
      const epoch = scopeEpochRef.current;
      // Auto-apply workspace default_page_template for normal pages (skipped inside Templates, collections, explicit template/model, etc.)
      const autoTemplateId = resolveAutoDefaultTemplateId(
        input,
        defaultPageTemplateNodeIdRef.current,
        nodesRef.current,
      );
      const effectiveInput: NewPageInput =
        autoTemplateId !== null ? { ...input, template: autoTemplateId } : input;
      try {
        const made = isLocalServer(srv)
          ? await createLocalNode(wsId, effectiveInput)
          : await trackrApi.createPage(srv, wsId, effectiveInput);
        void updateCachedNodeBody(
          srv.id,
          srv.activeVault,
          wsId,
          made.node,
          srv.username,
        );
        if (epoch !== scopeEpochRef.current) return made.node;
        const newNodes = [made.node, ...made.pages];
        setNodeBodiesBatch(
          newNodes.map((n) => ({ id: n.id, body: n.body_md, updatedAt: n.updated_at || "" })),
        );
        const strippedNewNodes = newNodes.map(stripNodeBodyForState);
        setNodes((prev) => {
          const ids = new Set(strippedNewNodes.map((x) => x.id));
          return [...prev.filter((x) => !ids.has(x.id)), ...strippedNewNodes];
        });
        if (made.blocks.length > 0) {
          setBlocks((prev) => {
            const ids = new Set(made.blocks.map((b) => b.id));
            return [...prev.filter((b) => !ids.has(b.id)), ...made.blocks];
          });
        }
        if (effectiveInput.collection_block) {
          handleLoadCollectionRows(effectiveInput.collection_block);
        } else {
          if (!isCollectionPage(made.node) && (!made.node.body_md || made.node.body_md.endsWith("- [ ] "))) {
            setAutoEditNodeId(made.node.id);
          }
          openNodeInCurrentTab(made.node.id);
        }
        showToast(`Created "${made.node.title || "Untitled"}"`, "ok");
        return made.node;
      } catch (err) {
        if (isNetworkOrTransientError(err)) {
          const tempId = allocateTempNodeId();
          const nowIso = new Date().toISOString();
          const optimisticNode = buildOfflineOptimisticPageNode(
            wsId,
            tempId,
            effectiveInput,
            nodesRef.current,
            nowIso,
          );
          try {
            await enqueueMutation({
              type: "createPage",
              serverId: srv.id,
              vault: srv.activeVault,
              wsId,
              nodeId: tempId,
              payload: effectiveInput,
            });
          } catch (qErr) {
            if (epoch === scopeEpochRef.current) {
              showToast(
                qErr instanceof Error
                  ? qErr.message
                  : "Could not save page offline — device storage unavailable",
                "error",
              );
            }
            throw qErr;
          }
          void updateCachedNodeBody(
            srv.id,
            srv.activeVault,
            wsId,
            optimisticNode,
            srv.username,
          );
          if (epoch === scopeEpochRef.current) {
            setNodeBody(tempId, optimisticNode.body_md, optimisticNode.updated_at || "");
            const strippedOptimistic = stripNodeBodyForState(optimisticNode);
            setNodes((prev) => {
              const next = [...prev.filter((x) => x.id !== tempId), strippedOptimistic];
              if (lastBootstrapRef.current) {
                void appendCachedDelta(
                  srv.id,
                  srv.activeVault,
                  wsId,
                  {
                    upsertNodes: [optimisticNode],
                    updatedAt: optimisticNode.updated_at || new Date().toISOString(),
                  },
                  srv.username,
                );
              }
              return next;
            });
            if (!effectiveInput.collection_block) {
              if (
                !isCollectionPage(optimisticNode) &&
                (!optimisticNode.body_md || optimisticNode.body_md.endsWith("- [ ] "))
              ) {
                setAutoEditNodeId(tempId);
              }
              openNodeInCurrentTab(tempId);
            }
            void refreshPendingCountRef.current?.();
            setConnected(false);
            showToast(
              `Saved "${optimisticNode.title}" offline — will sync when online`,
              "info",
            );
          }
          return optimisticNode;
        }
        throw err;
      }
    },
    [activeServer, activeWsId, isViewer, handleLoadCollectionRows, openNodeInCurrentTab, showToast],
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

  const ensureTemplatesFolder = useCallback(async (): Promise<number | null> => {
    if (!activeServer || activeWsId <= 0) return null;
    if (templatesNodeId && nodes.some((n) => n.id === templatesNodeId && !isTrashedNode(n))) {
      return templatesNodeId;
    }
    let folderId: number | null = null;
    const existing = nodes.find(
      (n) =>
        n.parent_id === null &&
        !isTrashedNode(n) &&
        !isLegacyTemplateNode(n) &&
        (n.title || "").trim().toLowerCase() === "templates",
    );
    if (existing) {
      folderId = existing.id;
    } else {
      const made = isLocalServer(activeServer)
        ? await createLocalNode(activeWsId, {
            title: "Templates",
            parent_id: null,
            body_md: "",
            view_mode: "text",
          })
        : await trackrApi.createPage(activeServer, activeWsId, {
            title: "Templates",
            parent_id: null,
            body_md: "",
            view_mode: "text",
          });
      folderId = made.node.id;
      setNodes((prev) => (prev.some((x) => x.id === made.node.id) ? prev : [...prev, made.node]));
    }
    const prefs = parseFlatDcf(activeWorkspace?.settings_dcf || "");
    prefs.templates_node_id = String(folderId);
    const nextSettings = encodeFlatDcf(prefs);
    const updatedWs = isLocalServer(activeServer)
      ? await renameLocalWorkspace(activeWsId, { settings_dcf: nextSettings })
      : await trackrApi.updateWorkspace(activeServer, activeWsId, { settings_dcf: nextSettings });
    setWorkspaces((prev) => prev.map((w) => (w.id === updatedWs.id ? updatedWs : w)));
    return folderId;
  }, [activeServer, activeWsId, templatesNodeId, nodes, activeWorkspace?.settings_dcf]);

  const handleSaveAsTemplate = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        // Flush any unsaved draft on the active page before snapshotting into Templates
        activePageFlushRef.current?.();
        let sourceNode = node;
        if (node.body_omitted && !hasNodeBody(node.id, node.updated_at)) {
          const hydrated = await hydrateNodeBody(node.id);
          if (hydrated) sourceNode = hydrated;
        }
        const effectiveBody = resolveEffectiveNodeBody(sourceNode);
        const folderId = await ensureTemplatesFolder();
        const markerSet = new Set<string>(TEMPLATE_MARKER_PROPS);
        const cleanProps: Record<string, PropValue> = {};
        for (const [k, v] of Object.entries(sourceNode.props ?? {})) {
          if (!markerSet.has(k)) cleanProps[k] = v;
        }
        const tplInput: NewPageInput = {
          title: (sourceNode.title || "").trim() || "Untitled",
          parent_id: folderId,
          body_md: effectiveBody,
          view_mode: sourceNode.view_mode,
          models: sourceNode.models,
          props: cleanProps,
          // Pass template: sourceNode.id so server/local store clones page blocks onto the template
          ...(sourceNode.id > 0 ? { template: sourceNode.id } : {}),
        };
        const made = isLocalServer(activeServer)
          ? await createLocalNode(activeWsId, tplInput)
          : await trackrApi.createPage(activeServer, activeWsId, tplInput);
        const createdNodes = [made.node, ...(made.pages ?? [])];
        setNodeBodiesBatch(
          createdNodes.map((n) => ({ id: n.id, body: n.body_md, updatedAt: n.updated_at || "" })),
        );
        if (!isLocalServer(activeServer)) {
          void updateCachedNodeBody(
            activeServer.id,
            activeServer.activeVault,
            activeWsId,
            made.node,
            activeServer.username,
          );
        }
        const strippedCreated = createdNodes.map(stripNodeBodyForState);
        setNodes((prev) => {
          const ids = new Set(strippedCreated.map((x) => x.id));
          return [...prev.filter((x) => !ids.has(x.id)), ...strippedCreated];
        });
        if (Array.isArray(made.blocks) && made.blocks.length > 0) {
          setBlocks((prev) => {
            const ids = new Set(made.blocks.map((b) => b.id));
            return [...prev.filter((b) => !ids.has(b.id)), ...made.blocks];
          });
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        const blkCount = made.blocks?.length ?? 0;
        showToast(
          blkCount > 0
            ? `Saved "${made.node.title}" in Templates (${blkCount} ${blkCount === 1 ? "block" : "blocks"})`
            : `Saved "${made.node.title}" in Templates`,
          "ok",
        );
      } catch (err) {
        Alert.alert("Template failed", err instanceof Error ? err.message : "Error");
      }
    },
    [activeServer, activeWsId, hydrateNodeBody, ensureTemplatesFolder, showToast],
  );

  const handleToggleDefaultTemplate = useCallback(
    async (tplNode: TrackrNode) => {
      if (!activeServer || activeWsId <= 0 || isViewer) return;
      const isAlreadyDefault = defaultPageTemplateNodeIdRef.current === tplNode.id;
      const prefs = parseFlatDcf(activeWorkspace?.settings_dcf || "");
      prefs.default_page_template = isAlreadyDefault ? "" : `node_${tplNode.id}`;
      const nextSettings = encodeFlatDcf(prefs);
      try {
        const updatedWs = isLocalServer(activeServer)
          ? await renameLocalWorkspace(activeWsId, { settings_dcf: nextSettings })
          : await trackrApi.updateWorkspace(activeServer, activeWsId, { settings_dcf: nextSettings });
        setWorkspaces((prev) => prev.map((w) => (w.id === updatedWs.id ? updatedWs : w)));
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast(
          isAlreadyDefault
            ? `Removed "${tplNode.title || "Template"}" as default template`
            : `Set "${tplNode.title || "Template"}" as default template`,
          "ok",
        );
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : "Could not update default template",
          "error",
        );
      }
    },
    [activeServer, activeWsId, isViewer, activeWorkspace?.settings_dcf, showToast],
  );

  const handleUseTemplate = useCallback(
    async (tpl: TrackrNode) => {
      await handleCreatePage({
        title: (tpl.title || "").trim() || "Untitled",
        parent_id: null,
        template: tpl.id,
      });
    },
    [handleCreatePage],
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

  const handleOpenOrCreatePeriodicNote = useCallback(
    async (
      noteTitle: string,
      opts?: { body_md?: string; props?: Record<string, PropValue> },
    ) => {
      closeDrawer();
      const targetTitle = noteTitle.trim();
      if (!targetTitle) return;
      const existing = nodesRef.current.find(
        (n) =>
          !isTrashedNode(n) &&
          !isTemplateNode(n) &&
          !isBackingList(n) &&
          n.title.trim() === targetTitle,
      );
      if (existing) {
        void Haptics.selectionAsync();
        openNodeInCurrentTab(existing.id);
        return;
      }
      if (isViewer) {
        showToast(`No note for ${targetTitle} (read-only access)`, "info");
        return;
      }
      if (dailyNoteInFlightRef.current) return;
      dailyNoteInFlightRef.current = true;
      try {
        const created = await handleCreatePage({
          title: targetTitle,
          body_md: opts?.body_md ?? `## ${targetTitle}\n\n- [ ] `,
          props: opts?.props,
        });
        if (created) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          openNodeInCurrentTab(created.id);
        }
      } catch (err) {
        Alert.alert(
          `Could not create "${targetTitle}"`,
          err instanceof Error ? err.message : "Error",
        );
      } finally {
        dailyNoteInFlightRef.current = false;
      }
    },
    [closeDrawer, isViewer, showToast, handleCreatePage, openNodeInCurrentTab],
  );

  const handleOpenOrCreateToday = useCallback(async () => {
    const today = todayIso();
    await handleOpenOrCreatePeriodicNote(today, {
      body_md: `## ${today}\n\n- [ ] `,
      props: { date: today },
    });
  }, [handleOpenOrCreatePeriodicNote]);

  const handleRunButtonBlock = useCallback(
    (blk: PageBlock) => {
      const cfg = parseFlatDcf(blk.config_dcf);
      const action = (cfg.action || "create").trim();
      if (action === "report" && Number(cfg.report_id || 0) > 0) {
        const repId = Number(cfg.report_id);
        const repBlk = blocks.find((b) => b.id === repId && b.kind === "report") ?? null;
        if (repBlk) {
          setRunReportBlock(repBlk);
        } else {
          showToast("Target report not found", "error");
        }
        return;
      }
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
      if (isViewer) {
        showToast("Read-only access — cannot create items", "info");
        return;
      }
      const host = nodesById.get(blk.container_id) ?? selectedNode;
      setCaptureBlock(null);
      setCaptureParentId(host?.id ?? null);
      setCaptureModel((cfg.model || "").trim() || null);
      setCaptureInitialProps(null);
      setCaptureOpen(true);
    },
    [blocks, triggerAutomation, handleOpenOrCreateToday, nodesById, openNodeInCurrentTab, isViewer, selectedNode, showToast],
  );

  const handleOpenWikilink = useCallback(
    (raw: string) => {
      const parsed = parseWikilinkTarget(raw);

      // Same-page anchor: [[#Heading]] or [[#^blockid]]
      if (!parsed.page && parsed.subpath) {
        requestScrollToHeading(parsed.subpath);
        return;
      }

      const targetTitle = parsed.page.trim();
      if (!targetTitle) return;
      const cleanLower = targetTitle.toLowerCase();

      const found =
        nodes.find(
          (n) =>
            !isTrashedNode(n) &&
            !isTemplateNode(n) &&
            !isBackingList(n) &&
            n.title.trim().toLowerCase() === cleanLower,
        ) ??
        nodes.find(
          (n) =>
            !isTrashedNode(n) &&
            !isTemplateNode(n) &&
            !isBackingList(n) &&
            (parseAliases(n.props).some((a) => a.toLowerCase() === cleanLower) ||
              parseNodeAliases(n).some((a) => a.toLowerCase() === cleanLower)),
        );

      if (found) {
        openNodeInCurrentTab(found.id);
        if (parsed.subpath) {
          requestScrollToHeading(parsed.subpath);
        }
        return;
      }

      if (isViewer) {
        showToast(`Page "${targetTitle}" not found`, "info");
        return;
      }
      Alert.alert("Page Not Found", `Create a new page titled "${targetTitle}"?`, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Create",
          onPress: () => {
            void handleCreatePage({
              title: targetTitle,
              parent_id: selectedNode?.parent_id ?? null,
            }).catch((err) => {
              showToast(err instanceof Error ? err.message : "Could not create page", "error");
            });
          },
        },
      ]);
    },
    [
      nodes,
      isViewer,
      showToast,
      handleCreatePage,
      selectedNode?.parent_id,
      openNodeInCurrentTab,
      requestScrollToHeading,
    ],
  );

  // Note Composer: create extracted note without hijacking active tab
  const handleCreateExtractedNote = useCallback(
    async (
      title: string,
      bodyMd: string,
      parentId: number | null,
    ): Promise<TrackrNode | null> => {
      if (!activeServer || activeWsId <= 0 || isViewer) return null;
      const srv = activeServer;
      const wsId = activeWsId;
      const epoch = scopeEpochRef.current;
      const made = await trackrApi.createPage(srv, wsId, {
        title: title.trim() || "Untitled",
        body_md: bodyMd,
        parent_id: parentId,
      });
      void updateCachedNodeBody(srv.id, srv.activeVault, wsId, made.node, srv.username);
      if (epoch !== scopeEpochRef.current) return made.node;
      const createdList = [made.node, ...made.pages];
      setNodeBodiesBatch(
        createdList.map((n) => ({ id: n.id, body: n.body_md, updatedAt: n.updated_at || "" })),
      );
      setNodes((prev) => {
        const ids = new Set(createdList.map((x) => x.id));
        return [...prev.filter((x) => !ids.has(x.id)), ...createdList];
      });
      showToast(`Extracted to "[[${made.node.title}]]"`, "ok");
      return made.node;
    },
    [activeServer, activeWsId, isViewer, showToast],
  );

  // Note Composer: merge source note into target note + rewrite incoming wikilinks + navigate
  const handleMergeIntoTarget = useCallback(
    async (sourceNode: TrackrNode, targetNode: TrackrNode) => {
      if (!activeServer || activeWsId <= 0 || isViewer) return;
      let targetBody = resolveEffectiveNodeBody(targetNode);
      if (targetNode.body_omitted && !hasNodeBody(targetNode.id, targetNode.updated_at)) {
        const hydrated = await hydrateNodeBody(targetNode.id);
        if (hydrated) targetBody = hydrated.body_md || "";
      }
      const sourceBody = resolveEffectiveNodeBody(sourceNode);
      const mergedBody = mergeNotesContent(
        sourceNode.title || "",
        sourceBody,
        targetBody,
      );
      await handleSavePatch(targetNode.id, { body_md: mergedBody });

      let rewrittenCount = 0;
      const srcTitle = (sourceNode.title || "").trim();
      const dstTitle = (targetNode.title || "").trim();
      if (srcTitle && dstTitle && srcTitle.toLowerCase() !== dstTitle.toLowerCase()) {
        for (const other of nodesRef.current) {
          if (
            other.id === sourceNode.id ||
            other.id === targetNode.id ||
            isTrashedNode(other) ||
            isBackingList(other)
          ) {
            continue;
          }
          const otherBody = resolveEffectiveNodeBody(other);
          if (!otherBody || !otherBody.includes("[[")) {
            continue;
          }
          const res = rewriteIncomingWikilinks(otherBody, srcTitle, dstTitle);
          if (res.changed) {
            try {
              await handleSavePatch(other.id, { body_md: res.body });
              rewrittenCount += 1;
            } catch {
              // continue
            }
          }
        }
      }

      openNodeInCurrentTab(targetNode.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(
        rewrittenCount > 0
          ? `Merged into "${dstTitle}" · updated ${rewrittenCount} ${rewrittenCount === 1 ? "note" : "notes"}`
          : `Merged "${srcTitle}" into "${dstTitle}"`,
        "ok",
      );
    },
    [
      activeServer,
      activeWsId,
      isViewer,
      hydrateNodeBody,
      handleSavePatch,
      openNodeInCurrentTab,
      showToast,
    ],
  );

  // Live Synced Blocks (![[Page]] "Edit synced") save callback
  const handleSaveSyncedBody = useCallback(
    async (nodeId: number, nextBody: string) => {
      if (isViewer) return;
      await handleSavePatch(nodeId, { body_md: nextBody });
      showToast("Saved synced block", "ok");
    },
    [isViewer, handleSavePatch, showToast],
  );

  // Canvas Linked Note Sheet save callback
  const handleSaveLinkedNode = useCallback(
    async (nodeId: number, patch: { title?: string; body?: string }) => {
      await handleSavePatch(nodeId, {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.body !== undefined ? { body_md: patch.body } : {}),
      });
    },
    [handleSavePatch],
  );

  // RightInspectorDrawer mention linking & tag callbacks
  const handleLinkMention = useCallback(
    async (sourceNode: TrackrNode, matchedText: string, targetTitle: string) => {
      if (isViewer) return;
      let body = resolveEffectiveNodeBody(sourceNode);
      if (sourceNode.body_omitted && !hasNodeBody(sourceNode.id, sourceNode.updated_at)) {
        const hydrated = await hydrateNodeBody(sourceNode.id);
        if (hydrated) body = hydrated.body_md || "";
      }
      const res = linkFirstUnlinkedOccurrence(body, matchedText, targetTitle);
      if (!res.changed) {
        showToast("No unlinked occurrence found", "info");
        return;
      }
      await handleSavePatch(sourceNode.id, { body_md: res.body });
      showToast(`Linked mention in "${sourceNode.title || "Untitled"}"`, "ok");
    },
    [isViewer, hydrateNodeBody, handleSavePatch, showToast],
  );

  const handleLinkAllMentions = useCallback(
    async (
      mentions: Array<{ sourceNode: TrackrNode; matchedText: string }>,
      targetTitle: string,
    ) => {
      if (isViewer || mentions.length === 0) return;
      const byNodeId = new Map<number, { node: TrackrNode; terms: string[] }>();
      for (const m of mentions) {
        const entry = byNodeId.get(m.sourceNode.id) ?? { node: m.sourceNode, terms: [] };
        entry.terms.push(m.matchedText);
        byNodeId.set(m.sourceNode.id, entry);
      }
      let linkedNotes = 0;
      for (const { node: srcNode, terms } of byNodeId.values()) {
        let body = resolveEffectiveNodeBody(srcNode);
        if (srcNode.body_omitted && !hasNodeBody(srcNode.id, srcNode.updated_at)) {
          const hydrated = await hydrateNodeBody(srcNode.id);
          if (hydrated) body = hydrated.body_md || "";
        }
        let changedAny = false;
        for (const term of terms) {
          // Link all occurrences of this term in the note
          let safety = 0;
          while (safety < 25) {
            safety += 1;
            const res = linkFirstUnlinkedOccurrence(body, term, targetTitle);
            if (!res.changed) break;
            body = res.body;
            changedAny = true;
          }
        }
        if (changedAny) {
          await handleSavePatch(srcNode.id, { body_md: body });
          linkedNotes += 1;
        }
      }
      if (linkedNotes > 0) {
        showToast(
          `Linked mentions in ${linkedNotes} ${linkedNotes === 1 ? "note" : "notes"}`,
          "ok",
        );
      }
    },
    [isViewer, hydrateNodeBody, handleSavePatch, showToast],
  );

  const handleLinkOutgoingMention = useCallback(
    async (targetTitle: string, matchedText: string) => {
      if (isViewer || !selectedNode) return;
      const body = resolveEffectiveNodeBody(selectedNode);
      const res = linkFirstUnlinkedOccurrence(body, matchedText, targetTitle);
      if (!res.changed) {
        showToast("No unlinked occurrence found", "info");
        return;
      }
      await handleSavePatch(selectedNode.id, { body_md: res.body });
      showToast(`Linked [[${targetTitle}]]`, "ok");
    },
    [isViewer, selectedNode, handleSavePatch, showToast],
  );

  const handleChangeBookmarks = useCallback(
    (next: BookmarkItem[]) => {
      setBookmarks(next);
      if (activeServer) {
        const scopeKey = metaScopeKey(activeServer.id, activeServer.activeVault);
        void saveScopedBookmarks(scopeKey, next);
      }
    },
    [activeServer],
  );

  const handleExpandAllFolders = useCallback(() => {
    const parentIds = new Set<number>();
    for (const n of nodesRef.current) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      if (n.parent_id !== null) parentIds.add(n.parent_id);
    }
    const next: Record<number, boolean> = {};
    for (const pid of parentIds) next[pid] = true;
    setExpandedIds(next);
  }, []);

  const handleRevealActivePage = useCallback(() => {
    if (!selectedNode) return;
    const ancestors: number[] = [];
    let walkId = selectedNode.parent_id;
    let guard = 0;
    while (walkId !== null && guard < 32) {
      const anc = nodesById.get(walkId);
      if (!anc) break;
      ancestors.push(anc.id);
      walkId = anc.parent_id;
      guard += 1;
    }
    if (ancestors.length > 0) {
      setExpandedIds((prev) => {
        const next = { ...prev };
        for (const id of ancestors) next[id] = true;
        return next;
      });
    }
  }, [selectedNode, nodesById]);

  const restoreNodeRef = useRef<((node: TrackrNode) => Promise<void>) | null>(null);

  const handleTrashNode = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      const srv = activeServer;
      const wsId = activeWsId;
      const epoch = scopeEpochRef.current;
      const applyLocalTrash = (
        updatedMap?: Map<number, TrackrNode>,
        trashedBlockIds?: Set<number>,
      ) => {
        const trashedIds = new Set<number>([node.id]);
        if (updatedMap) {
          for (const [id, u] of updatedMap.entries()) {
            if (isTrashedNode(u)) trashedIds.add(id);
          }
        }
        setNodes((prev) =>
          prev.map(
            (n) =>
              updatedMap?.get(n.id) ??
              (n.id === node.id ? { ...n, props: { ...n.props, _trashed: true } } : n),
          ),
        );
        setBlocks((prev) =>
          prev.filter(
            (b) =>
              !(trashedBlockIds && trashedBlockIds.has(b.id)) &&
              !trashedIds.has(b.container_id),
          ),
        );
        setCollectionRowsByBlockId((prev) => {
          const next: Record<number, TrackrNode[]> = {};
          for (const [k, list] of Object.entries(prev)) {
            const bid = Number(k);
            if (trashedBlockIds && trashedBlockIds.has(bid)) continue;
            next[bid] = list.filter((r) => !trashedIds.has(r.id));
          }
          return next;
        });
        const fallback = nodesRef.current.find(
          (n) =>
            !trashedIds.has(n.id) &&
            !isTrashedNode(n) &&
            !isTemplateNode(n) &&
            !isBackingList(n),
        );
        setTabs((prev) =>
          prev.map((t) => pruneTabHistory(t, (id) => !trashedIds.has(id), fallback?.id ?? null)),
        );
      };

      // Local-only vault trash
      if (isLocalServer(srv)) {
        const step = await trashLocalNode(wsId, node.id);
        if (epoch !== scopeEpochRef.current) return;
        const updatedMap = new Map(step.nodes.map((n) => [n.id, n]));
        const trashedBlockIds = new Set<number>(step.blocks ?? []);
        applyLocalTrash(updatedMap, trashedBlockIds);
        showToast(`Moved "${node.title || "Untitled"}" to Trash`, "ok", {
          label: "Undo",
          onPress: () => void restoreNodeRef.current?.(node),
        });
        return;
      }

      // Unsynced offline-created temp node: cancel its queued create + updates locally
      if (isTempNodeId(node.id)) {
        try {
          await enqueueMutation({
            type: "trashNode",
            serverId: srv.id,
            vault: srv.activeVault,
            wsId,
            nodeId: node.id,
            payload: { nodeId: node.id },
          });
        } catch (qErr) {
          if (epoch === scopeEpochRef.current) {
            showToast(
              qErr instanceof Error ? qErr.message : "Could not update offline queue",
              "error",
            );
          }
          return;
        }
        deleteNodeBody(node.id);
        deleteCachedNodeBody(srv.id, srv.activeVault, wsId, node.id, srv.username);
        if (epoch === scopeEpochRef.current) {
          setNodes((prev) => {
            const next = prev.filter((n) => n.id !== node.id);
            if (lastBootstrapRef.current) {
              void appendCachedDelta(
                srv.id,
                srv.activeVault,
                wsId,
                { deleteNodeIds: [node.id], updatedAt: new Date().toISOString() },
                srv.username,
              );
            }
            return next;
          });
          const fallback = nodesRef.current.find(
            (n) =>
              n.id !== node.id &&
              !isTrashedNode(n) &&
              !isTemplateNode(n) &&
              !isBackingList(n),
          );
          setTabs((prev) =>
            prev.map((t) => pruneTabHistory(t, (id) => id !== node.id, fallback?.id ?? null)),
          );
          void refreshPendingCountRef.current?.();
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast(`Removed unsynced "${node.title || "Untitled"}"`, "info");
        }
        return;
      }

      try {
        const step = await trackrApi.trashNode(srv, wsId, node.id);
        if (epoch !== scopeEpochRef.current) return;
        const updatedMap = new Map(step.nodes.map((n) => [n.id, n]));
        const trashedBlockIds = new Set(step.blocks ?? []);
        applyLocalTrash(updatedMap, trashedBlockIds);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast(`Moved "${node.title || "Untitled"}" to Trash`, "info", {
          label: "Undo",
          onPress: () => void restoreNodeRef.current?.(node),
        });
      } catch (err) {
        if (isNetworkOrTransientError(err)) {
          try {
            await enqueueMutation({
              type: "trashNode",
              serverId: srv.id,
              vault: srv.activeVault,
              wsId,
              nodeId: node.id,
              payload: { nodeId: node.id },
            });
          } catch (qErr) {
            if (epoch === scopeEpochRef.current) {
              showToast(
                qErr instanceof Error ? qErr.message : "Could not save offline trash to storage",
                "error",
              );
            }
            return;
          }
          if (epoch === scopeEpochRef.current) {
            applyLocalTrash();
            setConflictQueue((prev) => prev.filter((item) => item.conflict.nodeId !== node.id));
            setDismissedConflicts((prev) => prev.filter((item) => item.conflict.nodeId !== node.id));
            void refreshPendingCountRef.current?.();
            setConnected(false);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showToast(`Queued "${node.title || "Untitled"}" for Trash (offline)`, "info");
          }
          return;
        }
        if (epoch === scopeEpochRef.current) {
          Alert.alert("Trash failed", err instanceof Error ? err.message : "Could not trash page");
        }
      }
    },
    [activeServer, activeWsId, showToast],
  );

  const handleRestoreNode = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      const srv = activeServer;
      const wsId = activeWsId;
      const epoch = scopeEpochRef.current;
      try {
        const res = isLocalServer(srv)
          ? await restoreLocalNode(wsId, node.id)
          : await trackrApi.restoreNode(srv, wsId, node.id);
        if (epoch !== scopeEpochRef.current) return;
        const updatedMap = new Map(res.nodes.map((n) => [n.id, n]));
        setNodes((prev) => {
          const seen = new Set<number>();
          const merged = prev.map((n) => {
            seen.add(n.id);
            return updatedMap.get(n.id) ?? n;
          });
          for (const u of res.nodes) {
            if (!seen.has(u.id)) merged.push(u);
          }
          return merged;
        });
        if (Array.isArray(res.blocks) && res.blocks.length > 0) {
          setBlocks((prev) => {
            const byId = new Map(prev.map((b) => [b.id, b]));
            for (const blk of res.blocks) byId.set(blk.id, blk);
            return Array.from(byId.values());
          });
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast(`Restored "${node.title || "Untitled"}"`, "ok");
      } catch (err) {
        if (epoch === scopeEpochRef.current) {
          Alert.alert("Restore failed", err instanceof Error ? err.message : "Error");
        }
      }
    },
    [activeServer, activeWsId, showToast],
  );
  restoreNodeRef.current = handleRestoreNode;

  const handlePurgeNode = useCallback(
    async (node: TrackrNode) => {
      if (!activeServer || activeWsId <= 0) return;
      try {
        if (isLocalServer(activeServer)) {
          await purgeLocalNode(activeWsId, node.id);
        } else {
          await trackrApi.purgeNode(activeServer, activeWsId, node.id);
        }
        deleteNodeBody(node.id);
        deleteCachedNodeBody(
          activeServer.id,
          activeServer.activeVault,
          activeWsId,
          node.id,
          activeServer.username,
        );
        setNodes((prev) => prev.filter((n) => n.id !== node.id));
        showToast(`Deleted "${node.title || "Untitled"}" permanently`, "info");
      } catch (err) {
        Alert.alert("Delete failed", err instanceof Error ? err.message : "Error");
      }
    },
    [activeServer, activeWsId, showToast],
  );

  const handleEmptyTrash = useCallback(async (): Promise<boolean> => {
    if (!activeServer || activeWsId <= 0) return false;
    const srv = activeServer;
    const wsId = activeWsId;
    const epoch = scopeEpochRef.current;
    try {
      if (isLocalServer(srv)) {
        await emptyLocalTrash(wsId);
      } else {
        await trackrApi.emptyTrash(srv, wsId);
      }
      if (epoch !== scopeEpochRef.current) return true;
      setNodes((prev) => {
        for (const n of prev) {
          if (isTrashedNode(n)) {
            deleteNodeBody(n.id);
            deleteCachedNodeBody(
              srv.id,
              srv.activeVault,
              wsId,
              n.id,
              srv.username,
            );
          }
        }
        return prev.filter((n) => !isTrashedNode(n));
      });
      return true;
    } catch (err) {
      if (epoch === scopeEpochRef.current) {
        Alert.alert("Empty trash failed", err instanceof Error ? err.message : "Error");
      }
      return false;
    }
  }, [activeServer, activeWsId]);

  const handleToggleFavorite = useCallback(
    (nodeId: number) => {
      if (!activeServer) return;
      const favKey = metaScopeKey(activeServer.id, activeServer.activeVault);
      const removing = favoriteIds.includes(nodeId);
      const next = removing ? favoriteIds.filter((id) => id !== nodeId) : [nodeId, ...favoriteIds];
      setFavoriteIds(next);
      void saveFavoriteIds(favKey, next);
      showToast(removing ? "Removed from Favorites" : "Pinned to Favorites", "info");
    },
    [activeServer, favoriteIds, showToast],
  );

  // Server & Vault management handlers
  const handleServerSaved = (srv: SavedServer) => {
    activePageFlushRef.current?.();
    const sameAccount = (s: SavedServer) =>
      s.activeUrl === srv.activeUrl && (s.username ?? "") === (srv.username ?? "");
    // Preserve offline queue, snapshots, and metadata when re-authenticating the same account
    const replaced = servers.filter((s) => sameAccount(s) && s.id !== srv.id);
    for (const old of replaced) {
      void migrateServerOfflineData(old.id, srv.id);
    }
    const filtered = servers.filter((s) => !sameAccount(s) && s.id !== srv.id);
    persistServers([srv, ...filtered], srv.id);
    setAuthExpired(false);
    setConnectSheetOpen(false);
    setConnectReauthServer(null);
  };

  const handleSelectServer = (srv: SavedServer) => {
    activePageFlushRef.current?.();
    clearLocalSnapMetaCache();
    persistServers(servers, srv.id);
  };

  const handleRemoveServer = (serverId: string) => {
    activePageFlushRef.current?.();
    clearLocalSnapMetaCache(serverId);
    const removedSrv = servers.find((s) => s.id === serverId);
    if (removedSrv && removedSrv.token) {
      void trackrApi.logout(removedSrv).catch(() => {});
    }
    // MOB-SEC-04: Purge offline snapshots, bodies, page history, sync queue & metadata for removed server
    void clearServerOfflineData(serverId);
    void clearServerMetaRecords(serverId);
    if (activeServerId === serverId) {
      scopeEpochRef.current += 1;
      clearNodeBodies();
      lastBootstrapRef.current = null;
      collectionRowsLruRef.current = [];
      fetchingBodyIdsRef.current.clear();
      hydratingPromisesRef.current.clear();
      pendingBodyBatchIdsRef.current.clear();
      if (pendingBodyBatchTimerRef.current) {
        clearTimeout(pendingBodyBatchTimerRef.current);
        pendingBodyBatchTimerRef.current = null;
      }
      setLoadingBodyId(null);
      setConflictQueue([]);
      setDismissedConflicts([]);
      setAuthExpired(false);
      setNodes([]);
      setBlocks([]);
      setModels([]);
      setFormsByModelId({});
      setCollectionRowsByBlockId({});
      setFavoriteIds([]);
      setRecentIds([]);
      setBookmarks([]);
      setWorkspaces([]);
      setActiveWsId(0);
      setInitialEventSeq(0);
      setBootMetaSig(undefined);
      setAttachmentNodeIds(null);
    } else {
      setConflictQueue((prev) => prev.filter((item) => item.mutation.serverId !== serverId));
      setDismissedConflicts((prev) => prev.filter((item) => item.mutation.serverId !== serverId));
    }
    const next = servers.filter((s) => s.id !== serverId);
    const nextActive = activeServerId === serverId ? next[0]?.id ?? null : activeServerId;
    persistServers(next, nextActive);
  };

  const handleServerUrlUpdated = useCallback((serverId: string, url: string) => {
    setServers((prev) => {
      const next = prev.map((s) => (s.id === serverId ? { ...s, activeUrl: url } : s));
      void saveSavedServers(next, activeServerId);
      return next;
    });
  }, [activeServerId]);

  const handleUpdateServerUrls = useCallback(async (serverId: string, urls: string[]) => {
    const next = await updateServerUrls(serverId, urls);
    setServers(next);
  }, []);

  const handleStartLocalVault = useCallback(async () => {
    const localSrv = await ensureLocalServer();
    const { servers: updated } = await loadSavedServers();
    persistServers(updated, localSrv.id);
    setConnectSheetOpen(false);
    setConnectReauthServer(null);
    showToast("Local vault ready on this device", "ok");
  }, [persistServers, showToast]);

  const handleDownloadVaultOffline = useCallback(async (): Promise<{ downloaded: number }> => {
    if (!activeServer || activeWsId <= 0 || isLocalServer(activeServer)) {
      return { downloaded: nodesRef.current.length };
    }
    const boot = await trackrApi.bootstrap(activeServer, activeWsId, "1");
    const nextBodies: Record<string, string> = {};
    const batch: Array<{ id: number; body: string; updatedAt: string }> = [];
    let count = 0;
    for (const n of boot.nodes) {
      if (!n.body_omitted) {
        nextBodies[String(n.id)] = n.body_md;
        batch.push({ id: n.id, body: n.body_md, updatedAt: n.updated_at || "" });
        count += 1;
      }
    }
    setNodeBodiesBatch(batch);
    const strippedBoot = stripBootstrapBodies(boot);
    lastBootstrapRef.current = strippedBoot;
    await saveCachedSnapshot(
      activeServer.id,
      activeServer.activeVault,
      strippedBoot,
      nextBodies,
      boot.workspace_id,
      activeServer.username,
    );
    setNodes(strippedBoot.nodes);
    setBlocks(boot.blocks ?? []);
    return { downloaded: count };
  }, [activeServer, activeWsId]);

  const handleCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      const previousTabs = tabsRef.current;
      const keep = previousTabs.find((t) => t.id === keepTabId) ?? previousTabs[0];
      const closedCount = Math.max(0, previousTabs.length - (keep ? 1 : 0));
      setTabs(keep ? [keep] : [createInitialTab(null)]);
      setActiveTabId(keep?.id ?? keepTabId);
      if (closedCount > 0) {
        showToast(`Closed ${closedCount} other ${closedCount === 1 ? "tab" : "tabs"}`, "info", {
          label: "Undo",
          onPress: () => {
            setTabs(previousTabs);
            setActiveTabId(keepTabId);
          },
        });
      }
    },
    [showToast],
  );

  const handleToggleOpenTaskCheckbox = useCallback(
    (node: TrackrNode, lineIdx: number) => {
      const latest = nodesRef.current.find((n) => n.id === node.id) ?? node;
      const body = resolveEffectiveNodeBody(latest);
      const lines = body.replace(/\r\n/g, "\n").split("\n");
      if (lineIdx < 0 || lineIdx >= lines.length) return;
      if (/^\s*[-*+]\s+\[\s\]\s+/.test(lines[lineIdx])) {
        lines[lineIdx] = lines[lineIdx].replace(/^(\s*[-*+]\s+)\[\s\](\s+)/, "$1[x]$2");
        void handleSavePatch(latest.id, { body_md: lines.join("\n") });
        showToast("Task completed", "ok");
      } else if (/^\s*[-*+]\s+\[[xX]\]\s+/.test(lines[lineIdx])) {
        lines[lineIdx] = lines[lineIdx].replace(/^(\s*[-*+]\s+)\[[xX]\](\s+)/, "$1[ ]$2");
        void handleSavePatch(latest.id, { body_md: lines.join("\n") });
        showToast("Task reopened", "info");
      }
    },
    [handleSavePatch, showToast],
  );

  const handleCompleteOpenTaskNode = useCallback(
    (node: TrackrNode) => {
      const latest = nodesRef.current.find((n) => n.id === node.id) ?? node;
      const propsPatch: Record<string, PropValue> = {};
      if ("Done" in (latest.props ?? {})) propsPatch.Done = true;
      else if ("done" in (latest.props ?? {})) propsPatch.done = true;
      else if ("Status" in (latest.props ?? {})) propsPatch.Status = "Done";
      else if ("status" in (latest.props ?? {})) propsPatch.status = "Done";
      else propsPatch.Done = true;
      void handleSavePatch(latest.id, { props: propsPatch });
      showToast(`Completed "${latest.title || "task"}"`, "ok");
    },
    [handleSavePatch, showToast],
  );

  const handleReopenOpenTaskNode = useCallback(
    (node: TrackrNode, restoreProps?: Record<string, PropValue>) => {
      const latest = nodesRef.current.find((n) => n.id === node.id) ?? node;
      let propsPatch: Record<string, PropValue>;
      if (restoreProps && Object.keys(restoreProps).length > 0) {
        propsPatch = restoreProps;
      } else if ("Done" in (latest.props ?? {})) {
        propsPatch = { Done: false };
      } else if ("done" in (latest.props ?? {})) {
        propsPatch = { done: false };
      } else if ("Status" in (latest.props ?? {})) {
        propsPatch = { Status: "Todo" };
      } else if ("status" in (latest.props ?? {})) {
        propsPatch = { status: "Todo" };
      } else {
        propsPatch = { Done: false };
      }
      void handleSavePatch(latest.id, { props: propsPatch });
      showToast(`Reopened "${latest.title || "task"}"`, "info");
    },
    [handleSavePatch, showToast],
  );

  const resolveQuickTaskTarget = useCallback((): TrackrNode | null => {
    if (
      selectedNode &&
      !isTrashedNode(selectedNode) &&
      !isTemplateNode(selectedNode) &&
      !isBackingList(selectedNode)
    ) {
      return selectedNode;
    }
    const today = todayIso();
    const daily = nodesRef.current.find(
      (n) =>
        !isTrashedNode(n) &&
        !isTemplateNode(n) &&
        !isBackingList(n) &&
        (n.title || "").trim() === today,
    );
    if (daily) return daily;
    const inbox = nodesRef.current.find(
      (n) =>
        !isTrashedNode(n) &&
        !isTemplateNode(n) &&
        !isBackingList(n) &&
        (n.title || "").trim().toLowerCase() === "inbox",
    );
    return inbox ?? null;
  }, [selectedNode]);

  const handleQuickAddOpenTask = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || isViewer) return;
      const target = resolveQuickTaskTarget();
      if (target) {
        const curBody = resolveEffectiveNodeBody(target);
        const trimmed = curBody.replace(/\s+$/, "");
        const nextBody = trimmed ? `${trimmed}\n- [ ] ${clean}\n` : `- [ ] ${clean}\n`;
        await handleSavePatch(target.id, { body_md: nextBody });
        showToast(`Added task to "${target.title || "Untitled"}"`, "ok");
        return;
      }
      const today = todayIso();
      const title = dailyNotesEnabled ? today : "Inbox";
      const created = await handleCreatePage({
        title,
        body_md: dailyNotesEnabled ? `## ${today}\n\n- [ ] ${clean}\n` : `- [ ] ${clean}\n`,
        ...(dailyNotesEnabled ? { props: { date: today } } : {}),
      });
      if (created) {
        showToast(`Added task to "${created.title || title}"`, "ok");
      }
    },
    [isViewer, resolveQuickTaskTarget, handleSavePatch, handleCreatePage, dailyNotesEnabled, showToast],
  );

  // Persist open tabs & active tab per server/vault/workspace across app restarts
  useEffect(() => {
    if (booting || !activeServer || activeWsId <= 0) return;
    const scope = `${activeServer.id}::${activeServer.activeVault}::${activeWsId}`;
    if (tabsHydratedScopeRef.current !== scope) return;
    const timer = setTimeout(() => {
      savePersistedTabs(activeServer.id, activeServer.activeVault, activeWsId, {
        tabs,
        activeTabId,
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [booting, activeServer?.id, activeServer?.activeVault, activeWsId, tabs, activeTabId]);

  // Deep link handler: trackr://daily, trackr://capture, trackr://tasks, trackr://search, trackr://page/<id>, trackr://connect
  const handleDeepLinkUrl = useCallback(
    (rawUrl: string | null | undefined) => {
      if (!rawUrl || !rawUrl.toLowerCase().startsWith("trackr://")) return;
      try {
        const parsed = new URL(rawUrl);
        const host = (parsed.hostname || "").toLowerCase();
        const pathParts = parsed.pathname.split("/").filter(Boolean);
        if (host === "connect") {
          setConnectSheetOpen(true);
          return;
        }
        if (!activeServerRef.current) return;
        if (host === "daily") {
          void handleOpenOrCreateToday();
        } else if (host === "tasks") {
          setOpenTasksOpen(true);
        } else if (host === "search") {
          const q = parsed.searchParams.get("q") || "";
          setSearchInitialQuery(q);
          setSearchOpen(true);
        } else if (host === "capture") {
          setCaptureBlock(null);
          setCaptureParentId(null);
          setCaptureModel(null);
          setCaptureInitialProps(null);
          setCaptureInitialTitle(parsed.searchParams.get("title"));
          setCaptureInitialBody(parsed.searchParams.get("body"));
          setCaptureOpen(true);
        } else if (host === "page" && pathParts[0]) {
          const id = Number(pathParts[0]);
          if (Number.isFinite(id) && id > 0) {
            openNodeInCurrentTab(id);
          }
        }
      } catch {
        // ignore malformed deep link
      }
    },
    [handleOpenOrCreateToday, openNodeInCurrentTab],
  );

  useEffect(() => {
    if (booting) return;
    void Linking.getInitialURL().then((url) => {
      if (url) handleDeepLinkUrl(url);
    });
    const sub = Linking.addEventListener("url", (ev) => {
      handleDeepLinkUrl(ev.url);
    });
    return () => sub.remove();
  }, [booting, handleDeepLinkUrl]);

  const handleToggleCleartextFallback = (serverId: string, allow: boolean) => {
    const next = servers.map((s) =>
      s.id === serverId ? { ...s, allowCleartextFallback: allow } : s,
    );
    persistServers(next, activeServerId);
  };

  const handleSwitchVault = (vault: ServerVault) => {
    if (!activeServer) return;
    activePageFlushRef.current?.();
    clearLocalSnapMetaCache();
    const next = servers.map((s) =>
      s.id === activeServer.id
        ? { ...s, activeVault: vault.name, activeVaultTitle: vault.title || vault.name }
        : s,
    );
    persistServers(next, activeServer.id);
  };

  const handleSwitchWorkspace = useCallback(
    (wsId: number) => {
      const srv = activeServerRef.current;
      if (!srv || wsId <= 0) return;
      activePageFlushRef.current?.();
      const freshTab = createInitialTab(null);
      setTabs([freshTab]);
      setActiveTabId(freshTab.id);
      void loadVault(srv, wsId, { resetScope: true });
    },
    [loadVault],
  );

  const trashedNodes = useMemo(
    () => nodes.filter((n) => isTrashedNode(n)),
    [nodes],
  );

  const recentOrUpdatedNodes = useMemo(() => {
    const active = nodes.filter(
      (n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n),
    );
    const recList = recentIds
      .map((id) => nodesById.get(id))
      .filter(
        (x): x is TrackrNode =>
          x !== undefined && !isTrashedNode(x) && !isTemplateNode(x) && !isBackingList(x),
      );
    if (recList.length > 0) return recList.slice(0, 8);
    return [...active]
      .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
      .slice(0, 8);
  }, [nodes, recentIds, nodesById]);

  const liveSync = useLiveDeltaSync({
    server: activeServer,
    wsId: activeWsId > 0 ? activeWsId : null,
    initialSeq: initialEventSeq,
    metaSig: bootMetaSig,
    enabled: Boolean(activeServer && activeWsId > 0 && !booting),
    isEditing: isEditingPage,
    onDeltaNodes: (rawChangedNodes, rawDeletedIds, extra) => {
      const srvNow = activeServerRef.current;
      const wsNow = activeWsIdRef.current;
      const updatedBlocks = extra?.updatedBlocks ?? [];
      const deletedBlockIds = extra?.deletedBlockIds ?? [];
      const deltaSeq = extra?.seq;
      const deltaMetaSig = extra?.metaSig;
      // Protect unsynced pending/conflicted local edits and local trashes from being
      // overwritten in memory or body_*.txt on disk by incoming remote deltas.
      const { safeChangedNodes: changedNodes, safeDeletedIds: deletedIds } =
        srvNow && wsNow > 0
          ? filterDeltaForProtectedNodes(
              rawChangedNodes,
              rawDeletedIds,
              getCachedMutationQueueSync(),
              { serverId: srvNow.id, vault: srvNow.activeVault, wsId: wsNow },
            )
          : { safeChangedNodes: rawChangedNodes, safeDeletedIds: rawDeletedIds };

      const hasNodeChanges = changedNodes.length > 0 || deletedIds.length > 0;
      const hasBlockChanges = updatedBlocks.length > 0 || deletedBlockIds.length > 0;
      const hasSeqUpdate = typeof deltaSeq === "number" && Number.isFinite(deltaSeq) && deltaSeq >= 0;
      if (!hasNodeChanges && !hasBlockChanges && !hasSeqUpdate) return;

      const delSet = new Set(deletedIds);
      const changedMap = new Map(changedNodes.map((n) => [n.id, stripNodeBodyForState(n)]));
      // MOB-BUG-09: Reconcile nodeBodyStore, nodes, blocks, collectionRowsByBlockId, and WAL persistence
      for (const id of deletedIds) {
        deleteNodeBody(id);
        if (srvNow && wsNow > 0) {
          deleteCachedNodeBody(
            srvNow.id,
            srvNow.activeVault,
            wsNow,
            id,
            srvNow.username,
          );
        }
      }
      const deltaBodyBatch: Array<{ id: number; body: string; updatedAt: string }> = [];
      for (const upd of changedNodes) {
        if (!upd.body_omitted) {
          deltaBodyBatch.push({ id: upd.id, body: upd.body_md, updatedAt: upd.updated_at || "" });
          if (srvNow && wsNow > 0) {
            void updateCachedNodeBody(
              srvNow.id,
              srvNow.activeVault,
              wsNow,
              upd,
              srvNow.username,
            );
          }
        }
      }
      if (deltaBodyBatch.length > 0) {
        setNodeBodiesBatch(deltaBodyBatch);
      }
      if (hasNodeChanges) {
        setNodes((prev) => {
          const seen = new Set<number>();
          const next: TrackrNode[] = [];
          for (const old of prev) {
            if (delSet.has(old.id)) continue;
            const upd = changedMap.get(old.id);
            if (upd) {
              seen.add(old.id);
              next.push(upd);
            } else {
              next.push(old);
            }
          }
          for (const upd of changedMap.values()) {
            if (!seen.has(upd.id) && !delSet.has(upd.id)) next.push(upd);
          }
          return next;
        });
      }
      if (hasBlockChanges) {
        setBlocks((prev) => reconcileDeltaBlocks(prev, updatedBlocks, deletedBlockIds));
        if (deletedBlockIds.length > 0) {
          const delBlkSet = new Set(deletedBlockIds);
          collectionRowsLruRef.current = collectionRowsLruRef.current.filter(
            (id) => !delBlkSet.has(id),
          );
          setCollectionRowsByBlockId((prev) => {
            let mutated = false;
            const next = { ...prev };
            for (const bid of deletedBlockIds) {
              if (bid in next) {
                delete next[bid];
                mutated = true;
              }
            }
            return mutated ? next : prev;
          });
        }
      }
      if (lastBootstrapRef.current) {
        if (hasSeqUpdate || deltaMetaSig) {
          lastBootstrapRef.current = {
            ...lastBootstrapRef.current,
            ...(hasSeqUpdate ? { event_seq: deltaSeq } : {}),
            ...(deltaMetaSig ? { meta_sig: deltaMetaSig } : {}),
          };
        }
        if (srvNow && wsNow > 0) {
          void appendCachedDelta(
            srvNow.id,
            srvNow.activeVault,
            wsNow,
            {
              upsertNodes: changedNodes,
              deleteNodeIds: deletedIds,
              upsertBlocks: updatedBlocks,
              deleteBlockIds: deletedBlockIds,
              ...(hasSeqUpdate ? { eventSeq: deltaSeq } : {}),
              ...(deltaMetaSig ? { metaSig: deltaMetaSig } : {}),
              updatedAt: new Date().toISOString(),
            },
            srvNow.username,
          );
        }
      }
      const removedOrTrashedIds = new Set<number>(deletedIds);
      for (const upd of changedNodes) {
        if (isTrashedNode(upd)) removedOrTrashedIds.add(upd.id);
      }
      if (removedOrTrashedIds.size > 0) {
        const fallback = nodesRef.current.find(
          (n) =>
            !removedOrTrashedIds.has(n.id) &&
            !isTrashedNode(n) &&
            !isTemplateNode(n) &&
            !isBackingList(n),
        );
        setTabs((prev) =>
          prev.map((t) =>
            pruneTabHistory(t, (id) => !removedOrTrashedIds.has(id), fallback?.id ?? null),
          ),
        );
      }
      const curLoadedRows = collectionRowsByBlockIdRef.current;
      const loadedBlockIds = Object.keys(curLoadedRows)
        .map(Number)
        .filter((bid) => Number.isFinite(bid) && bid > 0);
      const visibleNodeId = selectedNodeIdRef.current;
      const effectiveBlocks = hasBlockChanges
        ? reconcileDeltaBlocks(blocksRef.current, updatedBlocks, deletedBlockIds)
        : blocksRef.current;
      const visibleBlockIds = new Set(
        effectiveBlocks
          .filter((b) => b.container_id === visibleNodeId && isCollectionBlock(b))
          .map((b) => b.id),
      );
      const updatedBlockIds = new Set(updatedBlocks.map((b) => b.id));
      const blocksNeedingRowRefresh = loadedBlockIds.filter((bid) => {
        if (updatedBlockIds.has(bid)) return true;
        const list = curLoadedRows[bid] ?? [];
        const existingIds = new Set(list.map((r) => r.id));
        return changedNodes.some(
          (n) => !delSet.has(n.id) && (!existingIds.has(n.id) || isTrashedNode(n)),
        );
      });
      const offscreenEvictIds = new Set(
        blocksNeedingRowRefresh.filter((bid) => !visibleBlockIds.has(bid)),
      );
      if (offscreenEvictIds.size > 0) {
        collectionRowsLruRef.current = collectionRowsLruRef.current.filter(
          (id) => !offscreenEvictIds.has(id),
        );
      }
      if (hasNodeChanges || offscreenEvictIds.size > 0) {
        setCollectionRowsByBlockId((prev) => {
          const next: Record<number, TrackrNode[]> = {};
          let mutated = false;
          for (const [k, list] of Object.entries(prev)) {
            const bid = Number(k);
            if (offscreenEvictIds.has(bid)) {
              mutated = true;
              continue;
            }
            let changed = false;
            const updatedList: TrackrNode[] = [];
            for (const r of list) {
              if (delSet.has(r.id)) {
                changed = true;
                continue;
              }
              const upd = changedMap.get(r.id);
              if (upd) {
                changed = true;
                updatedList.push(upd);
              } else {
                updatedList.push(r);
              }
            }
            next[bid] = changed ? updatedList : list;
            if (changed) mutated = true;
          }
          return mutated ? next : prev;
        });
      }
      // Only refetch collectionRows for blocks on the currently visible page; off-screen
      // stale blocks were evicted above and will reload lazily if revisited.
      for (const bid of blocksNeedingRowRefresh) {
        if (visibleBlockIds.has(bid)) {
          handleLoadCollectionRows(bid);
        }
      }
    },
    onFullRefresh: async () => {
      const srv = activeServerRef.current;
      const ws = activeWsIdRef.current;
      if (srv && ws > 0) {
        await loadVault(srv, ws, { silent: true });
      }
    },
    onTempNodeIdMapped: (tempId, realNode) => {
      const realHydrated: TrackrNode = { ...realNode, body_omitted: false };
      const realStripped = stripNodeBodyForState(realNode);
      deleteNodeBody(tempId);
      setNodeBody(realNode.id, realNode.body_md, realNode.updated_at || "");
      const srv = activeServerRef.current;
      const ws = activeWsIdRef.current;
      if (srv && ws > 0) {
        deleteCachedNodeBody(srv.id, srv.activeVault, ws, tempId, srv.username);
        void updateCachedNodeBody(srv.id, srv.activeVault, ws, realHydrated, srv.username);
      }
      const remappedBlocks: PageBlock[] = [];
      setBlocks((prev) => {
        let changed = false;
        const next = prev.map((b) => {
          if (b.container_id === tempId) {
            changed = true;
            const moved = { ...b, container_id: realNode.id };
            remappedBlocks.push(moved);
            return moved;
          }
          return b;
        });
        return changed ? next : prev;
      });
      setCollectionRowsByBlockId((prev) => {
        let mutated = false;
        const next: Record<number, TrackrNode[]> = {};
        for (const [k, list] of Object.entries(prev)) {
          const bid = Number(k);
          const targetKey = bid === tempId ? realNode.id : bid;
          if (targetKey !== bid) mutated = true;
          let listChanged = false;
          const mappedList = list.map((r) => {
            if (r.id === tempId) {
              listChanged = true;
              return realStripped;
            }
            if (r.parent_id === tempId) {
              listChanged = true;
              return { ...r, parent_id: realNode.id };
            }
            return r;
          });
          if (listChanged) mutated = true;
          next[targetKey] = listChanged ? mappedList : list;
        }
        return mutated ? next : prev;
      });
      setNodes((prev) => {
        const reparented: TrackrNode[] = [];
        const replaced = prev
          .filter((n) => n.id !== realNode.id)
          .map((n) => {
            if (n.id === tempId) return realStripped;
            if (n.parent_id === tempId) {
              const moved = { ...n, parent_id: realNode.id };
              reparented.push(moved);
              return moved;
            }
            return n;
          });
        const hasReal = replaced.some((n) => n.id === realNode.id);
        const next = hasReal ? replaced : [...replaced, realStripped];
        if (srv && ws > 0 && lastBootstrapRef.current) {
          void appendCachedDelta(
            srv.id,
            srv.activeVault,
            ws,
            {
              deleteNodeIds: [tempId],
              upsertNodes: [realHydrated, ...reparented],
              ...(remappedBlocks.length > 0 ? { upsertBlocks: remappedBlocks } : {}),
              updatedAt: realHydrated.updated_at || new Date().toISOString(),
            },
            srv.username,
          );
        }
        return next;
      });
      setTabs((prev) => prev.map((t) => remapTabHistoryId(t, tempId, realNode.id)));
      setFavoriteIds((prev) =>
        prev.includes(tempId) ? Array.from(new Set(prev.map((id) => (id === tempId ? realNode.id : id)))) : prev,
      );
      setRecentIds((prev) =>
        prev.includes(tempId) ? Array.from(new Set(prev.map((id) => (id === tempId ? realNode.id : id)))) : prev,
      );
      setExpandedIds((prev) => {
        if (!prev[tempId]) return prev;
        const next = { ...prev, [realNode.id]: true };
        delete next[tempId];
        return next;
      });
      setPageSettingsNodeId((cur) => (cur === tempId ? realNode.id : cur));
      setAutoEditNodeId((cur) => (cur === tempId ? realNode.id : cur));
      setCaptureParentId((cur) => (cur === tempId ? realNode.id : cur));
    },
    onNodeSynced: (synced) => {
      setNodeBody(synced.id, synced.body_md, synced.updated_at || "");
      const strippedSynced = stripNodeBodyForState(synced);
      setNodes((prev) => {
        const exists = prev.some((n) => n.id === synced.id);
        const next = exists
          ? prev.map((n) => (n.id === synced.id ? strippedSynced : n))
          : [...prev, strippedSynced];
        const srv = activeServerRef.current;
        const ws = activeWsIdRef.current;
        if (srv && ws > 0 && lastBootstrapRef.current) {
          void appendCachedDelta(
            srv.id,
            srv.activeVault,
            ws,
            {
              upsertNodes: [synced],
              updatedAt: synced.updated_at || new Date().toISOString(),
            },
            srv.username,
          );
        }
        return next;
      });
      if (activeServerRef.current && activeWsIdRef.current > 0) {
        void updateCachedNodeBody(
          activeServerRef.current.id,
          activeServerRef.current.activeVault,
          activeWsIdRef.current,
          synced,
          activeServerRef.current.username,
        );
      }
    },
    onBlockSynced: (saved) => {
      setBlocks((prev) => {
        const exists = prev.some((b) => b.id === saved.id);
        const nextBlocks = exists
          ? prev.map((b) => (b.id === saved.id ? saved : b))
          : [...prev, saved];
        const srv = activeServerRef.current;
        const ws = activeWsIdRef.current;
        if (srv && ws > 0 && lastBootstrapRef.current) {
          void appendCachedDelta(
            srv.id,
            srv.activeVault,
            ws,
            { upsertBlocks: [saved], updatedAt: new Date().toISOString() },
            srv.username,
          );
        }
        return nextBlocks;
      });
    },
    onConflict: (conflict, mutation) => {
      setConflictQueue((prev) => {
        if (prev.some((item) => item.mutation.id === mutation.id)) return prev;
        return [...prev, { conflict, mutation }];
      });
    },
    onMutationDropped: (mut, err) => {
      const label =
        mut.type === "createPage"
          ? "Offline page creation"
          : mut.type === "trashNode"
            ? "Offline page deletion"
            : mut.type === "upsertBlock"
              ? "Offline block edit"
              : "Offline page edit";
      const msg = `${label} was rejected by the server (${err.status}): ${err.message}`;
      showToast(msg, "error");
    },
    onOnlineChange: (online) => {
      setConnected(online);
      if (online) setAuthExpired(false);
    },
    onActiveUrlChanged: (nextUrl) => {
      const curSrv = activeServerRef.current;
      if (!curSrv || curSrv.activeUrl === nextUrl) return;
      handleServerUrlUpdated(curSrv.id, nextUrl);
      showToast("Reconnected via fallback server URL", "info");
    },
    onAuthExpired: () => {
      setConnected(false);
      setAuthExpired(true);
      showToast("Session expired — tap Sign in again", "error");
    },
    onNotifyEvent: () => {
      refreshUnreadNotifications();
    },
  });
  refreshPendingCountRef.current = liveSync.refreshPendingCount;

  useEffect(() => {
    if (connected && activeServer && activeWsId > 0 && !isLocalServer(activeServer)) {
      refreshUnreadNotifications();
    } else {
      setUnreadNotifications(0);
    }
  }, [connected, activeServer, activeWsId, refreshUnreadNotifications]);

  // MOB-BUG-06: Derive pending count directly from liveSync.pendingCount
  const pendingOfflineCount = liveSync.pendingCount;

  // MOB-PERF-06: Stabilized PageScreen callbacks for React.memo
  const handleRefreshActive = useCallback(() => {
    if (activeServerRef.current) {
      void loadVault(activeServerRef.current, activeWsIdRef.current || undefined);
    }
  }, [loadVault]);

  const handleAutoEditConsumed = useCallback(() => {
    setAutoEditNodeId((cur) => (cur === selectedNodeId ? null : cur));
  }, [selectedNodeId]);
  const handleDismissQuickCapture = useCallback(() => {
    setQuickCaptureNodeId(null);
  }, []);

  const handleOpenAiSettingsCb = useCallback(() => {
    const targetId = selectedNodeId ?? nodesRef.current.find((n) => !isTrashedNode(n))?.id ?? null;
    if (targetId !== null) {
      setPageSettingsInitialTab("connections");
      setPageSettingsNodeId(targetId);
    } else {
      showToast("Open or create a page to configure AI connections", "info");
    }
  }, [selectedNodeId, showToast]);

  const handleSelectNodeCb = useCallback(
    (n: TrackrNode) => openNodeInCurrentTab(n.id),
    [openNodeInCurrentTab],
  );
  const handleOpenNodeNewTabCb = useCallback(
    (n: TrackrNode) => openNodeInNewTab(n.id),
    [openNodeInNewTab],
  );
  const handleTrashNodeCb = useCallback(
    (n: TrackrNode) => {
      void handleTrashNode(n);
    },
    [handleTrashNode],
  );
  const handleAddChildPageCb = useCallback((parent: TrackrNode) => {
    setCaptureBlock(null);
    setCaptureParentId(parent.id);
    setCaptureModel(null);
    setCaptureInitialProps(null);
    setCaptureOpen(true);
  }, []);
  const handleAddCollectionItemCb = useCallback(
    (
      blk?: PageBlock | null,
      initialProps?: Record<string, PropValue>,
      templateData?: NewRowTemplateData,
    ) => {
      if (isViewer) return;
      if (templateData) {
        const cfg = blk ? parseFlatDcf(blk.config_dcf) : {};
        const fieldDefaults: Record<string, PropValue> = {};
        if (blk) {
          for (const spec of parseCollectionFields(cfg)) {
            if (spec.defaultValue !== undefined && spec.defaultValue !== "") {
              if (spec.type === "checkbox") {
                fieldDefaults[spec.name] = parseCheckboxValue(spec.defaultValue);
              } else if (
                (spec.type === "number" ||
                  spec.type === "currency" ||
                  spec.type === "rating" ||
                  spec.type === "progress") &&
                Number.isFinite(Number(spec.defaultValue))
              ) {
                fieldDefaults[spec.name] = Number(spec.defaultValue);
              } else {
                fieldDefaults[spec.name] = spec.defaultValue;
              }
            }
          }
        }
        const mergedProps: Record<string, PropValue> = {
          ...fieldDefaults,
          ...(cfg.collection_tag ? { _collection: cfg.collection_tag } : {}),
        };
        for (const [k, v] of Object.entries(initialProps ?? {})) {
          if (v !== undefined && v !== null && v !== "") {
            mergedProps[k] = v;
          }
        }
        const mergedModels = Array.from(
          new Set([...(cfg.model ? [cfg.model] : []), ...(templateData.models ?? [])]),
        );
        void handleCreatePage({
          title: templateData.title?.trim() || "Untitled",
          parent_id:
            templateData.parent_id !== undefined
              ? templateData.parent_id
              : blk
                ? blk.container_id
                : (selectedNode?.id ?? null),
          ...(blk ? { collection_block: blk.id } : {}),
          body_md: templateData.body_md ?? "",
          models: mergedModels,
          view_mode: templateData.view_mode,
          props: mergedProps,
        }).catch((err) => {
          showToast(err instanceof Error ? err.message : "Could not create item", "error");
        });
        return;
      }
      setCaptureBlock(blk ?? null);
      setCaptureParentId(selectedNode?.id ?? null);
      setCaptureModel(null);
      setCaptureInitialProps(initialProps ?? null);
      setCaptureOpen(true);
    },
    [isViewer, handleCreatePage, selectedNode?.id, showToast],
  );
  const handleRunRowAutoCb = useCallback(
    (autoId: number, rowNode: TrackrNode) => triggerAutomation(autoId, rowNode.id),
    [triggerAutomation],
  );
  const handleTrashBlockCb = useCallback(
    (blk: PageBlock) => {
      void handleTrashBlock(blk);
    },
    [handleTrashBlock],
  );
  const handleNavGoBack = useCallback(() => {
    if (drawerOpenRef.current || drawerDraggingRef.current) closeDrawer();
    goBackInActiveTab();
  }, [closeDrawer, goBackInActiveTab]);

  const handleNavGoForward = useCallback(() => {
    if (drawerOpenRef.current || drawerDraggingRef.current) closeDrawer();
    goForwardInActiveTab();
  }, [closeDrawer, goForwardInActiveTab]);

  // Silently warm adjacent back/forward history targets in external nodeBodyStore so Back/Forward
  // swaps are instant without cloning nodes[] or triggering root re-renders.
  const topBackId = activeTab?.backStack?.[activeTab.backStack.length - 1] ?? null;
  const topForwardId =
    activeTab?.forwardStack && activeTab.forwardStack.length > 0
      ? activeTab.forwardStack[activeTab.forwardStack.length - 1]
      : null;

  // Pin active tab node IDs + top Back/Forward targets in nodeBodyStore so LRU eviction never
  // evicts currently viewed or adjacent-history pages.
  useEffect(() => {
    const pinned: number[] = [];
    for (const t of tabs) {
      if (t.nodeId !== null && t.nodeId > 0) pinned.push(t.nodeId);
    }
    if (topBackId !== null && topBackId > 0) pinned.push(topBackId);
    if (topForwardId !== null && topForwardId > 0) pinned.push(topForwardId);
    pinNodeIds(pinned);
  }, [tabs, topBackId, topForwardId]);

  useEffect(() => {
    if (!connected || !activeServer || activeWsId <= 0) return;
    const targets: number[] = [];
    if (topBackId && topBackId > 0) {
      const n = nodesById.get(topBackId);
      if (n && n.body_omitted && !hasNodeBody(topBackId, n.updated_at)) targets.push(topBackId);
    }
    if (topForwardId && topForwardId > 0 && topForwardId !== topBackId) {
      const n = nodesById.get(topForwardId);
      if (n && n.body_omitted && !hasNodeBody(topForwardId, n.updated_at)) {
        targets.push(topForwardId);
      }
    }
    if (targets.length === 0) return;
    const t = setTimeout(() => {
      void hydrateNodeBodies(targets);
    }, 150);
    return () => clearTimeout(t);
  }, [connected, activeServer?.id, activeWsId, topBackId, topForwardId, nodesById, hydrateNodeBodies]);

  // Stabilized callbacks & memoized props for MobileNavBar, RightInspectorDrawer, and SidebarDrawer
  // so React.memo hits cleanly instead of re-rendering drawers on every App render.
  const nonFolderBookmarksCount = useMemo(
    () => bookmarks.filter((b) => b.kind !== "folder").length,
    [bookmarks],
  );
  const rightDrawerScopeKey = useMemo(
    () => (activeServer ? metaScopeKey(activeServer.id, activeServer.activeVault) : ""),
    [activeServer?.id, activeServer?.activeVault],
  );
  const handleNavOpenCapture = useCallback(() => {
    Keyboard.dismiss();
    closeDrawer();
    const cur = selectedNodeRef.current;
    if (cur && isCollectionPage(cur)) {
      const primaryCol = blocksRef.current.find(
        (b) => b.container_id === cur.id && isCollectionBlock(b),
      );
      setCaptureBlock(primaryCol ?? null);
      setCaptureParentId(primaryCol ? cur.id : null);
    } else {
      setCaptureBlock(null);
      setCaptureParentId(cur?.id ?? null);
    }
    setCaptureModel(null);
    setCaptureInitialProps(null);
    setCaptureOpen(true);
  }, [closeDrawer]);
  const handleNavInstantCapture = useCallback(() => {
    Keyboard.dismiss();
    closeDrawer();
    void handleCreatePage({ title: "Untitled", parent_id: null }).then((created) => {
      if (created && !isCollectionPage(created)) {
        setAutoEditNodeId(created.id);
        setQuickCaptureNodeId(created.id);
      }
    });
  }, [closeDrawer, handleCreatePage]);
  const handleNavOpenSearch = useCallback(() => {
    Keyboard.dismiss();
    closeDrawer();
    setPaletteOpen(true);
  }, [closeDrawer]);
  const handleNavOpenTabs = useCallback(() => {
    Keyboard.dismiss();
    closeDrawer();
    setTabsSheetOpen((v) => !v);
  }, [closeDrawer]);
  const liveSyncRef = useRef(liveSync);
  liveSyncRef.current = liveSync;
  const authExpiredRef = useRef(authExpired);
  authExpiredRef.current = authExpired;
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const handleNavRetrySync = useCallback(() => {
    const srv = activeServerRef.current;
    const ws = activeWsIdRef.current;
    if ((authExpiredRef.current || liveSyncRef.current.authExpired) && srv) {
      setConnectReauthServer(srv);
      setConnectSheetOpen(true);
      return;
    }
    void (async () => {
      if (srv && ws > 0) {
        await requeueConflictMutations({
          serverId: srv.id,
          vault: srv.activeVault,
          wsId: ws,
        });
      }
      await liveSyncRef.current.syncNow();
      if (!connectedRef.current && srv) {
        void loadVault(srv, ws || undefined);
      }
    })();
  }, [loadVault]);

  const handleRightJumpToHeading = useCallback(
    (heading: { text: string; slug: string }) => {
      closeRightDrawer();
      requestScrollToHeading(heading.text, heading.slug);
    },
    [closeRightDrawer, requestScrollToHeading],
  );
  const handleRightSelectTag = useCallback(
    (tag: string) => {
      closeRightDrawer();
      const clean = tag.replace(/^#/, "");
      setSearchInitialQuery(`#${clean}`);
      setSearchOpen(true);
    },
    [closeRightDrawer],
  );
  const handleRightSaveComments = useCallback(
    (targetNode: TrackrNode, nextJson: string) => {
      void handleSavePatch(targetNode.id, {
        props: { _comments_json: nextJson },
      });
    },
    [handleSavePatch],
  );
  const handleRightLoadAiProviders = useMemo(
    () =>
      activeServer && activeWsId
        ? () => trackrApi.listAiProviders(activeServer, activeWsId)
        : undefined,
    [activeServer, activeWsId],
  );
  const handleRightAskVault = useMemo(
    () =>
      activeServer && activeWsId
        ? (
            input: Parameters<typeof trackrApi.aiAskVault>[2],
            opts?: Parameters<typeof trackrApi.aiAskVault>[3],
          ) => trackrApi.aiAskVault(activeServer, activeWsId, input, opts)
        : undefined,
    [activeServer, activeWsId],
  );
  const handleRightInsertIntoNote = useCallback(
    async (markdown: string) => {
      const target = selectedNodeRef.current;
      if (!target) return;
      let baseBody = getNodeBody(target.id) ?? target.body_md ?? "";
      if (target.body_omitted && !hasNodeBody(target.id, target.updated_at)) {
        const hydrated = await hydrateNodeBody(target.id);
        if (!hydrated) {
          showToast("Could not load full note body before inserting", "error");
          return;
        }
        baseBody = hydrated.body_md || "";
      }
      const sep = baseBody.trim().length > 0 ? "\n\n" : "";
      await handleSavePatch(target.id, { body_md: `${baseBody}${sep}${markdown}` });
      showToast("Inserted AI answer into note", "ok");
    },
    [hydrateNodeBody, handleSavePatch, showToast],
  );
  const handleRightCreateNoteFromAnswer = useCallback(
    async (title: string, markdown: string) => {
      try {
        const created = await handleCreatePage({
          title: title || "Ask Vault Answer",
          body_md: markdown,
          parent_id: selectedNodeRef.current?.parent_id ?? null,
        });
        closeRightDrawer();
        if (created?.id) openNodeInCurrentTab(created.id);
        showToast("Created note from AI answer", "ok");
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : "Could not create note",
          "error",
        );
      }
    },
    [handleCreatePage, closeRightDrawer, openNodeInCurrentTab, showToast],
  );

  const handleSidebarToggleExpanded = useCallback((id: number) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);
  const handleSidebarCollapseAll = useCallback(() => setExpandedIds({}), []);
  const handleSidebarOpenBookmarks = useCallback(() => setBookmarksOpen(true), []);
  const handleSidebarOpenTasks = useCallback(() => setOpenTasksOpen(true), []);
  const handleSidebarNewPage = useCallback((parent: TrackrNode | null) => {
    setCaptureBlock(null);
    setCaptureParentId(parent?.id ?? null);
    setCaptureModel(null);
    setCaptureInitialProps(null);
    setCaptureOpen(true);
  }, []);
  const handleSidebarRenamePage = useCallback(
    async (n: TrackrNode, nextTitle: string) => {
      await handleSavePatch(n.id, { title: nextTitle });
    },
    [handleSavePatch],
  );
  const handleSidebarTrashPage = useCallback(
    (n: TrackrNode) => {
      void handleTrashNode(n);
    },
    [handleTrashNode],
  );
  const handleSidebarOpenTrash = useCallback(() => setTrashOpen(true), []);
  const handleSidebarOpenVaultSwitcher = useCallback(() => setVaultSheetOpen(true), []);
  const handleSidebarOpenSettings = useCallback(() => setSettingsOpen(true), []);

  const handleOpenPageSettingsCb = useCallback((n: TrackrNode) => {
    setPageSettingsInitialTab("general");
    setPageSettingsNodeId(n.id);
  }, []);
  const handleOpenGraphCb = useCallback(() => setGraphOpen(true), []);
  const handleNotifyCb = useCallback((msg: string) => showToast(msg, "ok"), [showToast]);
  const handleOpenTagCb = useCallback((tag: string) => {
    setSearchInitialQuery(`#${tag.replace(/^#/, "")}`);
    setSearchOpen(true);
  }, []);
  const handleCreateCanvasChildCb = useCallback(
    async (parent: TrackrNode, title?: string) => {
      await handleCreatePage({
        title: title?.trim() || "Canvas Diagram",
        parent_id: parent.id,
        view_mode: "canvas",
        body_md: "",
      });
    },
    [handleCreatePage],
  );
  const handleOpenModelsManagerCb = useCallback((modelName?: string) => {
    setModelsManagerState({ open: true, editModelName: modelName ?? null });
  }, []);
  const handleAttachmentPresenceChange = useCallback((nodeId: number, hasAttachments: boolean) => {
    setAttachmentNodeIds((prev) => {
      if (!prev) return prev;
      const already = prev.has(nodeId);
      if (already === hasAttachments) return prev;
      const next = new Set(prev);
      if (hasAttachments) next.add(nodeId);
      else next.delete(nodeId);
      return next;
    });
  }, []);

  // Stabilized ConnectedTabBar callbacks & memoized props so React.memo hits cleanly
  const tabBarBreadcrumbs = useMemo(
    () => (activeExpandedBlock && selectedNode ? [...breadcrumbs, selectedNode] : breadcrumbs),
    [activeExpandedBlock, selectedNode, breadcrumbs],
  );
  const handleCloseTabsSheetCb = useCallback(() => setTabsSheetOpen(false), []);
  const handleOpenNotificationsCb = useCallback(() => setNotificationsOpen(true), []);
  const resolveNodeCb = useCallback(
    (id: number | null) => (id !== null ? nodesById.get(id) ?? null : null),
    [nodesById],
  );
  const handleToggleSidebarCb = useCallback(() => {
    setTabsSheetOpen(false);
    toggleDrawer();
  }, [toggleDrawer]);
  const handleOpenBreadcrumbCb = useCallback(
    (crumb: TrackrNode) => {
      Keyboard.dismiss();
      openNodeInCurrentTab(crumb.id);
    },
    [openNodeInCurrentTab],
  );
  const handleActivateTabCb = useCallback((tabId: string) => {
    Keyboard.dismiss();
    setActiveTabId(tabId);
  }, []);
  const handleNewTabCb = useCallback(() => {
    Keyboard.dismiss();
    resetPageScrollStore();
    openBlankNewTab();
  }, [openBlankNewTab]);
  const handleRetryConnectCb = useCallback(() => {
    const srv = activeServerRef.current;
    if (srv) void loadVault(srv, activeWsIdRef.current || undefined);
  }, [loadVault]);

  const handlePressSaveErrorCb = useCallback(() => {
    const detail = pageSaveError || "Your latest changes could not be saved to the server.";
    Alert.alert("Save Failed", detail, [
      {
        text: "Retry Save",
        onPress: () => {
          if (pageHeaderActionsRef.current) {
            pageHeaderActionsRef.current.retrySave();
          } else {
            activePageFlushRef.current?.();
          }
        },
      },
      {
        text: "Copy Content",
        onPress: () => {
          const draft =
            pageHeaderActionsRef.current?.getDraftContent() ||
            (selectedNode ? resolveEffectiveNodeBody(selectedNode) : "");
          if (!draft) {
            showToast("No page content to copy", "info");
            return;
          }
          void Clipboard.setStringAsync(draft).then(() => {
            showToast("Copied page content to clipboard", "ok");
          });
        },
      },
      { text: "Dismiss", style: "cancel" },
    ]);
  }, [pageSaveError, selectedNode, showToast]);

  const describeMutationScope = useCallback(
    (mutation: QueuedMutation): string => {
      const srv = servers.find((s) => s.id === mutation.serverId);
      const vaultObj = srv?.vaults?.find((v) => v.name === mutation.vault);
      const vaultLabel = vaultObj?.title || mutation.vault || srv?.name || "another vault";
      if (srv && srv.id !== activeServer?.id) {
        return `${srv.name} · ${vaultLabel}`;
      }
      if (mutation.vault && mutation.vault !== activeServer?.activeVault) {
        return vaultLabel;
      }
      const wsObj = workspaces.find((w) => w.id === mutation.wsId);
      if (wsObj) return wsObj.name;
      return mutation.wsId > 0 ? `${vaultLabel} (Workspace #${mutation.wsId})` : vaultLabel;
    },
    [servers, activeServer, workspaces],
  );

  const dismissedConflictsRef = useRef(dismissedConflicts);
  dismissedConflictsRef.current = dismissedConflicts;

  const switchToConflictScope = useCallback(
    (mutation: QueuedMutation) => {
      const targetSrv = servers.find((s) => s.id === mutation.serverId);
      if (!targetSrv) {
        setVaultSheetOpen(true);
        return;
      }
      // Restore conflict from dismissed list into active queue so it reopens in the target vault
      const dismissedHit = dismissedConflictsRef.current.find(
        (item) => item.mutation.id === mutation.id,
      );
      if (dismissedHit) {
        setDismissedConflicts((prev) => prev.filter((item) => item.mutation.id !== mutation.id));
        setConflictQueue((prev) =>
          prev.some((q) => q.mutation.id === dismissedHit.mutation.id)
            ? prev
            : [dismissedHit, ...prev],
        );
      }
      if (
        activeServer &&
        targetSrv.id === activeServer.id &&
        mutation.vault === activeServer.activeVault
      ) {
        if (mutation.wsId > 0 && mutation.wsId !== activeWsId) {
          handleSwitchWorkspace(mutation.wsId);
        }
        return;
      }
      activePageFlushRef.current?.();
      clearLocalSnapMetaCache();
      if (mutation.wsId > 0) {
        void saveLastWorkspaceId(targetSrv.id, mutation.vault, mutation.wsId);
      }
      const vaultMeta = targetSrv.vaults?.find((v) => v.name === mutation.vault);
      const nextServers = servers.map((s) =>
        s.id === targetSrv.id
          ? {
              ...s,
              activeVault: mutation.vault,
              activeVaultTitle: vaultMeta?.title || mutation.vault || s.activeVaultTitle,
            }
          : s,
      );
      persistServers(nextServers, targetSrv.id);
    },
    [servers, activeServer, activeWsId, handleSwitchWorkspace],
  );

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

  // TM14: Collapse Session Expired, Persistence Error, and Sync Conflicts into a single prioritized strip
  const statusAlerts = useMemo(() => {
    const list: Array<{
      id: "auth" | "persistence" | "conflicts";
      tone: "error" | "warn";
      message: string;
      actionLabel?: string;
      onAction?: () => void;
    }> = [];

    if ((authExpired || liveSync.authExpired) && activeServer) {
      list.push({
        id: "auth",
        tone: "error",
        message: `Session expired — sign in again to sync${
          liveSync.totalServerPendingCount > 0
            ? ` (${liveSync.totalServerPendingCount} offline edit${liveSync.totalServerPendingCount === 1 ? "" : "s"} preserved)`
            : ""
        }`,
        actionLabel: "Sign in again",
        onAction: () => {
          void Haptics.selectionAsync();
          setConnectReauthServer(activeServer);
          setConnectSheetOpen(true);
        },
      });
    }

    if (liveSync.queuePersistenceError) {
      list.push({
        id: "persistence",
        tone: "error",
        message: `Offline storage write failed (${liveSync.queuePersistenceError}) — free space or reconnect before closing.`,
      });
    }

    if (!activeConflict && (liveSync.conflictCount > 0 || dismissedConflicts.length > 0)) {
      const count = Math.max(liveSync.conflictCount, dismissedConflicts.length);
      list.push({
        id: "conflicts",
        tone: "warn",
        message: `${count} sync conflict${count === 1 ? "" : "s"} need review`,
        actionLabel: "Resolve",
        onAction: () => {
          void Haptics.selectionAsync();
          if (dismissedConflicts.length > 0) {
            setConflictQueue((prev) => {
              const existingIds = new Set(prev.map((item) => item.mutation.id));
              const restored = dismissedConflicts.filter(
                (item) => !existingIds.has(item.mutation.id),
              );
              return [...prev, ...restored];
            });
            setDismissedConflicts([]);
          } else if (activeServer && activeWsId > 0) {
            void (async () => {
              await requeueConflictMutations({
                serverId: activeServer.id,
                vault: activeServer.activeVault,
                wsId: activeWsId,
              });
              await liveSync.syncNow();
            })();
          }
        },
      });
    }

    return list;
  }, [
    authExpired,
    liveSync.authExpired,
    liveSync.totalServerPendingCount,
    liveSync.queuePersistenceError,
    liveSync.conflictCount,
    liveSync.syncNow,
    activeServer,
    activeConflict,
    dismissedConflicts,
    activeWsId,
  ]);

  useEffect(() => {
    if (statusAlerts.length <= 1 && statusStripExpanded) {
      setStatusStripExpanded(false);
    }
  }, [statusAlerts.length, statusStripExpanded]);

  const activeBannerOffset =
    statusAlerts.length === 0 ? 0 : statusStripExpanded ? statusAlerts.length * 44 : 44;

  if (booting) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]}>
        <StatusBar style={theme.mode === "light" ? "dark" : "light"} />
        <PageSkeleton />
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
          onStartLocalVault={() => void handleStartLocalVault()}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top"]}>
      <StatusBar style={theme.mode === "light" ? "dark" : "light"} />

      {/* Slim Trackr Mobile Top Bar + Pull-Down Quick Switcher Gesture */}
      <View {...topBarPullResponder.panHandlers}>
        <ConnectedTabBar
          tabs={tabs}
          activeTabId={activeTabId}
          activeTitle={
            activeExpandedBlock
              ? parseFlatDcf(activeExpandedBlock.config_dcf).title || "Collection"
              : selectedNode
                ? selectedNode.title || "Untitled"
                : "New tab"
          }
          breadcrumbs={tabBarBreadcrumbs}
          saveStatus={effectiveSaveStatus}
          saveError={pageSaveError}
          isPageOpen={Boolean(selectedNode && !activeExpandedBlock)}
          tabsSheetOpen={tabsSheetOpen}
          onCloseTabsSheet={handleCloseTabsSheetCb}
          isEditingPage={isEditingPage}
          pageHeaderActionsRef={pageHeaderActionsRef}
          onOpenInspector={snapRightDrawerOpen}
          resolveNode={resolveNodeCb}
          onToggleSidebar={handleToggleSidebarCb}
          onOpenBreadcrumb={handleOpenBreadcrumbCb}
          onActivateTab={handleActivateTabCb}
          onCloseTab={closeTab}
          onCloseOtherTabs={handleCloseOtherTabs}
          onNewTab={handleNewTabCb}
          onRetryConnect={handleRetryConnectCb}
          onPressSaveError={handlePressSaveErrorCb}
        />
      </View>

      {/* TM14: Single Prioritized Status Strip (shows highest-priority alert + "+N more" expand toggle) */}
      {statusAlerts.length > 0 && (
        <View>
          {(statusStripExpanded ? statusAlerts : statusAlerts.slice(0, 1)).map((alert, idx) => {
            const isErr = alert.tone === "error";
            const accentColor = isErr ? theme.err : theme.warn;
            const bgColor = isErr ? theme.errBg : theme.warnBg;
            const extraCount = statusAlerts.length - 1;
            return (
              <View
                key={alert.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  minHeight: 42,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  backgroundColor: bgColor,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: accentColor,
                }}
              >
                <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 7, minWidth: 0 }}>
                  <IconAlertCircle size={15} color={accentColor} />
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 12.5,
                      fontWeight: "600",
                      color: isErr ? theme.err : theme.text,
                    }}
                    numberOfLines={statusStripExpanded ? 2 : 1}
                  >
                    {alert.message}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {alert.actionLabel && alert.onAction && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={alert.actionLabel}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 7,
                        backgroundColor: accentColor,
                      }}
                      onPress={alert.onAction}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "700", color: theme.accentText }}>
                        {alert.actionLabel}
                      </Text>
                    </Pressable>
                  )}
                  {idx === 0 && extraCount > 0 && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        statusStripExpanded
                          ? "Collapse extra status alerts"
                          : `Show ${extraCount} more status ${extraCount === 1 ? "alert" : "alerts"}`
                      }
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: 7,
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: accentColor,
                        backgroundColor: theme.bgElevated,
                      }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setStatusStripExpanded((exp) => !exp);
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "700", color: accentColor }}>
                        {statusStripExpanded ? "Hide" : `+${extraCount} more`}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Main Workspace Stage (with left-edge swipe strip to pull Sidebar open) */}
      <View style={styles.workspaceStage}>
        {selectedNode ? (
          <PageScreen
            server={activeServer}
            workspaceId={activeWsId}
            node={selectedNode}
            allNodes={nodes}
            vaultMetaIndex={vaultMetaIndex}
            blocks={blocks}
            models={models}
            formsByModelId={formsByModelId}
            collectionRowsByBlockId={collectionRowsByBlockId}
            loadingBody={loadingBodyId === selectedNode.id}
            bodyFetchFailed={bodyFetchFailedId === selectedNode.id}
            connected={connected}
            refreshing={refreshing}
            isFavorite={favoriteIds.includes(selectedNode.id)}
            isViewer={isViewer}
            registerFlushRef={activePageFlushRef}
            runningAutomationKey={runningAutomationKey}
            onRefresh={handleRefreshActive}
            onSelectNode={handleSelectNodeCb}
            onOpenNodeNewTab={handleOpenNodeNewTabCb}
            onOpenWikilink={handleOpenWikilink}
            onToggleFavorite={handleToggleFavorite}
            onSavePatch={handleSavePatch}
            onTrashNode={handleTrashNodeCb}
            onAddChildPage={handleAddChildPageCb}
            onAddCollectionItem={handleAddCollectionItemCb}
            onLoadCollectionRows={handleLoadCollectionRows}
            onEnsureNodeBody={handleEnsureNodeBody}
            onEnsureNodeBodies={handleEnsureNodeBodies}
            onHydrateNode={hydrateNodeBody}
            onSaveLinkedNode={handleSaveLinkedNode}
            onSaveSyncedBody={isViewer ? undefined : handleSaveSyncedBody}
            scrollToHeadingRequest={scrollToHeadingReq}
            onOpenOrCreatePeriodicNote={handleOpenOrCreatePeriodicNote}
            onCreateExtractedNote={handleCreateExtractedNote}
            onMergeIntoTarget={handleMergeIntoTarget}
            onRunButtonBlock={handleRunButtonBlock}
            onRunRowAutomation={handleRunRowAutoCb}
            onRunBulkAutomation={triggerBulkAutomation}
            onBulkUpdateRowProps={handleBulkUpdateRowProps}
            onBulkMoveRows={handleBulkMoveRows}
            onBulkTrashRows={handleBulkTrashRows}
            onSaveSchemaAsModel={handleSaveSchemaAsModel}
            onPromoteBlock={handlePromoteBlock}
            expandedBlockId={activeExpandedBlock?.id ?? null}
            onExpandBlock={setExpandedBlockInActiveTab}
            onCreateCanvasChild={handleCreateCanvasChildCb}
            onOpenTag={handleOpenTagCb}
            onUpdateBlock={handleUpdateBlock}
            onCreateBlock={handleCreateBlock}
            onTrashBlock={handleTrashBlockCb}
            onOpenPageSettings={handleOpenPageSettingsCb}
            onOpenGraph={handleOpenGraphCb}
            onChangePageView={handleChangePageView}
            onSaveAsTemplate={handleSaveAsTemplate}
            onUseTemplate={handleUseTemplate}
            onInsertTemplate={handleInsertTemplate}
            isDefaultTemplate={defaultPageTemplateNodeId === selectedNode.id}
            onToggleDefaultTemplate={handleToggleDefaultTemplate}
            knownAttachmentNodeIds={attachmentNodeIds}
            onAttachmentPresenceChange={handleAttachmentPresenceChange}
            onOpenModelsManager={handleOpenModelsManagerCb}
            onNotify={handleNotifyCb}
            onEditingChange={setIsEditingPage}
            onSaveStatusChange={handleSaveStatusChange}
            onOpenInspector={snapRightDrawerOpen}
            onOpenNotifications={
              activeServer && !isLocalServer(activeServer)
                ? handleOpenNotificationsCb
                : undefined
            }
            unreadNotifications={unreadNotifications}
            pageHeaderActionsRef={pageHeaderActionsRef}
            extraTopOffset={activeBannerOffset}
            onOpenAiSettings={handleOpenAiSettingsCb}
            autoEdit={autoEditNodeId === selectedNode.id}
            onAutoEditConsumed={handleAutoEditConsumed}
            isQuickCapture={quickCaptureNodeId === selectedNode.id}
            onDismissQuickCapture={handleDismissQuickCapture}
          />
        ) : (
          /* Trackr Blank / New Tab Picker View */
          <ScrollView
            contentContainerStyle={[
              styles.newTabScroll,
              {
                paddingLeft: Math.max(18, insets.left),
                paddingRight: Math.max(18, insets.right),
                maxWidth: winWidth >= 768 ? 640 : undefined,
                width: "100%",
                alignSelf: winWidth >= 768 ? "center" : undefined,
              },
            ]}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefreshActive}
                tintColor={theme.accent}
              />
            }
          >
            {refreshing && nodes.length === 0 ? (
              <PageSkeleton />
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
                  {!isViewer && (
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
                  )}

                  {dailyNotesEnabled && (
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
                  )}

                  <Pressable
                    style={[
                      styles.outlineBtn,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgCard },
                    ]}
                    onPress={() => setOpenTasksOpen(true)}
                  >
                    <IconCheckSquare size={15} color={theme.text} />
                    <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>Tasks</Text>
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

                {/* 4-Card Onboarding Starter when workspace is empty or on new tab */}
                {!isViewer && recentOrUpdatedNodes.length === 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={[styles.recentHeadTxt, { color: theme.textMuted }]}>
                      GET STARTED
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                      {(
                        [
                          {
                            id: "note",
                            title: "Write a note",
                            sub: "Rich markdown, checklists & columns",
                            Icon: IconFileText,
                            onPress: () =>
                              void handleCreatePage({
                                title: "Welcome Note",
                                body_md: "# Welcome to Trackr\n\n- [ ] Capture an idea\n- [ ] Link a [[Second Page]]\n",
                              }).catch((err) => {
                                showToast(
                                  err instanceof Error ? err.message : "Could not create page",
                                  "error",
                                );
                              }),
                          },
                          {
                            id: "list",
                            title: "Track a list",
                            sub: "Table, board, calendar & charts",
                            Icon: IconDatabase,
                            onPress: () =>
                              void handleCreatePage({
                                title: "Tasks",
                                view_mode: "collection",
                                body_md: "",
                              }).catch((err) => {
                                showToast(
                                  err instanceof Error ? err.message : "Could not create page",
                                  "error",
                                );
                              }),
                          },
                          {
                            id: "canvas",
                            title: "Sketch on Canvas",
                            sub: "Infinite diagram & sticky board",
                            Icon: IconCanvas,
                            onPress: () =>
                              void handleCreatePage({
                                title: "Canvas Board",
                                view_mode: "canvas",
                                body_md: "",
                              }).catch((err) => {
                                showToast(
                                  err instanceof Error ? err.message : "Could not create page",
                                  "error",
                                );
                              }),
                          },
                          {
                            id: "template",
                            title: "Create a template",
                            sub: "Reusable note in your Templates folder",
                            Icon: IconZap,
                            onPress: () =>
                              void (async () => {
                                const folderId = await ensureTemplatesFolder();
                                await handleCreatePage({
                                  title: "Meeting Notes",
                                  parent_id: folderId,
                                  body_md:
                                    "## Attendees\n- \n\n## Agenda\n- \n\n## Action Items\n- [ ] \n",
                                });
                              })().catch((err) => {
                                showToast(
                                  err instanceof Error ? err.message : "Could not create template",
                                  "error",
                                );
                              }),
                          },
                        ] as const
                      ).map(({ id, title, sub, Icon, onPress }) => (
                        <Pressable
                          key={id}
                          style={{
                            width: "48%",
                            borderRadius: 11,
                            borderWidth: 1,
                            borderColor: theme.border,
                            backgroundColor: theme.bgCard,
                            padding: 12,
                            gap: 6,
                          }}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            onPress();
                          }}
                        >
                          <Icon size={18} color={theme.accent} />
                          <Text style={{ fontSize: 14, fontWeight: "700", color: theme.text }}>
                            {title}
                          </Text>
                          <Text style={{ fontSize: 11.5, color: theme.textMuted, lineHeight: 16 }}>
                            {sub}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                )}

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

        {/* Non-conflicting top-zone left-edge swipe catcher for pulling SidebarDrawer open.
            Disabled during editing, Canvas, and horizontal collection/table views so content touches & OS back work freely. */}
        <View
          {...edgeSwipeResponder.panHandlers}
          style={styles.leftEdgeSwipeCatcher}
          pointerEvents={!edgeSwipeDisabled && (!drawerOpen || drawerDragging) ? "box-only" : "none"}
        />

        {/* Non-conflicting top-zone right-edge swipe catcher for pulling RightInspectorDrawer open. */}
        {selectedNode !== null && (
          <View
            {...rightEdgeSwipeResponder.panHandlers}
            style={styles.rightEdgeSwipeCatcher}
            pointerEvents={
              !edgeSwipeDisabled && (!rightDrawerOpen || rightDrawerDragging) ? "box-only" : "none"
            }
          />
        )}

        {/* Sleek Floating Toast Banner above MobileNavBar */}
        {toast && (
          <Animated.View
            pointerEvents={toast.action ? "box-none" : "none"}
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
              {toast.action && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={toast.action.label}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.toastActionBtn,
                    {
                      backgroundColor: theme.accentBg,
                      borderColor: theme.accentBorder,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                  onPress={() => {
                    const act = toast.action;
                    if (toastTimerRef.current) {
                      clearTimeout(toastTimerRef.current);
                      toastTimerRef.current = null;
                    }
                    setToast(null);
                    void Haptics.selectionAsync();
                    act?.onPress();
                  }}
                >
                  <Text style={[styles.toastActionTxt, { color: theme.accent }]}>
                    {toast.action.label}
                  </Text>
                </Pressable>
              )}
            </View>
          </Animated.View>
        )}
      </View>

      {/* Ultra-Slim Bottom Utility Rail (auto-hides on keyboard or inline editing) */}
      <MobileNavBar
        tabsOpen={tabsSheetOpen}
        tabsCount={tabs.length}
        canGoBack={canGoBackInActiveTab}
        canGoForward={canGoForwardInActiveTab}
        connected={connected}
        pendingOfflineCount={pendingOfflineCount}
        hidden={isEditingPage}
        isViewer={isViewer}
        onGoBack={handleNavGoBack}
        onGoForward={handleNavGoForward}
        onOpenCapture={handleNavInstantCapture}
        onLongPressCapture={handleNavOpenCapture}
        onOpenSearch={handleNavOpenSearch}
        onOpenTabs={handleNavOpenTabs}
        onRetrySync={handleNavRetrySync}
      />

      {/* Right-Edge Slide-Over Inspector Drawer (Outline, Backlinks, Links, Tags, Graph, AI, Comments, Props) */}
      <RightInspectorDrawer
        visible={rightDrawerOpen || rightDrawerDragging}
        anim={rightDrawerAnim}
        currentNode={selectedNode}
        allNodes={nodes}
        vaultMetaIndex={vaultMetaIndex}
        username={activeServer?.username}
        connected={connected}
        scopeKey={rightDrawerScopeKey}
        onClose={closeRightDrawer}
        onSnapOpen={snapRightDrawerOpen}
        onOpenNode={handleSelectNodeCb}
        onOpenWikilink={handleOpenWikilink}
        onJumpToHeading={handleRightJumpToHeading}
        onLinkMention={isViewer ? undefined : handleLinkMention}
        onLinkAllMentions={isViewer ? undefined : handleLinkAllMentions}
        onLinkOutgoingMention={isViewer ? undefined : handleLinkOutgoingMention}
        onSelectTag={handleRightSelectTag}
        onSaveComments={isViewer ? undefined : handleRightSaveComments}
        onLoadAiProviders={handleRightLoadAiProviders}
        onAskVault={handleRightAskVault}
        onInsertIntoNote={!isViewer && selectedNode ? handleRightInsertIntoNote : undefined}
        onCreateNoteFromAnswer={!isViewer ? handleRightCreateNoteFromAnswer : undefined}
        onOpenAiSettings={handleOpenAiSettingsCb}
        onNotify={handleNotifyCb}
      />

      {/* Trackr Slide-Over Sidebar Drawer */}
      <SidebarDrawer
        visible={drawerOpen || drawerDragging}
        drawerAnim={drawerAnim}
        nodes={nodes}
        vaultMetaIndex={vaultMetaIndex}
        currentPageId={selectedNodeId}
        favoriteIds={favoriteIds}
        expandedIds={expandedIds}
        trashCount={trashedNodes.length}
        connected={connected}
        activeServer={activeServer}
        activeWorkspace={activeWorkspace}
        isViewer={isViewer}
        bookmarksCount={nonFolderBookmarksCount}
        onClose={closeDrawer}
        onSnapOpen={snapDrawerOpen}
        onOpenNode={handleSelectNodeCb}
        onOpenNodeNewTab={handleOpenNodeNewTabCb}
        onToggleFavorite={handleToggleFavorite}
        onToggleExpanded={handleSidebarToggleExpanded}
        onExpandAll={handleExpandAllFolders}
        onCollapseAll={handleSidebarCollapseAll}
        onRevealActivePage={handleRevealActivePage}
        onOpenBookmarks={handleSidebarOpenBookmarks}
        onOpenTasks={handleSidebarOpenTasks}
        onRefresh={handleRefreshActive}
        onNewPage={handleSidebarNewPage}
        onOpenPageSettings={handleOpenPageSettingsCb}
        onRenamePage={handleSidebarRenamePage}
        onTrashPage={handleSidebarTrashPage}
        onOpenTrash={handleSidebarOpenTrash}
        onOpenVaultSwitcher={handleSidebarOpenVaultSwitcher}
        onOpenSettings={handleSidebarOpenSettings}
        onOpenNotifications={
          activeServer && !isLocalServer(activeServer)
            ? handleOpenNotificationsCb
            : undefined
        }
        unreadNotifications={unreadNotifications}
      />

      {/* Bottom Sheets (conditionally mounted when open + exit-animation grace window) */}
      {notificationsMounted && (
        <NotificationsModal
          visible={notificationsOpen}
          server={activeServer}
          wsId={activeWsId}
          allNodes={nodes}
          onClose={() => setNotificationsOpen(false)}
          onOpenNode={(n) => handleSelectNodeCb(n)}
          onUnreadCountChange={setUnreadNotifications}
        />
      )}
      {vaultSheetMounted && (
        <VaultSwitcherSheet
          visible={vaultSheetOpen}
          servers={servers}
          activeServer={activeServer}
          workspaces={workspaces}
          activeWsId={activeWsId}
          connected={connected}
          pendingByVault={liveSync.pendingByVault}
          conflictsByVault={liveSync.conflictsByVault}
          totalServerPendingCount={liveSync.totalServerPendingCount}
          onSyncAllVaults={() => {
            void liveSync.syncAllVaults().then(() => {
              showToast("Synced pending vault edits", "ok");
            });
          }}
          onClose={() => setVaultSheetOpen(false)}
          onSwitchVault={handleSwitchVault}
          onSwitchWorkspace={handleSwitchWorkspace}
          onSelectServer={handleSelectServer}
          onServerUrlUpdated={handleServerUrlUpdated}
          onAddServer={() => setConnectSheetOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenServerAdmin={() => setServerAdminOpen(true)}
          onOpenTasks={() => setOpenTasksOpen(true)}
          onOpenGraph={() => setGraphOpen(true)}
          onOpenActivity={() => setActivityOpen(true)}
          onOpenVaultHealth={() => setVaultHealthOpen(true)}
          onRemoveServer={handleRemoveServer}
          onRefreshVault={(resolvedUrl) => {
            const targetServer = resolvedUrl
              ? { ...activeServer, activeUrl: resolvedUrl }
              : activeServer;
            void loadVault(targetServer, activeWsId || undefined);
          }}
        />
      )}

      {captureMounted && (
        <NewItemModal
          visible={captureOpen}
          nodes={nodes}
          blocks={blocks}
          connected={connected}
          workspaceName={activeWorkspace?.name}
          favoriteIds={favoriteIds}
          defaultParentId={captureParentId}
          defaultCollectionBlock={captureBlock}
          defaultModel={captureModel}
          defaultInitialProps={captureInitialProps}
          defaultTitle={captureInitialTitle}
          defaultBody={captureInitialBody}
          onClose={() => {
            setCaptureOpen(false);
            setCaptureInitialTitle(null);
            setCaptureInitialBody(null);
          }}
          onSubmit={handleCreatePage}
        />
      )}

      {pendingAutomationMounted && (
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
      )}

      {/* MOB-PERF-01: Conditionally mount heavy modals with exit-animation grace window */}
      {searchMounted && (
        <SearchModal
          visible={searchOpen}
          server={activeServer}
          workspaceId={activeWsId}
          nodes={nodes}
          connected={connected}
          initialQuery={searchInitialQuery}
          onClose={() => {
            setSearchOpen(false);
            setSearchInitialQuery("");
          }}
          onSelectNode={(n) => openNodeInCurrentTab(n.id)}
          onOpenNodeNewTab={(n) => openNodeInNewTab(n.id)}
          onCreatePage={
            !isViewer
              ? (title) =>
                  void handleCreatePage({ title, body_md: "" }).catch((err) => {
                    showToast(err instanceof Error ? err.message : "Could not create page", "error");
                  })
              : undefined
          }
        />
      )}

      {pageSettingsNodeId !== null && (
        <PageSettingsModal
          visible={pageSettingsNodeId !== null}
          initialTab={pageSettingsInitialTab}
          server={activeServer}
          workspaceId={activeWsId}
          page={nodesById.get(pageSettingsNodeId) ?? null}
          allNodes={nodes}
          allBlocks={blocks}
          models={models}
          formsByModelId={formsByModelId}
          runningAutomationKey={runningAutomationKey}
          isViewer={isViewer}
          isVaultOwner={isVaultOwner}
          onClose={() => setPageSettingsNodeId(null)}
          onOpenNode={(n) => openNodeInCurrentTab(n.id)}
          onSavePatch={handleSavePatch}
          onChangePageView={handleChangePageView}
          onSaveAsTemplate={handleSaveAsTemplate}
          onSaveModel={handleSaveModel}
          onDeleteModel={handleDeleteModel}
          onTrashNode={(n) => void handleTrashNode(n)}
          onUpdateBlock={handleUpdateBlock}
          onCreateBlock={(cid, kind, dcf) => handleCreateBlock(cid, kind, dcf, false)}
          onTrashBlock={(blk) => void handleTrashBlock(blk)}
          onRunAutomation={(autoId, opts) => {
            const blk = blocks.find((b) => b.id === autoId && b.kind === "automation");
            const parsed = blk ? parseAutomationBlock(blk) : null;
            if (parsed && automationNeedsInputs(parsed)) {
              setPageSettingsNodeId(null);
              deferAfterModalClose(() => triggerAutomation(autoId, undefined, opts), 380);
            } else {
              triggerAutomation(autoId, undefined, opts);
            }
          }}
          onBulkImport={handleBulkImport}
          onRefreshVault={() => loadVault(activeServer, activeWsId || undefined)}
          onNotify={(msg) => showToast(msg, "ok")}
        />
      )}

      {paletteMounted && (
        <CommandPaletteModal
          visible={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          nodes={nodes}
          blocks={blocks}
          models={models}
          automations={allAutomations}
          activeNodeId={selectedNodeId}
          activeNode={selectedNode}
          vaultTitle={navVaultLabel}
          isViewer={isViewer}
          onOpenNode={(n, inNewTab) =>
            inNewTab ? openNodeInNewTab(n.id) : openNodeInCurrentTab(n.id)
          }
          onOpenNodeHeading={(nodeId, heading) => {
            openNodeInCurrentTab(nodeId);
            if (heading) requestScrollToHeading(heading);
          }}
          onNewPage={() =>
            deferAfterModalClose(() => {
              if (selectedNode && isCollectionPage(selectedNode)) {
                const primaryCol = blocks.find(
                  (b) => b.container_id === selectedNode.id && isCollectionBlock(b),
                );
                setCaptureBlock(primaryCol ?? null);
                setCaptureParentId(primaryCol ? selectedNode.id : null);
              } else {
                setCaptureBlock(null);
                setCaptureParentId(selectedNode?.id ?? null);
              }
              setCaptureModel(null);
              setCaptureInitialProps(null);
              setCaptureOpen(true);
            })
          }
          onCreatePage={
            !isViewer
              ? (title) =>
                  void handleCreatePage({
                    title,
                    parent_id: selectedNode && !isCollectionPage(selectedNode) ? selectedNode.id : null,
                    body_md: "",
                  }).catch((err) => {
                    showToast(err instanceof Error ? err.message : "Could not create page", "error");
                  })
              : undefined
          }
          onCreateFromLink={
            !isViewer
              ? (title) =>
                  void handleCreatePage({
                    title,
                    parent_id: selectedNode?.parent_id ?? null,
                    body_md: "",
                  }).catch((err) => {
                    showToast(err instanceof Error ? err.message : "Could not create page", "error");
                  })
              : undefined
          }
          onFullTextSearch={(q) =>
            deferAfterModalClose(() => {
              setSearchInitialQuery(q);
              setSearchOpen(true);
            })
          }
          onDailyNote={dailyNotesEnabled ? () => void handleOpenOrCreateToday() : undefined}
          onOpenTasks={() => deferAfterModalClose(() => setOpenTasksOpen(true))}
          onPageSettings={
            selectedNode
              ? () => {
                  const targetId = selectedNode.id;
                  deferAfterModalClose(() => {
                    setPageSettingsInitialTab("general");
                    setPageSettingsNodeId(targetId);
                  });
                }
              : undefined
          }
          onOpenGraph={() => deferAfterModalClose(() => setGraphOpen(true))}
          onOpenBookmarks={() => deferAfterModalClose(() => setBookmarksOpen(true))}
          onOpenActivity={() => deferAfterModalClose(() => setActivityOpen(true))}
          onOpenVaultHealth={() => deferAfterModalClose(() => setVaultHealthOpen(true))}
          onOpenModelsManager={(opts) =>
            deferAfterModalClose(() =>
              setModelsManagerState({
                open: true,
                openNew: opts?.openNew,
                editModelName: opts?.editModelName ?? null,
              }),
            )
          }
          onOpenAutomations={() => deferAfterModalClose(() => setWorkspaceAutomationsOpen(true))}
          onOpenTrash={() => deferAfterModalClose(() => setTrashOpen(true))}
          onOpenServerAdmin={() => deferAfterModalClose(() => setServerAdminOpen(true))}
          onOpenAppSettings={() => deferAfterModalClose(() => setSettingsOpen(true))}
          onSwitchVault={() => deferAfterModalClose(() => setVaultSheetOpen(true))}
          onRunAutomation={(auto) => {
            const targetItemId = selectedNode?.id;
            deferAfterModalClose(() => triggerAutomation(auto.id, targetItemId));
          }}
        />
      )}

      {modelsManagerState.open && (
        <ModelsManagerModal
          visible={modelsManagerState.open}
          models={models}
          formsByModelId={formsByModelId}
          allNodes={nodes}
          isViewer={isViewer}
          initialOpenNew={Boolean(modelsManagerState.openNew)}
          initialEditModelName={modelsManagerState.editModelName ?? null}
          onClose={() => setModelsManagerState({ open: false })}
          onSaveModel={handleSaveModel}
          onDeleteModel={handleDeleteModel}
        />
      )}

      {workspaceAutomationsMounted && (
        <WorkspaceAutomationsModal
          visible={workspaceAutomationsOpen}
          onClose={() => setWorkspaceAutomationsOpen(false)}
          allNodes={nodes}
          allBlocks={blocks}
          runningAutomationKey={runningAutomationKey}
          isViewer={isViewer}
          onRunAutomation={(autoId) => {
            const blk = blocks.find((b) => b.id === autoId && b.kind === "automation");
            const parsed = blk ? parseAutomationBlock(blk) : null;
            if (
              parsed &&
              (automationNeedsInputs(parsed) ||
                parsed.inputs.length > 0 ||
                Boolean(parsed.trigger?.secret))
            ) {
              setWorkspaceAutomationsOpen(false);
              deferAfterModalClose(() => triggerAutomation(autoId));
            } else {
              triggerAutomation(autoId);
            }
          }}
          onToggleAutomation={(blk, nextEnabled) => {
            const parsed = parseAutomationBlock(blk);
            if (!parsed?.rawJson) return;
            const cfg = parseFlatDcf(blk.config_dcf);
            cfg.automation_json = JSON.stringify({ ...parsed.rawJson, enabled: nextEnabled });
            void handleUpdateBlock({ ...blk, config_dcf: encodeFlatDcf(cfg) });
          }}
          onOpenPageAutomations={(hostNode) => {
            const targetId = hostNode.id;
            deferAfterModalClose(() => {
              setPageSettingsInitialTab("automations");
              setPageSettingsNodeId(targetId);
            });
          }}
        />
      )}

      {runReportBlock !== null && (
        <RunReportModal
          visible={runReportBlock !== null}
          server={activeServer}
          workspaceId={activeWsId}
          reportBlock={runReportBlock}
          allNodes={nodes}
          allBlocks={blocks}
          onClose={() => setRunReportBlock(null)}
          onNotify={(msg) => showToast(msg, "ok")}
        />
      )}

      {bookmarksOpen && (
        <BookmarksModal
          visible={bookmarksOpen}
          onClose={() => setBookmarksOpen(false)}
          bookmarks={bookmarks}
          onChangeBookmarks={handleChangeBookmarks}
          nodes={nodes}
          activeNode={selectedNode}
          isViewer={isViewer}
          onOpenNode={(n) => openNodeInCurrentTab(n.id)}
          onOpenBookmarkHeading={(nodeId, subpath) => {
            openNodeInCurrentTab(nodeId);
            if (subpath) requestScrollToHeading(subpath);
          }}
          onOpenBookmarkSearch={(query) => {
            deferAfterModalClose(() => {
              setSearchInitialQuery(query);
              setSearchOpen(true);
            });
          }}
        />
      )}

      {graphOpen && (
        <KnowledgeGraphModal
          visible={graphOpen}
          onClose={() => setGraphOpen(false)}
          allNodes={nodes}
          currentNodeId={selectedNodeId}
          onOpenNode={(n) => openNodeInCurrentTab(n.id)}
          onOpenWikilink={(target) => {
            setGraphOpen(false);
            deferAfterModalClose(() => handleOpenWikilink(target));
          }}
        />
      )}

      {activityOpen && (
        <ActivityFeedModal
          visible={activityOpen}
          onClose={() => setActivityOpen(false)}
          server={activeServer}
          wsId={activeWsId}
          nodes={nodes}
          onOpenNode={(n) => openNodeInCurrentTab(n.id)}
        />
      )}

      {vaultHealthOpen && (
        <VaultHealthModal
          visible={vaultHealthOpen}
          onClose={() => setVaultHealthOpen(false)}
          allNodes={nodes}
          allBlocks={blocks}
          isViewer={isViewer}
          onOpenNode={(n) => openNodeInCurrentTab(n.id)}
          onCreatePage={async (title) => {
            await handleCreatePage({ title, body_md: "" });
          }}
        />
      )}

      {activeConflict !== null &&
        !vaultSheetOpen &&
        !captureOpen &&
        !searchOpen &&
        pageSettingsNodeId === null &&
        !paletteOpen &&
        !bookmarksOpen &&
        !workspaceAutomationsOpen &&
        runReportBlock === null &&
        !graphOpen &&
        !activityOpen &&
        !vaultHealthOpen &&
        !serverAdminOpen &&
        !settingsOpen &&
        !trashOpen &&
        !connectSheetOpen &&
        pendingAutomation === null && (
        <ConflictDiffModal
          visible={activeConflict !== null}
          conflict={activeConflict.conflict}
          queueCount={conflictQueue.length}
          crossVaultLabel={
            !activeServer ||
            activeWsId <= 0 ||
            activeConflict.mutation.serverId !== activeServer.id ||
            activeConflict.mutation.vault !== activeServer.activeVault ||
            activeConflict.mutation.wsId !== activeWsId
              ? describeMutationScope(activeConflict.mutation)
              : null
          }
          onSwitchToConflictVault={() => {
            void Haptics.selectionAsync();
            switchToConflictScope(activeConflict.mutation);
          }}
          onClose={() => {
            setDismissedConflicts((prev) => {
              if (prev.some((item) => item.mutation.id === activeConflict.mutation.id)) return prev;
              return [...prev, activeConflict];
            });
            setConflictQueue((prev) =>
              prev.filter((item) => item.mutation.id !== activeConflict.mutation.id),
            );
          }}
          onMutationRevUpdated={(id, nextRev) =>
            setConflictQueue((prev) =>
              prev.map((item) =>
                item.mutation.id === id
                  ? { ...item, mutation: { ...item.mutation, rev: nextRev } }
                  : item,
              ),
            )
          }
          onResolve={async (choice, c) => {
            const targetMutation = activeConflict.mutation;
            // TM14: Keep cross-vault conflicts queued with an explicit Switch Vault CTA instead of dropping them
            if (
              !activeServer ||
              activeWsId <= 0 ||
              targetMutation.serverId !== activeServer.id ||
              targetMutation.vault !== activeServer.activeVault ||
              targetMutation.wsId !== activeWsId
            ) {
              const targetLabel = describeMutationScope(targetMutation);
              setDismissedConflicts((prev) =>
                prev.some((item) => item.mutation.id === targetMutation.id)
                  ? prev
                  : [...prev, activeConflict],
              );
              setConflictQueue((prev) =>
                prev.filter((item) => item.mutation.id !== targetMutation.id),
              );
              showToast(`Conflict belongs to ${targetLabel}`, "info", {
                label: "Switch Vault",
                onPress: () => switchToConflictScope(targetMutation),
              });
              return;
            }
            const rawPatch = (c.localPatch ?? {}) as {
              title?: string;
              body_md?: string;
              view_mode?: string;
              parent_id?: number | null;
              models?: string[];
              props?: Record<string, PropValue | null>;
            };

            if (choice === "local") {
              const fullLocalPatch: {
                title?: string;
                body_md?: string;
                view_mode?: string;
                parent_id?: number | null;
                models?: string[];
                props?: Record<string, PropValue | null>;
              } = {};
              if (rawPatch.title !== undefined) fullLocalPatch.title = rawPatch.title;
              if (rawPatch.body_md !== undefined) fullLocalPatch.body_md = rawPatch.body_md;
              if (rawPatch.view_mode !== undefined) fullLocalPatch.view_mode = rawPatch.view_mode;
              if (rawPatch.parent_id !== undefined) fullLocalPatch.parent_id = rawPatch.parent_id;
              if (rawPatch.models !== undefined) fullLocalPatch.models = rawPatch.models;
              if (rawPatch.props !== undefined) fullLocalPatch.props = rawPatch.props;
              if (Object.keys(fullLocalPatch).length === 0) {
                fullLocalPatch.body_md = c.localBody;
              }
              try {
                await handleSavePatch(c.nodeId, fullLocalPatch, {
                  baseUpdatedAtOverride: c.remoteUpdatedAt,
                  resolveConflict: true,
                });
                await removeMutation(targetMutation.id, targetMutation.rev);
                showToast("Kept your version", "ok");
              } catch (saveErr) {
                if (isNetworkOrTransientError(saveErr) && !(saveErr instanceof QueuePersistenceError)) {
                  // Mutation was updated in queue with baseUpdatedAt = c.remoteUpdatedAt and status = "pending"
                  showToast("Kept your version offline — will sync when online", "info");
                } else {
                  throw saveErr;
                }
              }
            } else if (choice === "remote") {
              const resolvedRemote: TrackrNode | null = c.remoteNode
                ? { ...c.remoteNode, body_omitted: false }
                : null;
              const nextBody = resolvedRemote ? resolvedRemote.body_md : c.remoteBody;
              setNodeBody(
                c.nodeId,
                nextBody,
                resolvedRemote?.updated_at || c.remoteUpdatedAt || "",
              );
              setNodes((prev) => {
                const next = prev.map((n) => {
                  if (n.id !== c.nodeId) return n;
                  if (resolvedRemote) return resolvedRemote;
                  return {
                    ...n,
                    body_md: c.remoteBody,
                    updated_at: c.remoteUpdatedAt,
                    body_omitted: false,
                  };
                });
                if (activeServer && activeWsId > 0 && lastBootstrapRef.current) {
                  const updatedTarget = next.find((n) => n.id === c.nodeId);
                  if (updatedTarget) {
                    void appendCachedDelta(
                      activeServer.id,
                      activeServer.activeVault,
                      activeWsId,
                      {
                        upsertNodes: [updatedTarget],
                        updatedAt: updatedTarget.updated_at || new Date().toISOString(),
                      },
                      activeServer.username,
                    );
                  }
                }
                return next;
              });
              if (resolvedRemote) {
                setCollectionRowsByBlockId((prev) => {
                  const next = { ...prev };
                  let mutated = false;
                  for (const [bid, list] of Object.entries(next)) {
                    if (list.some((r) => r.id === c.nodeId)) {
                      next[Number(bid)] = list.map((r) =>
                        r.id === c.nodeId ? resolvedRemote : r,
                      );
                      mutated = true;
                    }
                  }
                  return mutated ? next : prev;
                });
                if (activeServer && activeWsId > 0) {
                  await updateCachedNodeBody(
                    activeServer.id,
                    activeServer.activeVault,
                    activeWsId,
                    resolvedRemote,
                    activeServer.username,
                  );
                }
              }
              await removeMutation(targetMutation.id, targetMutation.rev);
              showToast("Kept server version", "info");
            } else {
              // Merge: only combine body_md if local body actually changed vs remote body,
              // and cleanly merge non-body localPatch fields onto the remote node.
              const mergedPatch: {
                title?: string;
                body_md?: string;
                view_mode?: string;
                parent_id?: number | null;
                models?: string[];
                props?: Record<string, PropValue | null>;
              } = {};
              if (rawPatch.title !== undefined && rawPatch.title !== c.remoteNode?.title) {
                mergedPatch.title = rawPatch.title;
              }
              if (
                rawPatch.view_mode !== undefined &&
                rawPatch.view_mode !== c.remoteNode?.view_mode
              ) {
                mergedPatch.view_mode = rawPatch.view_mode;
              }
              if (
                rawPatch.parent_id !== undefined &&
                rawPatch.parent_id !== c.remoteNode?.parent_id
              ) {
                mergedPatch.parent_id = rawPatch.parent_id;
              }
              if (Array.isArray(rawPatch.models)) {
                mergedPatch.models = Array.from(
                  new Set([...(c.remoteNode?.models ?? []), ...rawPatch.models]),
                );
              }
              if (rawPatch.props && Object.keys(rawPatch.props).length > 0) {
                mergedPatch.props = rawPatch.props;
              }
              const localBodyChanged =
                typeof rawPatch.body_md === "string" && rawPatch.body_md !== c.remoteBody;
              if (localBodyChanged) {
                const remoteTrim = c.remoteBody.trim();
                const localTrim = rawPatch.body_md!.trim();
                if (!remoteTrim) {
                  mergedPatch.body_md = rawPatch.body_md!;
                } else if (!localTrim) {
                  mergedPatch.body_md = c.remoteBody;
                } else {
                  mergedPatch.body_md = `${c.remoteBody}\n\n---\n\n${rawPatch.body_md!}`;
                }
              }
              if (Object.keys(mergedPatch).length > 0) {
                try {
                  await handleSavePatch(c.nodeId, mergedPatch, {
                    baseUpdatedAtOverride: c.remoteUpdatedAt,
                    resolveConflict: true,
                  });
                  await removeMutation(targetMutation.id, targetMutation.rev);
                  showToast("Saved merged version", "ok");
                } catch (saveErr) {
                  if (isNetworkOrTransientError(saveErr) && !(saveErr instanceof QueuePersistenceError)) {
                    showToast("Saved merged version offline — will sync when online", "info");
                  } else {
                    throw saveErr;
                  }
                }
              } else {
                await removeMutation(targetMutation.id, targetMutation.rev);
                showToast("Saved merged version", "ok");
              }
            }

            setConflictQueue((prev) =>
              prev.filter((item) => item.mutation.id !== targetMutation.id),
            );
            setDismissedConflicts((prev) =>
              prev.filter((item) => item.mutation.id !== targetMutation.id),
            );
            void liveSync.refreshPendingCount();
          }}
        />
      )}

      {serverAdminOpen && (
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
      )}

      {settingsMounted && (
        <SettingsModal
          visible={settingsOpen}
          servers={servers}
          activeServer={activeServer}
          connected={connected}
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          activeWsId={activeWsId}
          isViewer={isViewer}
          onSelectWorkspace={(ws) => handleSwitchWorkspace(ws.id)}
          onCreateWorkspace={handleCreateWorkspace}
          onRenameWorkspace={handleRenameWorkspace}
          onDeleteWorkspace={handleDeleteWorkspace}
          onClose={() => setSettingsOpen(false)}
          onSelectServer={handleSelectServer}
          onSwitchVault={handleSwitchVault}
          onAddServer={() => setConnectSheetOpen(true)}
          onRemoveServer={handleRemoveServer}
          onServerUrlUpdated={handleServerUrlUpdated}
          onUpdateServerUrls={handleUpdateServerUrls}
          onToggleCleartextFallback={handleToggleCleartextFallback}
          onOpenServerAdmin={() => setServerAdminOpen(true)}
          onCacheCleared={() => {
            clearNodeBodies();
          }}
          onDownloadVaultOffline={handleDownloadVaultOffline}
          pendingOfflineCount={pendingOfflineCount}
          pendingByVault={liveSync.pendingByVault}
          conflictsByVault={liveSync.conflictsByVault}
          totalServerPendingCount={liveSync.totalServerPendingCount}
          onSyncAllVaults={() => {
            void liveSync.syncAllVaults().then(() => {
              showToast("Synced pending vault edits", "ok");
            });
          }}
          onPendingEditsCleared={() => {
            setConflictQueue([]);
            setDismissedConflicts([]);
            void liveSync.refreshPendingCount();
          }}
        />
      )}

      {openTasksMounted && (
        <OpenTasksModal
          visible={openTasksOpen}
          nodes={nodes}
          isViewer={isViewer}
          onClose={() => setOpenTasksOpen(false)}
          onOpenNode={(n) => openNodeInCurrentTab(n.id)}
          onToggleCheckboxTask={handleToggleOpenTaskCheckbox}
          onCompleteNodeTask={handleCompleteOpenTaskNode}
          onReopenNodeTask={handleReopenOpenTaskNode}
          onQuickAddTask={handleQuickAddOpenTask}
          quickAddTargetLabel={
            resolveQuickTaskTarget()?.title || (dailyNotesEnabled ? todayIso() : "Inbox")
          }
        />
      )}

      {trashMounted && (
        <TrashModal
          visible={trashOpen}
          trashedNodes={trashedNodes}
          allNodes={nodes}
          server={activeServer}
          wsId={activeWsId}
          isViewer={isViewer}
          isVaultOwner={isVaultOwner}
          onClose={() => setTrashOpen(false)}
          onRefresh={handleRefreshActive}
          onRestore={(n) => void handleRestoreNode(n)}
          onPurge={(n) => void handlePurgeNode(n)}
          onRestoreBlock={async (blk) => {
            await trackrApi.restoreBlock(activeServer, activeWsId, blk.id);
            void loadVault(activeServer, activeWsId || undefined, { silent: true });
          }}
          onPurgeBlock={async (blk) => {
            await trackrApi.purgeBlock(activeServer, activeWsId, blk.id);
            void loadVault(activeServer, activeWsId || undefined, { silent: true });
          }}
          onEmptyTrash={() => handleEmptyTrash()}
        />
      )}

      {connectSheetMounted && (
        <BottomSheet
          visible={connectSheetOpen}
          onClose={() => {
            setConnectSheetOpen(false);
            setConnectReauthServer(null);
          }}
          heightFraction={0.9}
        >
          <ConnectScreen
            servers={servers}
            activeServerId={activeServerId}
            connected={connected}
            reauthServer={connectReauthServer}
            onSelectServer={handleSelectServer}
            onServerSaved={handleServerSaved}
            onRemoveServer={handleRemoveServer}
            onServerUrlUpdated={handleServerUrlUpdated}
            onStartLocalVault={() => void handleStartLocalVault()}
            onClose={() => {
              setConnectSheetOpen(false);
              setConnectReauthServer(null);
            }}
          />
        </BottomSheet>
      )}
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
    height: 112,
    left: 0,
    width: 14,
    zIndex: 10,
  },
  rightEdgeSwipeCatcher: {
    position: "absolute",
    top: 0,
    height: 112,
    right: 0,
    width: 14,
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
  toastActionBtn: {
    marginLeft: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  toastActionTxt: {
    fontSize: 12.5,
    fontWeight: "700",
  },
});
