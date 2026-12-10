-- Venxr People: initial schema.
-- Timestamps are UTC (timestamptz). Work dates are IST calendar dates (date).
-- gen_random_uuid() is built into Postgres 13+, so no extension is needed.


-- People -------------------------------------------------------------------

CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL UNIQUE CHECK (email = lower(email)),
  name               text NOT NULL,
  designation        text NOT NULL DEFAULT '',
  department         text NOT NULL DEFAULT '',
  manager_id         uuid REFERENCES users(id) ON DELETE SET NULL CHECK (manager_id <> id),
  role               text NOT NULL DEFAULT 'employee' CHECK (role IN ('superadmin', 'hr', 'employee')),
  is_finance         boolean NOT NULL DEFAULT false,
  employment_type    text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time', 'intern', 'contract')),
  joining_date       date NOT NULL,
  probation_end_date date,
  gender             text CHECK (gender IN ('female', 'male', 'non_binary')),
  phone              text,
  personal_email     text,
  emergency_name     text,
  emergency_relation text,
  emergency_phone    text,
  photo_file_id      uuid,
  onboarding_status  text NOT NULL DEFAULT 'invited' CHECK (onboarding_status IN ('invited', 'in_progress', 'complete')),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'offboarded')),
  last_working_day   date,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_manager_idx ON users (manager_id);
CREATE INDEX users_name_idx ON users (lower(name));

-- Files (photos, sick-leave documents) are kept in the database and served only
-- through the API with permission checks and short-lived signed links.
CREATE TABLE files (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('photo', 'document')),
  mime_type   text NOT NULL,
  size_bytes  integer NOT NULL CHECK (size_bytes <= 5 * 1024 * 1024),
  data        bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD CONSTRAINT users_photo_fk FOREIGN KEY (photo_file_id) REFERENCES files(id) ON DELETE SET NULL;

-- Login ------------------------------------------------------------------

CREATE TABLE otp_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  code_hash   text NOT NULL,          -- the code itself is never stored
  expires_at  timestamptz NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_email_idx ON otp_codes (email, created_at DESC);

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

CREATE TABLE consents (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  version     integer NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);

-- Attendance -------------------------------------------------------------

CREATE TABLE locations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  type        text NOT NULL CHECK (type IN ('office', 'client')),
  address     text NOT NULL DEFAULT '',
  lat         double precision,
  lng         double precision,
  radius_m    integer NOT NULL DEFAULT 100 CHECK (radius_m BETWEEN 30 AND 2000),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT active OR (lat IS NOT NULL AND lng IS NOT NULL))
);

CREATE TABLE attendance_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date     date NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('office', 'client', 'wfh', 'on_duty')),
  location_id   uuid REFERENCES locations(id),
  in_at         timestamptz NOT NULL,
  in_lat        double precision NOT NULL,
  in_lng        double precision NOT NULL,
  in_accuracy   double precision NOT NULL,
  out_at        timestamptz,
  out_lat       double precision,
  out_lng       double precision,
  out_accuracy  double precision,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'incomplete', 'corrected')),
  minutes       integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (out_at IS NULL OR out_at >= in_at)
);
-- At most one open session per person: a double tap can never create two.
CREATE UNIQUE INDEX attendance_one_open_idx ON attendance_sessions (user_id) WHERE status = 'open';
CREATE INDEX attendance_user_date_idx ON attendance_sessions (user_id, work_date);
CREATE INDEX attendance_date_idx ON attendance_sessions (work_date);

CREATE TABLE checkout_corrections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id       uuid NOT NULL UNIQUE REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_out_at timestamptz NOT NULL,
  reason           text NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  final_out_at     timestamptz,
  decided_by       uuid REFERENCES users(id),
  decided_at       timestamptz,
  comment          text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX corrections_status_idx ON checkout_corrections (status, created_at);

-- Leave --------------------------------------------------------------------

CREATE TABLE leave_settings (
  id                integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  monthly_credit    numeric(4,1) NOT NULL DEFAULT 2,
  probation_credit  numeric(4,1) NOT NULL DEFAULT 1,
  carry_over_max    numeric(4,1) NOT NULL DEFAULT 3,
  year_start_month  integer NOT NULL DEFAULT 4,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Casual and Sick share one balance; each type keeps its own rules.
CREATE TABLE leave_types (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text NOT NULL UNIQUE,
  name                text NOT NULL,
  notice_days         integer NOT NULL DEFAULT 0,
  max_days            integer,
  half_day_allowed    boolean NOT NULL DEFAULT true,
  document_after_days integer,
  backdate_days       integer NOT NULL DEFAULT 0,
  sort_order          integer NOT NULL DEFAULT 0,
  active              boolean NOT NULL DEFAULT true
);

CREATE TABLE leave_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  leave_type_id uuid NOT NULL REFERENCES leave_types(id),
  leave_year    integer NOT NULL,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  half          text NOT NULL DEFAULT 'none' CHECK (half IN ('none', 'first', 'second')),
  days          numeric(5,1) NOT NULL CHECK (days > 0),
  reason        text NOT NULL,
  document_id   uuid REFERENCES files(id),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver_id   uuid REFERENCES users(id),   -- NULL = HR queue
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  comment       text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX leave_user_idx ON leave_requests (user_id, start_date);
CREATE INDEX leave_approver_idx ON leave_requests (approver_id, status);
CREATE INDEX leave_dates_idx ON leave_requests (start_date, end_date) WHERE status IN ('pending', 'approved');

-- HR corrections to a balance, always with a reason.
CREATE TABLE leave_adjustments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  leave_year  integer NOT NULL,
  delta       numeric(5,1) NOT NULL,
  reason      text NOT NULL,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leave_adjustments_user_idx ON leave_adjustments (user_id, leave_year);

-- One row per date for WFH, women's health WFH and On duty.
CREATE TABLE day_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    uuid NOT NULL,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('wfh', 'wh_wfh', 'on_duty')),
  date        date NOT NULL,
  reason      text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver_id uuid REFERENCES users(id),
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz,
  comment     text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- One live day request per person per date.
CREATE UNIQUE INDEX day_requests_one_per_date_idx ON day_requests (user_id, date) WHERE status IN ('pending', 'approved');
CREATE INDEX day_requests_approver_idx ON day_requests (approver_id, status);
CREATE INDEX day_requests_date_idx ON day_requests (date);

CREATE TABLE holidays (
  date  date PRIMARY KEY,
  name  text NOT NULL
);

-- Everything else ------------------------------------------------------------

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  link        text NOT NULL DEFAULT '',
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE policies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           text NOT NULL UNIQUE,
  title          text NOT NULL,
  category       text NOT NULL,
  effective_from date NOT NULL,
  version        integer NOT NULL DEFAULT 1,
  body           text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);
