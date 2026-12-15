ALTER TABLE incidents
    ADD COLUMN IF NOT EXISTS mitigated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS resolution_due_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS closure_due_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_incidents_lifecycle_due
ON incidents(status, resolution_due_at, closure_due_at);
