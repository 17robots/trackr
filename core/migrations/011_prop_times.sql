-- When each property last changed value, for automation filters such as
-- "Done has been Yes for more than 1 day" (core/filters.dyn, unchanged_for).
-- Triggers on node_props keep it from now on (core/prop_times.dyn); it syncs
-- like the props. Existing props start at their last prop.updated event, else
-- at their page's updated_at. Additive and safe to run again.
CREATE TABLE IF NOT EXISTS prop_times (
  node_id INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (node_id, key)
);

INSERT OR IGNORE INTO prop_times (node_id, key, changed_at)
SELECT x.node_id, x.k, MAX(x.created_at)
FROM (
  SELECT node_id, CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.key') END AS k, created_at
  FROM events_log
  WHERE event_type = 'prop.updated' AND node_id IS NOT NULL
) x
WHERE x.k IS NOT NULL
  AND EXISTS (SELECT 1 FROM node_props p WHERE p.node_id = x.node_id AND p.key = x.k)
GROUP BY x.node_id, x.k;

INSERT OR IGNORE INTO prop_times (node_id, key, changed_at)
SELECT p.node_id, p.key, n.updated_at
FROM node_props p
JOIN nodes n ON n.id = p.node_id;
