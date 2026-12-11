-- Leave types from the Venxr Employee Leave Policy (last updated 26 Nov 2026).
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS notice_from_days integer NOT NULL DEFAULT 1;
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS min_service_days integer;
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS unpaid boolean NOT NULL DEFAULT false;

INSERT INTO leave_types (code, name, notice_days, notice_from_days, max_days, half_day_allowed, document_after_days,
                         backdate_days, sort_order, quota_days, frequency, employment_types, genders, after_probation,
                         min_service_days, unpaid, active)
VALUES
  -- 24 a year, 2 credited each month (1 on probation or as an intern); 3+ days need 1 week's notice;
  -- half days (10:00-2:30 or 2:30-7:00) only for earned leave; up to 3 carry forward.
  ('casual', 'Earned leave', 7, 3, NULL, true, NULL, 0, 1, NULL, NULL,
   ARRAY['full_time','part_time','intern','contract'], NULL, false, NULL, false, true),
  -- From the same earned balance; can be regularised within 2 working days; certificate for 3+ days.
  ('sick', 'Sick leave', 0, 1, NULL, false, 2, 4, 2, NULL, NULL,
   ARRAY['full_time','part_time','intern','contract'], NULL, false, NULL, false, true),
  -- 2 a year, any time, after probation, not for interns; lapses on 31 March.
  ('mental_health', 'Mental health leave', 0, 1, 2, false, NULL, 0, 3, 2, 'yearly',
   ARRAY['full_time','part_time','contract'], NULL, true, NULL, false, true),
  -- 26 weeks (130 working days) on full pay; 80 days of service; 8 weeks' notice; medical certificate.
  ('maternity', 'Maternity leave', 56, 1, 130, false, 0, 0, 4, 130, 'yearly',
   ARRAY['full_time','part_time','contract'], ARRAY['female'], false, 80, false, true),
  -- 2 weeks (10 working days), within 3 months of the birth, first 2 children.
  ('paternity', 'Paternity leave', 0, 1, 10, false, NULL, 0, 5, 10, 'yearly',
   ARRAY['full_time','part_time','contract'], ARRAY['male'], false, NULL, false, true),
  -- Only during probation or once earned leave is used up; salary is deducted.
  ('unpaid', 'Unpaid leave', 0, 1, NULL, false, NULL, 0, 6, NULL, NULL,
   ARRAY['full_time','part_time','intern','contract'], NULL, false, NULL, true, true)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name, notice_days = EXCLUDED.notice_days, notice_from_days = EXCLUDED.notice_from_days,
  max_days = EXCLUDED.max_days, half_day_allowed = EXCLUDED.half_day_allowed,
  document_after_days = EXCLUDED.document_after_days, backdate_days = EXCLUDED.backdate_days,
  sort_order = EXCLUDED.sort_order, quota_days = EXCLUDED.quota_days, frequency = EXCLUDED.frequency,
  employment_types = EXCLUDED.employment_types, genders = EXCLUDED.genders,
  after_probation = EXCLUDED.after_probation, min_service_days = EXCLUDED.min_service_days,
  unpaid = EXCLUDED.unpaid, active = true, deleted_at = NULL;

-- Policy: 24 a year credited 2 a month, 1 a month on probation, carry forward at most 3.
UPDATE leave_settings SET monthly_credit = 2, probation_credit = 1, carry_over_max = 3;
