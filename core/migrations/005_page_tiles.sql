-- A tile that points at a page is one kind, "page", naming its page with
-- node_id. Older clients wrote "doc" and "node" tiles with node_id, and
-- "container" tiles with container_id. Blocks store one key per line, so the
-- key is renamed only where a line starts with it, and only when the tile has
-- no node_id yet. The new key is shorter, so the two added newlines are
-- stripped by the new length.
UPDATE container_blocks
SET config_dcf = substr(
      replace(char(10) || config_dcf || char(10), char(10) || 'container_id = ', char(10) || 'node_id = '),
      2,
      length(replace(char(10) || config_dcf || char(10), char(10) || 'container_id = ', char(10) || 'node_id = ')) - 2)
WHERE kind = 'container'
  AND (char(10) || config_dcf) NOT LIKE '%' || char(10) || 'node_id = %';

UPDATE container_blocks
SET kind = 'page'
WHERE kind IN ('doc', 'node', 'container');
