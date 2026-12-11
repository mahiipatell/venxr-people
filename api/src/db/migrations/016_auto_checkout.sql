-- Live tracking while the app is open: sessions closed because the person left the office area.
ALTER TABLE attendance_sessions ADD COLUMN IF NOT EXISTS auto_out boolean NOT NULL DEFAULT false;
