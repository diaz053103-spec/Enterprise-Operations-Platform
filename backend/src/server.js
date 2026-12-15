const express = require("express");
const cors = require("cors");
require("dotenv").config();

const pool = require("./config/database");
const incidentRoutes = require("./routes/incidents");
const metricsRoutes = require("./routes/metrics");
const alertsRoutes = require("./routes/alerts");
const remediationRoutes = require("./routes/remediations");
const pipelineRoutes = require("./routes/pipelines");
const securityRoutes = require("./routes/security");
const { startIncidentLifecycleWorker } = require("./services/incidentLifecycle");

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.status(200).json({
      status: "healthy",
      service: "EOP Operations API",
      database: "connected",
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error(error.message);
    res.status(503).json({
      status: "degraded",
      database: "disconnected"
    });
  }
});

app.get("/api/servers", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        id,
        hostname,
        host(ip_address) AS address,
        operating_system AS "operatingSystem",
        management_tool AS management,
        connection_method AS connection,
        server_role AS role,
        status,
        last_seen AS "lastSeen"
      FROM servers
      ORDER BY id
    `);

    res.json({
      count: result.rowCount,
      servers: result.rows
    });
  } catch (error) {
    console.error(error.message);
    res.status(500).json({ error: "Unable to retrieve server inventory" });
  }
});

app.use("/api/incidents", incidentRoutes);
app.use("/api/metrics", metricsRoutes);
app.use("/api/alerts", alertsRoutes);
app.use("/api/remediations", remediationRoutes);
app.use("/api/pipelines", pipelineRoutes);
app.use("/api/security", securityRoutes);

app.get("/api/deployments", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        d.id,
        s.hostname,
        d.application,
        d.version,
        d.environment,
        d.status,
        d.initiated_by AS "initiatedBy",
        d.started_at AS "startedAt",
        d.completed_at AS "completedAt"
      FROM deployments d
      LEFT JOIN servers s ON d.server_id = s.id
      ORDER BY d.started_at DESC
    `);

    res.json({
      count: result.rowCount,
      deployments: result.rows
    });
  } catch (error) {
    console.error(error.message);
    res.status(500).json({ error: "Unable to retrieve deployments" });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  startIncidentLifecycleWorker();
  console.log(`EOP API listening on port ${PORT}`);
});
