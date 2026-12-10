-- Policy document centre (brief M6): HR uploads PDFs with a title, category and effective
-- date; a new upload becomes the current version and every earlier version is kept.
-- Also opens the files table to policy PDFs (up to 10 MB) and expense receipts.

ALTER TABLE files DROP CONSTRAINT IF EXISTS files_kind_check;
ALTER TABLE files ADD CONSTRAINT files_kind_check CHECK (kind IN ('photo', 'document', 'policy', 'receipt'));
ALTER TABLE files DROP CONSTRAINT IF EXISTS files_size_bytes_check;
ALTER TABLE files ADD CONSTRAINT files_size_bytes_check CHECK (size_bytes <= 10 * 1024 * 1024);

ALTER TABLE policies ADD COLUMN IF NOT EXISTS file_id uuid REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS search_text text NOT NULL DEFAULT '';
ALTER TABLE policies ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS policy_versions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id      uuid NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  title          text NOT NULL,
  category       text NOT NULL,
  effective_from date NOT NULL,
  body           text NOT NULL DEFAULT '',
  file_id        uuid REFERENCES files(id) ON DELETE SET NULL,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (policy_id, version)
);

-- Version 1 of every existing policy, so history starts complete.
INSERT INTO policy_versions (policy_id, version, title, category, effective_from, body, created_at)
SELECT id, version, title, category, effective_from, body, updated_at FROM policies
ON CONFLICT DO NOTHING;

-- "I have read this" (stretch): one row per person per version they confirmed.
CREATE TABLE IF NOT EXISTS policy_acks (
  policy_id  uuid NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  version    integer NOT NULL,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  acked_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (policy_id, version, user_id)
);
