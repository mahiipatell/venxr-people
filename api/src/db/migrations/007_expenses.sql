-- Expense claims (brief M5): Submitted -> Approved (manager) -> Paid (Finance/HR),
-- or Rejected with a reason at either step. The receipt photo or PDF is stored privately.
CREATE TABLE IF NOT EXISTS expense_claims (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category      text NOT NULL,
  amount_paise  bigint NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 100000000),  -- up to Rs 10 lakh
  spent_on      date NOT NULL,
  description   text NOT NULL,
  receipt_id    uuid REFERENCES files(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'paid', 'rejected', 'cancelled')),
  approver_id   uuid REFERENCES users(id) ON DELETE SET NULL,  -- NULL = HR queue
  approved_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at   timestamptz,
  paid_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  paid_at       timestamptz,
  payment_ref   text NOT NULL DEFAULT '',
  rejected_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  rejected_at   timestamptz,
  reject_reason text NOT NULL DEFAULT '',
  request_key   text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expense_claims_user_idx ON expense_claims (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS expense_claims_status_idx ON expense_claims (status, spent_on);
CREATE INDEX IF NOT EXISTS expense_claims_approver_idx ON expense_claims (approver_id) WHERE status = 'submitted';
CREATE UNIQUE INDEX IF NOT EXISTS expense_claims_key_idx ON expense_claims (user_id, request_key) WHERE request_key IS NOT NULL;
