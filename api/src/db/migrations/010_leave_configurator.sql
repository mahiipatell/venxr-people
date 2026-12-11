-- Leave types HR can create and delete themselves. A type either uses the shared yearly
-- balance (quota_days NULL: Casual, Sick) or has its own allowance per period.
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS quota_days numeric(5,1);
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS frequency text;
ALTER TABLE leave_types DROP CONSTRAINT IF EXISTS leave_types_frequency_check;
ALTER TABLE leave_types ADD CONSTRAINT leave_types_frequency_check
  CHECK (frequency IS NULL OR frequency IN ('monthly', 'quarterly', 'half_yearly', 'yearly'));
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS employment_types text[] NOT NULL
  DEFAULT ARRAY['full_time', 'part_time', 'intern', 'contract'];
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS genders text[];
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS after_probation boolean NOT NULL DEFAULT false;
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
