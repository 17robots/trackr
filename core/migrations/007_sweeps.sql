-- Some stored values need more than SQL to rewrite. Each row here asks the
-- sweep of that name, run when a vault opens on its home copy, to do its
-- rewrite once and then remove the row.
CREATE TABLE IF NOT EXISTS pending_sweeps (name TEXT PRIMARY KEY);

-- The built-in collection column that names a row's page was "container"; it
-- is "page" now, and the row's view is only "view", not also "kind". Views,
-- reports and formulas name them inside JSON and expressions
-- (rename_builtin_columns in core/columns.dyn).
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('builtin_columns');
