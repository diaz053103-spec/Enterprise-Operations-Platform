CREATE TABLE IF NOT EXISTS pipeline_runs (
    id BIGSERIAL PRIMARY KEY,
    provider VARCHAR(30) NOT NULL DEFAULT 'JENKINS',
    build_number VARCHAR(80) NOT NULL,
    build_url TEXT,
    branch VARCHAR(255),
    commit_hash VARCHAR(80),
    status VARCHAR(20) NOT NULL DEFAULT 'RUNNING'
        CHECK (status IN ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'ABORTED')),
    triggered_by VARCHAR(255),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMPTZ,
    UNIQUE (provider, build_number)
);

CREATE TABLE IF NOT EXISTS pipeline_stages (
    id BIGSERIAL PRIMARY KEY,
    pipeline_run_id BIGINT NOT NULL
        REFERENCES pipeline_runs(id) ON DELETE CASCADE,
    stage_name VARCHAR(150) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'SKIPPED')),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    details JSONB,
    UNIQUE (pipeline_run_id, stage_name)
);

CREATE INDEX IF NOT EXISTS idx_pipeline_runs_started
    ON pipeline_runs(started_at DESC);

CREATE INDEX IF NOT EXISTS idx_pipeline_stages_run
    ON pipeline_stages(pipeline_run_id);
