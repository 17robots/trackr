-- Every node is a page. The older kinds only told containers from docs and
-- items; migration 2 already moved what that meant into view_mode.
UPDATE nodes SET kind = 'page' WHERE kind <> 'page';
