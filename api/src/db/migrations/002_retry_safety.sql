-- Retry safety for check-in and check-out (PRD §9: "a repeat returns the first result").
-- The app sends an Idempotency-Key header per tap; a retry with the same key gets the
-- session that the first attempt created instead of "already checked in".
ALTER TABLE attendance_sessions ADD COLUMN in_request_key text;
ALTER TABLE attendance_sessions ADD COLUMN out_request_key text;
CREATE UNIQUE INDEX attendance_in_key_idx ON attendance_sessions (user_id, in_request_key) WHERE in_request_key IS NOT NULL;
CREATE UNIQUE INDEX attendance_out_key_idx ON attendance_sessions (user_id, out_request_key) WHERE out_request_key IS NOT NULL;

-- Faster lookups for screens that run on every app open.
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS leave_user_status_idx ON leave_requests (user_id, status);
CREATE INDEX IF NOT EXISTS day_requests_user_month_idx ON day_requests (user_id, kind, date) WHERE status IN ('pending', 'approved');
