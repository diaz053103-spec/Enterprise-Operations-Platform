const express = require("express");
const { randomBytes, timingSafeEqual } = require("crypto");
const pool = require("../config/database");

const router = express.Router();

function authenticateWebhook(req, res, next) {
  const expected = process.env.ALERTMANAGER_WEBHOOK_TOKEN;

  if (!expected) {
    return res.status(503).json({ error: "Webhook authentication is not configured" });
  }

  const supplied = req.get("authorization") || "";
  const expectedBuffer = Buffer.from(`Bearer ${expected}`);
  const suppliedBuffer = Buffer.from(supplied);

  if (
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return res.status(401).json({ error: "Unauthorized webhook request" });
  }

  next();
}


const severityMap = {
  warning: "MEDIUM",
  critical: "CRITICAL"
};

router.post("/webhook", authenticateWebhook, async (req, res) => {
  const { status, alerts } = req.body;

  if (!Array.isArray(alerts) || alerts.length === 0) {
    return res.status(400).json({
      error: "A non-empty alerts array is required"
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const results = [];

    for (const alert of alerts) {
      const labels = alert.labels || {};
      const annotations = alert.annotations || {};

      const alertName = labels.alertname;
      const alertStatus = String(alert.status || status || "").toLowerCase();
      const hostname = labels.hostname || "eop-linux-01";
      const fingerprint = alert.fingerprint;

      if (!alertName || !fingerprint) {
        throw new Error(
          "Alert is missing alertname or fingerprint"
        );
      }

      const serverResult = await client.query(
        "SELECT id FROM servers WHERE hostname = $1",
        [hostname]
      );

      if (serverResult.rowCount === 0) {
        throw new Error(`Unknown server: ${hostname}`);
      }

      const serverId = serverResult.rows[0].id;
      const description =
        annotations.description ||
        annotations.summary ||
        `Prometheus alert ${alertName}`;

      const severity =
        severityMap[String(labels.severity || "warning").toLowerCase()] ||
        "MEDIUM";

      const existing = await client.query(
        `SELECT id, incident_key, status
         FROM incidents
         WHERE alert_fingerprint = $1
           AND status NOT IN ('RESOLVED', 'CLOSED')
         FOR UPDATE`,
        [fingerprint]
      );

      if (alertStatus === "resolved") {
        const recovered = await client.query(
          `UPDATE incidents
           SET alert_status = 'RESOLVED',
               alert_resolved_at = CURRENT_TIMESTAMP
           WHERE alert_fingerprint = $1
             AND status NOT IN ('RESOLVED', 'CLOSED')
           RETURNING id, incident_key, status`,
          [fingerprint]
        );

        results.push({
          fingerprint,
          action: recovered.rowCount ? "RECOVERY_RECORDED" : "NO_ACTIVE_INCIDENT",
          incident: recovered.rows[0] || null
        });

        continue;
      }

      if (alertStatus !== "firing") {
        throw new Error(`Unsupported alert status: ${status}`);
      }

      if (existing.rowCount > 0) {
        const updated = await client.query(
          `UPDATE incidents
           SET alert_status = 'FIRING',
               alert_name = $1,
               description = $2
           WHERE id = $3
           RETURNING id, incident_key, status`,
          [alertName, description, existing.rows[0].id]
        );

        results.push({
          fingerprint,
          action: "UPDATED",
          incident: updated.rows[0]
        });

        continue;
      }

      const incidentKey =
        `INC-${randomBytes(4).toString("hex").toUpperCase()}`;

      const created = await client.query(
        `INSERT INTO incidents (
           incident_key,
           server_id,
           title,
           description,
           severity,
           source,
           alert_fingerprint,
           alert_name,
           alert_status
         )
         VALUES ($1, $2, $3, $4, $5, 'PROMETHEUS', $6, $7, 'FIRING')
         RETURNING id, incident_key, status`,
        [
          incidentKey,
          serverId,
          `${alertName} on ${hostname}`,
          description,
          severity,
          fingerprint,
          alertName
        ]
      );

      results.push({
        fingerprint,
        action: "CREATED",
        incident: created.rows[0]
      });
    }

    await client.query("COMMIT");

    res.status(200).json({
      status: "success",
      processed: results.length,
      results
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Alert webhook error:", error.message);

    res.status(500).json({
      error: "Unable to process Prometheus alert"
    });
  } finally {
    client.release();
  }
});

module.exports = router;
