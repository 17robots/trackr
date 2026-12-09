-- Outputs are called reports. Blocks store one key per line, so a key is
-- renamed only where a line starts with it. Each new name is as long as the
-- old one, so the config keeps its length.
UPDATE container_blocks
SET kind = 'report',
    config_dcf = substr(
      replace(char(10) || config_dcf || char(10), char(10) || 'output_json = ', char(10) || 'report_json = '),
      2, length(config_dcf))
WHERE kind = 'output';

-- Buttons that run a report.
UPDATE container_blocks
SET config_dcf = substr(
      replace(
        replace(char(10) || config_dcf || char(10), char(10) || 'action = output' || char(10), char(10) || 'action = report' || char(10)),
        char(10) || 'output_id = ', char(10) || 'report_id = '),
      2, length(config_dcf))
WHERE kind = 'button'
  AND (char(10) || config_dcf || char(10)) LIKE '%' || char(10) || 'action = output' || char(10) || '%';
