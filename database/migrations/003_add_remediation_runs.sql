CREATE TABLE IF NOT EXISTS remediation_runs (
    id BIGSERIAL PRIMARY KEY,
    incident_id BIGINT NOT NULL REFERENCES incidents(id),
    server_id BIGINT REFERENCES servers(id),
    action VARCHAR(100) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'RUNNING'
        CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED')),
    initiated_by VARCHAR(100) NOT NULL DEFAULT 'EOP_OPERATOR',
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMPTZ,
    execution_output TEXT,
    verification JSONB
);

CREATE INDEX IF NOT EXISTS idx_remediation_runs_incident
ON remediation_runs(incident_id);

CREATE INDEX IF NOT EXISTS idx_remediation_runs_status
ON remediation_runs(status);
