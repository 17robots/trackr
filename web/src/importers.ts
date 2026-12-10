import {
  formatDateRangeValue,
  isImageMime,
  notionColorForValue,
  parseDateRange,
  type BaseSortRule,
  type BaseViewStyle,
  type CollectionFieldSpec,
  type NotionColor,
  type PropValue,
  type SavedBaseView,
} from "./api";
import { parseCsvForCollection } from "./vaultTransfer";

export interface RawImportFile {
  /** Forward-slash relative path, e.g. "Erganhelm/Articles/The Bastion.md" */
  path: string;
  name: string;
  text?: string;
  file?: File;
}

export interface PlannedCollection {
  title: string;
  views: SavedBaseView[];
  fields: CollectionFieldSpec[];
  items: PlannedDoc[];
}

interface PlannedDoc {
  title: string;
  kind: "doc" | "item";
  props: Record<string, PropValue>;
  body_md: string;
  folder?: string;
  embeddedCollections?: PlannedCollection[];
}

export interface ImportPlan {
  source: "obsidian" | "notion";
  rootName: string;
  docs: PlannedDoc[];
  standaloneCollections: PlannedCollection[];
  /** Lookup map keyed by lowercase relative path AND lowercase basename */
  assetFiles: Map<string, RawImportFile>;
  stats: {
    docs: number;
    collections: number;
    views: number;
    items: number;
    assets: number;
    skipped: number;
  };
}

const IMAGE_OR_ASSET_RE =
  /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico|pdf|mp3|wav|mp4|webm|zip|txt|json|docx?|xlsx?|pptx?)$/i;

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
}

function dirOf(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx >= 0 ? p.slice(0, idx) : "";
}

function baseNameNoExt(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

function stripSurroundingQuotes(s: string): string {
  const t = s.trim();
  if (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))
  ) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return t;
}

/** Normalize Obsidian path-prefixed wikilinks: [[Folder/Sub/Page|Alias]] -> [[Page|Alias]] or [[Page]] */
export function normalizeObsidianWikilinks(text: string): string {
  return text.replace(/\[\[([^\]\n]+)\]\]/g, (_full, inner: string) => {
    const pipeIdx = inner.indexOf("|");
    const rawTarget = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const rawAlias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : "";
    const hashIdx = rawTarget.indexOf("#");
    const pathPart = hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget;
    const slashIdx = pathPart.lastIndexOf("/");
    const cleanTarget = (slashIdx >= 0 ? pathPart.slice(slashIdx + 1) : pathPart)
      .replace(/\.md$/i, "")
      .trim();
    if (!cleanTarget) return _full;
    if (rawAlias && rawAlias.toLowerCase() !== cleanTarget.toLowerCase()) {
      return `[[${cleanTarget}|${rawAlias}]]`;
    }
    return `[[${cleanTarget}]]`;
  });
}

function coerceYamlScalar(raw: string): PropValue {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const unquoted = stripSurroundingQuotes(trimmed);
  const wasQuoted = unquoted !== trimmed;
  if (!wasQuoted) {
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  }
  return normalizeObsidianWikilinks(unquoted);
}

/** Parse Obsidian YAML frontmatter including multi-line lists, inline arrays, numbers, booleans, and wikilinks. */
function parseObsidianMarkdown(rawText: string, fallbackTitle: string): {
  title: string;
  props: Record<string, PropValue>;
  body: string;
  baseBlocks: string[];
} {
  const norm = rawText.replace(/\r\n/g, "\n");
  const props: Record<string, PropValue> = {};
  let body = norm;

  const fmMatch = norm.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fmMatch) {
    const fmLines = fmMatch[1].split("\n");
    body = fmMatch[2];

    let currentListKey: string | null = null;
    let currentListVals: string[] = [];

    const flushList = () => {
      if (currentListKey) {
        props[currentListKey] = currentListVals.join(", ");
        currentListKey = null;
        currentListVals = [];
      }
    };

    for (const line of fmLines) {
      if (!line.trim() || line.trim().startsWith("#")) continue;

      const listItemMatch = line.match(/^\s+-\s+(.*)$/);
      if (listItemMatch && currentListKey) {
        const val = normalizeObsidianWikilinks(stripSurroundingQuotes(listItemMatch[1]));
        if (val) currentListVals.push(val);
        continue;
      }

      flushList();

      const kvMatch = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
      if (!kvMatch) continue;
      const key = kvMatch[1].trim();
      const rawVal = kvMatch[2].trim();

      if (rawVal === "") {
        currentListKey = key;
        currentListVals = [];
        continue;
      }

      // Inline YAML array: [a, b, "[[C]]"]
      if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
        const inner = rawVal.slice(1, -1).trim();
        if (!inner) {
          props[key] = "";
        } else {
          const items = inner
            .split(",")
            .map((s) => normalizeObsidianWikilinks(stripSurroundingQuotes(s)))
            .filter(Boolean);
          props[key] = items.join(", ");
        }
        continue;
      }

      props[key] = coerceYamlScalar(rawVal);
    }
    flushList();
  }

  // Extract inline ```base ... ``` blocks and strip ```meta-bind-button ... ``` blocks
  const baseBlocks: string[] = [];
  body = body.replace(/```meta-bind-button\n[\s\S]*?```\n?/g, "");
  body = body.replace(/```base\n([\s\S]*?)```\n?/g, (_full, inner: string) => {
    baseBlocks.push(inner);
    return "";
  });

  body = normalizeObsidianWikilinks(body).trim();

  const titleProp =
    typeof props.title === "string" && props.title.trim() ? props.title.trim() : fallbackTitle;
  delete props.title;

  return { title: titleProp, props, body, baseBlocks };
}

/** Translate Obsidian Base filter expressions into Trackr filterScript expressions. */
function translateObsidianBaseFilter(expr: string): string {
  const clean = stripSurroundingQuotes(expr.trim());
  if (!clean) return "";
  // file.hasProperty("year") -> year != ""
  let out = clean.replace(
    /file\.hasProperty\(\s*["']([^"']+)["']\s*\)/g,
    (_m, prop: string) => `${prop} != ""`,
  );
  // !file.hasProperty("x") -> x == ""
  out = out.replace(/!\s*([A-Za-z0-9_.-]+)\s*!=\s*""/g, '$1 == ""');
  // file.name -> title
  out = out.replace(/\bfile\.(?:name|basename)\b/g, "title");
  // Drop Obsidian file-path filters that Trackr already scopes by container
  if (/\bfile\.(?:ext|inFolder|path)\b/.test(out)) return "";
  return out.trim();
}

/** Parse an Obsidian `.base` / ```base``` YAML block into Trackr SavedBaseView definitions. */
function parseObsidianBaseViews(
  yamlText: string,
  allKnownCols: string[],
): SavedBaseView[] {
  const lines = yamlText.replace(/\r\n/g, "\n").split("\n");
  const viewsIdx = lines.findIndex((l) => /^views:\s*$/.test(l.trim()));
  if (viewsIdx < 0) return [];

  interface RawView {
    name: string;
    type: string;
    filters: string;
    groupBy: string;
    order: string[];
    sort: BaseSortRule[];
  }

  const rawViews: RawView[] = [];
  let cur: RawView | null = null;
  let section: "none" | "order" | "sort" | "groupBy" = "none";
  let pendingSortProp = "";

  for (let i = viewsIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;

    // New view item: "  - type: table" or "  - name: ..."
    const viewStart = line.match(/^\s{1,4}-\s+([A-Za-z0-9_-]+):\s*(.*)$/);
    if (viewStart) {
      if (cur) rawViews.push(cur);
      cur = { name: "Table", type: "table", filters: "", groupBy: "", order: [], sort: [] };
      section = "none";
      pendingSortProp = "";
      const k = viewStart[1];
      const v = stripSurroundingQuotes(viewStart[2]);
      if (k === "type") cur.type = v;
      else if (k === "name") cur.name = v;
      else if (k === "filters") cur.filters = v;
      continue;
    }

    if (!cur) continue;

    // Nested list item under order: or sort:
    const subList = line.match(/^\s{5,}-\s+(.*)$/);
    if (subList) {
      const content = subList[1].trim();
      if (section === "order") {
        cur.order.push(stripSurroundingQuotes(content));
      } else if (section === "sort") {
        const pm = content.match(/^property:\s*(.*)$/);
        if (pm) {
          pendingSortProp = stripSurroundingQuotes(pm[1]);
          const mapped =
            pendingSortProp === "file.name" || pendingSortProp === "file.basename"
              ? "title"
              : pendingSortProp;
          cur.sort.push({ field: mapped, dir: "asc" });
        }
      }
      continue;
    }

    // Nested property inside sort or groupBy
    const deepKv = line.match(/^\s{6,}([A-Za-z0-9_-]+):\s*(.*)$/);
    if (deepKv) {
      const k = deepKv[1];
      const v = stripSurroundingQuotes(deepKv[2]);
      if (section === "groupBy" && k === "property") {
        cur.groupBy = v.replace(/^note\./, "");
      } else if (section === "sort" && k === "direction" && cur.sort.length > 0) {
        cur.sort[cur.sort.length - 1].dir = v.toLowerCase() === "desc" ? "desc" : "asc";
      } else if (section === "sort" && k === "property") {
        const mapped =
          v === "file.name" || v === "file.basename"
            ? "title"
            : v === "file.mtime" || v === "file.ctime"
              ? "updated_at"
              : v.replace(/^note\./, "");
        cur.sort.push({ field: mapped, dir: "asc" });
      }
      continue;
    }

    // View-level key: "    name: Timeline"
    const kv = line.match(/^\s{2,6}([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kv) {
      const k = kv[1];
      const v = kv[2].trim();
      if (k === "order") {
        section = "order";
      } else if (k === "sort") {
        section = "sort";
      } else if (k === "groupBy") {
        section = "groupBy";
        if (v) cur.groupBy = stripSurroundingQuotes(v).replace(/^note\./, "");
      } else {
        section = "none";
        if (k === "name") cur.name = stripSurroundingQuotes(v);
        else if (k === "type") cur.type = stripSurroundingQuotes(v);
        else if (k === "filters") cur.filters = stripSurroundingQuotes(v);
      }
    }
  }
  if (cur) rawViews.push(cur);

  return rawViews.map((rv, idx) => {
    const viewType: BaseViewStyle =
      rv.type === "kanban" || rv.type === "board"
        ? "board"
        : rv.type === "cards" || rv.type === "list"
          ? rv.type
          : "table";
    const filterScript = translateObsidianBaseFilter(rv.filters);
    const wantedCols = rv.order
      .filter((c) => !c.startsWith("file.") && !c.startsWith("formula."))
      .map((c) => c.trim())
      .filter(Boolean);
    const wantedSet = new Set(wantedCols);
    const hiddenCols =
      wantedCols.length > 0 ? allKnownCols.filter((c) => !wantedSet.has(c)) : [];
    const primarySort = rv.sort[0] ?? { field: "title", dir: "asc" as const };
    return {
      id: `v_${idx}_${rv.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
      name: rv.name || `View ${idx + 1}`,
      type: viewType,
      filters: [],
      ...(filterScript ? { filterScript } : {}),
      sortField: primarySort.field,
      sortDir: primarySort.dir,
      ...(rv.sort.length > 1 ? { sorts: rv.sort } : {}),
      ...(hiddenCols.length > 0 ? { hiddenCols } : {}),
      ...(rv.groupBy ? { groupBy: rv.groupBy } : {}),
    };
  });
}

/** Parse an Obsidian `.canvas` JSON file into a native interactive Canvas Diagram doc. */
function parseObsidianCanvas(
  jsonText: string,
  title: string,
): PlannedDoc | null {
  try {
    const parsed = JSON.parse(jsonText) as {
      nodes?: Record<string, unknown>[];
      edges?: Record<string, unknown>[];
    };
    const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
    const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : [];
    if (rawNodes.length === 0) return null;

    const normalizedNodes = rawNodes.map((n) => {
      if (typeof n.text === "string") {
        return { ...n, text: normalizeObsidianWikilinks(n.text) };
      }
      return n;
    });

    return {
      title,
      kind: "doc",
      props: {
        source_format: "obsidian_canvas",
        page_view: "canvas",
        icon: "❖",
      },
      body_md: JSON.stringify(
        { nodes: normalizedNodes, edges: rawEdges },
        null,
        "\t",
      ),
    };
  } catch {
    return null;
  }
}

const ENUM_LIKE_KEYS = new Set([
  "type",
  "subtype",
  "status",
  "state",
  "priority",
  "category",
  "stage",
  "kind",
]);

/** Infer clean typed CollectionFieldSpec[] from a set of imported items. */
function inferCollectionFieldsFromItems(items: PlannedDoc[]): CollectionFieldSpec[] {
  const keyOrder: string[] = [];
  const keyVals = new Map<string, PropValue[]>();

  for (const it of items) {
    for (const [k, v] of Object.entries(it.props)) {
      if (k.startsWith("_") || k === "title") continue;
      if (!keyVals.has(k)) {
        keyOrder.push(k);
        keyVals.set(k, []);
      }
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        keyVals.get(k)!.push(v);
      }
    }
  }

  return keyOrder.map((name): CollectionFieldSpec => {
    const vals = keyVals.get(name) ?? [];
    if (vals.length === 0) return { name, type: "text" };

    if (vals.every((v) => typeof v === "boolean")) {
      return { name, type: "checkbox" };
    }
    if (vals.every((v) => typeof v === "number")) {
      return { name, type: "number" };
    }
    if (vals.every((v) => typeof v === "string" && parseDateRange(v) !== null)) {
      return { name, type: "date" };
    }
    if (vals.every((v) => typeof v === "string" && /^https?:\/\//i.test(v.trim()))) {
      return { name, type: "url" };
    }

    const strVals = vals.map((v) => String(v).trim()).filter(Boolean);
    const hasLinks = strVals.some((s) => s.includes("[["));
    const unique = Array.from(new Set(strVals));
    const low = name.toLowerCase();

    if (
      !hasLinks &&
      low !== "aliases" &&
      unique.length > 0 &&
      unique.length <= 16 &&
      (ENUM_LIKE_KEYS.has(low) || (vals.length >= 3 && unique.length <= Math.max(4, Math.floor(vals.length * 0.45))))
    ) {
      const choiceColors: Record<string, NotionColor> = {};
      for (const c of unique) choiceColors[c] = notionColorForValue(c);
      return { name, type: "select", choices: unique, choiceColors };
    }

    return { name, type: "text" };
  });
}

function collectKnownColumns(items: PlannedDoc[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const it of items) {
    for (const k of Object.keys(it.props)) {
      if (k.startsWith("_") || seen.has(k)) continue;
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/** Plan a full Obsidian vault or folder import into Trackr docs + embedded collections. */
export function planObsidianImport(
  rawFiles: RawImportFile[],
  opts?: { includeTemplates?: boolean },
): ImportPlan {
  const assetFiles = new Map<string, RawImportFile>();
  const mdFiles: RawImportFile[] = [];
  const canvasFiles: RawImportFile[] = [];
  const baseFilesByDir = new Map<string, RawImportFile[]>();
  let skipped = 0;

  const firstPath = rawFiles[0] ? normalizePath(rawFiles[0].path) : "Obsidian Import";
  const rootName = firstPath.includes("/") ? firstPath.split("/")[0] : "Obsidian Import";

  for (const rf of rawFiles) {
    const p = normalizePath(rf.path);
    const parts = p.split("/");
    if (
      parts.some(
        (seg) =>
          seg === ".obsidian" ||
          seg === ".trash" ||
          seg === ".git" ||
          seg === "node_modules" ||
          (!opts?.includeTemplates && seg === "_templates"),
      )
    ) {
      skipped += 1;
      continue;
    }

    if (/\.md$/i.test(rf.name)) {
      mdFiles.push({ ...rf, path: p });
    } else if (/\.canvas$/i.test(rf.name)) {
      canvasFiles.push({ ...rf, path: p });
    } else if (/\.base$/i.test(rf.name)) {
      const d = dirOf(p);
      const list = baseFilesByDir.get(d) ?? [];
      list.push({ ...rf, path: p });
      baseFilesByDir.set(d, list);
    } else if (IMAGE_OR_ASSET_RE.test(rf.name)) {
      const norm = { ...rf, path: p };
      assetFiles.set(p.toLowerCase(), norm);
      assetFiles.set(rf.name.toLowerCase(), norm);
    } else {
      skipped += 1;
    }
  }

  // Parse all markdown files first
  interface ParsedMdEntry {
    file: RawImportFile;
    dir: string;
    stem: string;
    parsed: ReturnType<typeof parseObsidianMarkdown>;
  }
  const parsedEntries: ParsedMdEntry[] = mdFiles.map((f) => {
    const stem = baseNameNoExt(f.name);
    return {
      file: f,
      dir: dirOf(f.path),
      stem,
      parsed: parseObsidianMarkdown(f.text ?? "", stem),
    };
  });

  // Identify index notes: a note containing an inline ```base``` block (e.g. Erganhelm.md, Summer 2026.md).
  // Sort DEEPEST directory first so nested index notes (Worlds/Erganhelm, Campaigns/Summer 2026, Projects/*)
  // claim their own subfolder articles BEFORE a root index (Home.md) can swallow them!
  const indexEntries = parsedEntries
    .filter((e) => e.parsed.baseBlocks.length > 0)
    .sort((a, b) => {
      const depthDiff =
        (b.dir ? b.dir.split("/").length : 0) - (a.dir ? a.dir.split("/").length : 0);
      if (depthDiff !== 0) return depthDiff;
      return b.dir.length - a.dir.length;
    });
  const indexPaths = new Set(indexEntries.map((h) => h.file.path));
  const consumedPaths = new Set<string>();
  const docs: PlannedDoc[] = [];

  for (const index of indexEntries) {
    consumedPaths.add(index.file.path);
    const indexDirPrefix = index.dir ? `${index.dir}/` : "";
    const isRootIndex = index.dir === rootName || index.dir === "";
    // Gather non-index notes inside this index's folder:
    // - For nested index notes (e.g. Erganhelm/, Summer 2026/), gather all unclaimed notes in its subtree.
    // - For a root index (e.g. Main/Home.md), only gather notes directly in root or Inbox/ so it
    //   doesn't swallow unrelated folders (Calendar/, Notebook/, Library/, etc.)!
    const childEntries = parsedEntries.filter((e) => {
      if (consumedPaths.has(e.file.path) || indexPaths.has(e.file.path)) return false;
      if (indexDirPrefix && !e.file.path.startsWith(indexDirPrefix)) return false;
      if (isRootIndex && indexEntries.length > 1) {
        const rel = indexDirPrefix ? e.file.path.slice(indexDirPrefix.length) : e.file.path;
        return !rel.includes("/") || rel.startsWith("Inbox/");
      }
      return true;
    });
    for (const c of childEntries) consumedPaths.add(c.file.path);

    const items: PlannedDoc[] = childEntries.map((c) => ({
      title: c.parsed.title,
      kind: "item",
      props: c.parsed.props,
      body_md: c.parsed.body,
    }));

    const knownCols = collectKnownColumns(items);
    const views = index.parsed.baseBlocks.flatMap((b) => parseObsidianBaseViews(b, knownCols));
    const finalViews: SavedBaseView[] =
      views.length > 0
        ? views
        : [
            {
              id: "default",
              name: "Table",
              type: "table",
              filters: [],
              sortField: "title",
              sortDir: "asc",
            },
          ];

    const embeddedCollections: PlannedCollection[] = [];
    if (items.length > 0 || views.length > 0) {
      embeddedCollections.push({
        title: `${index.parsed.title} Items`,
        views: finalViews,
        fields: inferCollectionFieldsFromItems(items),
        items,
      });
    }

    docs.push({
      title: index.parsed.title,
      kind: "doc",
      props: index.parsed.props,
      body_md: index.parsed.body,
      folder: index.dir,
      embeddedCollections,
    });
  }

  // Remaining standalone markdown files & `.canvas` docs
  const remaining = parsedEntries.filter((e) => !consumedPaths.has(e.file.path));
  const allTopDocs: PlannedDoc[] = [...docs];

  for (const r of remaining) {
    allTopDocs.push({
      title: r.parsed.title,
      kind: "doc",
      props: r.parsed.props,
      body_md: r.parsed.body,
      folder: r.dir,
    });
  }

  for (const cf of canvasFiles) {
    const cDoc = parseObsidianCanvas(cf.text ?? "", baseNameNoExt(cf.name));
    if (cDoc) {
      cDoc.folder = dirOf(cf.path);
      allTopDocs.push(cDoc);
    }
  }

  // Group docs by top-level subfolder under `rootName` so every Obsidian folder
  // (e.g. Worlds/, Campaigns/, Projects/, Notebook/, Library/) becomes a Collection!
  const rootPrefix = `${rootName}/`;
  const folderGroups = new Map<string, PlannedDoc[]>();
  const rootDocs: PlannedDoc[] = [];

  for (const d of allTopDocs) {
    const fdir = d.folder || "";
    const relDir = fdir.startsWith(rootPrefix)
      ? fdir.slice(rootPrefix.length)
      : fdir === rootName
        ? ""
        : fdir;
    const topFolder = relDir.includes("/") ? relDir.split("/")[0] : relDir;
    if (!topFolder) {
      rootDocs.push(d);
    } else {
      const list = folderGroups.get(topFolder) ?? [];
      list.push(d);
      folderGroups.set(topFolder, list);
    }
  }

  const standaloneCollections: PlannedCollection[] = [];

  if (folderGroups.size > 0) {
    for (const [folderName, groupDocs] of folderGroups.entries()) {
      const folderFullPath = `${rootName}/${folderName}`;
      const folderBases =
        baseFilesByDir.get(folderFullPath) ?? baseFilesByDir.get(folderName) ?? [];
      const knownCols = collectKnownColumns(groupDocs);
      const parsedBaseViews = folderBases.flatMap((bf) =>
        parseObsidianBaseViews(bf.text ?? "", knownCols),
      );
      const views: SavedBaseView[] =
        parsedBaseViews.length > 0
          ? parsedBaseViews
          : [
              {
                id: "default",
                name: "Table",
                type: "table",
                filters: [],
                sortField: "title",
                sortDir: "asc",
              },
            ];
      standaloneCollections.push({
        title: folderName,
        views,
        fields: inferCollectionFieldsFromItems(groupDocs),
        items: groupDocs,
      });
    }
  } else if (indexEntries.length === 0 && rootDocs.length >= 4) {
    // User imported a single flat folder of notes (e.g. `Articles/`) -> turn into a single collection!
    const folderBases = baseFilesByDir.get(rootName) ?? [];
    const knownCols = collectKnownColumns(rootDocs);
    const parsedBaseViews = folderBases.flatMap((bf) =>
      parseObsidianBaseViews(bf.text ?? "", knownCols),
    );
    standaloneCollections.push({
      title: rootName,
      views:
        parsedBaseViews.length > 0
          ? parsedBaseViews
          : [
              {
                id: "default",
                name: "Table",
                type: "table",
                filters: [],
                sortField: "title",
                sortDir: "asc",
              },
            ],
      fields: inferCollectionFieldsFromItems(rootDocs),
      items: rootDocs,
    });
    rootDocs.length = 0;
  }

  return buildPlanStats("obsidian", rootName, rootDocs, standaloneCollections, assetFiles, skipped);
}

/* ============================================================================
 * Notion Markdown & CSV Export Importer
 * ============================================================================ */

const MONTH_MAP: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

/** Strip Notion's trailing 32-char hex UUID suffix (and `_all` CSV suffix). */
export function stripNotionId(rawName: string): string {
  const withoutExt = rawName.replace(/\.(md|csv)$/i, "");
  return withoutExt
    .replace(/_all$/i, "")
    .replace(/\s+[0-9a-f]{32}$/i, "")
    .trim();
}

function parseSingleHumanDate(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  // "December 10, 2026" or "Dec 5, 2026 10:00 AM"
  const m = t.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) {
    const mm = MONTH_MAP[m[1].toLowerCase()];
    if (mm) {
      const dd = Number(m[2]) < 10 ? `0${Number(m[2])}` : String(Number(m[2]));
      return `${m[3]}-${mm}-${dd}`;
    }
  }
  return null;
}

/** Convert Notion date strings ("December 10, 2026" or "Dec 10, 2026 → Dec 14, 2026") to Trackr ISO / range. */
export function parseNotionDateValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s*(?:→|->)\s*/);
  const start = parseSingleHumanDate(parts[0]);
  if (!start) return null;
  if (parts.length > 1) {
    const end = parseSingleHumanDate(parts[1]);
    if (end) return formatDateRangeValue(start, end);
  }
  return start;
}

/** Convert Notion relative `.md` links and `<aside>` callouts into Trackr Markdown. */
function cleanNotionMarkdownBody(raw: string): string {
  let out = raw.replace(/\r\n/g, "\n");

  // Convert <aside> ... </aside> callouts into > [!note]
  out = out.replace(/<aside>\s*([\s\S]*?)\s*<\/aside>/gi, (_m, inner: string) => {
    const lines = inner
      .trim()
      .split("\n")
      .map((l) => `> ${l.trim()}`);
    return `> [!note]\n${lines.join("\n")}`;
  });

  // Convert internal Notion page links [Label](Some%20Page%20<32hex>.md) -> [[Some Page|Label]] or [[Some Page]]
  out = out.replace(/(?<!!)\[([^\]\n]+)\]\(([^)\n]+\.md)\)/gi, (_full, label: string, href: string) => {
    if (/^https?:\/\//i.test(href)) return _full;
    let decoded = href;
    try {
      decoded = decodeURIComponent(href);
    } catch {
      // keep raw
    }
    const base = decoded.split("/").pop() || decoded;
    const target = stripNotionId(base);
    if (!target) return _full;
    return label.trim().toLowerCase() === target.toLowerCase()
      ? `[[${target}]]`
      : `[[${target}|${label.trim()}]]`;
  });

  return out.trim();
}

function coerceNotionPropValue(raw: string): PropValue {
  const t = raw.trim();
  if (!t) return "";
  if (t === "Yes" || t === "true") return true;
  if (t === "No" || t === "false") return false;
  const dt = parseNotionDateValue(t);
  if (dt) return dt;
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  // Convert embedded Notion relative `.md` links inside relation properties!
  return cleanNotionMarkdownBody(t);
}

/** Parse a single Notion exported `.md` file (stripping `# Title`, reading `Key: Value` header properties). */
function parseNotionMarkdown(rawText: string, fallbackName: string): {
  title: string;
  props: Record<string, PropValue>;
  body: string;
} {
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  let idx = 0;
  while (idx < lines.length && !lines[idx].trim()) idx++;

  let title = stripNotionId(fallbackName) || "Untitled";
  if (idx < lines.length && lines[idx].startsWith("# ")) {
    const h1 = lines[idx].slice(2).trim();
    if (h1) title = h1;
    idx++;
  }

  while (idx < lines.length && !lines[idx].trim()) idx++;

  // Notion emits contiguous `Key: Value` lines immediately below the H1 for database item properties
  const props: Record<string, PropValue> = {};
  const propStart = idx;
  let propCount = 0;
  while (idx < lines.length) {
    const line = lines[idx];
    if (!line.trim()) {
      if (propCount > 0) idx++;
      break;
    }
    const kv = line.match(/^([A-Za-z][A-Za-z0-9 _-]{0,36}):\s+(.+)$/);
    if (!kv || line.startsWith("http://") || line.startsWith("https://")) {
      // Not a Notion property header block — rewind if we didn't confirm a property block
      if (propCount === 0) idx = propStart;
      break;
    }
    props[kv[1].trim()] = coerceNotionPropValue(kv[2]);
    propCount++;
    idx++;
  }

  const body = cleanNotionMarkdownBody(lines.slice(idx).join("\n"));
  return { title, props, body };
}

/** Plan a Notion "Markdown & CSV" export import (merging CSV databases with companion `.md` pages). */
export function planNotionImport(rawFiles: RawImportFile[]): ImportPlan {
  const assetFiles = new Map<string, RawImportFile>();
  const csvFiles: RawImportFile[] = [];
  const mdFiles: RawImportFile[] = [];
  let skipped = 0;

  const firstPath = rawFiles[0] ? normalizePath(rawFiles[0].path) : "Notion Import";
  const rootName = stripNotionId(firstPath.includes("/") ? firstPath.split("/")[0] : "Notion Import") || "Notion Import";

  for (const rf of rawFiles) {
    const p = normalizePath(rf.path);
    if (p.includes("__MACOSX/") || rf.name.startsWith(".")) {
      skipped += 1;
      continue;
    }
    if (/\.csv$/i.test(rf.name)) {
      csvFiles.push({ ...rf, path: p });
    } else if (/\.md$/i.test(rf.name)) {
      mdFiles.push({ ...rf, path: p });
    } else if (IMAGE_OR_ASSET_RE.test(rf.name)) {
      const norm = { ...rf, path: p };
      assetFiles.set(p.toLowerCase(), norm);
      assetFiles.set(rf.name.toLowerCase(), norm);
    } else {
      skipped += 1;
    }
  }

  // Deduplicate Notion `_all.csv` vs plain `.csv` pairs (keep `_all.csv` when both exist)
  const csvByCleanKey = new Map<string, RawImportFile>();
  for (const cf of csvFiles) {
    const key = `${dirOf(cf.path)}/${stripNotionId(cf.name)}`.toLowerCase();
    const existing = csvByCleanKey.get(key);
    if (!existing || /_all\.csv$/i.test(cf.name)) {
      csvByCleanKey.set(key, cf);
    }
  }

  const consumedMdPaths = new Set<string>();
  const standaloneCollections: PlannedCollection[] = [];

  for (const cf of csvByCleanKey.values()) {
    const dbName = stripNotionId(cf.name) || "Database";
    const parsedCsv = parseCsvForCollection(cf.text ?? "");
    if (parsedCsv.rows.length === 0) continue;

    // Look for companion folder containing row `.md` files (e.g. `Tasks <uuid>/Item <uuid>.md`)
    const csvDir = dirOf(cf.path);
    const companionPrefix = (csvDir ? `${csvDir}/` : "").toLowerCase();
    const mdByTitle = new Map<string, RawImportFile>();
    for (const mf of mdFiles) {
      if (consumedMdPaths.has(mf.path)) continue;
      const mfLow = mf.path.toLowerCase();
      if (!mfLow.startsWith(companionPrefix)) continue;
      const rel = mf.path.slice(companionPrefix.length);
      const firstSeg = rel.includes("/") ? stripNotionId(rel.split("/")[0]) : "";
      if (firstSeg.toLowerCase() === dbName.toLowerCase()) {
        mdByTitle.set(stripNotionId(mf.name).toLowerCase(), mf);
      }
    }

    const items: PlannedDoc[] = parsedCsv.rows.map((row) => {
      const props: Record<string, PropValue> = {};
      for (const [k, v] of Object.entries(row.props)) {
        props[k] = typeof v === "string" ? coerceNotionPropValue(v) : v;
      }
      const matchMd = mdByTitle.get(row.title.trim().toLowerCase());
      let body = "";
      if (matchMd) {
        consumedMdPaths.add(matchMd.path);
        const parsedRowMd = parseNotionMarkdown(matchMd.text ?? "", matchMd.name);
        body = parsedRowMd.body;
        // Fill any missing props from the MD header too
        for (const [k, v] of Object.entries(parsedRowMd.props)) {
          if (props[k] === undefined || props[k] === "") props[k] = v;
        }
      }
      return {
        title: row.title,
        kind: "item",
        props,
        body_md: body,
      };
    });

    standaloneCollections.push({
      title: dbName,
      views: [
        {
          id: "default",
          name: "Table",
          type: "table",
          filters: [],
          sortField: "title",
          sortDir: "asc",
        },
      ],
      fields: inferCollectionFieldsFromItems(items),
      items,
    });
  }

  // Remaining standalone Notion markdown pages
  const docs: PlannedDoc[] = [];
  for (const mf of mdFiles) {
    if (consumedMdPaths.has(mf.path)) continue;
    const parsed = parseNotionMarkdown(mf.text ?? "", mf.name);
    docs.push({
      title: parsed.title,
      kind: "doc",
      props: parsed.props,
      body_md: parsed.body,
      folder: dirOf(mf.path),
    });
  }

  return buildPlanStats("notion", rootName, docs, standaloneCollections, assetFiles, skipped);
}

function buildPlanStats(
  source: "obsidian" | "notion",
  rootName: string,
  docs: PlannedDoc[],
  standaloneCollections: PlannedCollection[],
  assetFiles: Map<string, RawImportFile>,
  skipped: number,
): ImportPlan {
  let collections = 0;
  let views = 0;
  let items = 0;

  const countCollection = (c: PlannedCollection) => {
    collections += 1;
    views += c.views.length;
    items += c.items.length;
    for (const it of c.items) {
      for (const emb of it.embeddedCollections ?? []) {
        countCollection(emb);
      }
    }
  };

  for (const c of standaloneCollections) countCollection(c);
  for (const d of docs) {
    for (const c of d.embeddedCollections ?? []) countCollection(c);
  }

  const uniqueAssetCount = new Set(Array.from(assetFiles.values()).map((a) => a.path)).size;
  return {
    source,
    rootName,
    docs,
    standaloneCollections,
    assetFiles,
    stats: {
      docs: docs.length,
      collections,
      views,
      items,
      assets: uniqueAssetCount,
      skipped,
    },
  };
}

/** Rewrite local Obsidian `![[file]]` and Markdown `![alt](path)` / `[label](path)` asset refs after uploading blobs. */
export async function rewriteLocalAssetLinks(
  bodyMd: string,
  assetFiles: Map<string, RawImportFile>,
  uploadAsset: (raw: RawImportFile) => Promise<{ url: string; filename: string; mime_type: string } | null>,
): Promise<string> {
  if (assetFiles.size === 0 || !bodyMd) return bodyMd;

  const findAsset = (rawRef: string): RawImportFile | undefined => {
    let decoded = rawRef.trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw
    }
    const norm = normalizePath(decoded).toLowerCase();
    const base = (norm.split("/").pop() || norm).toLowerCase();
    return assetFiles.get(norm) ?? assetFiles.get(base);
  };

  let out = bodyMd;

  // 1. Obsidian embeds: ![[image.png]] or ![[folder/doc.pdf|200]]
  const obsMatches = Array.from(out.matchAll(/!\[\[([^\]\n]+)\]\]/g));
  for (const m of obsMatches) {
    const inner = m[1].split("|")[0].trim();
    const asset = findAsset(inner);
    if (!asset) continue;
    const uploaded = await uploadAsset(asset);
    if (!uploaded) continue;
    const replacement = isImageMime(uploaded.mime_type, uploaded.filename)
      ? `![${uploaded.filename}](${uploaded.url})`
      : `[${uploaded.filename}](${uploaded.url})`;
    out = out.replace(m[0], replacement);
  }

  // 2. Standard markdown image / local file links: ![alt](relative/img.png) or [name](relative/doc.pdf)
  const mdMatches = Array.from(out.matchAll(/(!?)\[([^\]\n]*)\]\(([^)\n]+)\)/g));
  for (const m of mdMatches) {
    const isImg = m[1] === "!";
    const label = m[2];
    const href = m[3].trim();
    if (/^(https?:|\/api\/v1\/blobs\/|data:|mailto:|#)/i.test(href)) continue;
    const asset = findAsset(href);
    if (!asset) continue;
    const uploaded = await uploadAsset(asset);
    if (!uploaded) continue;
    const replacement =
      isImg || isImageMime(uploaded.mime_type, uploaded.filename)
        ? `![${label || uploaded.filename}](${uploaded.url})`
        : `[${label || uploaded.filename}](${uploaded.url})`;
    out = out.replace(m[0], replacement);
  }

  return out;
}
