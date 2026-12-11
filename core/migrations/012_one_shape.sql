-- One shape for each thing a page holds (core/unify.dyn): hoist blocks
-- become collections, page tiles keep their display in one key, layout
-- pages and blocks no body names go into their pages' rows once, sections
-- fold into rows, and collection pages each own a collection block. Each row
-- asks its sweep to run once when the vault opens on its home copy; safe to
-- run again.
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('hoists');
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('tile_display');
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('layout_pages');
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('sections');
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('collection_pages');
