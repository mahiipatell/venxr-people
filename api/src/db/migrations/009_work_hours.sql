-- Office hours, shown on Home ("Shift 10:00 AM to 7:00 PM") and Team. One row.
CREATE TABLE IF NOT EXISTS work_settings (
  id           integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  shift_start  time NOT NULL DEFAULT '10:00',
  shift_end    time NOT NULL DEFAULT '19:00',
  updated_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO work_settings (id, shift_start, shift_end) VALUES (1, '10:00', '19:00')
  ON CONFLICT (id) DO UPDATE SET shift_start = '10:00', shift_end = '19:00', updated_at = now();
