import type { BaseViewStyle, SavedBaseView } from "../api";

export interface ViewPreset {
  id: string;
  label: string;
  icon: string;
  type: BaseViewStyle;
  description: string;
}

export const VIEW_PRESETS: ViewPreset[] = [
  {
    id: "habit-heatmap",
    label: "Habit Heatmap",
    icon: "▤",
    type: "heatmap",
    description: "52-week contribution & activity heatmap",
  },
  {
    id: "knowledge-graph",
    label: "Knowledge Graph",
    icon: "◎",
    type: "graph",
    description: "Force-directed wikilink & relation graph",
  },
  {
    id: "media-gallery",
    label: "Media Gallery",
    icon: "▣",
    type: "lightbox",
    description: "Visual lightbox strip with cover imagery",
  },
  {
    id: "pivot-matrix",
    label: "Pivot Matrix",
    icon: "▦",
    type: "matrix",
    description: "2D cross-tab pivot summary table",
  },
  {
    id: "project-board",
    label: "Project Board",
    icon: "▥",
    type: "board",
    description: "Kanban columns grouped by status or stage",
  },
  {
    id: "task-tracker",
    label: "Task Tracker",
    icon: "✓",
    type: "tracker",
    description: "Daily check-in streak grid",
  },
  {
    id: "wiki-atlas",
    label: "Wiki Atlas",
    icon: "⌖",
    type: "atlas",
    description: "Interactive map pins with X/Y coordinates",
  },
  {
    id: "world-chronicle",
    label: "World Timeline",
    icon: "◈",
    type: "chronicle",
    description: "Zoomable horizontal chronicle with eras & dates",
  },
];

export interface PresetContext {
  allColumns: string[];
  numericColumns: string[];
  defaultBoardGroupKey: string;
  defaultDateField: string;
  defaultEndDateField: string;
}

function pickCol(cols: string[], patterns: RegExp[], fallback = ""): string {
  const usable = cols.filter((c) => c !== "page");
  for (const re of patterns) {
    const hit = usable.find((c) => re.test(c));
    if (hit) return hit;
  }
  return fallback;
}

/**
 * Builds smart default view name + SavedBaseView settings for a chosen preset
 * using the collection's existing columns.
 */
export function buildPresetPatch(
  presetId: string,
  ctx: PresetContext,
): { name: string; type: BaseViewStyle; patch: Partial<SavedBaseView> } | null {
  const cols = ctx.allColumns.filter((c) => c !== "page");
  const nums = ctx.numericColumns;

  switch (presetId) {
    case "project-board": {
      const groupBy =
        pickCol(cols, [/^status$/i, /^stage$/i, /^state$/i, /^phase$/i, /^priority$/i]) ||
        ctx.defaultBoardGroupKey ||
        "status";
      return {
        name: "Project Board",
        type: "board",
        patch: {
          groupBy,
          highlightRules: [
            { id: "hl_blocked", field: groupBy, op: "is", value: "Blocked", color: "red" },
          ],
        },
      };
    }
    case "world-chronicle": {
      const axis =
        pickCol(cols, [/^year$/i, /^date$/i, /^when$/i, /^time$/i, /^era_date$/i, /^start/i]) ||
        ctx.defaultDateField ||
        "";
      const era = pickCol(cols, [/^era$/i, /^age$/i, /^epoch$/i, /^arc$/i, /^chapter$/i, /^region$/i]);
      const label = pickCol(cols, [/^display_date$/i, /^label$/i, /^date_label$/i]);
      const summary = pickCol(cols, [/^summary$/i, /^description$/i, /^excerpt$/i, /^notes$/i]);
      return {
        name: "World Timeline",
        type: "chronicle",
        patch: {
          chronicleOrientation: "horizontal",
          chronicleScale: "proportional",
          chronicleDateField: axis,
          ...(era ? { chronicleEraField: era } : {}),
          ...(label ? { chronicleLabelField: label } : {}),
          ...(summary ? { chronicleSummaryField: summary } : {}),
          showExcerpt: true,
        },
      };
    }
    case "habit-heatmap": {
      const dateField =
        pickCol(cols, [/^completed_dates$/i, /^dates$/i, /^date$/i, /^logged$/i, /^due/i]) ||
        ctx.defaultDateField ||
        "updated_at";
      const valField = pickCol(nums, [/count|score|minutes|hours|pages|amount|value/i]);
      return {
        name: "Habit Heatmap",
        type: "heatmap",
        patch: {
          heatmapDateField: dateField,
          heatmapMetric: valField ? "sum" : "count",
          ...(valField ? { heatmapValueField: valField } : {}),
        },
      };
    }
    case "wiki-atlas": {
      const xField = pickCol(cols, [/^map_x$/i, /^x$/i, /^lng$/i, /^lon/i], "map_x");
      const yField = pickCol(cols, [/^map_y$/i, /^y$/i, /^lat/i], "map_y");
      const colorField = pickCol(cols, [/^region$/i, /^faction$/i, /^kingdom$/i, /^type$/i, /^category$/i, /^status$/i]);
      const lodField = pickCol(cols, [/^map_lod$/i, /^lod$/i, /^min_zoom$/i, /^tier$/i, /^scale$/i, /^importance$/i]);
      return {
        name: "Wiki Atlas",
        type: "atlas",
        patch: {
          atlasXField: xField,
          atlasYField: yField,
          ...(colorField ? { atlasColorField: colorField } : {}),
          ...(lodField ? { atlasLodField: lodField } : {}),
          atlasLodEnabled: true,
        },
      };
    }
    case "knowledge-graph": {
      const colorField = pickCol(cols, [/^category$/i, /^type$/i, /^faction$/i, /^status$/i, /^group$/i]);
      return {
        name: "Knowledge Graph",
        type: "graph",
        patch: {
          graphLayout: "force",
          ...(colorField ? { graphColorField: colorField } : {}),
        },
      };
    }
    case "media-gallery": {
      const imgField = pickCol(cols, [/^image$/i, /^cover$/i, /^photo$/i, /^poster$/i, /^thumbnail$/i, /^art$/i]);
      return {
        name: "Media Gallery",
        type: "lightbox",
        patch: {
          ...(imgField ? { lightboxImageField: imgField } : {}),
        },
      };
    }
    case "pivot-matrix": {
      const rowField = pickCol(cols, [/^status$/i, /^category$/i, /^owner$/i, /^assignee$/i, /^type$/i]) || cols[0] || "status";
      const colField =
        pickCol(
          cols.filter((c) => c !== rowField),
          [/^priority$/i, /^quarter$/i, /^stage$/i, /^team$/i, /^type$/i],
        ) ||
        cols.find((c) => c !== rowField) ||
        "priority";
      const valField = nums[0];
      return {
        name: "Pivot Matrix",
        type: "matrix",
        patch: {
          matrixMode: "pivot",
          matrixRowField: rowField,
          matrixColField: colField,
          matrixMetric: valField ? "sum" : "count",
          ...(valField ? { matrixValueField: valField } : {}),
        },
      };
    }
    case "task-tracker":
      return {
        name: "Task Tracker",
        type: "tracker",
        patch: {},
      };
    default:
      return null;
  }
}

export interface RecommendedView {
  id: string;
  name: string;
  type: BaseViewStyle;
  icon: string;
  reason: string;
  patch: Partial<SavedBaseView>;
}

export interface RecommendViewsContext {
  allColumns: string[];
  numericColumns: string[];
  existingViewTypes?: readonly BaseViewStyle[];
  fieldTypes?: Readonly<Record<string, string>>;
}

/**
 * Suggests up to 3 tailored views based on the collection's actual columns & field types,
 * prioritizing view types the collection does not already have.
 */
export function recommendViewsForCollection(ctx: RecommendViewsContext): RecommendedView[] {
  const cols = ctx.allColumns.filter((c) => c !== "page" && c !== "collection" && c !== "view");
  const nums = ctx.numericColumns.filter((c) => cols.includes(c));
  const ftypes = ctx.fieldTypes ?? {};
  const existing = new Set<BaseViewStyle>(ctx.existingViewTypes ?? []);

  const isDateCol = (c: string) =>
    ftypes[c] === "date" ||
    ftypes[c] === "datetime" ||
    /\b(date|due|deadline|start|end|scheduled|target|when|updated|created)\b/i.test(c);
  const isSelectCol = (c: string) =>
    ftypes[c] === "select" ||
    /^(status|stage|state|phase|priority|category|type|group|region|faction|owner|team)$/i.test(c);
  const isRelationCol = (c: string) => ftypes[c] === "relation";
  const isCheckboxCol = (c: string) =>
    ftypes[c] === "checkbox" || /^(done|completed|checked|active)$/i.test(c);

  const dateCols = cols.filter(isDateCol);
  const selectCols = cols.filter(isSelectCol);
  const relCols = cols.filter(isRelationCol);
  const checkCols = cols.filter(isCheckboxCol);

  const candidates: Array<{ score: number; rec: RecommendedView }> = [];
  const push = (score: number, rec: RecommendedView) => {
    const adjusted = existing.has(rec.type) ? score - 40 : score;
    candidates.push({ score: adjusted, rec });
  };

  // 1. Atlas (map coordinates)
  const mapX = pickCol(cols, [/^map_x$/i, /^x$/i, /^lng$/i, /^lon/i]);
  const mapY = pickCol(cols, [/^map_y$/i, /^y$/i, /^lat/i]);
  if (mapX && mapY && mapX !== mapY) {
    const colorField = selectCols[0] || "";
    const lodField = pickCol(cols, [/^map_lod$/i, /^lod$/i, /^min_zoom$/i, /^tier$/i, /^scale$/i, /^importance$/i]);
    push(96, {
      id: "rec-atlas",
      name: "Atlas",
      type: "atlas",
      icon: "⌖",
      reason: `Map pins using ${mapX} & ${mapY}`,
      patch: {
        atlasXField: mapX,
        atlasYField: mapY,
        ...(colorField ? { atlasColorField: colorField } : {}),
        ...(lodField ? { atlasLodField: lodField } : {}),
        atlasLodEnabled: true,
      },
    });
  }

  // 2. Chronicle (historical / story year or era fields)
  const yearCol = pickCol(cols, [/^year$/i, /^era_date$/i, /^epoch$/i, /^age$/i, /^display_date$/i]);
  const eraCol = pickCol(cols, [/^era$/i, /^age$/i, /^epoch$/i, /^arc$/i, /^chapter$/i, /^region$/i]);
  if (yearCol || eraCol) {
    const axis = yearCol || dateCols[0] || "";
    push(92, {
      id: "rec-chronicle",
      name: "Chronicle",
      type: "chronicle",
      icon: "◈",
      reason: eraCol ? `Zoomable timeline by ${axis || "order"} · ${eraCol}` : `Zoomable timeline by ${axis}`,
      patch: {
        chronicleOrientation: "horizontal",
        chronicleScale: "proportional",
        ...(axis ? { chronicleDateField: axis } : {}),
        ...(eraCol ? { chronicleEraField: eraCol } : {}),
        showExcerpt: true,
      },
    });
  }

  // 3. Timeline (2+ date columns or start/end pair)
  const startDate = pickCol(dateCols, [/start/i, /begin/i, /from/i]) || dateCols[0] || "";
  const endDate =
    pickCol(
      dateCols.filter((c) => c !== startDate),
      [/end/i, /due/i, /target/i, /to/i, /finish/i],
    ) ||
    dateCols.find((c) => c !== startDate) ||
    "";
  if (startDate && endDate) {
    push(90, {
      id: "rec-timeline",
      name: "Timeline",
      type: "timeline",
      icon: "▬",
      reason: `Schedule bars from ${startDate} → ${endDate}`,
      patch: { startDateField: startDate, endDateField: endDate },
    });
  }

  // 4. Board (status / stage / select column)
  if (selectCols.length > 0) {
    const grp =
      pickCol(selectCols, [/^status$/i, /^stage$/i, /^state$/i, /^phase$/i, /^priority$/i]) ||
      selectCols[0];
    push(88, {
      id: "rec-board",
      name: `${grp} Board`,
      type: "board",
      icon: "▥",
      reason: `Kanban columns grouped by ${grp}`,
      patch: { groupBy: grp },
    });
  }

  // 5. Calendar (any date column)
  if (dateCols.length > 0) {
    const df = pickCol(dateCols, [/^due$/i, /^date$/i, /due/i, /target/i, /start/i]) || dateCols[0];
    push(85, {
      id: "rec-calendar",
      name: "Calendar",
      type: "calendar",
      icon: "◷",
      reason: `Schedule items on ${df}`,
      patch: { dateField: df },
    });
  }

  // 6. Chart (categorical + numeric, or categorical count)
  if (nums.length > 0 && (selectCols.length > 0 || cols.length >= 2)) {
    const grp = selectCols[0] || cols.find((c) => c !== nums[0]) || "";
    const val = nums[0];
    if (grp) {
      push(82, {
        id: "rec-chart",
        name: `${val} by ${grp}`,
        type: "chart",
        icon: "◔",
        reason: `Chart summing ${val} across ${grp}`,
        patch: { chartKind: "bar", chartGroupBy: grp, chartMetric: "sum", chartValueField: val },
      });
    }
  }

  // 7. Graph (relation column)
  if (relCols.length > 0) {
    const rel = relCols[0];
    push(80, {
      id: "rec-graph",
      name: "Link Graph",
      type: "graph",
      icon: "◎",
      reason: `Map connections via ${rel}`,
      patch: {
        graphLayout: "force",
        graphEdgeField: rel,
        ...(selectCols[0] ? { graphColorField: selectCols[0] } : {}),
      },
    });
  }

  // 8. Matrix (2+ categorical columns)
  if (selectCols.length >= 2) {
    const [r, c] = selectCols;
    push(78, {
      id: "rec-matrix",
      name: `${r} × ${c}`,
      type: "matrix",
      icon: "▦",
      reason: `2D grid of ${r} by ${c}`,
      patch: {
        matrixMode: nums.length > 0 ? "pivot" : "cards",
        matrixRowField: r,
        matrixColField: c,
        matrixMetric: nums.length > 0 ? "sum" : "count",
        ...(nums[0] ? { matrixValueField: nums[0] } : {}),
      },
    });
  }

  // 9. Lightbox (image/cover column)
  const imgCol = pickCol(cols, [/^image$/i, /^cover$/i, /^photo$/i, /^poster$/i, /^thumbnail$/i, /^art$/i]);
  if (imgCol) {
    push(77, {
      id: "rec-lightbox",
      name: "Gallery",
      type: "lightbox",
      icon: "▣",
      reason: `Visual stage using ${imgCol}`,
      patch: { lightboxImageField: imgCol },
    });
  }

  // 10. Tracker / Heatmap (habit or checkbox column)
  if (cols.some((c) => /^completed_dates$/i.test(c)) || checkCols.length > 0) {
    push(72, {
      id: "rec-tracker",
      name: "Daily Tracker",
      type: "tracker",
      icon: "✓",
      reason: `7-day streak & check-in grid`,
      patch: {},
    });
  } else if (dateCols.length > 0) {
    push(68, {
      id: "rec-heatmap",
      name: "Activity Heatmap",
      type: "heatmap",
      icon: "▤",
      reason: `52-week heatmap on ${dateCols[0]}`,
      patch: { heatmapDateField: dateCols[0], heatmapMetric: "count" },
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 3).map((c) => c.rec);
}
