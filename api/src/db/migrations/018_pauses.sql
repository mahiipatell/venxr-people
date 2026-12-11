-- Leaving the office boundary pauses the work time; coming back resumes it.
ALTER TABLE attendance_sessions
  ADD COLUMN IF NOT EXISTS paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS paused_minutes int NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS attendance_pauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  minutes int NOT NULL DEFAULT 0,
  lat double precision, lng double precision
);
CREATE INDEX IF NOT EXISTS attendance_pauses_session ON attendance_pauses(session_id);
