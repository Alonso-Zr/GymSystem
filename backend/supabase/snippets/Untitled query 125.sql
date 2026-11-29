ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS nivel_clases text;

ALTER TABLE gym_settings
  ADD COLUMN IF NOT EXISTS closing_time time DEFAULT '22:00:00';