// The Report Studio engine: spec types, evaluation, rendering and starter
// blueprints. The modules live in reportStudio/; this barrel keeps one import path.
export {
  firstUnusedName,
  makeStudioId,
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
  type ReportTableAgg,
  type ReportTableColumn,
  type ReportValueFormat,
} from "./reportStudio/spec";
export {
  discoverSourceFields,
  distinctValuesForSourceField,
  evalReportExpr,
  evaluateStudioSpec,
} from "./reportStudio/evaluate";
export { renderStudioDocument } from "./reportStudio/render";
export {
  buildReportBlueprint,
  docSpecFromLegacy,
  REPORT_FORMATS,
  specForReport,
  type ReportBlueprintId,
} from "./reportStudio/blueprints";
