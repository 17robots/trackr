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
    id: "project-board",
    label: "Project Board",
    icon: "▥",
    type: "board",
    description: "Kanban columns grouped by status or stage",
  },
  {
    id: "world-chronicle",
    label: "World Timeline",
    icon: "◈",
    type: "chronicle",
    description: "Zoomable horizontal chronicle with eras & dates",
  },
  {
    id: "habit-heatmap",
    label: "Habit Heatmap",
    icon: "▤",
    type: "heatmap",
    description: "52-week contribution & activity heatmap",
  },
  {
    id: "wiki-atlas",
    label: "Wiki Atlas",
    icon: "⌖",
    type: "atlas",
    description: "Interactive map pins with X/Y coordinates",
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
    id: "task-tracker",
    label: "Task Tracker",
    icon: "✓",
    type: "tracker",
    description: "Daily check-in streak grid",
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
      return {
        name: "Wiki Atlas",
        type: "atlas",
        patch: {
          atlasXField: xField,
          atlasYField: yField,
          ...(colorField ? { atlasColorField: colorField } : {}),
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
