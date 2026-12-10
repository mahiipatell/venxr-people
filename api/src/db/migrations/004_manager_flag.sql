-- HR can mark someone as a manager when adding them, before anyone reports to them.
-- Manager access = this flag OR having at least one active direct report.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_manager boolean NOT NULL DEFAULT false;
