import { Directory, File, Paths } from "expo-file-system";
import {
  descendantsOfPage,
  encodeFlatDcf,
  isTrashedNode,
  isValidModelName,
  parseFlatDcf,
  TEMPLATE_MARKER_PROPS,
  todayIso,
  type FormField,
  type MadePage,
  type Model,
  type ModelForm,
  type NewPageInput,
  type PageBlock,
  type PropValue,
  type TrackrNode,
  type TrashRestored,
  type TrashStep,
  type Workspace,
  type WorkspaceBootstrapResponse,
} from "./types";

const LOCAL_VAULT_DIR_NAME = "trackr-local-vaults";
const LEGACY_LOCAL_VAULT_FILE_NAME = "local_vault_v1.json";
const LOCAL_VAULT_META_FILE_NAME = "local_vault_meta_v2.json";
const LOCAL_VAULT_WAL_FILE_NAME = "local_vault_wal_v2.ndjson";
const LOCAL_VAULT_BODIES_DIR_NAME = "local_vault_bodies";
export const LOCAL_VAULT_WAL_COMPACT_THRESHOLD = 64;
const BODY_IO_BATCH_SIZE = 24;

interface LocalVaultState {
  version: number;
  eventSeq: number;
  nextWorkspaceId: number;
  nextNodeId: number;
  nextBlockId: number;
  nextModelId: number;
  workspaces: Workspace[];
  models: Model[];
  nodes: TrackrNode[];
  blocks: PageBlock[];
}

interface LocalVaultWalEntry {
  eventSeq: number;
  nextWorkspaceId: number;
  nextNodeId: number;
  nextBlockId: number;
  nextModelId: number;
  upsertNodes?: TrackrNode[];
  deleteNodeIds?: number[];
  upsertBlocks?: PageBlock[];
  deleteBlockIds?: number[];
  upsertModels?: Model[];
  deleteModelIds?: number[];
  upsertWorkspaces?: Workspace[];
  deleteWorkspaceIds?: number[];
}

let memoryState: LocalVaultState | null = null;
let lastPersistedState: LocalVaultState | null = null;
let hasMetaSnapshotOnDisk = false;
let walEntryCount = 0;
let loadLockPromise: Promise<LocalVaultState> | null = null;
let activePersistPromise: Promise<void> | null = null;
let queuedPersistState: LocalVaultState | null = null;
let queuedPersistWaiters: Array<{ resolve: () => void; reject: (err: unknown) => void }> = [];

async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  // Serialize cold-start hydration; once memoryState is warm, JS single-threaded
  // structural updates run synchronously without artificial microtask waterfalls.
  if (!memoryState && loadLockPromise) {
    await loadLockPromise.catch(() => {});
  }
  return fn();
}

export function resetLocalVaultCacheForTests(): void {
  memoryState = null;
  lastPersistedState = null;
  hasMetaSnapshotOnDisk = false;
  walEntryCount = 0;
  loadLockPromise = null;
  queuedPersistState = null;
}

function localVaultDir(): Directory {
  const dir = new Directory(Paths.document, LOCAL_VAULT_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function localVaultBodiesDir(): Directory {
  const dir = new Directory(localVaultDir(), LOCAL_VAULT_BODIES_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function legacyLocalVaultFile(): File {
  return new File(localVaultDir(), LEGACY_LOCAL_VAULT_FILE_NAME);
}

function localVaultMetaFile(): File {
  return new File(localVaultDir(), LOCAL_VAULT_META_FILE_NAME);
}

function localVaultWalFile(): File {
  return new File(localVaultDir(), LOCAL_VAULT_WAL_FILE_NAME);
}

function localVaultBodyFile(nodeId: number): File {
  return new File(localVaultBodiesDir(), `${nodeId}.md`);
}

function stripNodeBody(n: TrackrNode): TrackrNode {
  if (!n.body_md && !n.body_omitted) return n;
  return { ...n, body_md: "", body_omitted: false };
}

function shallowCloneNode(n: TrackrNode): TrackrNode {
  return {
    ...n,
    models: Array.isArray(n.models) ? [...n.models] : [],
    props: n.props ? { ...n.props } : {},
  };
}

function shallowCloneBlock(b: PageBlock): PageBlock {
  return { ...b };
}

function shallowCloneModel(m: Model): Model {
  return { ...m };
}

function shallowCloneWorkspace(w: Workspace): Workspace {
  return { ...w };
}

async function writeFileAtomicAsync(
  dir: Directory,
  fileName: string,
  content: string,
): Promise<void> {
  const target = new File(dir, fileName);
  const tmp = new File(
    dir,
    `${fileName}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
  );

  // Prefer non-blocking async atomic temp-file write + rename
  if (
    typeof (tmp as { write?: unknown }).write === "function" &&
    typeof (tmp as { move?: unknown }).move === "function"
  ) {
    try {
      await tmp.write(content);
      await tmp.move(target, { overwrite: true });
      return;
    } catch {
      try {
        if (tmp.exists) tmp.delete();
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  // Direct async write fallback
  if (typeof (target as { write?: unknown }).write === "function") {
    await target.write(content);
    return;
  }

  // Graceful sync fallback if a mock File only implements writeSync/moveSync
  try {
    tmp.writeSync(content);
    tmp.moveSync(target, { overwrite: true });
    return;
  } catch {
    try {
      if (tmp.exists) tmp.delete();
    } catch {
      // ignore temp cleanup failure
    }
  }

  target.writeSync(content);
}

async function appendWalLineAsync(line: string): Promise<void> {
  const file = localVaultWalFile();
  if (typeof (file as { write?: unknown }).write === "function") {
    if (file.exists) {
      await file.write(line, { append: true });
    } else {
      await file.write(line);
    }
    return;
  }
  const prev = file.exists ? await file.text().catch(() => "") : "";
  file.writeSync(prev + line);
}

function serializeMetaState(state: LocalVaultState): string {
  const meta: LocalVaultState = {
    version: 2,
    eventSeq: state.eventSeq,
    nextWorkspaceId: state.nextWorkspaceId,
    nextNodeId: state.nextNodeId,
    nextBlockId: state.nextBlockId,
    nextModelId: state.nextModelId,
    workspaces: state.workspaces,
    models: state.models,
    nodes: state.nodes.map(stripNodeBody),
    blocks: state.blocks,
  };
  return JSON.stringify(meta);
}

async function writeNodeBodyFileAsync(nodeId: number, bodyMd: string): Promise<void> {
  if (!bodyMd) {
    try {
      const f = localVaultBodyFile(nodeId);
      if (f.exists) f.delete();
    } catch {
      // ignore cleanup failure
    }
    return;
  }
  await writeFileAtomicAsync(localVaultBodiesDir(), `${nodeId}.md`, bodyMd);
}

async function writeBodyFilesBatchedAsync(
  entries: ReadonlyArray<{ id: number; body_md: string }>,
): Promise<void> {
  for (let i = 0; i < entries.length; i += BODY_IO_BATCH_SIZE) {
    const batch = entries.slice(i, i + BODY_IO_BATCH_SIZE);
    await Promise.all(batch.map((item) => writeNodeBodyFileAsync(item.id, item.body_md)));
  }
}

async function writeFullMetaSnapshotAndResetWalAsync(state: LocalVaultState): Promise<void> {
  await writeFileAtomicAsync(localVaultDir(), LOCAL_VAULT_META_FILE_NAME, serializeMetaState(state));
  hasMetaSnapshotOnDisk = true;
  walEntryCount = 0;
  try {
    const wal = localVaultWalFile();
    if (wal.exists) wal.delete();
  } catch {
    // ignore wal cleanup failure
  }
}

function diffById<T extends { id: number }>(
  prev: readonly T[],
  next: readonly T[],
): { upserted: T[]; deletedIds: number[] } {
  if (prev === next) return { upserted: [], deletedIds: [] };
  // O(N) pointer-equality fast path when length & order match (e.g. single updateLocalNode)
  if (prev.length === next.length) {
    let sameIds = true;
    const upserted: T[] = [];
    for (let i = 0; i < next.length; i += 1) {
      const p = prev[i];
      const n = next[i];
      if (p === n) continue;
      if (p.id !== n.id) {
        sameIds = false;
        break;
      }
      upserted.push(n);
    }
    if (sameIds) return { upserted, deletedIds: [] };
  }
  const prevById = new Map<number, T>();
  for (let i = 0; i < prev.length; i += 1) prevById.set(prev[i].id, prev[i]);
  const nextIds = new Set<number>();
  const upserted: T[] = [];
  for (let i = 0; i < next.length; i += 1) {
    const n = next[i];
    nextIds.add(n.id);
    if (prevById.get(n.id) !== n) upserted.push(n);
  }
  const deletedIds: number[] = [];
  for (let i = 0; i < prev.length; i += 1) {
    if (!nextIds.has(prev[i].id)) deletedIds.push(prev[i].id);
  }
  return { upserted, deletedIds };
}

async function persistStateDeltaAsync(
  prevState: LocalVaultState | null,
  targetState: LocalVaultState,
): Promise<void> {
  if (!prevState || !hasMetaSnapshotOnDisk) {
    const bodyEntries: Array<{ id: number; body_md: string }> = [];
    for (let i = 0; i < targetState.nodes.length; i += 1) {
      const n = targetState.nodes[i];
      if (n.body_md) bodyEntries.push({ id: n.id, body_md: n.body_md });
    }
    await writeBodyFilesBatchedAsync(bodyEntries);
    await writeFullMetaSnapshotAndResetWalAsync(targetState);
    lastPersistedState = targetState;
    return;
  }

  const nodeDiff = diffById(prevState.nodes, targetState.nodes);
  const blockDiff = diffById(prevState.blocks, targetState.blocks);
  const modelDiff = diffById(prevState.models, targetState.models);
  const wsDiff = diffById(prevState.workspaces, targetState.workspaces);

  // Write only changed node bodies to per-node body files
  if (nodeDiff.upserted.length > 0) {
    const prevNodeById =
      nodeDiff.upserted.length > 4
        ? new Map(prevState.nodes.map((n) => [n.id, n]))
        : null;
    const bodyUpdates: Array<{ id: number; body_md: string }> = [];
    for (let i = 0; i < nodeDiff.upserted.length; i += 1) {
      const nextNode = nodeDiff.upserted[i];
      const prevNode = prevNodeById
        ? prevNodeById.get(nextNode.id)
        : prevState.nodes.find((n) => n.id === nextNode.id);
      if (!prevNode || prevNode.body_md !== nextNode.body_md) {
        bodyUpdates.push({ id: nextNode.id, body_md: nextNode.body_md ?? "" });
      }
    }
    if (bodyUpdates.length > 0) {
      await writeBodyFilesBatchedAsync(bodyUpdates);
    }
  }

  // Delete body files for purged nodes
  for (let i = 0; i < nodeDiff.deletedIds.length; i += 1) {
    try {
      const f = localVaultBodyFile(nodeDiff.deletedIds[i]);
      if (f.exists) f.delete();
    } catch {
      // ignore body cleanup error
    }
  }

  // Periodic compaction: fold WAL into metadata-only snapshot every N mutations
  if (walEntryCount + 1 >= LOCAL_VAULT_WAL_COMPACT_THRESHOLD) {
    await writeFullMetaSnapshotAndResetWalAsync(targetState);
    lastPersistedState = targetState;
    return;
  }

  const walEntry: LocalVaultWalEntry = {
    eventSeq: targetState.eventSeq,
    nextWorkspaceId: targetState.nextWorkspaceId,
    nextNodeId: targetState.nextNodeId,
    nextBlockId: targetState.nextBlockId,
    nextModelId: targetState.nextModelId,
    ...(nodeDiff.upserted.length > 0 ? { upsertNodes: nodeDiff.upserted.map(stripNodeBody) } : {}),
    ...(nodeDiff.deletedIds.length > 0 ? { deleteNodeIds: nodeDiff.deletedIds } : {}),
    ...(blockDiff.upserted.length > 0 ? { upsertBlocks: blockDiff.upserted } : {}),
    ...(blockDiff.deletedIds.length > 0 ? { deleteBlockIds: blockDiff.deletedIds } : {}),
    ...(modelDiff.upserted.length > 0 ? { upsertModels: modelDiff.upserted } : {}),
    ...(modelDiff.deletedIds.length > 0 ? { deleteModelIds: modelDiff.deletedIds } : {}),
    ...(wsDiff.upserted.length > 0 ? { upsertWorkspaces: wsDiff.upserted } : {}),
    ...(wsDiff.deletedIds.length > 0 ? { deleteWorkspaceIds: wsDiff.deletedIds } : {}),
  };

  await appendWalLineAsync(`${JSON.stringify(walEntry)}\n`);
  walEntryCount += 1;
  lastPersistedState = targetState;
}

function schedulePersist(state: LocalVaultState): Promise<void> {
  queuedPersistState = state;
  const waiterPromise = new Promise<void>((resolve, reject) => {
    queuedPersistWaiters.push({ resolve, reject });
  });

  if (!activePersistPromise) {
    activePersistPromise = (async () => {
      // Yield one microtask so back-to-back mutations in the same tick coalesce into a single disk write
      await Promise.resolve();
      try {
        while (queuedPersistState) {
          const targetState = queuedPersistState;
          const waiters = queuedPersistWaiters;
          queuedPersistState = null;
          queuedPersistWaiters = [];
          try {
            await persistStateDeltaAsync(lastPersistedState, targetState);
            for (const w of waiters) w.resolve();
          } catch (err) {
            for (const w of waiters) w.reject(err);
          }
        }
      } finally {
        activePersistPromise = null;
        if (queuedPersistState) {
          const nextState = queuedPersistState;
          const nextWaiters = queuedPersistWaiters;
          queuedPersistState = null;
          queuedPersistWaiters = [];
          void schedulePersist(nextState).then(
            () => {
              for (const w of nextWaiters) w.resolve();
            },
            (err) => {
              for (const w of nextWaiters) w.reject(err);
            },
          );
        }
      }
    })();
  }

  return waiterPromise;
}

function createStarterState(): LocalVaultState {
  const now = new Date().toISOString();
  const today = todayIso(0);
  const inTwoDays = todayIso(2);
  const nextWeek = todayIso(5);

  const taskSchema = [
    "status?: todo | in_progress | done = todo",
    "priority?: low | medium | high = medium",
    "due?: string format date",
    "done?: bool = false",
  ].join("\n");

  const projectSchema = [
    "status?: planning | active | paused | done = active",
    "owner?: string",
    "target_date?: string format date",
    "summary?: string",
  ].join("\n");

  const quickTasksBlockConfig = encodeFlatDcf({
    title: "Quick Tasks",
    model: "Task",
    view: "table",
    collection_tag: "quick-tasks",
  });

  const welcomeBody = [
    "# Welcome to Trackr",
    "",
    "> [!tip] Local-first workspace",
    "> Everything in this vault is stored directly on your device—no server required. You can connect a remote Trackr server anytime from Settings.",
    "",
    "## Get Started",
    "",
    "- [x] Create your on-device vault",
    "- [ ] Review your starter tasks in [[Quick Tasks]]",
    "- [ ] Jot down a thought in [[Daily Notes]]",
    "- [ ] Try adding a new page or switching collection views (Table, Board, Cards)",
    "",
    "> [!note] Wikilinks & Structure",
    "> Type `[[Page Name]]` anywhere in a note to link pages together, or organize structured items with Models like `Task` and `Project`.",
  ].join("\n");

  const dailyNotesBody = [
    "# Daily Notes",
    "",
    `> [!note] ${today}`,
    "> Use this space for meeting notes, scratchpad ideas, and quick daily capture.",
    "",
    "## Today's Focus",
    "",
    "- [ ] Pick top 3 priorities from [[Quick Tasks]]",
    "- [ ] Capture notes and link back to [[Welcome to Trackr]]",
    "",
    "## Scratchpad",
    "",
    "- Ideas, links, and snippets go here.",
  ].join("\n");

  const workspaces: Workspace[] = [
    {
      id: 1,
      slug: "personal",
      name: "Personal",
      created_at: now,
    },
  ];

  const models: Model[] = [
    {
      id: 1,
      workspace_id: 1,
      scope_node_id: null,
      name: "Task",
      schema_dcf: taskSchema,
      version: 1,
      updated_at: now,
    },
    {
      id: 2,
      workspace_id: 1,
      scope_node_id: null,
      name: "Project",
      schema_dcf: projectSchema,
      version: 1,
      updated_at: now,
    },
  ];

  const nodes: TrackrNode[] = [
    {
      id: 1,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Welcome to Trackr",
      body_md: welcomeBody,
      body_omitted: false,
      view_mode: "text",
      updated_at: now,
      models: [],
      props: { icon: "sparkles" },
    },
    {
      id: 2,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Quick Tasks",
      body_md: "Track your everyday tasks across table, board, and calendar views.",
      body_omitted: false,
      view_mode: "collection",
      updated_at: now,
      models: [],
      props: { icon: "check-square" },
    },
    {
      id: 3,
      workspace_id: 1,
      parent_id: 2,
      kind: "page",
      title: "Explore Trackr Mobile offline mode",
      body_md: "Try editing notes, checking off tasks, and creating pages completely offline.",
      body_omitted: false,
      view_mode: "text",
      updated_at: now,
      models: ["Task"],
      props: {
        _collection: "quick-tasks",
        status: "in_progress",
        priority: "high",
        due: today,
        done: false,
      },
    },
    {
      id: 4,
      workspace_id: 1,
      parent_id: 2,
      kind: "page",
      title: "Create your first custom page or note",
      body_md: "Tap the + button to add a new note or collection item and link it with [[Welcome to Trackr]].",
      body_omitted: false,
      view_mode: "text",
      updated_at: now,
      models: ["Task"],
      props: {
        _collection: "quick-tasks",
        status: "todo",
        priority: "medium",
        due: inTwoDays,
        done: false,
      },
    },
    {
      id: 5,
      workspace_id: 1,
      parent_id: 2,
      kind: "page",
      title: "Connect a self-hosted Trackr server (optional)",
      body_md: "When you are ready to sync across devices, add your LAN or Tailscale Trackr server URL.",
      body_omitted: false,
      view_mode: "text",
      updated_at: now,
      models: ["Task"],
      props: {
        _collection: "quick-tasks",
        status: "todo",
        priority: "low",
        due: nextWeek,
        done: false,
      },
    },
    {
      id: 6,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Daily Notes",
      body_md: dailyNotesBody,
      body_omitted: false,
      view_mode: "text",
      updated_at: now,
      models: [],
      props: { icon: "calendar" },
    },
  ];

  const blocks: PageBlock[] = [
    {
      id: 1,
      workspace_id: 1,
      container_id: 2,
      kind: "collection",
      config_dcf: quickTasksBlockConfig,
    },
  ];

  return {
    version: 1,
    eventSeq: 1,
    nextWorkspaceId: 2,
    nextNodeId: 7,
    nextBlockId: 2,
    nextModelId: 3,
    workspaces,
    models,
    nodes,
    blocks,
  };
}

function parseSchemaFieldsForForm(schemaDcf: string): FormField[] {
  const fields: FormField[] = [];
  let pendingDoc = "";
  for (const rawLine of (schemaDcf || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("extend ")) {
      continue;
    }
    if (line.startsWith("///")) {
      pendingDoc = line.slice(3).trim();
      continue;
    }
    const m = line.match(/^([A-Za-z0-9_]+)(\?)?\s*:\s*(.+)$/);
    if (!m) {
      pendingDoc = "";
      continue;
    }
    const name = m[1];
    const required = !m[2];
    const rest = m[3].trim();
    let typeExpr = rest;
    let defaultVal = "";
    const eqIdx = rest.indexOf("=");
    if (eqIdx >= 0) {
      typeExpr = rest.slice(0, eqIdx).trim();
      defaultVal = rest.slice(eqIdx + 1).trim().replace(/^"(.*)"$/, "$1");
    }

    let widget: FormField["widget"] = "text";
    let dcfType = typeExpr;
    let format = "";
    let choices: string[] = [];

    if (typeExpr.includes("|")) {
      widget = "select";
      choices = typeExpr
        .split("|")
        .map((c) => c.trim().replace(/^"(.*)"$/, "$1"))
        .filter(Boolean);
      dcfType = "enum";
    } else if (/^bool\b/i.test(typeExpr)) {
      widget = "checkbox";
      dcfType = "bool";
    } else if (/format\s+date\b/i.test(typeExpr)) {
      widget = "date";
      dcfType = "string";
      format = "date";
    } else if (/format\s+rfc3339\b/i.test(typeExpr)) {
      widget = "datetime";
      dcfType = "string";
      format = "rfc3339";
    } else if (/format\s+url\b/i.test(typeExpr)) {
      widget = "url";
      dcfType = "string";
      format = "url";
    } else if (/format\s+email\b/i.test(typeExpr)) {
      widget = "email";
      dcfType = "string";
      format = "email";
    } else if (/^(i64|i32|u8|f64|f32|int|float|number)\b/i.test(typeExpr)) {
      widget = "number";
      dcfType = typeExpr.split(/\s+/)[0];
    } else if (/^\[string\]/i.test(typeExpr)) {
      widget = "tags";
      dcfType = "[string]";
    } else if (/^duration\b/i.test(typeExpr)) {
      widget = "duration";
      dcfType = "duration";
    } else if (/^size\b/i.test(typeExpr)) {
      widget = "size";
      dcfType = "size";
    } else if (/^dcf\b/i.test(typeExpr)) {
      widget = "dcf";
      dcfType = "dcf";
    }

    fields.push({
      name,
      widget,
      dcf_type: dcfType,
      format,
      doc: pendingDoc,
      required,
      default: defaultVal,
      min: "",
      max: "",
      choices,
    });
    pendingDoc = "";
  }
  return fields;
}

function buildFormsByModelId(models: Model[]): Record<string, ModelForm> {
  const out: Record<string, ModelForm> = {};
  for (const m of models) {
    out[String(m.id)] = {
      model: m.name,
      version: m.version,
      fields: parseSchemaFieldsForForm(m.schema_dcf),
    };
  }
  return out;
}

function applyEntityDelta<T extends { id: number }>(
  list: T[],
  upserts?: T[],
  deletes?: number[],
): T[] {
  if ((!upserts || upserts.length === 0) && (!deletes || deletes.length === 0)) {
    return list;
  }
  const delSet = deletes && deletes.length > 0 ? new Set(deletes) : null;
  const map = new Map<number, T>();
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (delSet && delSet.has(item.id)) continue;
    map.set(item.id, item);
  }
  if (upserts) {
    for (let i = 0; i < upserts.length; i += 1) {
      const item = upserts[i];
      if (delSet && delSet.has(item.id)) continue;
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function hydrateParsedState(parsed: Partial<LocalVaultState>): LocalVaultState | null {
  if (
    !parsed ||
    !Array.isArray(parsed.workspaces) ||
    parsed.workspaces.length === 0 ||
    !Array.isArray(parsed.nodes) ||
    !Array.isArray(parsed.blocks) ||
    !Array.isArray(parsed.models)
  ) {
    return null;
  }
  const maxWsId = parsed.workspaces.reduce((acc, w) => Math.max(acc, w.id || 0), 0);
  const maxNodeId = parsed.nodes.reduce((acc, n) => Math.max(acc, n.id || 0), 0);
  const maxBlockId = parsed.blocks.reduce((acc, b) => Math.max(acc, b.id || 0), 0);
  const maxModelId = parsed.models.reduce((acc, m) => Math.max(acc, m.id || 0), 0);
  return {
    version: parsed.version ?? 2,
    eventSeq: parsed.eventSeq ?? 1,
    nextWorkspaceId: Math.max(parsed.nextWorkspaceId ?? 1, maxWsId + 1),
    nextNodeId: Math.max(parsed.nextNodeId ?? 1, maxNodeId + 1),
    nextBlockId: Math.max(parsed.nextBlockId ?? 1, maxBlockId + 1),
    nextModelId: Math.max(parsed.nextModelId ?? 1, maxModelId + 1),
    workspaces: parsed.workspaces,
    models: parsed.models,
    nodes: parsed.nodes,
    blocks: parsed.blocks,
  };
}

async function replayLocalVaultWalAsync(
  base: LocalVaultState,
): Promise<{ state: LocalVaultState; replayedLines: number }> {
  const walFile = localVaultWalFile();
  if (!walFile.exists) return { state: base, replayedLines: 0 };
  const raw = await walFile.text().catch(() => "");
  if (!raw) return { state: base, replayedLines: 0 };

  let cur = base;
  let replayedLines = 0;
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      const entry = JSON.parse(trimmed) as Partial<LocalVaultWalEntry>;
      if (!entry || typeof entry !== "object") continue;
      cur = {
        ...cur,
        eventSeq: typeof entry.eventSeq === "number" ? Math.max(cur.eventSeq, entry.eventSeq) : cur.eventSeq,
        nextWorkspaceId:
          typeof entry.nextWorkspaceId === "number"
            ? Math.max(cur.nextWorkspaceId, entry.nextWorkspaceId)
            : cur.nextWorkspaceId,
        nextNodeId:
          typeof entry.nextNodeId === "number"
            ? Math.max(cur.nextNodeId, entry.nextNodeId)
            : cur.nextNodeId,
        nextBlockId:
          typeof entry.nextBlockId === "number"
            ? Math.max(cur.nextBlockId, entry.nextBlockId)
            : cur.nextBlockId,
        nextModelId:
          typeof entry.nextModelId === "number"
            ? Math.max(cur.nextModelId, entry.nextModelId)
            : cur.nextModelId,
        workspaces: applyEntityDelta(cur.workspaces, entry.upsertWorkspaces, entry.deleteWorkspaceIds),
        models: applyEntityDelta(cur.models, entry.upsertModels, entry.deleteModelIds),
        nodes: applyEntityDelta(cur.nodes, entry.upsertNodes, entry.deleteNodeIds),
        blocks: applyEntityDelta(cur.blocks, entry.upsertBlocks, entry.deleteBlockIds),
      };
      replayedLines += 1;
    } catch {
      // ignore truncated trailing WAL line on crash recovery
    }
  }
  return { state: cur, replayedLines };
}

async function hydrateNodeBodiesFromDiskAsync(state: LocalVaultState): Promise<LocalVaultState> {
  const bodiesDir = new Directory(localVaultDir(), LOCAL_VAULT_BODIES_DIR_NAME);
  if (!bodiesDir.exists || state.nodes.length === 0) return state;

  const filesById = new Map<number, File>();
  try {
    for (const item of bodiesDir.list()) {
      if (!(item instanceof File)) continue;
      const name = item.name || "";
      if (!name.endsWith(".md")) continue;
      const idNum = Number(name.slice(0, -3));
      if (Number.isInteger(idNum) && idNum > 0) {
        filesById.set(idNum, item);
      }
    }
  } catch {
    return state;
  }
  if (filesById.size === 0) return state;

  const bodyMap = new Map<number, string>();
  const toRead: Array<{ id: number; file: File }> = [];
  for (let i = 0; i < state.nodes.length; i += 1) {
    const id = state.nodes[i].id;
    const f = filesById.get(id);
    if (f) toRead.push({ id, file: f });
  }
  for (let i = 0; i < toRead.length; i += BODY_IO_BATCH_SIZE) {
    const batch = toRead.slice(i, i + BODY_IO_BATCH_SIZE);
    const texts = await Promise.all(
      batch.map(async (item) => {
        try {
          const text = await item.file.text();
          return { id: item.id, text };
        } catch {
          return null;
        }
      }),
    );
    for (let j = 0; j < texts.length; j += 1) {
      const rec = texts[j];
      if (rec) bodyMap.set(rec.id, rec.text);
    }
  }

  const hydratedNodes = state.nodes.map((n) => {
    const body = bodyMap.get(n.id);
    if (body !== undefined) {
      return { ...n, body_md: body, body_omitted: false };
    }
    return n.body_omitted ? { ...n, body_md: n.body_md ?? "", body_omitted: false } : n;
  });
  return { ...state, nodes: hydratedNodes };
}

async function readOrSeedStateUnlocked(): Promise<LocalVaultState> {
  if (memoryState) {
    return memoryState;
  }
  if (loadLockPromise) {
    return loadLockPromise;
  }
  loadLockPromise = (async (): Promise<LocalVaultState> => {
    // 1. Try v2 metadata snapshot + WAL + per-node body files
    try {
      const metaFile = localVaultMetaFile();
      if (metaFile.exists) {
        const raw = await metaFile.text();
        if (raw) {
          const parsed = hydrateParsedState(JSON.parse(raw) as Partial<LocalVaultState>);
          if (parsed) {
            const { state: replayed, replayedLines } = await replayLocalVaultWalAsync(parsed);
            const hydrated = await hydrateNodeBodiesFromDiskAsync(replayed);
            hasMetaSnapshotOnDisk = true;
            walEntryCount = replayedLines;
            lastPersistedState = hydrated;
            memoryState = hydrated;
            return hydrated;
          }
        }
      }
    } catch {
      // fall through to legacy v1 migration or starter state
    }

    // 2. Seamless backward-compatible migration from legacy monolithic local_vault_v1.json
    try {
      const legacyFile = legacyLocalVaultFile();
      if (legacyFile.exists) {
        const raw = await legacyFile.text();
        if (raw) {
          const hydrated = hydrateParsedState(JSON.parse(raw) as Partial<LocalVaultState>);
          if (hydrated) {
            hydrated.version = 2;
            memoryState = hydrated;
            try {
              const bodyEntries: Array<{ id: number; body_md: string }> = [];
              for (let i = 0; i < hydrated.nodes.length; i += 1) {
                const n = hydrated.nodes[i];
                if (n.body_md) bodyEntries.push({ id: n.id, body_md: n.body_md });
              }
              await writeBodyFilesBatchedAsync(bodyEntries);
              await writeFullMetaSnapshotAndResetWalAsync(hydrated);
              lastPersistedState = hydrated;
              try {
                if (legacyFile.exists) legacyFile.delete();
              } catch {
                // non-fatal legacy cleanup failure
              }
            } catch {
              // If migration write fails (e.g. disk full), keep state in memory and retry on next edit
              hasMetaSnapshotOnDisk = false;
              lastPersistedState = null;
            }
            return hydrated;
          }
        }
      }
    } catch {
      // corrupt or unreadable file -> fall back to starter state
    }

    const starter = createStarterState();
    starter.version = 2;
    memoryState = starter;
    await schedulePersist(starter);
    return starter;
  })();
  try {
    return await loadLockPromise;
  } finally {
    loadLockPromise = null;
  }
}

function slugifyName(raw: string): string {
  return (
    (raw || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "workspace"
  );
}

export async function loadLocalVaultData(wsId?: number): Promise<WorkspaceBootstrapResponse> {
  return withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const targetWs =
      (wsId !== undefined && wsId > 0
        ? state.workspaces.find((w) => w.id === wsId)
        : undefined) ?? state.workspaces[0];
    const resolvedWsId = targetWs.id;

    const wsModels = state.models
      .filter((m) => m.workspace_id === resolvedWsId)
      .map(shallowCloneModel);
    const wsNodes = state.nodes
      .filter((n) => n.workspace_id === resolvedWsId)
      .map(shallowCloneNode);
    const wsBlocks = state.blocks
      .filter((b) => b.workspace_id === resolvedWsId)
      .map(shallowCloneBlock);

    return {
      name: "On This Device",
      version: "0.32.3",
      protocol: "1",
      auth: "none",
      workspace_id: resolvedWsId,
      event_seq: state.eventSeq,
      bodies_included: true,
      workspaces: state.workspaces.map(shallowCloneWorkspace),
      models: wsModels,
      forms_by_model_id: buildFormsByModelId(wsModels),
      nodes: wsNodes,
      blocks: wsBlocks,
    };
  });
}

export async function createLocalNode(
  wsId: number,
  input: NewPageInput,
): Promise<MadePage> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const now = new Date().toISOString();
    const id = state.nextNodeId;
    let nextBlockId = state.nextBlockId;

    const props: Record<string, PropValue> = {};
    if (input.props && typeof input.props === "object") {
      for (const [k, v] of Object.entries(input.props)) {
        if (v !== null && v !== undefined) props[k] = v;
      }
    }

    let parentId: number | null = input.parent_id ?? null;
    const models = Array.isArray(input.models) ? [...input.models] : [];
    const tplNode =
      typeof input.template === "number" && input.template > 0
        ? state.nodes.find((n) => n.workspace_id === wsId && n.id === input.template && !isTrashedNode(n))
        : undefined;
    if (tplNode) {
      const markerSet = new Set<string>(TEMPLATE_MARKER_PROPS);
      for (const [k, v] of Object.entries(tplNode.props ?? {})) {
        if (markerSet.has(k)) continue;
        if (!(k in props)) props[k] = v;
      }
      for (const mName of tplNode.models ?? []) {
        if (!models.includes(mName)) models.push(mName);
      }
    }

    // If created via a collection block, inherit collection tag, model, and container parent
    if (typeof input.collection_block === "number" && input.collection_block > 0) {
      const colBlock = state.blocks.find(
        (b) => b.workspace_id === wsId && b.id === input.collection_block,
      );
      if (colBlock) {
        if (parentId === null) parentId = colBlock.container_id;
        const cfg = parseFlatDcf(colBlock.config_dcf);
        if (cfg.collection_tag && !props._collection) {
          props._collection = cfg.collection_tag;
        }
        if (cfg.model && !models.includes(cfg.model)) {
          models.push(cfg.model);
        }
      }
    }

    const viewMode =
      input.view_mode ||
      (tplNode?.view_mode || "") ||
      (input.table ? "collection" : "text");

    const node: TrackrNode = {
      id,
      workspace_id: wsId,
      parent_id: parentId,
      kind: "page",
      title: (input.title || "").trim() || (tplNode?.title || "").trim() || "Untitled",
      body_md:
        typeof input.body_md === "string" && input.body_md.length > 0
          ? input.body_md
          : tplNode?.body_md ?? "",
      body_omitted: false,
      view_mode: viewMode,
      updated_at: now,
      models,
      props,
    };

    const createdBlocks: PageBlock[] = [];
    if (tplNode) {
      for (const b of state.blocks) {
        if (b.workspace_id === wsId && b.container_id === tplNode.id) {
          const blockId = nextBlockId++;
          createdBlocks.push({
            ...b,
            id: blockId,
            container_id: node.id,
          });
        }
      }
    }
    if (input.table) {
      const blockId = nextBlockId++;
      const cfgMap: Record<string, string> = {
        title: node.title,
        view: "table",
        collection_tag: `${slugifyName(node.title)}-${blockId}`,
      };
      if (input.table.model) cfgMap.model = input.table.model;
      if (input.table.scope) cfgMap.scope = input.table.scope;
      const blk: PageBlock = {
        id: blockId,
        workspace_id: wsId,
        container_id: node.id,
        kind: "collection",
        config_dcf: encodeFlatDcf(cfgMap),
      };
      createdBlocks.push(blk);
    }

    const updatedState: LocalVaultState = {
      ...state,
      nextNodeId: id + 1,
      nextBlockId,
      eventSeq: state.eventSeq + 1,
      nodes: [...state.nodes, node],
      blocks: createdBlocks.length > 0 ? [...state.blocks, ...createdBlocks] : state.blocks,
    };
    memoryState = updatedState;
    return {
      nextState: updatedState,
      result: {
        node: shallowCloneNode(node),
        blocks: createdBlocks.map(shallowCloneBlock),
        pages: [],
      },
    };
  });
  await schedulePersist(nextState);
  return result;
}

export async function updateLocalNode(
  wsId: number,
  nodeId: number,
  patch: {
    title?: string;
    body_md?: string;
    view_mode?: string;
    parent_id?: number | null;
    models?: string[];
    props?: Record<string, PropValue | null>;
  },
): Promise<TrackrNode> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const idx = state.nodes.findIndex((n) => n.workspace_id === wsId && n.id === nodeId);
    if (idx < 0) {
      throw new Error(`Local node #${nodeId} not found in workspace #${wsId}`);
    }
    const cur = state.nodes[idx];
    const nextProps: Record<string, PropValue> = { ...(cur.props ?? {}) };
    if (patch.props && typeof patch.props === "object") {
      for (const [k, v] of Object.entries(patch.props)) {
        if (v === null) delete nextProps[k];
        else nextProps[k] = v;
      }
    }

    const updated: TrackrNode = {
      ...cur,
      title: patch.title !== undefined ? patch.title : cur.title,
      body_md: patch.body_md !== undefined ? patch.body_md : cur.body_md,
      body_omitted: false,
      view_mode: patch.view_mode !== undefined ? patch.view_mode : cur.view_mode,
      parent_id: patch.parent_id !== undefined ? patch.parent_id : cur.parent_id,
      models: patch.models !== undefined ? [...patch.models] : cur.models,
      props: nextProps,
      updated_at: new Date().toISOString(),
    };

    const nextNodes = state.nodes.slice();
    nextNodes[idx] = updated;
    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      nodes: nextNodes,
    };
    memoryState = updatedState;
    return { nextState: updatedState, result: shallowCloneNode(updated) };
  });
  await schedulePersist(nextState);
  return result;
}

export async function trashLocalNode(wsId: number, nodeId: number): Promise<TrashStep> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const now = new Date().toISOString();
    const wsNodes = state.nodes.filter((n) => n.workspace_id === wsId);
    const target = wsNodes.find((n) => n.id === nodeId);
    if (!target) {
      return {
        nextState: null as LocalVaultState | null,
        result: { stamp: now, blocks: [], hosts: [], nodes: [] },
      };
    }

    const affectedIds = new Set<number>([
      nodeId,
      ...descendantsOfPage(wsNodes, nodeId).map((n) => n.id),
    ]);
    const updatedNodes: TrackrNode[] = [];
    const nextNodes = state.nodes.map((n) => {
      if (n.workspace_id !== wsId || !affectedIds.has(n.id)) return n;
      const next: TrackrNode = {
        ...n,
        props: { ...(n.props ?? {}), _trashed: true, _trashed_at: now },
        updated_at: now,
      };
      updatedNodes.push(shallowCloneNode(next));
      return next;
    });

    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      nodes: nextNodes,
    };
    memoryState = updatedState;
    return {
      nextState: updatedState,
      result: {
        stamp: now,
        blocks: [],
        hosts: [],
        nodes: updatedNodes,
      },
    };
  });
  if (nextState) await schedulePersist(nextState);
  return result;
}

export async function restoreLocalNode(wsId: number, nodeId: number): Promise<TrashRestored> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const now = new Date().toISOString();
    const wsNodes = state.nodes.filter((n) => n.workspace_id === wsId);
    const target = wsNodes.find((n) => n.id === nodeId);
    if (!target) {
      return {
        nextState: null as LocalVaultState | null,
        result: { blocks: [], hosts: [], nodes: [] },
      };
    }

    const affectedIds = new Set<number>([
      nodeId,
      ...descendantsOfPage(wsNodes, nodeId).map((n) => n.id),
    ]);
    const restoredNodes: TrackrNode[] = [];
    const nextNodes = state.nodes.map((n) => {
      if (n.workspace_id !== wsId || !affectedIds.has(n.id)) return n;
      const nextProps = { ...(n.props ?? {}) };
      delete nextProps._trashed;
      delete nextProps._trashed_at;
      const next: TrackrNode = {
        ...n,
        props: nextProps,
        updated_at: now,
      };
      restoredNodes.push(shallowCloneNode(next));
      return next;
    });

    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      nodes: nextNodes,
    };
    memoryState = updatedState;
    return {
      nextState: updatedState,
      result: {
        blocks: [],
        hosts: [],
        nodes: restoredNodes,
      },
    };
  });
  if (nextState) await schedulePersist(nextState);
  return result;
}

export async function purgeLocalNode(wsId: number, nodeId: number): Promise<{ deleted: number }> {
  const { nextState, deleted } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const wsNodes = state.nodes.filter((n) => n.workspace_id === wsId);
    const target = wsNodes.find((n) => n.id === nodeId);
    if (!target) {
      return { nextState: null as LocalVaultState | null, deleted: 0 };
    }

    const purgeIds = new Set<number>([
      nodeId,
      ...descendantsOfPage(wsNodes, nodeId).map((n) => n.id),
    ]);

    const prevCount = state.nodes.length;
    const nextNodes = state.nodes.filter(
      (n) => !(n.workspace_id === wsId && purgeIds.has(n.id)),
    );
    const nextBlocks = state.blocks.filter(
      (b) => !(b.workspace_id === wsId && purgeIds.has(b.container_id)),
    );
    const count = prevCount - nextNodes.length;

    if (count > 0) {
      const updatedState: LocalVaultState = {
        ...state,
        eventSeq: state.eventSeq + 1,
        nodes: nextNodes,
        blocks: nextBlocks,
      };
      memoryState = updatedState;
      return { nextState: updatedState, deleted: count };
    }
    return { nextState: null as LocalVaultState | null, deleted: 0 };
  });
  if (nextState) await schedulePersist(nextState);
  return { deleted };
}

export async function emptyLocalTrash(wsId: number): Promise<{ deleted: number }> {
  const { nextState, deleted } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const trashedIds = new Set(
      state.nodes
        .filter((n) => n.workspace_id === wsId && isTrashedNode(n))
        .map((n) => n.id),
    );
    if (trashedIds.size === 0) {
      return { nextState: null as LocalVaultState | null, deleted: 0 };
    }
    const prevCount = state.nodes.length;
    const nextNodes = state.nodes.filter(
      (n) => !(n.workspace_id === wsId && trashedIds.has(n.id)),
    );
    const nextBlocks = state.blocks.filter(
      (b) => !(b.workspace_id === wsId && trashedIds.has(b.container_id)),
    );
    const count = prevCount - nextNodes.length;
    if (count > 0) {
      const updatedState: LocalVaultState = {
        ...state,
        eventSeq: state.eventSeq + 1,
        nodes: nextNodes,
        blocks: nextBlocks,
      };
      memoryState = updatedState;
      return { nextState: updatedState, deleted: count };
    }
    return { nextState: null as LocalVaultState | null, deleted: 0 };
  });
  if (nextState) await schedulePersist(nextState);
  return { deleted };
}

export async function createLocalBlock(
  wsId: number,
  input: { id?: number; container_id: number; kind: string; config_dcf: string },
): Promise<PageBlock & { page?: TrackrNode }> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    if (input.id && input.id > 0) {
      const existingIdx = state.blocks.findIndex(
        (b) => b.workspace_id === wsId && b.id === input.id,
      );
      if (existingIdx >= 0) {
        const updated: PageBlock = {
          ...state.blocks[existingIdx],
          container_id: input.container_id,
          kind: input.kind,
          config_dcf: input.config_dcf,
        };
        const nextBlocks = state.blocks.slice();
        nextBlocks[existingIdx] = updated;
        const updatedState: LocalVaultState = {
          ...state,
          eventSeq: state.eventSeq + 1,
          blocks: nextBlocks,
        };
        memoryState = updatedState;
        const hostPage = state.nodes.find(
          (n) => n.workspace_id === wsId && n.id === updated.container_id,
        );
        return {
          nextState: updatedState,
          result: hostPage
            ? { ...shallowCloneBlock(updated), page: shallowCloneNode(hostPage) }
            : shallowCloneBlock(updated),
        };
      }
    }

    const block: PageBlock = {
      id: state.nextBlockId,
      workspace_id: wsId,
      container_id: input.container_id,
      kind: input.kind,
      config_dcf: input.config_dcf ?? "",
    };
    const updatedState: LocalVaultState = {
      ...state,
      nextBlockId: state.nextBlockId + 1,
      eventSeq: state.eventSeq + 1,
      blocks: [...state.blocks, block],
    };
    memoryState = updatedState;
    const hostPage = state.nodes.find(
      (n) => n.workspace_id === wsId && n.id === block.container_id,
    );
    return {
      nextState: updatedState,
      result: hostPage
        ? { ...shallowCloneBlock(block), page: shallowCloneNode(hostPage) }
        : shallowCloneBlock(block),
    };
  });
  await schedulePersist(nextState);
  return result;
}

export async function updateLocalBlock(
  wsId: number,
  blockId: number,
  patch: { container_id?: number; kind?: string; config_dcf?: string },
): Promise<PageBlock> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const idx = state.blocks.findIndex((b) => b.workspace_id === wsId && b.id === blockId);
    if (idx < 0) {
      throw new Error(`Local block #${blockId} not found in workspace #${wsId}`);
    }
    const cur = state.blocks[idx];
    const updated: PageBlock = {
      ...cur,
      container_id: patch.container_id !== undefined ? patch.container_id : cur.container_id,
      kind: patch.kind !== undefined ? patch.kind : cur.kind,
      config_dcf: patch.config_dcf !== undefined ? patch.config_dcf : cur.config_dcf,
    };
    const nextBlocks = state.blocks.slice();
    nextBlocks[idx] = updated;
    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      blocks: nextBlocks,
    };
    memoryState = updatedState;
    return { nextState: updatedState, result: shallowCloneBlock(updated) };
  });
  await schedulePersist(nextState);
  return result;
}

export async function deleteLocalBlock(
  wsId: number,
  blockId: number,
): Promise<{ deleted: boolean }> {
  const { nextState, deleted } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const prevLen = state.blocks.length;
    const nextBlocks = state.blocks.filter((b) => !(b.workspace_id === wsId && b.id === blockId));
    const wasDeleted = nextBlocks.length < prevLen;
    if (wasDeleted) {
      const updatedState: LocalVaultState = {
        ...state,
        eventSeq: state.eventSeq + 1,
        blocks: nextBlocks,
      };
      memoryState = updatedState;
      return { nextState: updatedState, deleted: true };
    }
    return { nextState: null as LocalVaultState | null, deleted: false };
  });
  if (nextState) await schedulePersist(nextState);
  return { deleted };
}

export async function saveLocalModel(
  wsId: number,
  input: { id?: number; name: string; schema_dcf: string; scope_node_id?: number | null },
): Promise<Model> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const now = new Date().toISOString();
    const cleanName = (input.name || "").trim();
    if (!cleanName) {
      throw new Error("Model name is required");
    }
    if (!isValidModelName(cleanName)) {
      throw new Error('Invalid model name. Use plain names like "task" or namespaced names like "work/task".');
    }
    // All models are workspace-global (use optional `/` namespaces like `work/task`).
    const scopeNodeId: number | null = null;

    const existingIdx = state.models.findIndex((m) => {
      if (m.workspace_id !== wsId) return false;
      if (input.id && input.id > 0 && m.id === input.id) return true;
      return m.name.toLowerCase() === cleanName.toLowerCase() && (m.scope_node_id ?? null) === scopeNodeId;
    });

    if (existingIdx >= 0) {
      const existing = state.models[existingIdx];
      const updated: Model = {
        ...existing,
        name: cleanName,
        schema_dcf: input.schema_dcf,
        scope_node_id: scopeNodeId,
        version: (existing.version || 1) + 1,
        updated_at: now,
      };
      const nextModels = state.models.slice();
      nextModels[existingIdx] = updated;
      const updatedState: LocalVaultState = {
        ...state,
        eventSeq: state.eventSeq + 1,
        models: nextModels,
      };
      memoryState = updatedState;
      return { nextState: updatedState, result: shallowCloneModel(updated) };
    }

    const created: Model = {
      id: state.nextModelId,
      workspace_id: wsId,
      scope_node_id: scopeNodeId,
      name: cleanName,
      schema_dcf: input.schema_dcf,
      version: 1,
      updated_at: now,
    };
    const updatedState: LocalVaultState = {
      ...state,
      nextModelId: state.nextModelId + 1,
      eventSeq: state.eventSeq + 1,
      models: [...state.models, created],
    };
    memoryState = updatedState;
    return { nextState: updatedState, result: shallowCloneModel(created) };
  });
  await schedulePersist(nextState);
  return result;
}

export async function deleteLocalModel(wsId: number, modelId: number): Promise<{ deleted: boolean }> {
  const { nextState, deleted } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const before = state.models.length;
    const nextModels = state.models.filter((m) => !(m.workspace_id === wsId && m.id === modelId));
    if (nextModels.length === before) return { nextState: null, deleted: false };
    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      models: nextModels,
    };
    memoryState = updatedState;
    return { nextState: updatedState, deleted: true };
  });
  if (nextState) await schedulePersist(nextState);
  return { deleted };
}

export async function renameLocalModelField(
  wsId: number,
  modelName: string,
  oldKey: string,
  newKey: string,
): Promise<{ migrated: number }> {
  const from = (oldKey || "").trim();
  const to = (newKey || "").trim();
  if (!from || !to || from === to) return { migrated: 0 };
  const { nextState, migrated } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const now = new Date().toISOString();
    let count = 0;
    const nextNodes = state.nodes.map((n) => {
      if (n.workspace_id !== wsId || !(n.models ?? []).includes(modelName)) return n;
      if (!Object.prototype.hasOwnProperty.call(n.props ?? {}, from)) return n;
      const nextProps: Record<string, PropValue> = { ...(n.props ?? {}) };
      const val = nextProps[from];
      delete nextProps[from];
      if (!Object.prototype.hasOwnProperty.call(nextProps, to)) {
        nextProps[to] = val;
      }
      count += 1;
      return { ...n, props: nextProps, updated_at: now };
    });
    if (count === 0) return { nextState: null, migrated: 0 };
    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      nodes: nextNodes,
    };
    memoryState = updatedState;
    return { nextState: updatedState, migrated: count };
  });
  if (nextState) await schedulePersist(nextState);
  return { migrated };
}

export async function promoteLocalModelsGlobal(wsId: number): Promise<{ promoted: number }> {
  const { nextState, promoted } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const scoped = state.models.filter((m) => m.workspace_id === wsId && m.scope_node_id != null);
    if (scoped.length === 0) return { nextState: null, promoted: 0 };
    const now = new Date().toISOString();
    const usedNames = new Set(
      state.models
        .filter((m) => m.workspace_id === wsId && m.scope_node_id == null)
        .map((m) => m.name.toLowerCase()),
    );
    const nodesById = new Map(state.nodes.filter((n) => n.workspace_id === wsId).map((n) => [n.id, n]));
    const renamedMap = new Map<number, { oldName: string; newName: string; scopeId: number }>();

    const nextModels = state.models.map((m) => {
      if (m.workspace_id !== wsId || m.scope_node_id == null) return m;
      const scopeId = m.scope_node_id;
      let targetName = m.name;
      if (usedNames.has(targetName.toLowerCase())) {
        const scopeTitle = (nodesById.get(scopeId)?.title || `page-${scopeId}`)
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "-")
          .replace(/^-+|-+$/g, "") || `page-${scopeId}`;
        let candidate = `${scopeTitle}/${m.name}`;
        let suffix = 2;
        while (usedNames.has(candidate.toLowerCase())) {
          candidate = `${scopeTitle}-${suffix++}/${m.name}`;
        }
        targetName = candidate;
      }
      usedNames.add(targetName.toLowerCase());
      if (targetName !== m.name) {
        renamedMap.set(m.id, { oldName: m.name, newName: targetName, scopeId });
      }
      return { ...m, name: targetName, scope_node_id: null, updated_at: now };
    });

    let nextNodes = state.nodes;
    if (renamedMap.size > 0) {
      nextNodes = state.nodes.map((n) => {
        if (n.workspace_id !== wsId || !(n.models?.length)) return n;
        let changed = false;
        const updatedModels = n.models.map((mn) => {
          for (const info of renamedMap.values()) {
            if (mn === info.oldName) {
              // Check if n is in info.scopeId's subtree
              let cur: number | null = n.id;
              let hops = 0;
              while (cur !== null && hops < 64) {
                if (cur === info.scopeId) {
                  changed = true;
                  return info.newName;
                }
                cur = nodesById.get(cur)?.parent_id ?? null;
                hops += 1;
              }
            }
          }
          return mn;
        });
        return changed ? { ...n, models: updatedModels, updated_at: now } : n;
      });
    }

    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      models: nextModels,
      nodes: nextNodes,
    };
    memoryState = updatedState;
    return { nextState: updatedState, promoted: scoped.length };
  });
  if (nextState) await schedulePersist(nextState);
  return { promoted };
}

export async function createLocalWorkspace(name: string, slug?: string): Promise<Workspace> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const cleanName = (name || "").trim() || "New Workspace";
    const baseSlug = slugifyName(slug?.trim() || cleanName);
    let uniqueSlug = baseSlug;
    let suffix = 2;
    while (state.workspaces.some((w) => w.slug === uniqueSlug)) {
      uniqueSlug = `${baseSlug}-${suffix++}`;
    }

    const now = new Date().toISOString();
    const ws: Workspace = {
      id: state.nextWorkspaceId,
      slug: uniqueSlug,
      name: cleanName,
      created_at: now,
    };
    const updatedState: LocalVaultState = {
      ...state,
      nextWorkspaceId: state.nextWorkspaceId + 1,
      eventSeq: state.eventSeq + 1,
      workspaces: [...state.workspaces, ws],
    };
    memoryState = updatedState;
    return { nextState: updatedState, result: shallowCloneWorkspace(ws) };
  });
  await schedulePersist(nextState);
  return result;
}

export async function renameLocalWorkspace(
  wsId: number,
  patch: string | { name?: string; settings_dcf?: string },
): Promise<Workspace> {
  const { nextState, result } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    const idx = state.workspaces.findIndex((w) => w.id === wsId);
    if (idx < 0) {
      throw new Error(`Local workspace #${wsId} not found`);
    }
    const cur = state.workspaces[idx];
    const nextPatch = typeof patch === "string" ? { name: patch } : patch;
    const nextName =
      typeof nextPatch.name === "string" && nextPatch.name.trim()
        ? nextPatch.name.trim()
        : cur.name;
    const updated: Workspace = {
      ...cur,
      name: nextName,
      settings_dcf:
        nextPatch.settings_dcf !== undefined ? nextPatch.settings_dcf : cur.settings_dcf,
    };
    const nextWorkspaces = state.workspaces.slice();
    nextWorkspaces[idx] = updated;
    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      workspaces: nextWorkspaces,
    };
    memoryState = updatedState;
    return { nextState: updatedState, result: shallowCloneWorkspace(updated) };
  });
  await schedulePersist(nextState);
  return result;
}

export async function deleteLocalWorkspace(wsId: number): Promise<{ deleted: boolean }> {
  const { nextState, deleted } = await withLock(async () => {
    const state = await readOrSeedStateUnlocked();
    if (state.workspaces.length <= 1) {
      return { nextState: null as LocalVaultState | null, deleted: false };
    }
    const exists = state.workspaces.some((w) => w.id === wsId);
    if (!exists) {
      return { nextState: null as LocalVaultState | null, deleted: false };
    }
    const updatedState: LocalVaultState = {
      ...state,
      eventSeq: state.eventSeq + 1,
      workspaces: state.workspaces.filter((w) => w.id !== wsId),
      nodes: state.nodes.filter((n) => n.workspace_id !== wsId),
      blocks: state.blocks.filter((b) => b.workspace_id !== wsId),
      models: state.models.filter((m) => m.workspace_id !== wsId),
    };
    memoryState = updatedState;
    return { nextState: updatedState, deleted: true };
  });
  if (nextState) await schedulePersist(nextState);
  return { deleted };
}
