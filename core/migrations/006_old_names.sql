-- The older spellings the migrations above left in stored values, rewritten
-- once so readers know only the current ones. Blocks store one key per line,
-- so a key or value is matched only where a line starts with it (see 004),
-- and where a line's length changes, the two added newlines are stripped by the
-- new length (see 005).

-- A "containers" block listed its host's own pages: it is a collection whose
-- new rows are collection pages, titled "Pages" when it had no title. The
-- older item_kind "container" asked a collection for the same.
UPDATE container_blocks
SET config_dcf = config_dcf || CASE WHEN config_dcf = '' THEN '' ELSE char(10) END || 'title = Pages'
WHERE kind = 'containers'
  AND (char(10) || config_dcf) NOT LIKE '%' || char(10) || 'title = %';

UPDATE container_blocks
SET config_dcf = config_dcf || CASE WHEN config_dcf = '' THEN '' ELSE char(10) END || 'item_surface = collection'
WHERE (kind = 'containers'
    OR (char(10) || config_dcf || char(10)) LIKE '%' || char(10) || 'item_kind = container' || char(10) || '%'
    OR (char(10) || config_dcf || char(10)) LIKE '%' || char(10) || 'item_kind = "container"' || char(10) || '%')
  AND (char(10) || config_dcf) NOT LIKE '%' || char(10) || 'item_surface = %';

UPDATE container_blocks SET kind = 'collection' WHERE kind = 'containers';

-- item_kind is gone: a collection lists its pages by its row view. Buttons
-- that create a page no longer say which kind (kind = item, doc or container).
UPDATE container_blocks
SET config_dcf = substr(nl, 2, length(nl) - 2)
FROM (
  SELECT id AS bid,
    replace(replace(replace(replace(replace(replace(
      char(10) || config_dcf || char(10),
      char(10) || 'item_kind = container' || char(10), char(10)),
      char(10) || 'item_kind = doc' || char(10), char(10)),
      char(10) || 'item_kind = item' || char(10), char(10)),
      char(10) || 'item_kind = "container"' || char(10), char(10)),
      char(10) || 'item_kind = "doc"' || char(10), char(10)),
      char(10) || 'item_kind = "item"' || char(10), char(10)) AS nl
  FROM container_blocks
  WHERE (char(10) || config_dcf) LIKE '%' || char(10) || 'item_kind = %'
)
WHERE id = bid;

UPDATE container_blocks
SET config_dcf = substr(nl, 2, length(nl) - 2)
FROM (
  SELECT id AS bid,
    replace(replace(replace(replace(replace(replace(
      char(10) || config_dcf || char(10),
      char(10) || 'kind = container' || char(10), char(10)),
      char(10) || 'kind = doc' || char(10), char(10)),
      char(10) || 'kind = item' || char(10), char(10)),
      char(10) || 'kind = "container"' || char(10), char(10)),
      char(10) || 'kind = "doc"' || char(10), char(10)),
      char(10) || 'kind = "item"' || char(10), char(10)) AS nl
  FROM container_blocks
  WHERE kind = 'button' AND (char(10) || config_dcf) LIKE '%' || char(10) || 'kind = %'
)
WHERE id = bid;

-- A collection's row view (item_surface) holds a view; "doc" and "grid" were
-- its older names for a text page.
UPDATE container_blocks
SET config_dcf = substr(nl, 2, length(nl) - 2)
FROM (
  SELECT id AS bid,
    replace(replace(replace(replace(
      char(10) || config_dcf || char(10),
      char(10) || 'item_surface = doc' || char(10), char(10) || 'item_surface = text' || char(10)),
      char(10) || 'item_surface = grid' || char(10), char(10) || 'item_surface = text' || char(10)),
      char(10) || 'item_surface = "doc"' || char(10), char(10) || 'item_surface = text' || char(10)),
      char(10) || 'item_surface = "grid"' || char(10), char(10) || 'item_surface = text' || char(10)) AS nl
  FROM container_blocks
  WHERE (char(10) || config_dcf) LIKE '%' || char(10) || 'item_surface = %'
)
WHERE id = bid;

-- Report templates name the page and the report {{page}} and {{report}}.
UPDATE container_blocks
SET config_dcf = replace(replace(config_dcf, '{{container}}', '{{page}}'), '{{output}}', '{{report}}')
WHERE kind IN ('report', 'template')
  AND (config_dcf LIKE '%{{container}}%' OR config_dcf LIKE '%{{output}}%');

-- Saved block templates keep their blocks as JSON (escaped inside the
-- template_json string), with the same older kinds and keys as blocks had.
UPDATE container_blocks
SET config_dcf =
  replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
    config_dcf,
    '\"kind\":\"doc\"', '\"kind\":\"page\"'),
    '\"kind\":\"node\"', '\"kind\":\"page\"'),
    '\"kind\":\"container\"', '\"kind\":\"page\"'),
    '\"kind\":\"output\"', '\"kind\":\"report\"'),
    'container_id = ', 'node_id = '),
    'output_json = ', 'report_json = '),
    'output_id = ', 'report_id = '),
    'action = output', 'action = report'),
    'item_surface = grid', 'item_surface = text'),
    'item_surface = doc', 'item_surface = text')
WHERE kind = 'template';

-- Create-a-page steps once carried a nodeKind that nothing reads now. A
-- step's kind is always its first key, so nodeKind always follows a comma.
UPDATE container_blocks
SET config_dcf =
  replace(replace(replace(
    config_dcf,
    ',\"nodeKind\":\"container\"', ''),
    ',\"nodeKind\":\"doc\"', ''),
    ',\"nodeKind\":\"item\"', '')
WHERE kind = 'automation'
  AND config_dcf LIKE '%\"nodeKind\"%';

-- A relation field picks from pages; "container", "doc" and "item" were
-- older names for kinds of page.
UPDATE models
SET schema_dcf = replace(replace(replace(schema_dcf,
  '@relation(container)', '@relation(page)'),
  '@relation(doc)', '@relation(page)'),
  '@relation(item)', '@relation(page)')
WHERE schema_dcf LIKE '%@relation(%';

-- Props that chose a view (page_view, source_format) on a page with no view
-- of its own, then the props nothing reads any more: the view props, the
-- Unfiled tray's marker and the layout lock.
UPDATE nodes SET view_mode = 'canvas'
WHERE view_mode = ''
  AND EXISTS (SELECT 1 FROM node_props p WHERE p.node_id = nodes.id AND ((p.key = 'page_view' AND p.val_text = 'canvas') OR (p.key = 'source_format' AND p.val_text = 'obsidian_canvas')));

DELETE FROM node_props WHERE key IN ('_surface', 'page_view', '_unfiled', 'layout_locked');
