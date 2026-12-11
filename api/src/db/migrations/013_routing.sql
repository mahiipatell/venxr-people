-- Approval routing (PRD "Approval routing and edge cases"): manager cover while on leave,
-- reminders at 2 working days, senior manager step-in at 2, HR at 3, and a record of
-- anyone who decided on behalf of the approver.
CREATE TABLE IF NOT EXISTS covers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cover_id         uuid REFERENCES users(id) ON DELETE SET NULL,   -- NULL = HR
  from_date        date NOT NULL,
  to_date          date NOT NULL,
  leave_request_id uuid REFERENCES leave_requests(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date)
);
CREATE INDEX IF NOT EXISTS covers_manager ON covers (manager_id, from_date, to_date);

ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS on_behalf_of uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS routed_from uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS route_reason text;
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS nudged_at timestamptz;
ALTER TABLE day_requests ADD COLUMN IF NOT EXISTS on_behalf_of uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE day_requests ADD COLUMN IF NOT EXISTS routed_from uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE day_requests ADD COLUMN IF NOT EXISTS route_reason text;
ALTER TABLE day_requests ADD COLUMN IF NOT EXISTS nudged_at timestamptz;
ALTER TABLE expense_claims ADD COLUMN IF NOT EXISTS on_behalf_of uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE expense_claims ADD COLUMN IF NOT EXISTS nudged_at timestamptz;

-- Every decision, reroute and reminder, for the request's history.
CREATE TABLE IF NOT EXISTS request_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('leave', 'day', 'expense')),
  request_id    uuid NOT NULL,
  actor_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  action        text NOT NULL,
  on_behalf_of  uuid REFERENCES users(id) ON DELETE SET NULL,
  comment       text NOT NULL DEFAULT '',
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS request_events_req ON request_events (kind, request_id);
