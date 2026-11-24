ALTER TABLE incidents
ADD COLUMN IF NOT EXISTS source VARCHAR(30)
    NOT NULL DEFAULT 'MANUAL';

ALTER TABLE incidents
ADD COLUMN IF NOT EXISTS alert_fingerprint VARCHAR(128);

ALTER TABLE incidents
ADD COLUMN IF NOT EXISTS alert_name VARCHAR(150);

ALTER TABLE incidents
ADD COLUMN IF NOT EXISTS alert_status VARCHAR(20);

ALTER TABLE incidents
ADD COLUMN IF NOT EXISTS alert_resolved_at TIMESTAMPTZ;

ALTER TABLE incidents
ADD CONSTRAINT incidents_source_check
CHECK (source IN ('MANUAL', 'PROMETHEUS'));

ALTER TABLE incidents
ADD CONSTRAINT incidents_alert_status_check
CHECK (
    alert_status IS NULL
    OR alert_status IN ('FIRING', 'RESOLVED')
);

CREATE UNIQUE INDEX IF NOT EXISTS
idx_incidents_active_alert_fingerprint
ON incidents(alert_fingerprint)
WHERE alert_fingerprint IS NOT NULL
AND status NOT IN ('RESOLVED', 'CLOSED');

CREATE INDEX IF NOT EXISTS
idx_incidents_alert_fingerprint
ON incidents(alert_fingerprint);
