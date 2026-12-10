-- Badges (brief M4): HR defines badges; managers and HR award them with a citation;
-- employees nominate and the nominee's manager (or HR) approves. Shown on profiles and in a feed.
CREATE TABLE IF NOT EXISTS badges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  icon        text NOT NULL DEFAULT 'star',
  description text NOT NULL DEFAULT '',
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS badges_name_idx ON badges (lower(name));

CREATE TABLE IF NOT EXISTS badge_awards (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  badge_id      uuid NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  citation      text NOT NULL,
  status        text NOT NULL CHECK (status IN ('awarded', 'nominated', 'rejected')),
  given_by      uuid REFERENCES users(id) ON DELETE SET NULL,   -- who awarded or nominated
  approver_id   uuid REFERENCES users(id) ON DELETE SET NULL,   -- nominations: who decides (NULL = HR queue)
  decided_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  decision_note text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  awarded_at    timestamptz
);
CREATE INDEX IF NOT EXISTS badge_awards_feed_idx ON badge_awards (awarded_at DESC) WHERE status = 'awarded';
CREATE INDEX IF NOT EXISTS badge_awards_user_idx ON badge_awards (user_id) WHERE status = 'awarded';
CREATE INDEX IF NOT EXISTS badge_awards_pending_idx ON badge_awards (approver_id) WHERE status = 'nominated';

INSERT INTO badges (name, icon, description) VALUES
  ('Team player', 'users', 'Always there for the team'),
  ('Client hero', 'star', 'Went the extra mile for a client'),
  ('Above and beyond', 'rocket', 'Did far more than the job asked'),
  ('Quick learner', 'bulb', 'Picked up something new, fast'),
  ('Problem solver', 'target', 'Cracked a tough problem')
ON CONFLICT DO NOTHING;
