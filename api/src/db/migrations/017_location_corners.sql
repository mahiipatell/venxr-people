-- Office boundary as 4 corner points (a rectangle or any 4-sided shape) instead of a circle.
ALTER TABLE locations ADD COLUMN IF NOT EXISTS corners jsonb;
