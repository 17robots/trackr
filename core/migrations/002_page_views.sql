-- One view per page (view_mode): text, layout, canvas or collection; empty
-- means the default for where the page lives (its collection's row view,
-- else layout for containers and text for the rest). Folds in the older
-- spellings: view_mode 'grid'/'database' and the _surface / page_view props.
UPDATE nodes SET view_mode = CASE
  WHEN view_mode = 'database' THEN 'collection'
  WHEN EXISTS (SELECT 1 FROM node_props p WHERE p.node_id = nodes.id AND ((p.key = 'page_view' AND p.val_text = 'canvas') OR (p.key = 'source_format' AND p.val_text = 'obsidian_canvas'))) THEN 'canvas'
  WHEN EXISTS (SELECT 1 FROM node_props p WHERE p.node_id = nodes.id AND p.key = '_surface' AND p.val_text = 'grid') THEN 'layout'
  WHEN EXISTS (SELECT 1 FROM node_props p WHERE p.node_id = nodes.id AND p.key = '_surface' AND p.val_text = 'doc') THEN 'text'
  WHEN kind = 'container' THEN 'layout'
  ELSE ''
END;
DELETE FROM node_props WHERE key IN ('_surface', 'page_view');
