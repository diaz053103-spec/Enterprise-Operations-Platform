const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const pool = require("../config/database");

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(__dirname, "../../..");

const inventoryPath = path.join(
  projectRoot,
  "infrastructure/ansible/inventory/hosts.ini"
);

const playbookPath = path.join(
  projectRoot,
  "infrastructure/ansible/playbooks/restart_node_exporter.yml"
);

class RemediationError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function executeNodeExporterRemediation({
  incidentId,
  initiatedBy = "EOP_OPERATOR",
  automatic = false
}) {
  let runId;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      "SELECT pg_advisory_xact_lock($1::bigint)",
      [incidentId]
    );

    const incidentResult = await client.query(
      `SELECT i.id, i.status, i.server_id, s.hostname
       FROM incidents i
       JOIN servers s ON s.id = i.server_id
       WHERE i.id = $1
       FOR UPDATE OF i`,
      [incidentId]
    );

    if (incidentResult.rowCount === 0) {
      throw new RemediationError("Incident not found", 404);
    }

    const incident = incidentResult.rows[0];

    if (!["OPEN", "INVESTIGATING", "MITIGATED"].includes(incident.status)) {
      throw new RemediationError(
        `Cannot remediate an incident with status ${incident.status}`,
        409
      );
    }

    if (incident.hostname !== "eop-linux-01") {
      throw new RemediationError(
        "No approved remediation exists for this server",
        400
      );
    }

    const running = await client.query(
      `SELECT id FROM remediation_runs
       WHERE incident_id = $1
         AND action = 'RESTART_NODE_EXPORTER'
         AND status = 'RUNNING'`,
      [incidentId]
    );

    if (running.rowCount > 0) {
      throw new RemediationError(
        "A remediation is already running for this incident",
        409
      );
    }

    if (automatic) {
      const previous = await client.query(
        `SELECT id, status FROM remediation_runs
         WHERE incident_id = $1
           AND action = 'RESTART_NODE_EXPORTER'
         ORDER BY started_at DESC
         LIMIT 1`,
        [incidentId]
      );

      if (previous.rowCount > 0) {
        await client.query("COMMIT");
        return {
          skipped: true,
          reason: "Automatic remediation was already attempted for this incident",
          previous_run_id: previous.rows[0].id,
          previous_status: previous.rows[0].status
        };
      }
    }

    const inserted = await client.query(
      `INSERT INTO remediation_runs
       (incident_id, server_id, action, status, initiated_by)
       VALUES ($1, $2, 'RESTART_NODE_EXPORTER', 'RUNNING', $3)
       RETURNING id`,
      [incident.id, incident.server_id, initiatedBy]
    );

    runId = inserted.rows[0].id;
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  try {
    const execution = await execFileAsync(
      "ansible-playbook",
      ["-i", inventoryPath, playbookPath],
      {
        cwd: projectRoot,
        timeout: 120000,
        maxBuffer: 1024 * 1024
      }
    );

    const output = `${execution.stdout || ""}\n${execution.stderr || ""}`.trim();

    const recap = output.match(
      /eop-linux-01\s*:\s*ok=(\d+)\s+changed=(\d+)\s+unreachable=(\d+)\s+failed=(\d+)\s+skipped=(\d+)/
    );

    if (!recap) {
      throw new Error(
        "Ansible did not report an execution recap for eop-linux-01. Remediation cannot be verified."
      );
    }

    const [, ok, changed, unreachable, failed, skipped] = recap.map(Number);

    if (
      ok < 1 ||
      changed < 1 ||
      unreachable !== 0 ||
      failed !== 0 ||
      skipped !== 0
    ) {
      throw new Error(
        `Ansible execution was not fully successful: ok=${ok}, changed=${changed}, unreachable=${unreachable}, failed=${failed}, skipped=${skipped}`
      );
    }

    const verification = {
      verified_by: "ansible-playbook",
      result: "PASSED",
      target: "eop-linux-01",
      recap: {
        ok,
        changed,
        unreachable,
        failed,
        skipped
      },
      checks: [
        "Node Exporter restart task executed",
        "Node Exporter systemd service verified active",
        "Node Exporter metrics endpoint returned HTTP 200"
      ]
    };

    await pool.query(
      `UPDATE remediation_runs
       SET status = 'SUCCESS',
           completed_at = CURRENT_TIMESTAMP,
           execution_output = $1,
           verification = $2::jsonb
       WHERE id = $3`,
      [output.slice(-20000), JSON.stringify(verification), runId]
    );

    await pool.query(
      `UPDATE incidents
       SET status = 'MITIGATED',
       mitigated_at = CURRENT_TIMESTAMP,
       resolution_due_at = CURRENT_TIMESTAMP + INTERVAL '1 minute',
       closure_due_at = NULL,
       resolved_at = NULL
       WHERE id = $1
         AND status IN ('OPEN', 'INVESTIGATING')`,
      [incidentId]
    );

    return {
      success: true,
      run_id: runId,
      status: "SUCCESS",
      verification,
      output
    };
  } catch (error) {
    const output = [
      error.stdout || "",
      error.stderr || "",
      error.message || "Unknown remediation error"
    ].join("\n").trim().slice(-20000);

    await pool.query(
      `UPDATE remediation_runs
       SET status = 'FAILED',
           completed_at = CURRENT_TIMESTAMP,
           execution_output = $1
       WHERE id = $2`,
      [output, runId]
    );

    throw new RemediationError(
      `Remediation run ${runId} failed: ${error.message || "Ansible execution failed"}`,
      500
    );
  }
}

module.exports = { executeNodeExporterRemediation };
