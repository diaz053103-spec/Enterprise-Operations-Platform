CREATE TABLE IF NOT EXISTS security_scan_runs (
    workflow_run_id BIGINT PRIMARY KEY,
    branch VARCHAR(255),
    commit_hash VARCHAR(80),
    scanned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    total_findings INTEGER NOT NULL DEFAULT 0,
    severity_counts JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS security_findings (
    id BIGSERIAL PRIMARY KEY,
    workflow_run_id BIGINT NOT NULL
        REFERENCES security_scan_runs(workflow_run_id) ON DELETE CASCADE,
    target TEXT,
    vulnerability_id VARCHAR(100) NOT NULL,
    package_name TEXT NOT NULL,
    installed_version TEXT,
    fixed_version TEXT,
    severity VARCHAR(20),
    title TEXT,
    primary_url TEXT,
    published_date TIMESTAMPTZ,
    last_modified_date TIMESTAMPTZ,
    UNIQUE (workflow_run_id, target, vulnerability_id, package_name)
);

CREATE INDEX IF NOT EXISTS idx_security_findings_run
    ON security_findings(workflow_run_id);

CREATE INDEX IF NOT EXISTS idx_security_findings_severity
    ON security_findings(severity);
