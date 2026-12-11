-- Venxr WFH Policy (effective 1 Dec 2026): Fixed Wednesday WFH, Wednesday swaps,
-- Women Wellness WFH and Extended WFH. 'wfh' requests are Extended WFH stretches.
ALTER TABLE day_requests DROP CONSTRAINT IF EXISTS day_requests_kind_check;
ALTER TABLE day_requests ADD CONSTRAINT day_requests_kind_check CHECK (kind IN ('wfh', 'wh_wfh', 'on_duty', 'wed_swap'));
