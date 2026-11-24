const express = require("express");
const { randomBytes } = require("crypto");
const pool = require("../config/database");

const router = express.Router();

const validSeverities = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const validStatuses = [
  "OPEN",
  "INVESTIGATING",
  "MITIGATED",
  "RESOLVED",
  "CLOSED"
];

// GET /api/incidents
router.get("/", async (req, res) => {
  try {
    const { status, severity } = req.query;

    const validStatuses = [
      "OPEN", "INVESTIGATING", "MITIGATED", "RESOLVED", "CLOSED"
    ];

    const validSeverities = [
      "LOW", "MEDIUM", "HIGH", "CRITICAL"
    ];

    if (status && !validStatuses.includes(status.toUpperCase())) {
      return res.status(400).json({ error: "Invalid incident status filter" });
    }

    if (severity && !validSeverities.includes(severity.toUpperCase())) {
      return res.status(400).json({ error: "Invalid incident severity filter" });
    }

    const values = [];
    const conditions = [];

    if (status) {
      values.push(status.toUpperCase());
      conditions.push(`i.status = $${values.length}`);
    }

    if (severity) {
      values.push(severity.toUpperCase());
      conditions.push(`i.severity = $${values.length}`);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const result = await pool.query(`
      SELECT
        i.id,
        i.incident_key AS "incidentKey",
        s.hostname,
        i.title,
        i.description,
        i.severity,
        i.status,
        i.opened_at AS "openedAt",
        i.resolved_at AS "resolvedAt"
      FROM incidents i
      LEFT JOIN servers s ON i.server_id = s.id
      ${whereClause}
      ORDER BY i.opened_at DESC
    `, values);

    res.json({
      count: result.rowCount,
      incidents: result.rows
    });
  } catch (error) {
    console.error("Incident retrieval error:", error.message);
    res.status(500).json({ error: "Unable to retrieve incidents" });
  }
});

// POST /api/incidents
router.post("/", async (req, res) => {
  try {
    const { serverId, title, description, severity } = req.body;

    if (!title || typeof title !== "string" || !title.trim()) {
      return res.status(400).json({ error: "A valid title is required" });
    }

    if (!validSeverities.includes(severity)) {
      return res.status(400).json({
        error: "Severity must be LOW, MEDIUM, HIGH, or CRITICAL"
      });
    }

    if (
      serverId !== undefined &&
      serverId !== null &&
      (!Number.isSafeInteger(Number(serverId)) || Number(serverId) < 1)
    ) {
      return res.status(400).json({ error: "Invalid serverId" });
    }

    const incidentKey =
      `INC-${randomBytes(4).toString("hex").toUpperCase()}`;

    const result = await pool.query(`
      INSERT INTO incidents (
        incident_key,
        server_id,
        title,
        description,
        severity
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [
      incidentKey,
      serverId ?? null,
      title.trim(),
      description || null,
      severity
    ]);

    res.status(201).json({
      message: "Incident created successfully",
      incident: result.rows[0]
    });
  } catch (error) {
    console.error(error.message);
    res.status(500).json({ error: "Unable to create incident" });
  }
});

// PATCH /api/incidents/:id/status
router.patch("/:id/status", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { status } = req.body;

    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ error: "Invalid incident ID" });
    }

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        error: "Invalid incident status"
      });
    }

    const result = await pool.query(`
      UPDATE incidents
      SET
        status = $1::text,
        resolved_at = CASE
          WHEN $1::text IN ('RESOLVED', 'CLOSED')
            THEN COALESCE(resolved_at, CURRENT_TIMESTAMP)
          ELSE NULL
        END
      WHERE id = $2
      RETURNING *
    `, [status, id]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Incident not found" });
    }

    res.json({
      message: "Incident status updated",
      incident: result.rows[0]
    });
  } catch (error) {
    console.error(error.message);
    res.status(500).json({ error: "Unable to update incident" });
  }
});

module.exports = router;
