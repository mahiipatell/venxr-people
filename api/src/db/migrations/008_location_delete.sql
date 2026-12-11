-- Deleting a location: unused ones are removed outright; ones with attendance history are
-- hidden (deleted_at) and switched off, so past attendance still shows where it happened.
ALTER TABLE locations ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
