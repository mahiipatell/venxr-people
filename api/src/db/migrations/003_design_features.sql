-- Features from the PM's design (Sahil's canvas, 10 Dec 2026).

-- Employee IDs: VNX-0001, VNX-0002, … given automatically, never reused.
CREATE SEQUENCE IF NOT EXISTS employee_code_seq START 1;
ALTER TABLE users ADD COLUMN employee_code text;
UPDATE users SET employee_code = 'VNX-' || lpad(nextval('employee_code_seq')::text, 4, '0')
WHERE employee_code IS NULL;
ALTER TABLE users ALTER COLUMN employee_code SET DEFAULT ('VNX-' || lpad(nextval('employee_code_seq')::text, 4, '0'));
ALTER TABLE users ALTER COLUMN employee_code SET NOT NULL;
CREATE UNIQUE INDEX users_employee_code_idx ON users (employee_code);

-- Part-time is a fourth employment type in the design.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_employment_type_check;
ALTER TABLE users ADD CONSTRAINT users_employment_type_check
  CHECK (employment_type IN ('full_time', 'part_time', 'intern', 'contract'));

-- Offboarding: a last working day and three clearances (HR, manager, finance).
-- The person keeps working normally until HR presses Offboard with all three ticked.
CREATE TABLE offboardings (
  user_id               uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_working_day      date NOT NULL,
  status                text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'cancelled')),
  started_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at            timestamptz NOT NULL DEFAULT now(),
  hr_cleared_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  hr_cleared_at         timestamptz,
  manager_cleared_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  manager_cleared_at    timestamptz,
  finance_cleared_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  finance_cleared_at    timestamptz,
  completed_at          timestamptz
);
CREATE INDEX offboardings_status_idx ON offboardings (status);

-- Invites and reminders sent by HR, for the onboarding tracker's "last activity".
ALTER TABLE users ADD COLUMN invited_at timestamptz;
ALTER TABLE users ADD COLUMN reminded_at timestamptz;
