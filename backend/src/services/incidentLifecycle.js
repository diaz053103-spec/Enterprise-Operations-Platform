const pool = require("../config/database");

const CHECK_INTERVAL_MS = 15000;
let running = false;

async function ensureSchema() {
  await pool.query(`
    ALTER TABLE incidents
      ADD COLUMN IF NOT EXISTS mitigated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS resolution_due_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS closure_due_at TIMESTAMPTZ
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_incidents_lifecycle_due
    ON incidents(status, resolution_due_at, closure_due_at)
  `);
}

async function isServerHealthy() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(
      "http://127.0.0.1:9100/metrics",
      { signal: controller.signal }
    );

    return response.status === 200;
  } catch (error) {
    console.error("[Incident Lifecycle] Health check error:", error.message);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function processLifecycle() {
  if (running) return;
  running = true;

  try {
    const result = await pool.query(`
      SELECT
        i.id,
        i.incident_key,
        i.status,
        s.ip_address::text AS ip_address
      FROM incidents i
      JOIN servers s ON s.id = i.server_id
      WHERE
        (i.status = 'MITIGATED'
          AND i.resolution_due_at <= CURRENT_TIMESTAMP)
        OR
        (i.status = 'RESOLVED'
          AND i.closure_due_at <= CURRENT_TIMESTAMP)
      ORDER BY i.id
    `);

    for (const incident of result.rows) {
      const healthy = await isServerHealthy();

      if (!healthy) {
        await pool.query(`
          UPDATE incidents
          SET status = 'OPEN',
              resolved_at = NULL,
              mitigated_at = NULL,
              resolution_due_at = NULL,
              closure_due_at = NULL
          WHERE id = $1
            AND status IN ('MITIGATED', 'RESOLVED')
        `, [incident.id]);

        console.error(
          `[Incident Lifecycle] ${incident.incident_key}: health check failed; incident reopened.`
        );
        continue;
      }

      if (incident.status === 'MITIGATED') {
        const updated = await pool.query(`
          UPDATE incidents
          SET status = 'RESOLVED',
              resolved_at = CURRENT_TIMESTAMP,
              closure_due_at = CURRENT_TIMESTAMP + INTERVAL '1 minute'
          WHERE id = $1
            AND status = 'MITIGATED'
          RETURNING incident_key
        `, [incident.id]);

        if (updated.rowCount) {
          console.log(
            `[Incident Lifecycle] ${updated.rows[0].incident_key}: recovery verified; RESOLVED.`
          );
        }
      } else if (incident.status === 'RESOLVED') {
        const updated = await pool.query(`
          UPDATE incidents
          SET status = 'CLOSED',
              closure_due_at = NULL
          WHERE id = $1
            AND status = 'RESOLVED'
          RETURNING incident_key
        `, [incident.id]);

        if (updated.rowCount) {
          console.log(
            `[Incident Lifecycle] ${updated.rows[0].incident_key}: observation passed; CLOSED.`
          );
        }
      }
    }
  } catch (error) {
    console.error(
      "[Incident Lifecycle] Worker error:",
      error.message
    );
  } finally {
    running = false;
  }
}

async function startIncidentLifecycleWorker() {
  try {
    await ensureSchema();
    console.log("[Incident Lifecycle] Database schema ready.");

    await processLifecycle();

    const interval = setInterval(
      processLifecycle,
      CHECK_INTERVAL_MS
    );

    interval.unref();

    console.log(
      "[Incident Lifecycle] Worker active; checking every 15 seconds."
    );
  } catch (error) {
    console.error(
      "[Incident Lifecycle] Unable to start:",
      error.message
    );
  }
}

module.exports = { startIncidentLifecycleWorker };
