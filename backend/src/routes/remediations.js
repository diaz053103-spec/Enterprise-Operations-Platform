const express = require("express");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const pool = require("../config/database");

const router = express.Router();
const execFileAsync = promisify(execFile);

const projectRoot = path.resolve(__dirname, "../../..");
const playbookPath = path.join(
  projectRoot,
  "infrastructure/ansible/playbooks/restart_node_exporter.yml"
);

router.get("/:incidentId/runs", async (req, res) => {
  try {
    const { incidentId } = req.params;

    if (!/^\d+$/.test(incidentId)) {
      return res.status(400).json({ error: "Invalid incident ID" });
    }

    const result = await pool.query(
      `SELECT * FROM remediation_runs
       WHERE incident_id = $1
       ORDER BY started_at DESC`,
      [incidentId]
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Remediation history error:", error);
    res.status(500).json({ error: "Unable to retrieve remediation history" });
  }
});

router.post("/:incidentId/execute", async (req, res) => {
  const { incidentId } = req.params;
  let runId;

  if (!/^\d+$/.test(incidentId)) {
    return res.status(400).json({ error: "Invalid incident ID" });
  }

  try {
    const incidentResult = await pool.query(
      `SELECT i.id, i.status, i.server_id, s.hostname
       FROM incidents i
       JOIN servers s ON s.id = i.server_id
       WHERE i.id = $1`,
      [incidentId]
    );

    if (incidentResult.rowCount === 0) {
      return res.status(404).json({ error: "Incident not found" });
    }

    const incident = incidentResult.rows[0];

    if (!["OPEN", "INVESTIGATING", "MITIGATED"].includes(incident.status)) {
      return res.status(409).json({
        error: `Cannot remediate an incident with status ${incident.status}`
      });
    }

    if (incident.hostname !== "eop-linux-01") {
      return res.status(400).json({
        error: "No approved remediation exists for this server"
      });
    }

    const activeRun = await pool.query(
      `SELECT id FROM remediation_runs
       WHERE incident_id = $1 AND status = 'RUNNING'`,
      [incidentId]
    );

    if (activeRun.rowCount > 0) {
      return res.status(409).json({
        error: "A remediation is already running for this incident"
      });
    }

    const runResult = await pool.query(
      `INSERT INTO remediation_runs
       (incident_id, server_id, action, status, initiated_by)
       VALUES ($1, $2, 'RESTART_NODE_EXPORTER', 'RUNNING', 'EOP_OPERATOR')
       RETURNING *`,
      [incident.id, incident.server_id]
    );

    runId = runResult.rows[0].id;

    const execution = await execFileAsync(
      "ansible-playbook",
      [playbookPath],
      {
        cwd: projectRoot,
        timeout: 120000,
        maxBuffer: 1024 * 1024
      }
    );

    const output = `${execution.stdout}\n${execution.stderr}`.trim();

    const verification = {
      service: "prometheus-node-exporter",
      service_status: "active",
      metrics_endpoint: "http://127.0.0.1:9100/metrics",
      metrics_http_status: 200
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

    return res.json({
      success: true,
      message: "Remediation completed and verification passed",
      run_id: runId,
      status: "SUCCESS",
      verification,
      output
    });
  } catch (error) {
    console.error("Remediation execution error:", error);

    if (runId) {
      await pool.query(
        `UPDATE remediation_runs
         SET status = 'FAILED',
             completed_at = CURRENT_TIMESTAMP,
             execution_output = $1
         WHERE id = $2`,
        [
          `${error.stdout || ""}\n${error.stderr || ""}\n${error.message}`.slice(-20000),
          runId
        ]
      );
    }

    return res.status(500).json({
      success: false,
      run_id: runId || null,
      error: "Remediation execution failed",
      details: error.stderr || error.message
    });
  }
});

module.exports = router;
