import * as Clipboard from "expo-clipboard";
import type { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { openSafeExternalUrl, trackrApi, type ConnectionTestResult } from "./api";
import { AutomationEditorModal, type AutomationDraftV2 } from "./AutomationEditorModal";
import {
  getMobileStarterRecipesForConnection,
  MOBILE_AUTOMATION_RECIPES,
  type MobileAutomationRecipe,
  type MobileConnectionStarterRecipe,
} from "./automationRecipes";
import { BottomSheet } from "./BottomSheet";
import { cleanupTempExportFile, writeTempExportFile } from "./cache";
import { findInputKind, findOutputKind, syncIntegrationPacksToCatalog } from "./connectionCatalog";
import {
  MobileConnectionDetailStudio,
  MobileInputStudio,
  MobileOutputStudio,
  type MobileStudioActions,
} from "./ConnectionStudios";
import { IntegrationsHubView } from "./IntegrationsHubView";
import { MobilePageAclCard, MobilePublicFormsCard } from "./PageAclFormsCards";
import { MobilePublishPageStudio } from "./PublishStudioView";
import {
  IconArrowLeft,
  IconCanvas,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDatabase,
  IconEdit,
  IconFileText,
  IconGlobe,
  IconLayers,
  IconLock,
  IconMoreHorizontal,
  IconMove,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSliders,
  IconTrash,
  IconUpload,
  IconX,
  IconZap,
} from "./Icons";
import { ModelEditorModal, type ModelEditorSavePayload } from "./ModelEditorModal";
import { ReportStudioModal } from "./ReportStudioModal";
import { useTheme } from "./theme";
import {
  automationHasReportStep,
  defaultPagePolicy,
  encodeFlatDcf,
  encodePagePolicy,
  formatRelativeDate,
  formatTemplateNodeDisplayName,
  getActiveTemplatesFolderId,
  isBackingList,
  isCollectionBlock,
  isLegacyTemplateNode,
  isTemplateNode,
  isTemplatesFolderNode,
  isTrashedNode,
  listSelectableTemplates,
  pageViewOf,
  parseAutomationBlock,
  parseCsvStrings,
  parseFlatDcf,
  parsePagePolicy,
  parseReportBlock,
  resolvePagePolicy,
  splitModelName,
  type Automation,
  type AutomationRun,
  type AutomationRunFile,
  type ConnectionAuthKind,
  type ConnectionInfo,
  type ConnectionInputDef,
  type ConnectionOutputDef,
  type ConnectionProvider,
  type IntegrationPackInfo,
  type Model,
  type ModelForm,
  type PageBlock,
  type PagePolicy,
  type PageView,
  type PropValue,
  type SavedServer,
  type SecretInfo,
  type TrackrNode,
} from "./types";

export type PageSettingsTab =
  | "general"
  | "publish"
  | "models"
  | "import"
  | "automations"
  | "connections"
  | "reports"
  | "permissions";

type PageSettingsSection = PageSettingsTab | "more";
type PrimaryMobileTabId = "general" | "publish" | "permissions" | "automations" | "more";

export function getConnectionBadgeStatus(c: Pick<ConnectionInfo, "status" | "has_token" | "auth_kind">): {
  kind: "error" | "connected" | "needs_signin";
  label: string;
} {
  if (c.status === "error") return { kind: "error", label: "Error" };
  const isConnected =
    c.status === "connected" ||
    (c.status !== "disconnected" && (Boolean(c.has_token) || c.auth_kind === "none"));
  if (isConnected) return { kind: "connected", label: "Connected" };
  return { kind: "needs_signin", label: "Needs sign-in" };
}

export interface PageSettingsModalProps {
  visible: boolean;
  initialTab?: PageSettingsTab;
  server: SavedServer;
  workspaceId: number;
  page: TrackrNode | null;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  models: Model[];
  formsByModelId: Record<string, ModelForm>;
  runningAutomationKey?: string | null;
  onClose: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onSavePatch: (
    nodeId: number,
    patch: {
      title?: string;
      body_md?: string;
      view_mode?: string;
      parent_id?: number | null;
      props?: Record<string, PropValue | null>;
    },
  ) => Promise<void>;
  onChangePageView: (node: TrackrNode, target: PageView) => Promise<void>;
  onSaveAsTemplate: (node: TrackrNode) => Promise<void>;
  onSaveModel?: (payload: ModelEditorSavePayload) => Promise<void>;
  onDeleteModel?: (model: Model) => Promise<void>;
  onTrashNode: (node: TrackrNode) => void;
  onUpdateBlock: (block: PageBlock) => Promise<void> | void;
  onCreateBlock: (containerId: number, kind: string, configDcf: string) => Promise<void>;
  onTrashBlock: (block: PageBlock) => void;
  onRunAutomation: (automationId: number, opts?: { filename?: string }) => void;
  onBulkImport: (
    entries: Array<{ title: string; body_md: string; props: Record<string, PropValue> }>,
    opts: { parentId: number; targetModel?: string; targetCollectionTag?: string },
  ) => Promise<void>;
  onRefreshVault: () => Promise<void>;
  onNotify?: (msg: string) => void;
  isViewer?: boolean;
  isVaultOwner?: boolean;
}

function parseBulkText(
  raw: string,
): Array<{ title: string; body_md: string; props: Record<string, PropValue> }> {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const out: Array<{ title: string; body_md: string; props: Record<string, PropValue> }> = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const title = String(
        rec.title ?? rec.name ?? rec.subject ?? rec.label ?? rec.id ?? "Imported Page",
      ).trim();
      const body_md = String(rec.body_md ?? rec.body ?? rec.description ?? rec.notes ?? "");
      const props: Record<string, PropValue> = {};
      for (const [k, v] of Object.entries(rec)) {
        if (["title", "name", "body_md", "body", "description", "notes"].includes(k)) continue;
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          props[k] = v;
        }
      }
      out.push({ title: title || "Imported Page", body_md, props });
    }
    return out;
  }

  // Simple CSV parser (comma-separated, supports quotes)
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseRow = (line: string): string[] => {
    const cells: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  };

  const headers = parseRow(lines[0]);
  const titleIdx = headers.findIndex((h) => /^title$|^name$/i.test(h));
  const bodyIdx = headers.findIndex((h) => /^body$|^body_md$|^notes$|^description$/i.test(h));
  const out: Array<{ title: string; body_md: string; props: Record<string, PropValue> }> = [];

  for (let i = 1; i < lines.length; i++) {
    const vals = parseRow(lines[i]);
    if (vals.every((v) => !v)) continue;
    const tIdx = titleIdx >= 0 ? titleIdx : 0;
    const title = vals[tIdx] || `Row ${i}`;
    const body_md = bodyIdx >= 0 ? vals[bodyIdx] || "" : "";
    const props: Record<string, PropValue> = {};
    headers.forEach((h, idx) => {
      if (!h || idx === tIdx || idx === bodyIdx) return;
      const v = vals[idx];
      if (v !== undefined && v !== "") props[h] = v;
    });
    out.push({ title, body_md, props });
  }
  return out;
}

export function PageSettingsModal({
  visible,
  initialTab = "general",
  server,
  workspaceId,
  page,
  allNodes,
  allBlocks,
  models,
  formsByModelId,
  runningAutomationKey,
  onClose,
  onOpenNode,
  onSavePatch,
  onChangePageView,
  onSaveAsTemplate,
  onSaveModel,
  onDeleteModel,
  onTrashNode,
  onUpdateBlock,
  onCreateBlock,
  onTrashBlock,
  onRunAutomation,
  onBulkImport,
  onRefreshVault,
  onNotify,
  isViewer = false,
  isVaultOwner,
}: PageSettingsModalProps) {
  const { theme } = useTheme();
  const effectiveIsVaultOwner = useMemo(() => {
    if (typeof isVaultOwner === "boolean") return isVaultOwner;
    if (server.mode === "single") return true;
    const v = server.vaults.find((x) => x.name === server.activeVault);
    return !v?.role || v.role === "owner" || v.role === "admin";
  }, [isVaultOwner, server.mode, server.vaults, server.activeVault]);
  const canManageOwnerSettings = effectiveIsVaultOwner && !isViewer;

  const [section, setSection] = useState<PageSettingsSection>(
    initialTab === "connections" ? "automations" : initialTab,
  );
  const [autoAdvancedOpen, setAutoAdvancedOpen] = useState(initialTab === "connections");
  const tabScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const bodyScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const tabLayoutsRef = useRef<Record<string, { x: number; width: number }>>({});
  const tabBarWidthRef = useRef(0);

  const primaryTabFor = (sec: PageSettingsSection): PrimaryMobileTabId => {
    if (sec === "models" || sec === "reports" || sec === "import" || sec === "more") return "more";
    if (sec === "connections") return "automations";
    return sec;
  };

  const centerTab = useCallback((tabId: PageSettingsSection, animated = true) => {
    const primary =
      tabId === "models" || tabId === "reports" || tabId === "import" || tabId === "more"
        ? "more"
        : tabId === "connections"
          ? "automations"
          : tabId;
    const layout = tabLayoutsRef.current[primary];
    if (layout && tabBarWidthRef.current > 0) {
      const targetX = Math.max(0, layout.x - (tabBarWidthRef.current - layout.width) / 2);
      tabScrollRef.current?.scrollTo({ x: targetX, animated });
    }
  }, []);

  const selectSection = useCallback(
    (next: PageSettingsSection) => {
      void Haptics.selectionAsync();
      setSection(next);
      bodyScrollRef.current?.scrollTo({ y: 0, animated: false });
      centerTab(next, true);
    },
    [centerTab],
  );
  const [titleDraft, setTitleDraft] = useState(page?.title || "");
  const [savingGeneral, setSavingGeneral] = useState(false);
  const [moveSheetOpen, setMoveSheetOpen] = useState(false);

  // Studio sub-views (Model, Automation, Report) rendered inline inside PageSettingsModal's single Modal
  const [activeSubModal, setActiveSubModal] = useState<null | "model" | "automation" | "report">(null);
  const [editingModel, setEditingModel] = useState<Model | null>(null);
  const [editingAutoBlock, setEditingAutoBlock] = useState<PageBlock | null>(null);
  const [editingAutoDraft, setEditingAutoDraft] = useState<AutomationDraftV2 | null>(null);
  const [editingReportBlock, setEditingReportBlock] = useState<PageBlock | null>(null);
  const studioBackHandlerRef = useRef<(() => boolean) | null>(null);
  const registerStudioBackHandler = useCallback((handler: (() => boolean) | null) => {
    studioBackHandlerRef.current = handler;
  }, []);

  useEffect(() => {
    if (!visible) {
      studioBackHandlerRef.current = null;
      setActiveSubModal(null);
      setMoveSheetOpen(false);
      setReportRunPrompt(null);
    }
  }, [visible]);

  const openSubModal = (kind: "model" | "automation" | "report") => {
    studioBackHandlerRef.current = null;
    setActiveSubModal(kind);
  };

  const closeSubModal = () => {
    studioBackHandlerRef.current = null;
    setActiveSubModal(null);
  };

  const handleRequestClose = () => {
    if (moveSheetOpen) {
      setMoveSheetOpen(false);
      return;
    }
    if (reportRunPrompt !== null) {
      setReportRunPrompt(null);
      return;
    }
    if (activeSubModal !== null) {
      if (studioBackHandlerRef.current?.()) {
        return;
      }
      closeSubModal();
      return;
    }
    if (section === "automations" && autoSubTab === "inputs" && studioInput.open) {
      setStudioInput({ def: null, open: false });
      return;
    }
    if (section === "automations" && autoSubTab === "outputs" && studioOutput.open) {
      setStudioOutput({ def: null, open: false });
      return;
    }
    if (section === "automations" && autoSubTab === "connections" && integrationsHubOpen) {
      setIntegrationsHubOpen(false);
      return;
    }
    if (section === "automations" && autoSubTab === "connections" && activeConnectionStudioName) {
      setActiveConnectionStudioName(null);
      return;
    }
    onClose();
  };

  // Import tab
  const [bulkText, setBulkText] = useState("");
  const [bulkTargetColId, setBulkTargetColId] = useState("__root__");
  const [bulkTargetModel, setBulkTargetModel] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkStatus, setBulkStatus] = useState("");

  // Automations tab
  const [autoSubTab, setAutoSubTab] = useState<
    "list" | "recipes" | "inputs" | "outputs" | "connections" | "secrets"
  >("list");
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [installingRecipeId, setInstallingRecipeId] = useState<string | null>(null);
  const [justConnectedBanner, setJustConnectedBanner] = useState<{
    name: string;
    provider: string;
  } | null>(null);
  const [reportRunPrompt, setReportRunPrompt] = useState<Automation | null>(null);
  const [reportRunFilename, setReportRunFilename] = useState("");
  const [downloadingFileUrl, setDownloadingFileUrl] = useState<string | null>(null);

  // Connection Studios (Inputs / Outputs / Live Resources / Integration Packs)
  const [connectionInputs, setConnectionInputs] = useState<ConnectionInputDef[]>([]);
  const [connectionOutputs, setConnectionOutputs] = useState<ConnectionOutputDef[]>([]);
  const [integrationPacks, setIntegrationPacks] = useState<IntegrationPackInfo[]>([]);
  const [integrationsHubOpen, setIntegrationsHubOpen] = useState(false);
  const [activeConnectionStudioName, setActiveConnectionStudioName] = useState<string | null>(null);
  const [studioInput, setStudioInput] = useState<{ def: ConnectionInputDef | null; open: boolean }>({
    def: null,
    open: false,
  });
  const [studioOutput, setStudioOutput] = useState<{ def: ConnectionOutputDef | null; open: boolean }>({
    def: null,
    open: false,
  });

  // Secrets state
  const [secrets, setSecrets] = useState<SecretInfo[]>([]);
  const [loadingSecrets, setLoadingSecrets] = useState(false);
  const [secretName, setSecretName] = useState("");
  const [secretVal, setSecretVal] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);

  // Managed Connections state
  const [connections, setConnections] = useState<ConnectionInfo[]>([]);
  const [loadingConns, setLoadingConns] = useState(false);
  const [connFormOpen, setConnFormOpen] = useState(false);
  const [connName, setConnName] = useState("Outlook");
  const [connProvider, setConnProvider] = useState<string>("outlook");
  const [connAuthKind, setConnAuthKind] = useState<ConnectionAuthKind>("oauth2");
  const [connClientId, setConnClientId] = useState("");
  const [connClientSecret, setConnClientSecret] = useState("");
  const [connAuthorizeUrl, setConnAuthorizeUrl] = useState(
    "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
  );
  const [connTokenUrl, setConnTokenUrl] = useState(
    "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  );
  const [connScopes, setConnScopes] = useState(
    "offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite",
  );
  const [connAccessToken, setConnAccessToken] = useState("");
  const [savingConn, setSavingConn] = useState(false);
  const [testingConnName, setTestingConnName] = useState<string | null>(null);
  const [connTestResults, setConnTestResults] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});

  // Permissions tab
  const [customPermMode, setCustomPermMode] = useState(false);
  const [permDraft, setPermDraft] = useState<PagePolicy>(() => defaultPagePolicy());
  const [permUsersText, setPermUsersText] = useState("");
  const [savingPerms, setSavingPerms] = useState(false);

  useEffect(() => {
    if (visible) {
      const targetSec: PageSettingsTab =
        initialTab === "connections" ? "automations" : initialTab;
      setSection(targetSec);
      bodyScrollRef.current?.scrollTo({ y: 0, animated: false });
      centerTab(targetSec, false);
      if (page) setTitleDraft(page.title || "");
      setBulkTargetColId("__root__");
      setBulkStatus("");
      setAutoSubTab(initialTab === "connections" ? "connections" : "list");
      setAutoAdvancedOpen(initialTab === "connections");
      setConnFormOpen(false);
      setActiveConnectionStudioName(null);
      setIntegrationsHubOpen(false);
      setStudioInput({ def: null, open: false });
      setStudioOutput({ def: null, open: false });
      setEditingAutoDraft(null);
      setConnTestResults({});
    }
  }, [visible, initialTab, page?.id]);

  const directPolicy = useMemo(() => (page ? parsePagePolicy(page) : null), [page]);
  const parentResolved = useMemo(
    () => (page ? resolvePagePolicy(page.parent_id, allNodes) : { policy: null, sourceNode: null, isDirect: false }),
    [page, allNodes],
  );
  const directPolicyRef = useRef(directPolicy);
  directPolicyRef.current = directPolicy;
  const parentPolicyRef = useRef(parentResolved.policy);
  parentPolicyRef.current = parentResolved.policy;
  const permInitKeyRef = useRef<string>("");

  useEffect(() => {
    if (!visible || !page) {
      if (!visible) permInitKeyRef.current = "";
      return;
    }
    const nextKey = String(page.id);
    if (permInitKeyRef.current === nextKey) return;
    permInitKeyRef.current = nextKey;

    const curDirect = directPolicyRef.current;
    if (curDirect) {
      setCustomPermMode(true);
      setPermDraft(curDirect);
      setPermUsersText(curDirect.automation.users.join(", "));
    } else {
      const base = parentPolicyRef.current ?? defaultPagePolicy();
      setCustomPermMode(false);
      setPermDraft(base);
      setPermUsersText(base.automation.users.join(", "));
    }
  }, [visible, page?.id]);

  const { nodesById, modelItemCounts } = useMemo(() => {
    const byId = new Map<number, TrackrNode>();
    const counts = new Map<string, number>();
    if (!visible) return { nodesById: byId, modelItemCounts: counts };
    for (const n of allNodes) {
      byId.set(n.id, n);
      if (isTrashedNode(n) || isTemplateNode(n)) continue;
      for (const mName of n.models) {
        counts.set(mName, (counts.get(mName) ?? 0) + 1);
      }
    }
    return { nodesById: byId, modelItemCounts: counts };
  }, [visible, allNodes]);

  const pageBlocks = useMemo(
    () => (page ? allBlocks.filter((b) => b.container_id === page.id) : []),
    [allBlocks, page],
  );

  const localCollections = useMemo(
    () =>
      pageBlocks.filter(isCollectionBlock).map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        return {
          block: b,
          id: b.id,
          title: cfg.title || "Collection",
          tag: cfg.collection_tag || "",
        };
      }),
    [pageBlocks],
  );

  const pageAutomations = useMemo<Array<{ block: PageBlock; auto: Automation }>>(() => {
    if (!page) return [];
    const out: Array<{ block: PageBlock; auto: Automation }> = [];
    for (const b of allBlocks) {
      if (b.kind !== "automation" || b.container_id !== page.id) continue;
      const parsed = parseAutomationBlock(b);
      if (parsed) out.push({ block: b, auto: parsed });
    }
    return out;
  }, [allBlocks, page]);

  const pageReports = useMemo(() => {
    if (!page) return [];
    const out: Array<{ block: PageBlock; summary: NonNullable<ReturnType<typeof parseReportBlock>> }> = [];
    for (const b of allBlocks) {
      if (b.kind !== "report" || b.container_id !== page.id) continue;
      const summary = parseReportBlock(b);
      if (summary) out.push({ block: b, summary });
    }
    return out;
  }, [allBlocks, page]);

  const templates = useMemo(
    () => listSelectableTemplates(allNodes, allBlocks),
    [allNodes, allBlocks],
  );

  const validParents = useMemo(() => {
    if (!page) return [];
    // Exclude self and descendants
    const descendants = new Set<number>([page.id]);
    let added = true;
    while (added) {
      added = false;
      for (const n of allNodes) {
        if (n.parent_id !== null && descendants.has(n.parent_id) && !descendants.has(n.id)) {
          descendants.add(n.id);
          added = true;
        }
      }
    }
    const tplFolderId = getActiveTemplatesFolderId();
    return allNodes
      .filter(
        (n) =>
          !descendants.has(n.id) &&
          !isTrashedNode(n) &&
          !isLegacyTemplateNode(n) &&
          !isBackingList(n),
      )
      .sort((a, b) => {
        if (tplFolderId !== null) {
          if (a.id === tplFolderId) return -1;
          if (b.id === tplFolderId) return 1;
        }
        return (a.title || "").localeCompare(b.title || "");
      });
  }, [allNodes, page]);

  // Fetch recent automation runs when viewing Automations tab
  const loadRuns = async () => {
    if (!workspaceId) return;
    setLoadingRuns(true);
    try {
      const res = await trackrApi.listAutomationRuns(server, workspaceId, { limit: 25 });
      setRuns(res.runs ?? []);
    } catch {
      // ignore if endpoint unavailable
    } finally {
      setLoadingRuns(false);
    }
  };

  const loadConnections = async () => {
    if (!workspaceId) return;
    setLoadingConns(true);
    try {
      const res = await trackrApi.listConnections(server, workspaceId);
      setConnections(res.connections ?? []);
    } catch {
      // ignore if older server
    } finally {
      setLoadingConns(false);
    }
  };

  const loadSecrets = async () => {
    if (!workspaceId) return;
    setLoadingSecrets(true);
    try {
      const res = await trackrApi.listSecrets(server, workspaceId);
      setSecrets(res.secrets ?? []);
    } catch {
      // ignore if older server
    } finally {
      setLoadingSecrets(false);
    }
  };

  const loadConnectionStudios = async () => {
    if (!workspaceId) return;
    try {
      const [inRes, outRes, packRes] = await Promise.all([
        trackrApi.listConnectionInputs(server, workspaceId).catch(() => ({ inputs: [] })),
        trackrApi.listConnectionOutputs(server, workspaceId).catch(() => ({ outputs: [] })),
        trackrApi.listIntegrations(server, workspaceId).catch(() => ({ packs: [], registry_url: "" })),
      ]);
      setConnectionInputs(inRes.inputs ?? []);
      setConnectionOutputs(outRes.outputs ?? []);
      const packs = packRes.packs ?? [];
      setIntegrationPacks(packs);
      syncIntegrationPacksToCatalog(packs);
    } catch {
      // ignore if older server
    }
  };

  const studioActions: MobileStudioActions = useMemo(
    () => ({
      loadResources: async (connectionName: string, refresh = false) => {
        if (!workspaceId || !connectionName) return null;
        try {
          return await trackrApi.getConnectionResources(server, workspaceId, connectionName, refresh);
        } catch {
          return null;
        }
      },
      saveInput: async (id, payload) => {
        try {
          const saved = id
            ? await trackrApi.updateConnectionInput(server, workspaceId, id, payload)
            : await trackrApi.createConnectionInput(server, workspaceId, payload);
          await loadConnectionStudios();
          onNotify?.(`Saved input "${saved.name}"`);
          return saved;
        } catch (err) {
          Alert.alert(
            "Save input failed",
            err instanceof Error ? err.message : "Could not save input.",
          );
          return null;
        }
      },
      deleteInput: async (id) => {
        try {
          await trackrApi.deleteConnectionInput(server, workspaceId, id);
          await loadConnectionStudios();
          onNotify?.("Deleted input");
        } catch (err) {
          Alert.alert(
            "Delete failed",
            err instanceof Error ? err.message : "Could not delete input.",
          );
        }
      },
      testInput: async (payload) => {
        try {
          return await trackrApi.testConnectionInput(server, workspaceId, payload);
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : "Test fetch failed.",
          };
        }
      },
      saveOutput: async (id, payload) => {
        try {
          const saved = id
            ? await trackrApi.updateConnectionOutput(server, workspaceId, id, payload)
            : await trackrApi.createConnectionOutput(server, workspaceId, payload);
          await loadConnectionStudios();
          onNotify?.(`Saved output "${saved.name}"`);
          return saved;
        } catch (err) {
          Alert.alert(
            "Save output failed",
            err instanceof Error ? err.message : "Could not save output.",
          );
          return null;
        }
      },
      deleteOutput: async (id) => {
        try {
          await trackrApi.deleteConnectionOutput(server, workspaceId, id);
          await loadConnectionStudios();
          onNotify?.("Deleted output");
        } catch (err) {
          Alert.alert(
            "Delete failed",
            err instanceof Error ? err.message : "Could not delete output.",
          );
        }
      },
      testOutput: async (payload) => {
        try {
          return await trackrApi.testConnectionOutput(server, workspaceId, payload);
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : "Dry-run failed.",
          };
        }
      },
    }),
    [server, workspaceId],
  );

  useEffect(() => {
    if (visible && section === "automations") {
      void loadRuns();
      void loadConnections();
      void loadConnectionStudios();
      void loadSecrets();
    }
  }, [visible, section]);

  const handleSaveSecret = async () => {
    if (!canManageOwnerSettings) return;
    const clean = secretName.trim();
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(clean)) {
      Alert.alert("Invalid secret name", "Use letters, digits, _ - and . only.");
      return;
    }
    if (!secretVal.trim()) {
      Alert.alert("Value required", "Enter a secret value.");
      return;
    }
    setSavingSecret(true);
    try {
      await trackrApi.setSecret(server, workspaceId, clean, secretVal);
      setSecretName("");
      setSecretVal("");
      await loadSecrets();
      onNotify?.(`Saved secret "${clean}"`);
    } catch (err) {
      Alert.alert("Secret failed", err instanceof Error ? err.message : "Could not save secret.");
    } finally {
      setSavingSecret(false);
    }
  };

  const handleShareRunFile = async (file: AutomationRunFile) => {
    if (downloadingFileUrl) return;
    setDownloadingFileUrl(file.url);
    let out: File | null = null;
    try {
      const bytes = await trackrApi.downloadAuthenticatedBlob(server, file.url);
      const filename = file.filename || "report.pdf";
      out = await writeTempExportFile("run", filename, bytes);
      const mimeType = file.mime || "application/octet-stream";
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(out.uri, {
          mimeType,
          dialogTitle: filename,
        });
      } else {
        await Share.share({ url: out.uri, title: filename });
      }
    } catch (err) {
      Alert.alert("Download failed", err instanceof Error ? err.message : "Could not download file.");
    } finally {
      cleanupTempExportFile(out);
      setDownloadingFileUrl(null);
    }
  };

  const enabledProviderIds = useMemo(() => {
    if (integrationPacks.length === 0) {
      return ["ollama", "anthropic", "openai", "gemini", "outlook", "google", "github", "slack", "custom"];
    }
    const list = integrationPacks
      .filter((p) => (p.tier === "official" ? p.enabled : p.installed))
      .map((p) => p.id);
    if (!list.includes("custom")) list.push("custom");
    return list;
  }, [integrationPacks]);

  const applyConnPreset = (prov: string) => {
    setConnProvider(prov);
    const pack = integrationPacks.find((p) => p.id === prov);
    if (pack) {
      const cleanName = pack.name.replace(/[^A-Za-z0-9_.-]+/g, "") || pack.id;
      setConnName(cleanName);
      const auth = pack.manifest?.auth;
      const defAuth = auth?.default_kind;
      if (
        defAuth === "bearer" ||
        defAuth === "api_key" ||
        defAuth === "oauth2" ||
        defAuth === "none"
      ) {
        setConnAuthKind(defAuth);
      }
      setConnAuthorizeUrl(auth?.authorize_url || "");
      setConnTokenUrl(auth?.token_url || pack.manifest?.ai?.default_base_url || "");
      setConnScopes(auth?.scopes || pack.manifest?.ai?.default_model || "");
      return;
    }
    if (prov === "ollama") {
      setConnName("Ollama");
      setConnAuthKind("none");
      setConnAuthorizeUrl("");
      setConnTokenUrl("http://127.0.0.1:11434/v1");
      setConnScopes("llama3.2");
    } else if (prov === "anthropic") {
      setConnName("Claude");
      setConnAuthKind("api_key");
      setConnAuthorizeUrl("");
      setConnTokenUrl("https://api.anthropic.com");
      setConnScopes("claude-sonnet-4-5");
    } else if (prov === "openai") {
      setConnName("OpenAI");
      setConnAuthKind("bearer");
      setConnAuthorizeUrl("");
      setConnTokenUrl("https://api.openai.com/v1");
      setConnScopes("gpt-4o-mini");
    } else if (prov === "gemini") {
      setConnName("Gemini");
      setConnAuthKind("api_key");
      setConnAuthorizeUrl("");
      setConnTokenUrl("https://generativelanguage.googleapis.com");
      setConnScopes("gemini-2.5-flash");
    } else if (prov === "outlook") {
      setConnName("Outlook");
      setConnAuthKind("oauth2");
      setConnAuthorizeUrl("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
      setConnTokenUrl("https://login.microsoftonline.com/common/oauth2/v2.0/token");
      setConnScopes("offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite");
    } else if (prov === "google") {
      setConnName("Google");
      setConnAuthKind("oauth2");
      setConnAuthorizeUrl("https://accounts.google.com/o/oauth2/v2/auth");
      setConnTokenUrl("https://oauth2.googleapis.com/token");
      setConnScopes(
        "openid email https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/gmail.readonly",
      );
    } else if (prov === "github") {
      setConnName("GitHub");
      setConnAuthKind("bearer");
      setConnAuthorizeUrl("https://github.com/login/oauth/authorize");
      setConnTokenUrl("https://github.com/login/oauth/access_token");
      setConnScopes("repo read:user");
    } else if (prov === "slack") {
      setConnName("Slack");
      setConnAuthKind("bearer");
      setConnAuthorizeUrl("https://slack.com/oauth/v2/authorize");
      setConnTokenUrl("https://slack.com/api/oauth.v2.access");
      setConnScopes("channels:read chat:write");
    } else {
      setConnName("CustomAPI");
      setConnAuthKind("bearer");
      setConnAuthorizeUrl("");
      setConnTokenUrl("");
      setConnScopes("");
    }
  };

  const handleTestConnection = async (conn: ConnectionInfo) => {
    if (testingConnName) return;
    setTestingConnName(conn.name);
    setConnTestResults((prev) => {
      const next = { ...prev };
      delete next[conn.name];
      return next;
    });
    try {
      const res: ConnectionTestResult = await trackrApi.testConnection(
        server,
        workspaceId,
        conn.name,
      );
      if (res.ok) {
        const parts: string[] = [];
        if (res.message) parts.push(res.message);
        else parts.push("Connection OK");
        if (res.model) parts.push(`model: ${res.model}`);
        else if (res.models && res.models.length > 0) {
          parts.push(`${res.models.length} model${res.models.length === 1 ? "" : "s"}`);
        }
        if (res.account_label) parts.push(res.account_label);
        if (typeof res.latency_ms === "number" && res.latency_ms >= 0) {
          parts.push(`${res.latency_ms}ms`);
        }
        setConnTestResults((prev) => ({
          ...prev,
          [conn.name]: { ok: true, text: parts.join(" · ") },
        }));
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        setConnTestResults((prev) => ({
          ...prev,
          [conn.name]: {
            ok: false,
            text: res.error || res.message || `Test failed${res.status ? ` (HTTP ${res.status})` : ""}`,
          },
        }));
      }
      await loadConnections();
    } catch (err) {
      setConnTestResults((prev) => ({
        ...prev,
        [conn.name]: {
          ok: false,
          text: err instanceof Error ? err.message : "Could not test connection.",
        },
      }));
    } finally {
      setTestingConnName(null);
    }
  };

  const handleSaveConnection = async () => {
    if (!canManageOwnerSettings) return;
    const clean = connName.trim();
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(clean)) {
      Alert.alert("Invalid name", "Use letters, digits, _ - and . only.");
      return;
    }
    setSavingConn(true);
    try {
      await trackrApi.upsertConnection(server, workspaceId, clean, {
        provider: connProvider,
        auth_kind: connAuthKind,
        client_id: connClientId.trim(),
        client_secret: connClientSecret.trim(),
        authorize_url: connAuthorizeUrl.trim(),
        token_url: connTokenUrl.trim(),
        scopes: connScopes.trim(),
        access_token: connAccessToken.trim(),
      });
      setConnClientSecret("");
      setConnAccessToken("");
      setConnFormOpen(false);
      await loadConnections();
      setJustConnectedBanner({ name: clean, provider: connProvider });
      onNotify?.(`Saved connection "${clean}"`);
    } catch (err) {
      Alert.alert("Connection failed", err instanceof Error ? err.message : "Could not save connection.");
    } finally {
      setSavingConn(false);
    }
  };

  const handleInstallStarterRecipe = async (recipe: MobileConnectionStarterRecipe) => {
    if (!page || installingRecipeId) return;
    setInstallingRecipeId(recipe.id);
    try {
      await onCreateBlock(page.id, "automation", recipe.configDcf);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.(`Added "${recipe.name}"`);
      setJustConnectedBanner(null);
      setAutoSubTab("list");
    } catch (err) {
      Alert.alert("Recipe failed", err instanceof Error ? err.message : "Could not add automation.");
    } finally {
      setInstallingRecipeId(null);
    }
  };

  const handleInstallRecipe = async (recipe: MobileAutomationRecipe) => {
    if (!page || installingRecipeId) return;
    setInstallingRecipeId(recipe.id);
    try {
      const firstCol = pageBlocks.find((b) => isCollectionBlock(b));
      const outlookConn = connections.find(
        (c) => c.provider === "outlook" || c.name.toLowerCase().includes("outlook"),
      );
      const configs = recipe.buildConfigs({
        containerId: page.id,
        collectionBlockId: firstCol?.id,
        outlookConnection: outlookConn?.name,
      });
      for (const cfg of configs) {
        await onCreateBlock(page.id, "automation", cfg.configDcf);
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.(
        configs.length === 1
          ? `Added "${configs[0].name}"`
          : `Added ${configs.length} automations from "${recipe.title}"`,
      );
      setAutoSubTab("list");
    } catch (err) {
      Alert.alert("Recipe failed", err instanceof Error ? err.message : "Could not install recipe.");
    } finally {
      setInstallingRecipeId(null);
    }
  };

  if (!page) return null;

  const isFullWidth =
    page.props?.full_width === true || page.props?.full_width === "true";
  const currentView = pageViewOf(page);
  const currentParent = page.parent_id
    ? allNodes.find((n) => n.id === page.parent_id) ?? null
    : null;

  const permCount =
    directPolicy
      ? (directPolicy.row.enabled ? 1 : 0) + (directPolicy.automation.enabled ? 1 : 0)
      : 0;

  const PRIMARY_TABS: Array<{
    id: PrimaryMobileTabId;
    label: string;
    Icon: React.ComponentType<{ size?: number; color?: string }>;
    count?: number;
  }> = [
    { id: "general", label: "General", Icon: IconSliders },
    { id: "publish", label: "Sharing", Icon: IconGlobe },
    { id: "permissions", label: "Permissions", Icon: IconLock, count: permCount },
    { id: "automations", label: "Automations", Icon: IconZap, count: pageAutomations.length },
    { id: "more", label: "More", Icon: IconMoreHorizontal, count: models.length + pageReports.length },
  ];
  const activePrimaryTab = primaryTabFor(section);

  const handleRename = async () => {
    if (isViewer) return;
    const clean = titleDraft.trim();
    if (!clean) return;
    setSavingGeneral(true);
    try {
      await onSavePatch(page.id, { title: clean });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.("Saved page name");
    } catch (err) {
      Alert.alert("Rename failed", err instanceof Error ? err.message : "Could not save page name.");
    } finally {
      setSavingGeneral(false);
    }
  };

  const handleToggleAutomation = async (block: PageBlock, auto: Automation) => {
    if (isViewer || !auto.rawJson) return;
    try {
      const nextJson = { ...auto.rawJson, enabled: !auto.enabled };
      const cfg = parseFlatDcf(block.config_dcf);
      cfg.automation_json = JSON.stringify(nextJson);
      await onUpdateBlock({ ...block, config_dcf: encodeFlatDcf(cfg) });
      void Haptics.selectionAsync();
    } catch (err) {
      Alert.alert("Update failed", err instanceof Error ? err.message : "Could not toggle automation.");
    }
  };

  const handleSaveModelPayload = async (payload: ModelEditorSavePayload) => {
    try {
      if (onSaveModel) {
        await onSaveModel(payload);
        return;
      }
      await trackrApi.upsertModel(server, workspaceId, {
        name: payload.name,
        schema_dcf: payload.schema_dcf,
        scope_node_id: null,
      });
      if (payload.renames && payload.renames.length > 0) {
        for (const r of payload.renames) {
          await trackrApi.renameModelField(server, workspaceId, payload.name, r.from, r.to);
        }
      }
      await onRefreshVault();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.(`Saved model "${payload.name}"`);
    } catch (err) {
      Alert.alert("Could not save model", err instanceof Error ? err.message : "Error");
      throw err;
    }
  };

  const handleDeleteModel = (m: Model) => {
    Alert.alert("Delete model", `Delete schema "${m.name}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          const run = onDeleteModel
            ? onDeleteModel(m)
            : trackrApi
                .deleteModelById(server, workspaceId, m.id)
                .then(() => onRefreshVault())
                .then(() => onNotify?.(`Deleted model "${m.name}"`));
          void run.catch((err) =>
            Alert.alert("Delete failed", err instanceof Error ? err.message : "Error"),
          );
        },
      },
    ]);
  };

  const handleRunImport = async () => {
    setBulkStatus("");
    try {
      const entries = parseBulkText(bulkText);
      if (entries.length === 0) {
        setBulkStatus("No rows detected — paste a JSON array or CSV with headers.");
        return;
      }
      setBulkBusy(true);
      const selectedCol =
        bulkTargetColId === "__root__"
          ? undefined
          : localCollections.find((c) => String(c.id) === bulkTargetColId);
      await onBulkImport(entries, {
        parentId: page.id,
        targetCollectionTag: selectedCol?.tag || undefined,
        targetModel: bulkTargetModel || undefined,
      });
      setBulkText("");
      setBulkStatus(`Imported ${entries.length} ${entries.length === 1 ? "entry" : "entries"}.`);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      setBulkStatus(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSavePolicy = async () => {
    if (!canManageOwnerSettings) return;
    setSavingPerms(true);
    try {
      const encoded = customPermMode
        ? encodePagePolicy({
            ...permDraft,
            automation: {
              ...permDraft.automation,
              users: parseCsvStrings(permUsersText),
            },
          })
        : "";
      await onSavePatch(page.id, { props: { _perm_policy: encoded || null } });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.(
        encoded ? `Saved permissions for "${page.title}"` : `Reset "${page.title}" to inherit`,
      );
    } catch (err) {
      Alert.alert("Permissions error", err instanceof Error ? err.message : "Could not save policy");
    } finally {
      setSavingPerms(false);
    }
  };

  const handleResetToInherit = async () => {
    if (!canManageOwnerSettings) return;
    setSavingPerms(true);
    try {
      const inherited = parentResolved.policy ?? defaultPagePolicy();
      setCustomPermMode(false);
      setPermDraft(inherited);
      setPermUsersText(inherited.automation.users.join(", "));
      await onSavePatch(page.id, { props: { _perm_policy: null } });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onNotify?.(`Reset "${page.title}" to inherit permissions`);
    } catch (err) {
      Alert.alert("Error", err instanceof Error ? err.message : "Could not reset policy");
    } finally {
      setSavingPerms(false);
    }
  };

  const pageAutoIds = new Set(pageAutomations.map((x) => x.auto.id));
  const filteredRuns = runs.filter((r) => pageAutoIds.has(r.automation_id));

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={handleRequestClose}
    >
      <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top", "bottom", "left", "right"]}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Pressable
            hitSlop={8}
            style={styles.backBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              onClose();
            }}
          >
            <IconArrowLeft size={18} color={theme.text} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
              Page settings
            </Text>
            <Text style={[styles.headerSub, { color: theme.textMuted }]} numberOfLines={1}>
              {page.title || "Untitled"}
            </Text>
          </View>
        </View>

        {/* Streamlined Mobile Primary Tab Strip */}
        <View style={[styles.tabsWrap, { borderBottomColor: theme.border }]}>
          <ScrollView
            ref={tabScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            onLayout={(e) => {
              tabBarWidthRef.current = e.nativeEvent.layout.width;
              centerTab(section, false);
            }}
            contentContainerStyle={styles.tabsRow}
          >
            {PRIMARY_TABS.map(({ id, label, Icon, count }) => {
              const active = activePrimaryTab === id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onLayout={(e) => {
                    tabLayoutsRef.current[id] = {
                      x: e.nativeEvent.layout.x,
                      width: e.nativeEvent.layout.width,
                    };
                    if (id === activePrimaryTab) centerTab(section, false);
                  }}
                  style={[
                    styles.tabBtn,
                    {
                      backgroundColor: active ? theme.accentBg : "transparent",
                      borderColor: active ? theme.accentBorder : "transparent",
                    },
                  ]}
                  onPress={() => selectSection(id)}
                >
                  <Icon size={14} color={active ? theme.accent : theme.textMuted} />
                  <Text
                    style={[
                      styles.tabTxt,
                      { color: active ? theme.accent : theme.textSoft },
                    ]}
                  >
                    {label}
                  </Text>
                  {count !== undefined && count > 0 && (
                    <View style={[styles.tabBadge, { backgroundColor: theme.pillBg }]}>
                      <Text style={[styles.tabBadgeTxt, { color: theme.textMuted }]}>{count}</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Body */}
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
        >
        <ScrollView
          ref={bodyScrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={styles.bodyScroll}
          keyboardShouldPersistTaps="handled"
        >
          {/* ================= MORE / DESKTOP STUDIOS ================= */}
          {section === "more" && (
            <View style={styles.stack}>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    Desktop / Advanced Studios
                  </Text>
                  <View style={[styles.badge, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                    <Text style={[styles.badgeTxt, { color: theme.warn }]}>Desktop recommended</Text>
                  </View>
                </View>
                <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                  These advanced builders have many fields and are easiest on a desktop screen, but you can still inspect and tweak them here on mobile.
                </Text>

                {(
                  [
                    {
                      id: "models" as const,
                      title: "Models & Field Schemas",
                      desc: "Define reusable page types, field validation, and computed columns.",
                      count: models.length,
                      Icon: IconLayers,
                      onPress: () => selectSection("models"),
                    },
                    {
                      id: "reports" as const,
                      title: "Reports Studio",
                      desc: "Build multi-block PDF, spreadsheet, and Markdown reports from vault data.",
                      count: pageReports.length,
                      Icon: IconFileText,
                      onPress: () => selectSection("reports"),
                    },
                    {
                      id: "import" as const,
                      title: "Bulk Table Import",
                      desc: "Paste spreadsheet rows (CSV) or JSON tables to create many pages at once.",
                      count: undefined,
                      Icon: IconUpload,
                      onPress: () => selectSection("import"),
                    },
                    {
                      id: "connections" as const,
                      title: "Connections, Triggers & Secrets",
                      desc: "Manage external app sign-ins, webhooks, inputs, outputs, and API secrets.",
                      count: connections.length + secrets.length,
                      Icon: IconZap,
                      onPress: () => {
                        setAutoAdvancedOpen(true);
                        setAutoSubTab("connections");
                        setActiveConnectionStudioName(null);
                        setIntegrationsHubOpen(false);
                        selectSection("automations");
                      },
                    },
                  ]
                ).map((item) => {
                  const ItemIcon = item.Icon;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={item.title}
                      onPress={item.onPress}
                      style={[styles.listRow, { borderTopColor: theme.rowSep }]}
                    >
                      <View style={{ flex: 1, gap: 4 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                          <ItemIcon size={15} color={theme.accent} />
                          <Text style={[styles.rowLabel, { color: theme.text, fontWeight: "600" }]}>
                            {item.title}
                          </Text>
                          {item.count !== undefined && item.count > 0 ? (
                            <View style={[styles.tabBadge, { backgroundColor: theme.pillBg }]}>
                              <Text style={[styles.tabBadgeTxt, { color: theme.textMuted }]}>
                                {item.count}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{item.desc}</Text>
                      </View>
                      <IconChevronRight size={16} color={theme.textMuted} />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {(section === "models" || section === "reports" || section === "import") && (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                  paddingVertical: 10,
                  marginBottom: 12,
                },
              ]}
            >
              <View style={styles.rowBetween}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back to Desktop and Advanced Studios"
                  onPress={() => selectSection("more")}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                >
                  <IconArrowLeft size={14} color={theme.accent} />
                  <Text style={{ fontSize: 13, fontWeight: "600", color: theme.accent }}>
                    All Desktop Studios
                  </Text>
                </Pressable>
                <View style={[styles.badge, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                  <Text style={[styles.badgeTxt, { color: theme.warn }]}>Desktop recommended</Text>
                </View>
              </View>
            </View>
          )}

          {/* ================= 1. GENERAL ================= */}
          {section === "general" && (
            <View style={styles.stack}>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>Page details</Text>

                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Page name</Text>
                <View style={styles.rowGap}>
                  <TextInput
                    style={[
                      styles.input,
                      { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={titleDraft}
                    onChangeText={setTitleDraft}
                    editable={!isViewer}
                    placeholder="Untitled"
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                  />
                  {!isViewer && (
                    <Pressable
                      disabled={savingGeneral}
                      style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                      onPress={() => void handleRename()}
                    >
                      <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>Save</Text>
                    </Pressable>
                  )}
                </View>

                <Text style={[styles.fieldLabel, { color: theme.textMuted, marginTop: 6 }]}>
                  Page view
                </Text>
                <View style={styles.viewModeGrid}>
                  {(
                    [
                      { id: "text", label: "Text", Icon: IconFileText },
                      { id: "canvas", label: "Canvas", Icon: IconCanvas },
                      { id: "collection", label: "Collection", Icon: IconDatabase },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = currentView === id;
                    return (
                      <Pressable
                        key={id}
                        disabled={isViewer}
                        style={[
                          styles.viewModePill,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accent : theme.border,
                            opacity: isViewer && !active ? 0.55 : 1,
                          },
                        ]}
                        onPress={() => {
                          if (active || isViewer) return;
                          void Haptics.selectionAsync();
                          void (async () => {
                            try {
                              await onChangePageView(page, id);
                            } catch (err) {
                              Alert.alert(
                                "View change failed",
                                err instanceof Error ? err.message : "Could not change page view.",
                              );
                            }
                          })();
                        }}
                      >
                        <Icon size={14} color={active ? theme.accent : theme.textSoft} />
                        <Text
                          style={[
                            styles.viewModeTxt,
                            { color: active ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={[styles.switchRow, { borderTopColor: theme.rowSep }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowLabel, { color: theme.text }]}>Full-width page</Text>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      Expand page width on desktop and tablet
                    </Text>
                  </View>
                  <Switch
                    value={isFullWidth}
                    disabled={isViewer}
                    onValueChange={(next) => {
                      if (isViewer) return;
                      void Haptics.selectionAsync();
                      void (async () => {
                        try {
                          await onSavePatch(page.id, { props: { full_width: next } });
                        } catch (err) {
                          Alert.alert(
                            "Save failed",
                            err instanceof Error ? err.message : "Could not update page width.",
                          );
                        }
                      })();
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  />
                </View>

                <View style={[styles.actionsFoot, { borderTopColor: theme.rowSep }]}>
                  <Pressable
                    disabled={isViewer}
                    style={[
                      styles.outlineBtn,
                      {
                        borderColor: theme.border,
                        backgroundColor: theme.bgElevated,
                        opacity: isViewer ? 0.6 : 1,
                      },
                    ]}
                    onPress={() => {
                      if (!isViewer) setMoveSheetOpen(true);
                    }}
                  >
                    <IconMove size={14} color={theme.textSoft} />
                    <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>
                      Parent: {currentParent ? currentParent.title : "Workspace root"}
                    </Text>
                  </Pressable>

                  {!isViewer && (
                    <Pressable
                      style={[styles.dangerBtn, { borderColor: theme.err }]}
                      onPress={() => {
                        Alert.alert("Move to Trash", `Move "${page.title || "Untitled"}" to Trash?`, [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Delete page",
                            style: "destructive",
                            onPress: () => {
                              onClose();
                              onTrashNode(page);
                            },
                          },
                        ]);
                      }}
                    >
                      <IconTrash size={14} color={theme.err} />
                      <Text style={[styles.dangerBtnTxt, { color: theme.err }]}>Delete page</Text>
                    </Pressable>
                  )}
                </View>
              </View>

              {/* Templates Card */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>Templates</Text>
                <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                  Save this page, its text, its view, and its {pageBlocks.length}{" "}
                  {pageBlocks.length === 1 ? "block" : "blocks"} as a reusable template.
                </Text>
                {!isViewer && (
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: theme.accent, alignSelf: "flex-start" }]}
                    onPress={() => {
                      void (async () => {
                        try {
                          await onSaveAsTemplate(page);
                        } catch (err) {
                          Alert.alert(
                            "Template failed",
                            err instanceof Error ? err.message : "Could not save template.",
                          );
                        }
                      })();
                    }}
                  >
                    <IconPlus size={14} color={theme.accentText} />
                    <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                      Save as template
                    </Text>
                  </Pressable>
                )}

                {templates.length > 0 && (
                  <View style={{ marginTop: 6 }}>
                    <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                      Workspace templates ({templates.length})
                    </Text>
                    {templates.map((tpl) => (
                      <View key={tpl.id} style={[styles.listRow, { borderTopColor: theme.rowSep }]}>
                        <Pressable
                          style={{ flex: 1, minWidth: 0 }}
                          onPress={() => {
                            onClose();
                            onOpenNode(tpl);
                          }}
                        >
                          <Text style={[styles.rowLabel, { color: theme.text }]} numberOfLines={1}>
                            {formatTemplateNodeDisplayName(tpl)}
                          </Text>
                        </Pressable>
                        {!isViewer && (
                          <Pressable
                            hitSlop={8}
                            onPress={() => onTrashNode(tpl)}
                            style={{ padding: 4 }}
                          >
                            <IconTrash size={14} color={theme.err} />
                          </Pressable>
                        )}
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </View>
          )}

          {/* ================= PUBLISH & SHARE ================= */}
          {section === "publish" && (
            <View>
              <MobilePublishPageStudio
                server={server}
                workspaceId={workspaceId}
                page={page}
                allNodes={allNodes}
                canEdit={!isViewer}
                onNotify={onNotify}
              />
              <MobilePublicFormsCard
                server={server}
                wsId={workspaceId}
                page={page}
                collectionBlocks={pageBlocks.filter(isCollectionBlock)}
                canEdit={!isViewer}
                onNotify={onNotify}
              />
            </View>
          )}

          {/* ================= 2. MODELS ================= */}
          {section === "models" && (
            <View style={styles.stack}>
              <View style={styles.rowBetween}>
                <Text style={[styles.hintTxt, { color: theme.textMuted, flex: 1 }]}>
                  Workspace-global schemas. Use a / prefix (like work/task) for namespaces.
                </Text>
                {!isViewer && (
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                    onPress={() => {
                      setEditingModel(null);
                      openSubModal("model");
                    }}
                  >
                    <IconPlus size={14} color={theme.accentText} />
                    <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>New Model</Text>
                  </Pressable>
                )}
              </View>

              {models.length === 0 ? (
                <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    No models defined yet.
                  </Text>
                </View>
              ) : (
                models.map((m) => {
                  const form = formsByModelId[String(m.id)];
                  const { namespace, shortName } = splitModelName(m.name);
                  const badgeLabel = namespace || "Global";
                  const totalCount = modelItemCounts.get(m.name) ?? 0;
                  return (
                    <View
                      key={m.id}
                      style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                    >
                      <View style={styles.rowBetween}>
                        <View style={styles.rowGap}>
                          <Text style={[styles.cardTitle, { color: theme.text }]}>{shortName}</Text>
                          <View style={[styles.badge, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}>
                            <Text style={[styles.badgeTxt, { color: theme.accent }]}>{badgeLabel}</Text>
                          </View>
                        </View>
                        <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                          v{m.version} · {totalCount} items
                        </Text>
                      </View>
                      {(form?.fields ?? []).length > 0 && (
                        <View style={styles.pillWrap}>
                          {form.fields.map((f) => (
                            <View key={f.name} style={[styles.subtlePill, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                              <Text style={[styles.subtlePillTxt, { color: theme.textSoft }]}>
                                {f.name}: {f.widget}
                              </Text>
                            </View>
                          ))}
                        </View>
                      )}
                      {!isViewer && (
                        <View style={[styles.rowGap, { justifyContent: "flex-end", marginTop: 4 }]}>
                          <Pressable
                            style={[styles.outlineBtn, { borderColor: theme.border }]}
                            onPress={() => {
                              setEditingModel(m);
                              openSubModal("model");
                            }}
                          >
                            <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>Edit Schema</Text>
                          </Pressable>
                          <Pressable
                            style={[styles.outlineBtn, { borderColor: theme.err }]}
                            onPress={() => handleDeleteModel(m)}
                          >
                            <Text style={[styles.outlineBtnTxt, { color: theme.err }]}>Delete</Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </View>
          )}

          {/* ================= 3. IMPORT ================= */}
          {section === "import" && (
            <View style={styles.stack}>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>Bulk Table Import (CSV / JSON)</Text>
                <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                  Paste spreadsheet rows (CSV) or a JSON list with column headers to import into {page.title || "this page"}.
                </Text>

                {localCollections.length > 0 && (
                  <>
                    <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target collection</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                      <Pressable
                        disabled={isViewer}
                        style={[
                          styles.choicePill,
                          {
                            backgroundColor: bulkTargetColId === "__root__" ? theme.accentBg : theme.bgInput,
                            borderColor: bulkTargetColId === "__root__" ? theme.accent : theme.border,
                          },
                        ]}
                        onPress={() => setBulkTargetColId("__root__")}
                      >
                        <Text style={{ fontSize: 12, color: bulkTargetColId === "__root__" ? theme.accent : theme.textSoft }}>
                          Page root
                        </Text>
                      </Pressable>
                      {localCollections.map((c) => {
                        const key = String(c.id);
                        const selected = bulkTargetColId === key;
                        return (
                          <Pressable
                            key={c.id}
                            disabled={isViewer}
                            style={[
                              styles.choicePill,
                              {
                                backgroundColor: selected ? theme.accentBg : theme.bgInput,
                                borderColor: selected ? theme.accent : theme.border,
                              },
                            ]}
                            onPress={() => setBulkTargetColId(key)}
                          >
                            <Text style={{ fontSize: 12, color: selected ? theme.accent : theme.textSoft }}>
                              {c.title}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </>
                )}

                {models.length > 0 && (
                  <>
                    <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Attach model (optional)</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                      <Pressable
                        disabled={isViewer}
                        style={[
                          styles.choicePill,
                          {
                            backgroundColor: !bulkTargetModel ? theme.accentBg : theme.bgInput,
                            borderColor: !bulkTargetModel ? theme.accent : theme.border,
                          },
                        ]}
                        onPress={() => setBulkTargetModel("")}
                      >
                        <Text style={{ fontSize: 12, color: !bulkTargetModel ? theme.accent : theme.textSoft }}>
                          None
                        </Text>
                      </Pressable>
                      {models.map((m) => (
                        <Pressable
                          key={m.id}
                          disabled={isViewer}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: bulkTargetModel === m.name ? theme.accentBg : theme.bgInput,
                              borderColor: bulkTargetModel === m.name ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() => setBulkTargetModel(m.name)}
                        >
                          <Text style={{ fontSize: 12, color: bulkTargetModel === m.name ? theme.accent : theme.textSoft }}>
                            {m.name}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </>
                )}

                {isViewer ? (
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    View-only access: importing pages is disabled.
                  </Text>
                ) : (
                  <>
                    <TextInput
                      style={[
                        styles.textArea,
                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                      ]}
                      multiline
                      numberOfLines={6}
                      textAlignVertical="top"
                      value={bulkText}
                      onChangeText={setBulkText}
                      placeholder={"title,Status,Priority\nShip v1,In Progress,High"}
                      placeholderTextColor={theme.textDim}
                      keyboardAppearance={theme.mode}
                    />

                    {bulkStatus ? (
                      <Text style={[styles.hintTxt, { color: theme.accent }]}>{bulkStatus}</Text>
                    ) : null}

                    <Pressable
                      disabled={bulkBusy || !bulkText.trim()}
                      style={[
                        styles.primaryBtn,
                        {
                          backgroundColor: bulkText.trim() ? theme.accent : theme.bgElevated,
                          alignSelf: "flex-start",
                        },
                      ]}
                      onPress={() => void handleRunImport()}
                    >
                      {bulkBusy ? (
                        <ActivityIndicator size="small" color={theme.accentText} />
                      ) : (
                        <IconUpload size={14} color={bulkText.trim() ? theme.accentText : theme.textMuted} />
                      )}
                      <Text
                        style={[
                          styles.primaryBtnTxt,
                          { color: bulkText.trim() ? theme.accentText : theme.textMuted },
                        ]}
                      >
                        Import into page
                      </Text>
                    </Pressable>
                  </>
                )}
              </View>
            </View>
          )}

          {/* ================= 4. AUTOMATIONS ================= */}
          {section === "automations" && (
            <View style={styles.stack}>
              {/* Core mobile-friendly Automations switcher */}
              <View style={[styles.rowGap, { marginBottom: 2 }]}>
                {(
                  [
                    { id: "list", label: `Automations (${pageAutomations.length})` },
                    { id: "recipes", label: `Starter Recipes (${MOBILE_AUTOMATION_RECIPES.length})` },
                  ] as const
                ).map((t) => {
                  const active = autoSubTab === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      style={[
                        styles.outlineBtn,
                        {
                          borderColor: active ? theme.accentBorder : theme.border,
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setAutoSubTab(t.id);
                      }}
                    >
                      <Text
                        style={[
                          styles.outlineBtnTxt,
                          { color: active ? theme.accent : theme.textSoft },
                        ]}
                      >
                        {t.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Desktop / Advanced Automation Tools collapsible disclosure */}
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.bgCard,
                    borderColor: theme.border,
                    paddingVertical: 10,
                    paddingHorizontal: 12,
                    gap: 8,
                  },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: autoAdvancedOpen }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setAutoAdvancedOpen((prev) => !prev);
                  }}
                  style={styles.rowBetween}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <Text style={{ fontSize: 13, fontWeight: "700", color: theme.text }}>
                        Desktop / Advanced Automation Tools
                      </Text>
                      <View style={[styles.badge, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                        <Text style={[styles.badgeTxt, { color: theme.warn }]}>Desktop recommended</Text>
                      </View>
                    </View>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      External app connections, event inputs, action outputs, and API secrets.
                    </Text>
                  </View>
                  {autoAdvancedOpen ? (
                    <IconChevronDown size={15} color={theme.textMuted} />
                  ) : (
                    <IconChevronRight size={15} color={theme.textMuted} />
                  )}
                </Pressable>

                {autoAdvancedOpen && (
                  <View style={[styles.rowGap, { paddingTop: 4 }]}>
                    {(
                      [
                        { id: "connections", label: `Connections (${connections.length})` },
                        { id: "inputs", label: `Inputs (${connectionInputs.length})` },
                        { id: "outputs", label: `Outputs (${connectionOutputs.length})` },
                        { id: "secrets", label: `Secrets (${secrets.length})` },
                      ] as const
                    ).map((t) => {
                      const active = autoSubTab === t.id;
                      return (
                        <Pressable
                          key={t.id}
                          style={[
                            styles.outlineBtn,
                            {
                              borderColor: active ? theme.accentBorder : theme.border,
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setAutoSubTab(t.id);
                            if (t.id === "inputs") setStudioInput({ def: null, open: false });
                            if (t.id === "outputs") setStudioOutput({ def: null, open: false });
                            if (t.id === "connections") {
                              setActiveConnectionStudioName(null);
                              setIntegrationsHubOpen(false);
                            }
                          }}
                        >
                          <Text
                            style={[
                              styles.outlineBtnTxt,
                              { color: active ? theme.accent : theme.textSoft },
                            ]}
                          >
                            {t.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>

              {autoSubTab === "recipes" ? (
                <View style={styles.stack}>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    One-tap starter automations wired for this page&apos;s collection and connections.
                  </Text>
                  {connections.length > 0 && (
                    <View style={{ gap: 8 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: "700",
                          letterSpacing: 0.5,
                          color: theme.accent,
                        }}
                      >
                        CONNECTED ACCOUNT STARTERS
                      </Text>
                      {connections.flatMap((c) => {
                        const pack = integrationPacks.find(
                          (p) => p.id === c.provider || p.manifest?.native_provider === c.provider,
                        );
                        return getMobileStarterRecipesForConnection(c.name, c.provider, pack).map((r) => {
                          const key = `${c.name}:${r.id}`;
                          const busy = installingRecipeId === r.id;
                          return (
                            <View
                              key={key}
                              style={[
                                styles.card,
                                { backgroundColor: theme.bgCard, borderColor: theme.accentBorder },
                              ]}
                            >
                              <View style={styles.rowBetween}>
                                <Text style={[styles.hintTxt, { color: theme.accent, fontWeight: "700" }]}>
                                  {r.category.toUpperCase()} · {c.name}
                                </Text>
                              </View>
                              <Text style={[styles.cardTitle, { color: theme.text }]}>{r.name}</Text>
                              <Text style={[styles.hintTxt, { color: theme.textMuted }]}>{r.description}</Text>
                              {!isViewer && (
                                <View style={styles.rowGap}>
                                  <Pressable
                                    disabled={busy || installingRecipeId !== null}
                                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                                    onPress={() => void handleInstallStarterRecipe(r)}
                                  >
                                    {busy ? (
                                      <ActivityIndicator size={12} color={theme.accentText} />
                                    ) : (
                                      <IconPlus size={13} color={theme.accentText} />
                                    )}
                                    <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                                      Add 1-tap
                                    </Text>
                                  </Pressable>
                                  <Pressable
                                    style={[styles.outlineBtn, { borderColor: theme.border }]}
                                    onPress={() => {
                                      setEditingAutoBlock(null);
                                      setEditingAutoDraft(r.draft);
                                      openSubModal("automation");
                                    }}
                                  >
                                    <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>
                                      Customize
                                    </Text>
                                  </Pressable>
                                </View>
                              )}
                            </View>
                          );
                        });
                      })}
                    </View>
                  )}
                  {MOBILE_AUTOMATION_RECIPES.map((recipe) => {
                    const count = recipe.buildConfigs({}).length;
                    const busy = installingRecipeId === recipe.id;
                    return (
                      <View
                        key={recipe.id}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgCard, borderColor: theme.border },
                        ]}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={[styles.hintTxt, { color: theme.accent, fontWeight: "700" }]}>
                            {recipe.category.toUpperCase()}
                          </Text>
                          {count > 1 ? (
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                              {count} automations
                            </Text>
                          ) : null}
                        </View>
                        <Text style={[styles.cardTitle, { color: theme.text }]}>
                          {recipe.title}
                        </Text>
                        <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                          {recipe.summary}
                        </Text>
                        <Text style={[styles.hintTxt, { color: theme.textDim }]}>
                          {recipe.hint}
                        </Text>
                        {!isViewer && (
                          <View style={styles.rowGap}>
                            <Pressable
                              disabled={busy || installingRecipeId !== null}
                              style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                              onPress={() => void handleInstallRecipe(recipe)}
                            >
                              {busy ? (
                                <ActivityIndicator size={12} color={theme.accentText} />
                              ) : (
                                <IconPlus size={13} color={theme.accentText} />
                              )}
                              <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                                {count > 1 ? `Add ${count} automations` : "Add recipe"}
                              </Text>
                            </Pressable>
                            {canManageOwnerSettings &&
                            recipe.requiresConnection === "outlook" &&
                            !connections.some((c) => c.provider === "outlook") ? (
                              <Pressable
                                style={[styles.outlineBtn, { borderColor: theme.accentBorder }]}
                                onPress={() => setAutoSubTab("connections")}
                              >
                                <Text style={[styles.outlineBtnTxt, { color: theme.accent }]}>
                                  Set up Outlook →
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              ) : autoSubTab === "secrets" ? (
                <View style={styles.stack}>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    Encrypted workspace secrets referenced in automations as {"{{secret.NAME}}"}.
                  </Text>
                  {canManageOwnerSettings ? (
                    <View
                      style={[
                        styles.card,
                        { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 8 },
                      ]}
                    >
                      <Text style={[styles.cardTitle, { color: theme.text }]}>Add or update secret</Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={secretName}
                        onChangeText={setSecretName}
                        placeholder="Secret name (e.g. slack_url)"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardAppearance={theme.mode}
                      />
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={secretVal}
                        onChangeText={setSecretVal}
                        placeholder="Secret value"
                        placeholderTextColor={theme.textDim}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardAppearance={theme.mode}
                      />
                      <Pressable
                        disabled={savingSecret}
                        style={[styles.primaryBtn, { backgroundColor: theme.accent, alignSelf: "flex-start" }]}
                        onPress={() => void handleSaveSecret()}
                      >
                        <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                          {savingSecret ? "Saving…" : "Save secret"}
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      Only vault owners can add or remove workspace secrets.
                    </Text>
                  )}

                  {loadingSecrets ? (
                    <ActivityIndicator size="small" color={theme.accent} />
                  ) : secrets.length === 0 ? (
                    <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                        No workspace secrets stored yet.
                      </Text>
                    </View>
                  ) : (
                    secrets.map((sec) => (
                      <View
                        key={sec.name}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgCard, borderColor: theme.border },
                        ]}
                      >
                        <View style={styles.rowBetween}>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {sec.name}
                            </Text>
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                              {`{{secret.${sec.name}}}`}
                              {sec.updated_at ? ` · Updated ${formatRelativeDate(sec.updated_at)}` : ""}
                            </Text>
                          </View>
                          <View style={styles.rowGap}>
                            <Pressable
                              style={[styles.outlineBtn, { borderColor: theme.border }]}
                              onPress={async () => {
                                await Clipboard.setStringAsync(`{{secret.${sec.name}}}`);
                                onNotify?.(`Copied {{secret.${sec.name}}}`);
                              }}
                            >
                              <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>Copy ref</Text>
                            </Pressable>
                            {canManageOwnerSettings && (
                              <Pressable
                                style={[styles.outlineBtn, { borderColor: theme.border }]}
                                onPress={() => {
                                  Alert.alert("Delete secret", `Remove secret "${sec.name}"?`, [
                                    { text: "Cancel", style: "cancel" },
                                    {
                                      text: "Delete",
                                      style: "destructive",
                                      onPress: () => {
                                        void (async () => {
                                          try {
                                            await trackrApi.deleteSecret(server, workspaceId, sec.name);
                                            await loadSecrets();
                                          } catch (err) {
                                            Alert.alert(
                                              "Delete failed",
                                              err instanceof Error ? err.message : "Could not delete secret.",
                                            );
                                          }
                                        })();
                                      },
                                    },
                                  ]);
                                }}
                              >
                                <IconTrash size={12} color={theme.err} />
                              </Pressable>
                            )}
                          </View>
                        </View>
                      </View>
                    ))
                  )}
                </View>
              ) : autoSubTab === "inputs" ? (
                studioInput.open ? (
                  <MobileInputStudio
                    initial={studioInput.def}
                    connection={
                      connections.find((c) => c.name === studioInput.def?.connection_name) ??
                      connections[0] ??
                      null
                    }
                    connections={connections}
                    containerId={page.id}
                    actions={studioActions}
                    onBack={() => setStudioInput({ def: null, open: false })}
                    onSaved={() => setStudioInput({ def: null, open: false })}
                    onUseInAutomation={(draft) => {
                      setStudioInput({ def: null, open: false });
                      setEditingAutoBlock(null);
                      setEditingAutoDraft(draft);
                      openSubModal("automation");
                    }}
                  />
                ) : (
                  <View style={styles.stack}>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.hintTxt, { color: theme.textMuted, flex: 1 }]}>
                        Reusable provider event sources (Outlook Mail/Calendar, GitHub, Google, Slack, Custom API).
                      </Text>
                      {!isViewer && (
                        <Pressable
                          style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                          onPress={() => setStudioInput({ def: null, open: true })}
                        >
                          <IconPlus size={14} color={theme.accentText} />
                          <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                            New input
                          </Text>
                        </Pressable>
                      )}
                    </View>
                    {connectionInputs.length === 0 ? (
                      <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                        <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                          No configured inputs yet. Tap New input or open any Connection to create one.
                        </Text>
                      </View>
                    ) : (
                      <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }}>
                        {connectionInputs.map((inp) => {
                          const spec = findInputKind(inp.event_kind);
                          return (
                            <Pressable
                              key={inp.id}
                              style={[
                                styles.rowBetween,
                                {
                                  paddingVertical: 11,
                                  paddingHorizontal: 2,
                                  borderBottomWidth: StyleSheet.hairlineWidth,
                                  borderBottomColor: theme.border,
                                },
                              ]}
                              onPress={() => setStudioInput({ def: inp, open: true })}
                            >
                              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                                  {inp.name}
                                </Text>
                                <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                                  {inp.connection_name ? `${inp.connection_name} · ` : ""}
                                  {spec.label} · {spec.variables.length} vars
                                </Text>
                              </View>
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                                {!isViewer && (
                                  <Pressable
                                    hitSlop={8}
                                    onPress={() => {
                                      Alert.alert("Delete input", `Remove "${inp.name}"?`, [
                                        { text: "Cancel", style: "cancel" },
                                        {
                                          text: "Delete",
                                          style: "destructive",
                                          onPress: () => void studioActions.deleteInput(inp.id),
                                        },
                                      ]);
                                    }}
                                  >
                                    <IconTrash size={14} color={theme.err} />
                                  </Pressable>
                                )}
                                <IconChevronRight size={15} color={theme.textMuted} />
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                )
              ) : autoSubTab === "outputs" ? (
                studioOutput.open ? (
                  <MobileOutputStudio
                    initial={studioOutput.def}
                    connection={
                      connections.find((c) => c.name === studioOutput.def?.connection_name) ??
                      connections[0] ??
                      null
                    }
                    connections={connections}
                    containerId={page.id}
                    actions={studioActions}
                    onBack={() => setStudioOutput({ def: null, open: false })}
                    onSaved={() => setStudioOutput({ def: null, open: false })}
                  />
                ) : (
                  <View style={styles.stack}>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.hintTxt, { color: theme.textMuted, flex: 1 }]}>
                        Reusable Markdown &amp; API output actions (Outlook Email/Events, GitHub Issues, Slack, Custom HTTP).
                      </Text>
                      {!isViewer && (
                        <Pressable
                          style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                          onPress={() => setStudioOutput({ def: null, open: true })}
                        >
                          <IconPlus size={14} color={theme.accentText} />
                          <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                            New output
                          </Text>
                        </Pressable>
                      )}
                    </View>
                    {connectionOutputs.length === 0 ? (
                      <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                        <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                          No configured outputs yet. Tap New output or open any Connection to create one.
                        </Text>
                      </View>
                    ) : (
                      <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }}>
                        {connectionOutputs.map((out) => {
                          const spec = findOutputKind(out.action_kind);
                          return (
                            <Pressable
                              key={out.id}
                              style={[
                                styles.rowBetween,
                                {
                                  paddingVertical: 11,
                                  paddingHorizontal: 2,
                                  borderBottomWidth: StyleSheet.hairlineWidth,
                                  borderBottomColor: theme.border,
                                },
                              ]}
                              onPress={() => setStudioOutput({ def: out, open: true })}
                            >
                              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                                  {out.name}
                                </Text>
                                <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                                  {out.connection_name ? `${out.connection_name} · ` : ""}
                                  {spec.label} · returns {spec.returns.length} vars
                                </Text>
                              </View>
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                                {!isViewer && (
                                  <Pressable
                                    hitSlop={8}
                                    onPress={() => {
                                      Alert.alert("Delete output", `Remove "${out.name}"?`, [
                                        { text: "Cancel", style: "cancel" },
                                        {
                                          text: "Delete",
                                          style: "destructive",
                                          onPress: () => void studioActions.deleteOutput(out.id),
                                        },
                                      ]);
                                    }}
                                  >
                                    <IconTrash size={14} color={theme.err} />
                                  </Pressable>
                                )}
                                <IconChevronRight size={15} color={theme.textMuted} />
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                )
              ) : autoSubTab === "connections" ? (() => {
                if (integrationsHubOpen) {
                  return (
                    <IntegrationsHubView
                      server={server}
                      workspaceId={workspaceId}
                      canManage={canManageOwnerSettings}
                      onBack={() => setIntegrationsHubOpen(false)}
                      onPacksChanged={(next) => setIntegrationPacks(next)}
                    />
                  );
                }
                const detailConn =
                  activeConnectionStudioName && !connFormOpen
                    ? connections.find((c) => c.name === activeConnectionStudioName) ?? null
                    : null;
                if (detailConn) {
                  return (
                    <MobileConnectionDetailStudio
                      connection={detailConn}
                      connections={connections}
                      inputs={connectionInputs}
                      outputs={connectionOutputs}
                      containerId={page.id}
                      canManageOwnerSettings={canManageOwnerSettings}
                      actions={studioActions}
                      onBack={() => setActiveConnectionStudioName(null)}
                      onEditAuth={(c) => {
                        setConnName(c.name);
                        setConnProvider(c.provider as ConnectionProvider);
                        setConnAuthKind(c.auth_kind as ConnectionAuthKind);
                        setConnClientId(c.client_id || "");
                        setConnClientSecret("");
                        setConnAuthorizeUrl(c.authorize_url || "");
                        setConnTokenUrl(c.token_url || "");
                        setConnScopes(c.scopes || "");
                        setConnAccessToken("");
                        setConnFormOpen(true);
                      }}
                      onStartOAuth={(name) => {
                        void (async () => {
                          try {
                            const res = await trackrApi.startConnectionOAuth(
                              server,
                              workspaceId,
                              name,
                            );
                            await openSafeExternalUrl(res.authorize_url);
                          } catch (err) {
                            Alert.alert(
                              "Sign-in failed",
                              err instanceof Error ? err.message : "Could not start OAuth.",
                            );
                          }
                        })();
                      }}
                      onUseInputInAutomation={(draft) => {
                        setEditingAutoBlock(null);
                        setEditingAutoDraft(draft);
                        openSubModal("automation");
                      }}
                    />
                  );
                }
                return (
                <View style={styles.stack}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.hintTxt, { color: theme.textMuted, flex: 1 }]}>
                      External app connections automatically refresh sign-in tokens for Outlook, Google, GitHub, and custom APIs.
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Pressable
                        style={[styles.outlineBtn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setIntegrationsHubOpen(true);
                        }}
                      >
                        <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>
                          + Integrations
                        </Text>
                      </Pressable>
                      {canManageOwnerSettings && (
                        <Pressable
                          style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                          onPress={() => {
                            if (!connFormOpen) applyConnPreset(enabledProviderIds[0] || "outlook");
                            setConnFormOpen(!connFormOpen);
                          }}
                        >
                          <IconPlus size={14} color={theme.accentText} />
                          <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                            {connFormOpen ? "Close" : "Add"}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  </View>

                  {justConnectedBanner && !isViewer && (() => {
                    const pack = integrationPacks.find(
                      (p) =>
                        p.id === justConnectedBanner.provider ||
                        p.manifest?.native_provider === justConnectedBanner.provider,
                    );
                    const starters = getMobileStarterRecipesForConnection(
                      justConnectedBanner.name,
                      justConnectedBanner.provider,
                      pack,
                    );
                    if (starters.length === 0) return null;
                    return (
                      <View
                        style={[
                          styles.card,
                          { backgroundColor: theme.accentBg, borderColor: theme.accentBorder, gap: 8 },
                        ]}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={[styles.cardTitle, { color: theme.accent }]}>
                            ✦ Connected "{justConnectedBanner.name}" — 1-tap starters
                          </Text>
                          <Pressable
                            onPress={() => setJustConnectedBanner(null)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel="Dismiss"
                            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                          >
                            <IconX size={14} color={theme.textMuted} />
                          </Pressable>
                        </View>
                        {starters.map((r) => {
                          const busy = installingRecipeId === r.id;
                          return (
                            <View
                              key={r.id}
                              style={[
                                styles.card,
                                { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 6 },
                              ]}
                            >
                              <Text style={[styles.cardTitle, { color: theme.text }]}>{r.name}</Text>
                              <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                                {r.description}
                              </Text>
                              <View style={styles.rowGap}>
                                <Pressable
                                  disabled={busy || installingRecipeId !== null}
                                  style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                                  onPress={() => void handleInstallStarterRecipe(r)}
                                >
                                  {busy ? (
                                    <ActivityIndicator size={12} color={theme.accentText} />
                                  ) : (
                                    <IconPlus size={13} color={theme.accentText} />
                                  )}
                                  <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                                    Add automation
                                  </Text>
                                </Pressable>
                                <Pressable
                                  style={[styles.outlineBtn, { borderColor: theme.border }]}
                                  onPress={() => {
                                    setJustConnectedBanner(null);
                                    setEditingAutoBlock(null);
                                    setEditingAutoDraft(r.draft);
                                    openSubModal("automation");
                                  }}
                                >
                                  <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>
                                    Customize
                                  </Text>
                                </Pressable>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    );
                  })()}

                  {!canManageOwnerSettings && (
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      Only vault owners can configure or reconnect workspace connections.
                    </Text>
                  )}

                  {canManageOwnerSettings && connFormOpen ? (
                    <View
                      style={[
                        styles.card,
                        { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 8 },
                      ]}
                    >
                      <Text style={[styles.cardTitle, { color: theme.text }]}>
                        Configure connection
                      </Text>
                      <View style={styles.rowGap}>
                        {enabledProviderIds.map((pr) => (
                            <Pressable
                              key={pr}
                              style={[
                                styles.outlineBtn,
                                {
                                  borderColor: connProvider === pr ? theme.accentBorder : theme.border,
                                  backgroundColor: connProvider === pr ? theme.accentBg : theme.bgInput,
                                },
                              ]}
                              onPress={() => applyConnPreset(pr)}
                            >
                              <Text
                                style={[
                                  styles.outlineBtnTxt,
                                  { color: connProvider === pr ? theme.accent : theme.textSoft },
                                ]}
                              >
                                {integrationPacks.find((p) => p.id === pr)?.name || pr}
                              </Text>
                            </Pressable>
                          ),
                        )}
                      </View>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={connName}
                        onChangeText={setConnName}
                        placeholder="Connection name (e.g. Outlook)"
                        placeholderTextColor={theme.textDim}
                        keyboardAppearance={theme.mode}
                      />
                      <View style={styles.rowGap}>
                        {(["oauth2", "bearer", "api_key", "none"] as ConnectionAuthKind[]).map((ak) => (
                          <Pressable
                            key={ak}
                            style={[
                              styles.outlineBtn,
                              {
                                borderColor: connAuthKind === ak ? theme.accentBorder : theme.border,
                                backgroundColor: connAuthKind === ak ? theme.accentBg : theme.bgInput,
                              },
                            ]}
                            onPress={() => setConnAuthKind(ak)}
                          >
                            <Text
                              style={[
                                styles.outlineBtnTxt,
                                { color: connAuthKind === ak ? theme.accent : theme.textSoft },
                              ]}
                            >
                              {ak === "oauth2"
                                ? "Sign in (OAuth)"
                                : ak === "bearer"
                                  ? "Access Token"
                                  : ak === "api_key"
                                    ? "API Key"
                                    : "No Auth (Local AI)"}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                      {connAuthKind === "oauth2" ? (
                        <>
                          <View
                            style={[
                              styles.emptyCard,
                              { borderColor: theme.border, padding: 8, gap: 4 },
                            ]}
                          >
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                              Redirect URL (add this in your app settings):
                            </Text>
                            <Pressable
                              onPress={async () => {
                                const cb = trackrApi.connectionOAuthCallbackUrl(server);
                                await Clipboard.setStringAsync(cb);
                                onNotify?.("Copied OAuth callback URL");
                              }}
                            >
                              <Text
                                style={[styles.hintTxt, { color: theme.accent, fontWeight: "600" }]}
                                numberOfLines={2}
                              >
                                {trackrApi.connectionOAuthCallbackUrl(server)} (tap to copy)
                              </Text>
                            </Pressable>
                          </View>
                          <TextInput
                            style={[
                              styles.input,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={connAuthorizeUrl}
                            onChangeText={setConnAuthorizeUrl}
                            placeholder="Authorize URL"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardAppearance={theme.mode}
                          />
                          <TextInput
                            style={[
                              styles.input,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={connTokenUrl}
                            onChangeText={setConnTokenUrl}
                            placeholder="Token URL"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardAppearance={theme.mode}
                          />
                          <TextInput
                            style={[
                              styles.input,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={connClientId}
                            onChangeText={setConnClientId}
                            placeholder="App Client ID"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                            keyboardAppearance={theme.mode}
                          />
                          <TextInput
                            style={[
                              styles.input,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={connClientSecret}
                            onChangeText={setConnClientSecret}
                            placeholder="App Secret (optional — leave blank for public apps)"
                            placeholderTextColor={theme.textDim}
                            secureTextEntry
                            autoCapitalize="none"
                            keyboardAppearance={theme.mode}
                          />
                          <TextInput
                            style={[
                              styles.input,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={connScopes}
                            onChangeText={setConnScopes}
                            placeholder="Scopes"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                            keyboardAppearance={theme.mode}
                          />
                        </>
                      ) : (() => {
                        const selPack = integrationPacks.find((p) => p.id === connProvider);
                        const showAiFields =
                          Boolean(selPack?.manifest?.ai) ||
                          connProvider === "ollama" ||
                          connProvider === "anthropic" ||
                          connProvider === "openai" ||
                          connProvider === "gemini" ||
                          connAuthKind === "none";
                        return (
                          <>
                            {connAuthKind !== "none" ? (
                              <TextInput
                                style={[
                                  styles.input,
                                  { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                ]}
                                value={connAccessToken}
                                onChangeText={setConnAccessToken}
                                placeholder={
                                  connAuthKind === "api_key"
                                    ? "API Key (kept server-side only)"
                                    : "Personal Access Token / Bearer token"
                                }
                                placeholderTextColor={theme.textDim}
                                secureTextEntry
                                autoCapitalize="none"
                                keyboardAppearance={theme.mode}
                              />
                            ) : null}
                            {showAiFields ? (
                              <>
                                <TextInput
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={connTokenUrl}
                                  onChangeText={setConnTokenUrl}
                                  placeholder="Endpoint URL (e.g. http://127.0.0.1:11434/v1)"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                  autoCorrect={false}
                                  keyboardAppearance={theme.mode}
                                />
                                <TextInput
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={connScopes}
                                  onChangeText={setConnScopes}
                                  placeholder="Default model (e.g. llama3.2, claude-sonnet-4-5, gpt-4o-mini)"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                  autoCorrect={false}
                                  keyboardAppearance={theme.mode}
                                />
                              </>
                            ) : null}
                          </>
                        );
                      })()}
                      <Pressable
                        disabled={savingConn}
                        style={[styles.primaryBtn, { backgroundColor: theme.accent, alignSelf: "flex-start" }]}
                        onPress={() => void handleSaveConnection()}
                      >
                        <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                          {savingConn ? "Saving…" : "Save connection"}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {loadingConns ? (
                    <ActivityIndicator size="small" color={theme.accent} />
                  ) : connections.length === 0 ? (
                    <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                        No managed connections yet. Tap Add to connect Outlook, Google, GitHub, or Slack.
                      </Text>
                    </View>
                  ) : (
                    connections.map((c) => {
                      const inCount = connectionInputs.filter((i) => i.connection_name === c.name).length;
                      const outCount = connectionOutputs.filter((o) => o.connection_name === c.name).length;
                      const badge = getConnectionBadgeStatus(c);
                      const testRes = connTestResults[c.name];
                      const isTesting = testingConnName === c.name;
                      return (
                      <View
                        key={c.name}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgCard, borderColor: theme.border },
                        ]}
                      >
                        <Pressable
                          style={styles.rowBetween}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setActiveConnectionStudioName(c.name);
                          }}
                        >
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {c.name}
                            </Text>
                            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                              {c.provider} · {c.auth_kind}
                              {c.account_label ? ` · ${c.account_label}` : ""}
                              {` · ${inCount} in / ${outCount} out`}
                            </Text>
                          </View>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <View
                              style={[
                                styles.badge,
                                {
                                  backgroundColor:
                                    badge.kind === "error"
                                      ? theme.errBg
                                      : badge.kind === "connected"
                                        ? theme.okBg
                                        : theme.bgInput,
                                  borderColor:
                                    badge.kind === "error"
                                      ? theme.err
                                      : badge.kind === "connected"
                                        ? theme.ok
                                        : theme.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.badgeTxt,
                                  {
                                    color:
                                      badge.kind === "error"
                                        ? theme.err
                                        : badge.kind === "connected"
                                          ? theme.ok
                                          : theme.textMuted,
                                  },
                                ]}
                              >
                                {badge.label}
                              </Text>
                            </View>
                            <IconChevronRight size={15} color={theme.textMuted} />
                          </View>
                        </Pressable>
                        {c.last_error ? (
                          <Text style={[styles.hintTxt, { color: theme.err }]} numberOfLines={3}>
                            {c.last_error}
                          </Text>
                        ) : null}
                        {testRes ? (
                          <View
                            style={{
                              paddingHorizontal: 9,
                              paddingVertical: 6,
                              borderRadius: 7,
                              borderWidth: StyleSheet.hairlineWidth,
                              borderColor: testRes.ok ? theme.ok : theme.err,
                              backgroundColor: testRes.ok ? theme.okBg : theme.errBg,
                            }}
                          >
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                              {testRes.ok ? (
                                <IconCheck size={13} color={theme.ok} />
                              ) : (
                                <IconX size={13} color={theme.err} />
                              )}
                              <Text
                                style={[
                                  styles.hintTxt,
                                  { color: testRes.ok ? theme.ok : theme.err, fontWeight: "600", flex: 1 },
                                ]}
                              >
                                {testRes.text}
                              </Text>
                            </View>
                          </View>
                        ) : null}
                        <View style={styles.rowGap}>
                          <Pressable
                            style={[
                              styles.outlineBtn,
                              { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                            ]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setActiveConnectionStudioName(c.name);
                            }}
                          >
                            <Text style={[styles.outlineBtnTxt, { color: theme.accent }]}>
                              Open Studio →
                            </Text>
                          </Pressable>
                        {canManageOwnerSettings && (
                          <>
                            <Pressable
                              disabled={Boolean(testingConnName)}
                              style={[
                                styles.outlineBtn,
                                {
                                  borderColor: theme.border,
                                  backgroundColor: theme.bgInput,
                                  opacity: testingConnName && !isTesting ? 0.55 : 1,
                                },
                              ]}
                              onPress={() => void handleTestConnection(c)}
                            >
                              {isTesting ? (
                                <ActivityIndicator size="small" color={theme.accent} />
                              ) : (
                                <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>
                                  Test
                                </Text>
                              )}
                            </Pressable>
                            {c.auth_kind === "oauth2" ? (
                              <Pressable
                                style={[
                                  styles.outlineBtn,
                                  { borderColor: theme.border, backgroundColor: theme.bgInput },
                                ]}
                                onPress={async () => {
                                  try {
                                    const res = await trackrApi.startConnectionOAuth(
                                      server,
                                      workspaceId,
                                      c.name,
                                    );
                                    await openSafeExternalUrl(res.authorize_url);
                                  } catch (err) {
                                    Alert.alert(
                                      "Sign-in failed",
                                      err instanceof Error ? err.message : "Could not start OAuth.",
                                    );
                                  }
                                }}
                              >
                                <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>
                                  {c.has_token ? "Reconnect" : "Sign in"}
                                </Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              style={[styles.outlineBtn, { borderColor: theme.border }]}
                              onPress={() => {
                                setConnName(c.name);
                                setConnProvider(c.provider as ConnectionProvider);
                                setConnAuthKind(c.auth_kind as ConnectionAuthKind);
                                setConnClientId(c.client_id || "");
                                setConnClientSecret("");
                                setConnAuthorizeUrl(c.authorize_url || "");
                                setConnTokenUrl(c.token_url || "");
                                setConnScopes(c.scopes || "");
                                setConnAccessToken("");
                                setConnFormOpen(true);
                              }}
                            >
                              <IconEdit size={12} color={theme.textSoft} />
                              <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>Auth</Text>
                            </Pressable>
                            {c.has_refresh_token ? (
                              <Pressable
                                style={[styles.outlineBtn, { borderColor: theme.border }]}
                                onPress={async () => {
                                  try {
                                    await trackrApi.refreshConnection(server, workspaceId, c.name);
                                    await loadConnections();
                                    onNotify?.(`Refreshed "${c.name}"`);
                                  } catch (e) {
                                    Alert.alert(
                                      "Refresh failed",
                                      e instanceof Error ? e.message : "Could not refresh token.",
                                    );
                                  }
                                }}
                              >
                                <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>
                                  Refresh
                                </Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              style={[styles.outlineBtn, { borderColor: theme.border }]}
                              onPress={() => {
                                Alert.alert("Delete connection", `Remove "${c.name}"?`, [
                                  { text: "Cancel", style: "cancel" },
                                  {
                                    text: "Delete",
                                    style: "destructive",
                                    onPress: () => {
                                      void (async () => {
                                        try {
                                          await trackrApi.deleteConnection(server, workspaceId, c.name);
                                          await loadConnections();
                                        } catch (err) {
                                          Alert.alert(
                                            "Delete failed",
                                            err instanceof Error ? err.message : "Could not delete connection.",
                                          );
                                        }
                                      })();
                                    },
                                  },
                                ]);
                              }}
                            >
                              <IconTrash size={12} color={theme.err} />
                              <Text style={[styles.outlineBtnTxt, { color: theme.err }]}>
                                Delete
                              </Text>
                            </Pressable>
                          </>
                        )}
                        </View>
                      </View>
                      );
                    })
                  )}
                </View>
                );
              })() : (
                <>
              <View style={styles.rowBetween}>
                <Text style={[styles.hintTxt, { color: theme.textMuted, flex: 1 }]}>
                  Automations scoped to {page.title || "this page"}.
                </Text>
                {!isViewer && (
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                    onPress={() => {
                      setEditingAutoBlock(null);
                      setEditingAutoDraft(null);
                      openSubModal("automation");
                    }}
                  >
                    <IconPlus size={14} color={theme.accentText} />
                    <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                      New Automation
                    </Text>
                  </Pressable>
                )}
              </View>

              {pageAutomations.length === 0 ? (
                <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    No automations attached to this page yet.
                  </Text>
                </View>
              ) : (
                pageAutomations.map(({ block, auto }) => {
                  const isRunning = runningAutomationKey === `${auto.id}:0`;
                  return (
                    <View
                      key={auto.id}
                      style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                    >
                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                            {auto.name}
                          </Text>
                          <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                            Trigger: {auto.trigger.kind}
                            {auto.description ? ` · ${auto.description}` : ""}
                          </Text>
                        </View>
                        <Switch
                          value={auto.enabled}
                          disabled={isViewer}
                          onValueChange={() => void handleToggleAutomation(block, auto)}
                          trackColor={{ false: theme.borderStrong, true: theme.accent }}
                        />
                      </View>
                      {!isViewer && (
                        <View style={styles.rowGap}>
                          <Pressable
                            disabled={!auto.enabled || isRunning}
                            style={[
                              styles.outlineBtn,
                              {
                                borderColor: auto.enabled ? theme.accentBorder : theme.border,
                                backgroundColor: auto.enabled ? theme.accentBg : theme.bgInput,
                              },
                            ]}
                            onPress={() => {
                              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                              if (automationHasReportStep(auto)) {
                                setReportRunFilename("");
                                setReportRunPrompt(auto);
                              } else {
                                onRunAutomation(auto.id);
                              }
                            }}
                          >
                            {isRunning ? (
                              <ActivityIndicator size={12} color={theme.accent} />
                            ) : (
                              <IconPlay size={12} color={auto.enabled ? theme.accent : theme.textDim} filled />
                            )}
                            <Text
                              style={[
                                styles.outlineBtnTxt,
                                { color: auto.enabled ? theme.accent : theme.textDim },
                              ]}
                            >
                              Run now
                            </Text>
                          </Pressable>

                          <Pressable
                            style={[styles.outlineBtn, { borderColor: theme.border }]}
                            onPress={() => {
                              setEditingAutoBlock(block);
                              setEditingAutoDraft(null);
                              openSubModal("automation");
                            }}
                          >
                            <IconEdit size={12} color={theme.textSoft} />
                            <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>Edit</Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
                  );
                })
              )}

              {/* Recent Runs */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>Recent runs</Text>
                  <Pressable onPress={() => void loadRuns()} hitSlop={8}>
                    <IconRefresh size={14} color={theme.textMuted} />
                  </Pressable>
                </View>
                {loadingRuns ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : filteredRuns.length === 0 ? (
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>No recent runs.</Text>
                ) : (
                  filteredRuns.slice(0, 10).map((run) => {
                    const runFiles = (run.steps ?? [])
                      .map((s) => s.file)
                      .filter((f): f is AutomationRunFile => Boolean(f && f.url));
                    return (
                    <View key={run.id} style={[styles.listRow, { borderTopColor: theme.rowSep, flexDirection: "column", alignItems: "stretch", gap: 6 }]}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[styles.rowLabel, { color: theme.text }]} numberOfLines={1}>
                            {run.automation_name}
                          </Text>
                          <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={2}>
                            {run.summary || run.status} · {formatRelativeDate(run.started_at)}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.badge,
                            {
                              backgroundColor: run.status === "ok" ? theme.okBg : theme.errBg,
                              borderColor: run.status === "ok" ? theme.ok : theme.err,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.badgeTxt,
                              { color: run.status === "ok" ? theme.ok : theme.err },
                            ]}
                          >
                            {run.status}
                          </Text>
                        </View>
                      </View>
                      {runFiles.length > 0 && (
                        <View style={styles.rowGap}>
                          {runFiles.map((rf, idx) => (
                            <Pressable
                              key={`${run.id}-f-${idx}`}
                              disabled={downloadingFileUrl === rf.url}
                              style={[
                                styles.outlineBtn,
                                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                              ]}
                              onPress={() => void handleShareRunFile(rf)}
                            >
                              {downloadingFileUrl === rf.url ? (
                                <ActivityIndicator size={11} color={theme.accent} />
                              ) : (
                                <IconFileText size={12} color={theme.accent} />
                              )}
                              <Text style={[styles.outlineBtnTxt, { color: theme.accent }]}>
                                {rf.filename || "Download report"}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      )}
                    </View>
                    );
                  })
                )}
              </View>
                </>
              )}
            </View>
          )}

          {/* ================= 5. REPORTS ================= */}
          {section === "reports" && (
            <View style={styles.stack}>
              <View style={styles.rowBetween}>
                <Text style={[styles.hintTxt, { color: theme.textMuted, flex: 1 }]}>
                  Build, preview, and export live reports from {page.title || "this page"}.
                </Text>
                {!isViewer && (
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                    onPress={() => {
                      setEditingReportBlock(null);
                      openSubModal("report");
                    }}
                  >
                    <IconPlus size={14} color={theme.accentText} />
                    <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                      New Report
                    </Text>
                  </Pressable>
                )}
              </View>

              {pageReports.length === 0 ? (
                <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    {isViewer
                      ? "No reports configured on this page yet."
                      : "No reports configured on this page yet. Tap New Report to open Report Studio."}
                  </Text>
                </View>
              ) : (
                pageReports.map(({ block, summary: rep }) => (
                  <View
                    key={rep.id}
                    style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={[styles.cardTitle, { color: theme.text }]}>{rep.name}</Text>
                      <View style={[styles.badge, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}>
                        <Text style={[styles.badgeTxt, { color: theme.accent }]}>
                          {rep.kind.toUpperCase()}
                        </Text>
                      </View>
                    </View>
                    {!isViewer && (
                      <View style={styles.rowGap}>
                        <Pressable
                          style={[
                            styles.outlineBtn,
                            { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                          ]}
                          onPress={() => {
                            setEditingReportBlock(block);
                            openSubModal("report");
                          }}
                        >
                          <IconEdit size={12} color={theme.accent} />
                          <Text style={[styles.outlineBtnTxt, { color: theme.accent }]}>
                            Open in Studio & Run
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))
              )}
            </View>
          )}

          {/* ================= 6. PERMISSIONS ================= */}
          {section === "permissions" && (
            <View style={styles.stack}>
              {/* Inheritance banner */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>Permissions policy</Text>
                  <View
                    style={[
                      styles.badge,
                      {
                        backgroundColor: customPermMode ? theme.accentBg : theme.bgElevated,
                        borderColor: customPermMode ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.badgeTxt,
                        { color: customPermMode ? theme.accent : theme.textSoft },
                      ]}
                    >
                      {customPermMode
                        ? "Custom on this page"
                        : parentResolved.sourceNode
                          ? `Inherited from ${parentResolved.sourceNode.title}`
                          : "Default (open)"}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                  {customPermMode
                    ? "Applies to collections and automations on this page and inheriting subpages."
                    : "Flip a toggle below to set custom security rules for this page and its subpages."}
                </Text>

                {canManageOwnerSettings ? (
                  <View style={styles.rowGap}>
                    {customPermMode ? (
                      <Pressable
                        disabled={savingPerms}
                        style={[styles.outlineBtn, { borderColor: theme.border }]}
                        onPress={() => void handleResetToInherit()}
                      >
                        <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>
                          Reset to inherit
                        </Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        style={[styles.outlineBtn, { borderColor: theme.border }]}
                        onPress={() => setCustomPermMode(true)}
                      >
                        <Text style={[styles.outlineBtnTxt, { color: theme.text }]}>
                          Customize here
                        </Text>
                      </Pressable>
                    )}

                    <Pressable
                      disabled={savingPerms}
                      style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                      onPress={() => void handleSavePolicy()}
                    >
                      <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                        {savingPerms ? "Saving..." : "Save policy"}
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    Only vault owners can change permission policies.
                  </Text>
                )}
              </View>

              {/* Row & Collection Security */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>Enable row security</Text>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      Control add, edit, ownership, and row locks for collections here.
                    </Text>
                  </View>
                  <Switch
                    value={permDraft.row.enabled}
                    disabled={!canManageOwnerSettings}
                    onValueChange={(v) => {
                      if (!canManageOwnerSettings) return;
                      setCustomPermMode(true);
                      setPermDraft((p) => ({ ...p, row: { ...p.row, enabled: v } }));
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  />
                </View>

                {permDraft.row.enabled && (
                  <View style={{ gap: 10, marginTop: 6 }}>
                    <View>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Who can add items
                      </Text>
                      <View style={styles.rowGap}>
                        {(["editors", "owners", "automations"] as const).map((lvl) => (
                          <Pressable
                            key={lvl}
                            disabled={!canManageOwnerSettings}
                            style={[
                              styles.choicePill,
                              {
                                backgroundColor:
                                  permDraft.row.create === lvl ? theme.accentBg : theme.bgInput,
                                borderColor:
                                  permDraft.row.create === lvl ? theme.accent : theme.border,
                              },
                            ]}
                            onPress={() => {
                              if (!canManageOwnerSettings) return;
                              setCustomPermMode(true);
                              setPermDraft((p) => ({ ...p, row: { ...p.row, create: lvl } }));
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                color: permDraft.row.create === lvl ? theme.accent : theme.textSoft,
                              }}
                            >
                              {lvl === "editors" ? "Editors" : lvl === "owners" ? "Owners" : "Automations"}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>

                    <View>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Who can edit & delete
                      </Text>
                      <View style={styles.rowGap}>
                        {(["editors", "owners", "automations"] as const).map((lvl) => (
                          <Pressable
                            key={lvl}
                            disabled={!canManageOwnerSettings}
                            style={[
                              styles.choicePill,
                              {
                                backgroundColor:
                                  permDraft.row.edit === lvl ? theme.accentBg : theme.bgInput,
                                borderColor:
                                  permDraft.row.edit === lvl ? theme.accent : theme.border,
                              },
                            ]}
                            onPress={() => {
                              if (!canManageOwnerSettings) return;
                              setCustomPermMode(true);
                              setPermDraft((p) => ({ ...p, row: { ...p.row, edit: lvl } }));
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                color: permDraft.row.edit === lvl ? theme.accent : theme.textSoft,
                              }}
                            >
                              {lvl === "editors" ? "Editors" : lvl === "owners" ? "Owners" : "Automations"}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>

                    <View>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Row owner field (optional)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        editable={canManageOwnerSettings}
                        value={permDraft.row.ownerField}
                        onChangeText={(t) => {
                          if (!canManageOwnerSettings) return;
                          setCustomPermMode(true);
                          setPermDraft((p) => ({ ...p, row: { ...p.row, ownerField: t } }));
                        }}
                        placeholder="e.g. Owner, Assignee"
                        placeholderTextColor={theme.textDim}
                        keyboardAppearance={theme.mode}
                      />
                    </View>

                    <View>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Lock rows when field
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        editable={canManageOwnerSettings}
                        value={permDraft.row.lockField}
                        onChangeText={(t) => {
                          if (!canManageOwnerSettings) return;
                          setCustomPermMode(true);
                          setPermDraft((p) => ({ ...p, row: { ...p.row, lockField: t } }));
                        }}
                        placeholder="e.g. Status"
                        placeholderTextColor={theme.textDim}
                        keyboardAppearance={theme.mode}
                      />
                    </View>

                    {permDraft.row.lockField.trim().length > 0 && (
                      <>
                        <View>
                          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                            Matches values (comma-separated)
                          </Text>
                          <TextInput
                            style={[
                              styles.input,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            editable={canManageOwnerSettings}
                            value={permDraft.row.lockValues}
                            onChangeText={(t) => {
                              if (!canManageOwnerSettings) return;
                              setCustomPermMode(true);
                              setPermDraft((p) => ({ ...p, row: { ...p.row, lockValues: t } }));
                            }}
                            placeholder="Submitted, Approved"
                            placeholderTextColor={theme.textDim}
                            keyboardAppearance={theme.mode}
                          />
                        </View>

                        <View>
                          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                            Lock applies to
                          </Text>
                          <View style={styles.rowGap}>
                            {(
                              [
                                { id: "non_owners", label: "Non-owners" },
                                { id: "all", label: "Everyone (automations only)" },
                              ] as const
                            ).map((opt) => (
                              <Pressable
                                key={opt.id}
                                disabled={!canManageOwnerSettings}
                                style={[
                                  styles.choicePill,
                                  {
                                    backgroundColor:
                                      permDraft.row.lockScope === opt.id
                                        ? theme.accentBg
                                        : theme.bgInput,
                                    borderColor:
                                      permDraft.row.lockScope === opt.id
                                        ? theme.accent
                                        : theme.border,
                                  },
                                ]}
                                onPress={() => {
                                  if (!canManageOwnerSettings) return;
                                  setCustomPermMode(true);
                                  setPermDraft((p) => ({
                                    ...p,
                                    row: { ...p.row, lockScope: opt.id },
                                  }));
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color:
                                      permDraft.row.lockScope === opt.id
                                        ? theme.accent
                                        : theme.textSoft,
                                  }}
                                >
                                  {opt.label}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </View>
                      </>
                    )}
                  </View>
                )}
              </View>

              {/* Automation Security */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>
                      Enable automation security
                    </Text>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      Default run permission for automations on this page and subpages.
                    </Text>
                  </View>
                  <Switch
                    value={permDraft.automation.enabled}
                    disabled={!canManageOwnerSettings}
                    onValueChange={(v) => {
                      if (!canManageOwnerSettings) return;
                      setCustomPermMode(true);
                      setPermDraft((p) => ({
                        ...p,
                        automation: { ...p.automation, enabled: v },
                      }));
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  />
                </View>

                {permDraft.automation.enabled && (
                  <View style={{ gap: 10, marginTop: 6 }}>
                    <View>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Who can run
                      </Text>
                      <View style={styles.pillWrap}>
                        {(
                          [
                            { id: "editors", label: "Editors & owners" },
                            { id: "owners", label: "Owners only" },
                            { id: "viewers", label: "Everyone" },
                            { id: "users", label: "Specific users" },
                          ] as const
                        ).map((opt) => (
                          <Pressable
                            key={opt.id}
                            disabled={!canManageOwnerSettings}
                            style={[
                              styles.choicePill,
                              {
                                backgroundColor:
                                  permDraft.automation.run === opt.id
                                    ? theme.accentBg
                                    : theme.bgInput,
                                borderColor:
                                  permDraft.automation.run === opt.id
                                    ? theme.accent
                                    : theme.border,
                              },
                            ]}
                            onPress={() => {
                              if (!canManageOwnerSettings) return;
                              setCustomPermMode(true);
                              setPermDraft((p) => ({
                                ...p,
                                automation: { ...p.automation, run: opt.id },
                              }));
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                color:
                                  permDraft.automation.run === opt.id
                                    ? theme.accent
                                    : theme.textSoft,
                              }}
                            >
                              {opt.label}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>

                    {permDraft.automation.run === "users" && (
                      <View>
                        <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                          Allowed usernames (comma-separated)
                        </Text>
                        <TextInput
                          style={[
                            styles.input,
                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          editable={canManageOwnerSettings}
                          value={permUsersText}
                          onChangeText={(t) => {
                            if (!canManageOwnerSettings) return;
                            setCustomPermMode(true);
                            setPermUsersText(t);
                          }}
                          placeholder="alice, bob"
                          placeholderTextColor={theme.textDim}
                          keyboardAppearance={theme.mode}
                        />
                      </View>
                    )}
                  </View>
                )}
              </View>

              {/* Subtree Read Access (Page ACL) */}
              <MobilePageAclCard
                server={server}
                wsId={workspaceId}
                page={page}
                canManage={canManageOwnerSettings}
                onNotify={onNotify}
              />
            </View>
          )}
        </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>

      {/* Move Parent Bottom Sheet (inline inside PageSettings Modal) */}
      <BottomSheet
          visible={moveSheetOpen}
          onClose={() => setMoveSheetOpen(false)}
          title="Move to parent"
          maxHeightFraction={0.75}
          inline
        >
          <ScrollView contentContainerStyle={styles.sheetList}>
            <Pressable
              style={[
                styles.sheetRow,
                page.parent_id === null && { backgroundColor: theme.accentBg },
              ]}
              onPress={() => {
                setMoveSheetOpen(false);
                void (async () => {
                  try {
                    await onSavePatch(page.id, { parent_id: null });
                    onNotify?.("Moved to Workspace root");
                  } catch (err) {
                    Alert.alert(
                      "Move failed",
                      err instanceof Error ? err.message : "Could not move page.",
                    );
                  }
                })();
              }}
            >
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Workspace root (top-level)</Text>
              {page.parent_id === null && <IconCheck size={15} color={theme.accent} />}
            </Pressable>
            {validParents.map((cand) => {
              const active = page.parent_id === cand.id;
              const isTplFolder = isTemplatesFolderNode(cand);
              const isSubTpl = isTemplateNode(cand);
              return (
                <Pressable
                  key={cand.id}
                  style={[styles.sheetRow, active && { backgroundColor: theme.accentBg }]}
                  onPress={() => {
                    setMoveSheetOpen(false);
                    void (async () => {
                      try {
                        await onSavePatch(page.id, { parent_id: cand.id });
                        onNotify?.(
                          isTplFolder
                            ? `Moved into "${cand.title || "Templates"}" (now a template)`
                            : `Moved under "${cand.title}"`,
                        );
                      } catch (err) {
                        Alert.alert(
                          "Move failed",
                          err instanceof Error ? err.message : "Could not move page.",
                        );
                      }
                    })();
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      style={[
                        styles.sheetRowTxt,
                        { color: isTplFolder ? theme.accent : theme.text },
                        isTplFolder && { fontWeight: "700" },
                      ]}
                      numberOfLines={1}
                    >
                      {isTplFolder
                        ? `⊞ ${cand.title || "Templates"}`
                        : isSubTpl
                          ? `⊞ ${formatTemplateNodeDisplayName(cand)}`
                          : cand.title || "Untitled"}
                    </Text>
                    {isTplFolder ? (
                      <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                        Turns this page into a reusable template
                      </Text>
                    ) : null}
                  </View>
                  {active && <IconCheck size={15} color={theme.accent} />}
                </Pressable>
              );
            })}
          </ScrollView>
        </BottomSheet>

        {/* Optional Custom Report Filename Prompt when running report automations (inline) */}
        <BottomSheet
          visible={reportRunPrompt !== null}
          onClose={() => setReportRunPrompt(null)}
          title={reportRunPrompt ? `Run "${reportRunPrompt.name}"` : "Run automation"}
          inline
        >
          <View style={styles.sheetForm}>
            <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
              This automation generates a report. Optionally set a custom filename (or leave blank for the default).
            </Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
              value={reportRunFilename}
              onChangeText={setReportRunFilename}
              placeholder="e.g. Monthly-Summary.pdf"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              keyboardAppearance={theme.mode}
            />
            <View style={styles.rowGap}>
              <Pressable
                style={[styles.outlineBtn, { borderColor: theme.border }]}
                onPress={() => setReportRunPrompt(null)}
              >
                <Text style={[styles.outlineBtnTxt, { color: theme.textSoft }]}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryBtn, { backgroundColor: theme.accent, flex: 1, justifyContent: "center" }]}
                onPress={() => {
                  const auto = reportRunPrompt;
                  const fn = reportRunFilename.trim();
                  setReportRunPrompt(null);
                  if (auto) {
                    const opts = fn ? { filename: fn } : undefined;
                    onRunAutomation(auto.id, opts);
                  }
                }}
              >
                <IconPlay size={13} color={theme.accentText} filled />
                <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>Run now</Text>
              </Pressable>
            </View>
          </View>
        </BottomSheet>

      {/* Inline Studio Sub-Views inside PageSettings Modal (single native Modal on iOS) */}
      {activeSubModal === "model" && (
        <ModelEditorModal
          visible
          inline
          initial={editingModel}
          initialForm={editingModel ? formsByModelId[String(editingModel.id)] ?? null : null}
          existingModels={models}
          allNodes={allNodes}
          onRegisterBackHandler={registerStudioBackHandler}
          onClose={closeSubModal}
          onSave={handleSaveModelPayload}
          onDelete={async (m) => {
            if (onDeleteModel) {
              await onDeleteModel(m);
            } else {
              await trackrApi.deleteModelById(server, workspaceId, m.id);
              await onRefreshVault();
              onNotify?.(`Deleted model "${m.name}"`);
            }
          }}
        />
      )}

      {activeSubModal === "automation" && (
        <AutomationEditorModal
          visible
          inline
          server={server}
          workspaceId={workspaceId}
          existingBlock={editingAutoBlock}
          initialDraft={editingAutoDraft}
          connectionInputs={connectionInputs}
          connectionOutputs={connectionOutputs}
          hostPage={page}
          allNodes={allNodes}
          allBlocks={allBlocks}
          models={models}
          onRegisterBackHandler={registerStudioBackHandler}
          onClose={() => {
            setEditingAutoDraft(null);
            closeSubModal();
          }}
          onSave={async (configDcf, existingBlock) => {
            if (existingBlock) {
              await onUpdateBlock({ ...existingBlock, config_dcf: configDcf });
            } else {
              await onCreateBlock(page.id, "automation", configDcf);
            }
            setEditingAutoDraft(null);
            onNotify?.("Saved automation");
          }}
          onDelete={(blk) => {
            onTrashBlock(blk);
          }}
        />
      )}

      {activeSubModal === "report" && (
        <ReportStudioModal
          visible
          inline
          existingBlock={editingReportBlock}
          page={page}
          allNodes={allNodes}
          allBlocks={allBlocks}
          server={server}
          workspaceId={workspaceId}
          onRegisterBackHandler={registerStudioBackHandler}
          onClose={closeSubModal}
          onSave={async (configDcf, existingBlock) => {
            if (existingBlock) {
              await onUpdateBlock({ ...existingBlock, config_dcf: configDcf });
            } else {
              await onCreateBlock(page.id, "report", configDcf);
            }
            onNotify?.("Saved report");
          }}
          onDelete={(blk) => {
            onTrashBlock(blk);
          }}
        />
      )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 16, fontWeight: "700" },
  headerSub: { fontSize: 12 },
  tabsWrap: { borderBottomWidth: StyleSheet.hairlineWidth },
  tabsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  tabBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  tabTxt: { fontSize: 13, fontWeight: "600" },
  tabBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  tabBadgeTxt: { fontSize: 11, fontWeight: "600" },
  bodyScroll: { padding: 14, paddingBottom: 40 },
  stack: { gap: 12 },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  cardTitle: { fontSize: 15, fontWeight: "700" },
  fieldLabel: { fontSize: 12, fontWeight: "600", marginBottom: 4 },
  hintTxt: { fontSize: 12.5, lineHeight: 17 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  input: {
    height: 38,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  textArea: {
    minHeight: 120,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    fontSize: 13.5,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 8,
  },
  primaryBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  outlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
  },
  outlineBtnTxt: { fontSize: 12.5, fontWeight: "600" },
  dangerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
  },
  dangerBtnTxt: { fontSize: 12.5, fontWeight: "600" },
  viewModeGrid: { flexDirection: "row", gap: 8 },
  viewModePill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
  },
  viewModeTxt: { fontSize: 12.5, fontWeight: "600" },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowLabel: { fontSize: 14, fontWeight: "500" },
  actionsFoot: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
  },
  badgeTxt: { fontSize: 11, fontWeight: "600" },
  pillWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  subtlePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  subtlePillTxt: { fontSize: 11.5 },
  choicePill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  emptyCard: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 10,
    padding: 20,
    alignItems: "center",
  },
  sheetList: { padding: 10, gap: 2 },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
  },
  sheetRowTxt: { fontSize: 14.5, fontWeight: "500", flex: 1 },
  sheetForm: { padding: 14, gap: 10 },
});
