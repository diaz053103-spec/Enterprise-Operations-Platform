const express = require("express");
const pool = require("../config/database");
const {
  executeNodeExporterRemediation
} = require("../services/remediation");

const router = express.Router();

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

    return res.json(result.rows);
  } catch (error) {
    console.error("Remediation history error:", error);
    return res.status(500).json({
      error: "Unable to retrieve remediation history"
    });
  }
});

router.post("/:incidentId/execute", async (req, res) => {
  const { incidentId } = req.params;

  if (!/^\d+$/.test(incidentId)) {
    return res.status(400).json({ error: "Invalid incident ID" });
  }

  try {
    const result = await executeNodeExporterRemediation({
      incidentId,
      initiatedBy: "EOP_OPERATOR",
      automatic: false
    });

    return res.json({
      success: true,
      message: "Remediation completed and verification passed",
      ...result
    });
  } catch (error) {
    console.error("Manual remediation error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Remediation execution failed"
    });
  }
});

module.exports = router;
