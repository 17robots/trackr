-- A collection's row template is a page template scoped to that collection:
-- _page_template = "true" marks every template, and _template_collection
-- names the collection block whose rows it makes. It was a second marker,
-- _collection_template, holding the block id.
INSERT OR REPLACE INTO node_props (node_id, workspace_id, key, val_type, val_text, val_dcf)
SELECT node_id, workspace_id, '_page_template', 'string', 'true', 'true'
FROM node_props
WHERE key = '_collection_template' AND trim(val_text) <> '';

DELETE FROM node_props
WHERE key = '_template_collection'
  AND node_id IN (SELECT node_id FROM node_props WHERE key = '_collection_template');

UPDATE node_props SET key = '_template_collection'
WHERE key = '_collection_template' AND trim(val_text) <> '';

DELETE FROM node_props WHERE key = '_collection_template';

-- The views table was never read: a collection keeps its views in its block's
-- views_json. Dropping it drops its change-log triggers too.
DROP TABLE IF EXISTS views;

-- A collection's fixed row presets (item_templates_json) become template
-- pages, and version-1 automations become version 2, by the sweeps at open
-- (fold_row_presets in core/templates.dyn, upgrade_v1_automations in
-- core/automations.dyn).
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('row_presets');
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('v1_automations');
