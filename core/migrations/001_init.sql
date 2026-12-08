CREATE TABLE IF NOT EXISTS workspaces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  settings_dcf TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  schema_dcf TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE(workspace_id, name)
);

CREATE TABLE IF NOT EXISTS nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '',
  view_mode TEXT NOT NULL DEFAULT 'grid',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS node_models (
  node_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  PRIMARY KEY (node_id, model_id)
);

CREATE TABLE IF NOT EXISTS node_props (
  node_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  val_type TEXT NOT NULL,
  val_text TEXT NOT NULL DEFAULT '',
  val_num REAL,
  val_bool INTEGER,
  val_dcf TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (node_id, key)
);

CREATE TABLE IF NOT EXISTS container_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  container_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  config_dcf TEXT NOT NULL DEFAULT '',
  x INTEGER NOT NULL DEFAULT 0,
  y INTEGER NOT NULL DEFAULT 0,
  w INTEGER NOT NULL DEFAULT 6,
  h INTEGER NOT NULL DEFAULT 4
);

CREATE TABLE IF NOT EXISTS views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  container_id INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  view_type TEXT NOT NULL DEFAULT 'list',
  query_dcf TEXT NOT NULL DEFAULT '',
  config_dcf TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS events_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  node_id INTEGER,
  actor TEXT NOT NULL DEFAULT 'local',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nodes_ws_parent ON nodes(workspace_id, parent_id);
CREATE INDEX IF NOT EXISTS idx_nodes_ws_kind ON nodes(workspace_id, kind);
CREATE INDEX IF NOT EXISTS idx_props_ws_key_text ON node_props(workspace_id, key, val_text);
CREATE INDEX IF NOT EXISTS idx_props_ws_key_num ON node_props(workspace_id, key, val_num);
CREATE INDEX IF NOT EXISTS idx_blocks_container ON container_blocks(container_id);
CREATE INDEX IF NOT EXISTS idx_events_ws_seq ON events_log(workspace_id, seq);
