CREATE TABLE IF NOT EXISTS servers (
    id BIGSERIAL PRIMARY KEY,
    hostname VARCHAR(100) UNIQUE NOT NULL,
    ip_address INET NOT NULL,
    operating_system VARCHAR(100),
    management_tool VARCHAR(50),
    connection_method VARCHAR(50),
    server_role VARCHAR(100),
    status VARCHAR(30) NOT NULL DEFAULT 'UNKNOWN'
        CHECK (status IN ('HEALTHY', 'WARNING', 'CRITICAL', 'UNKNOWN')),
    last_seen TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS incidents (
    id BIGSERIAL PRIMARY KEY,
    incident_key VARCHAR(30) UNIQUE NOT NULL,
    server_id BIGINT REFERENCES servers(id) ON DELETE SET NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    severity VARCHAR(20) NOT NULL
        CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    status VARCHAR(30) NOT NULL DEFAULT 'OPEN'
        CHECK (status IN ('OPEN', 'INVESTIGATING', 'MITIGATED', 'RESOLVED', 'CLOSED')),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS deployments (
    id BIGSERIAL PRIMARY KEY,
    server_id BIGINT REFERENCES servers(id) ON DELETE SET NULL,
    application VARCHAR(100) NOT NULL,
    version VARCHAR(50),
    environment VARCHAR(50) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'ROLLED_BACK')),
    initiated_by VARCHAR(100),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMPTZ,
    details JSONB
);

CREATE INDEX IF NOT EXISTS idx_incidents_status
ON incidents(status);

CREATE INDEX IF NOT EXISTS idx_deployments_status
ON deployments(status);

INSERT INTO servers (
    hostname,
    ip_address,
    operating_system,
    management_tool,
    connection_method,
    server_role,
    status,
    last_seen
)
VALUES (
    'eop-linux-01',
    '192.168.64.2',
    'Ubuntu Linux',
    'Ansible',
    'SSH',
    'Managed Server',
    'HEALTHY',
    CURRENT_TIMESTAMP
)
ON CONFLICT (hostname) DO UPDATE SET
    ip_address = EXCLUDED.ip_address,
    operating_system = EXCLUDED.operating_system,
    management_tool = EXCLUDED.management_tool,
    connection_method = EXCLUDED.connection_method,
    server_role = EXCLUDED.server_role,
    updated_at = CURRENT_TIMESTAMP;
