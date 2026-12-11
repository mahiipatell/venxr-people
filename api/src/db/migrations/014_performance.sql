-- M9 goals / KRAs with weightage and progress; M8 appraisal cycles, self-review,
-- manager rating and skip-level review.
CREATE TABLE IF NOT EXISTS goals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  description text NOT NULL DEFAULT '',
  weight      integer NOT NULL CHECK (weight BETWEEN 1 AND 100),
  progress    integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'agreed')),
  agreed_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  agreed_at   timestamptz,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS goals_owner ON goals (owner_id);

CREATE TABLE IF NOT EXISTS goal_updates (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id   uuid NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  progress  integer NOT NULL CHECK (progress BETWEEN 0 AND 100),
  note      text NOT NULL DEFAULT '',
  by_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS appraisal_cycles (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  period_start   date NOT NULL,
  period_end     date NOT NULL,
  scale_max      integer NOT NULL DEFAULT 5,
  joined_before  date NOT NULL,
  self_due       date NOT NULL,
  manager_due    date NOT NULL,
  close_due      date NOT NULL,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  opened_at      timestamptz,
  closed_at      timestamptz,
  CHECK (period_end >= period_start)
);

CREATE TABLE IF NOT EXISTS appraisals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id     uuid NOT NULL REFERENCES appraisal_cycles(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  manager_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'self' CHECK (status IN ('self', 'manager', 'done')),
  win          text NOT NULL DEFAULT '',
  self_at      timestamptz,
  manager_at   timestamptz,
  overall      numeric(3,1),
  manager_note text NOT NULL DEFAULT '',
  skip_status  text CHECK (skip_status IN ('agreed', 'sent_back')),
  skip_note    text NOT NULL DEFAULT '',
  skip_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  skip_at      timestamptz,
  UNIQUE (cycle_id, employee_id)
);

CREATE TABLE IF NOT EXISTS ratings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appraisal_id  uuid NOT NULL REFERENCES appraisals(id) ON DELETE CASCADE,
  goal_id       uuid NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('self', 'manager')),
  score         integer NOT NULL CHECK (score BETWEEN 1 AND 5),
  weight        integer NOT NULL,
  title         text NOT NULL,
  by_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (appraisal_id, goal_id, kind)
);
