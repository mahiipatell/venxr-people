-- "New in vN" line on a policy (design E10): HR writes what changed when uploading a version.
ALTER TABLE policy_versions ADD COLUMN IF NOT EXISTS change_note text NOT NULL DEFAULT '';

UPDATE policy_versions v SET change_note = 'Earned leave is now credited 2 days on the 1st of each month (24 a year). Adds mental health, maternity, paternity and unpaid leave; half days are for earned leave only.'
FROM policies p WHERE p.id = v.policy_id AND p.slug = 'leave-policy' AND v.version = 2 AND v.change_note = '';

UPDATE policy_versions v SET change_note = 'Every Wednesday is work from home. Women Wellness WFH (2 days a month) and one Extended WFH stretch replace the old monthly WFH days.'
FROM policies p WHERE p.id = v.policy_id AND p.slug = 'wfh-policy' AND v.version = 2 AND v.change_note = '';
