// The Report Studio engine: spec types, evaluation, rendering and starter
// blueprints. The modules live in reportStudio/; this barrel keeps one import path.
export {
  firstUnusedName,
  makeStudioId,
  normalizeReportSpecFilters,
  renameSpecParamKey,
  resolveDefaultRuntimeParams,
  type ReportCalcRow,
  type ReportDataSource,
  type ReportDocBlock,
  type ReportDocSpec,
  type ReportDocTheme,
  type ReportFontFamily,
  type ReportMargins,
  type ReportParamDef,
  type ReportParamType,
  type ReportRuntimeParams,
  type ReportSourceFilterOp,
  type ReportSourceFilterRule,
  type ReportTableAgg,
  type ReportTableColumn,
  type ReportValueFormat,
} from "./reportStudio/spec";
export {
  discoverSourceDateFields,
  discoverSourceFields,
  distinctValuesForSourceField,
  evalReportExpr,
  evaluateStudioSpec,
  formatReportValue,
} from "./reportStudio/evaluate";
export { renderStudioDocument } from "./reportStudio/render";
export {
  buildReportBlueprint,
  REPORT_FORMATS,
  type ReportBlueprintId,
} from "./reportStudio/blueprints";
