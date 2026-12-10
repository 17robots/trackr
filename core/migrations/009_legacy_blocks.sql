-- Input, integration and webhook-output blocks become automations, and their
-- tokens and webhook URLs secrets, by the sweep at open (upgrade_legacy_blocks
-- in core/legacy_blocks.dyn), and a page tile that kept its own text gets a
-- page holding it. The client used to plan the first on every load and read
-- the tile's text on every draw.
INSERT OR IGNORE INTO pending_sweeps (name) VALUES ('legacy_blocks');
