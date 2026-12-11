-- Version-1 reports (report_json without a version-2 docSpec) store the
-- Studio document the client used to make of them on every read, by the
-- sweep at open (upgrade_v1_reports in core/v1_reports.dyn).
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('v1_reports');
