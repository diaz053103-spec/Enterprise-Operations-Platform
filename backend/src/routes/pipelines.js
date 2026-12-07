const express = require("express");
const crypto = require("crypto");
const pool = require("../config/database");

const router = express.Router();

function authorized(req) {
  const expected = process.env.JENKINS_REPORT_TOKEN || "";
  const supplied = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");

  if (!expected || !supplied) return false;

  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);

  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Jenkins sends events here. This endpoint requires a shared secret.
router.post("/events", async (req, res) => {
  if (!authorized(req)) {
    return res.status(401).json({ error: "Unauthorized pipeline reporter" });
  }

  const {
    event,
    buildNumber,
    buildUrl,
    branch,
    commitHash,
    triggeredBy,
    stage,
    status,
    details
  } = req.body || {};

  if (!buildNumber || typeof buildNumber !== "string") {
    return res.status(400).json({ error: "buildNumber is required" });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const run = await client.query(
      `INSERT INTO pipeline_runs
        (provider, build_number, build_url, branch, commit_hash, status, triggered_by)
       VALUES ('JENKINS', $1, $2, $3, $4, 'RUNNING', $5)
       ON CONFLICT (provider, build_number)
       DO UPDATE SET
         build_url = COALESCE(EXCLUDED.build_url, pipeline_runs.build_url),
         branch = COALESCE(EXCLUDED.branch, pipeline_runs.branch),
         commit_hash = COALESCE(EXCLUDED.commit_hash, pipeline_runs.commit_hash),
         triggered_by = COALESCE(EXCLUDED.triggered_by, pipeline_runs.triggered_by)
       RETURNING id`,
      [
        buildNumber,
        buildUrl || null,
        branch || null,
        commitHash || null,
        triggeredBy || null
      ]
    );

    const runId = run.rows[0].id;

    if (event === "stage_started" || event === "stage_completed") {
      if (!stage || typeof stage !== "string") {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "stage is required" });
      }

      if (event === "stage_started") {
        await client.query(
          `INSERT INTO pipeline_stages
            (pipeline_run_id, stage_name, status, started_at)
           VALUES ($1, $2, 'RUNNING', CURRENT_TIMESTAMP)
           ON CONFLICT (pipeline_run_id, stage_name)
           DO UPDATE SET
             status = 'RUNNING',
             started_at = CURRENT_TIMESTAMP,
             completed_at = NULL,
             details = NULL`,
          [runId, stage]
        );
      } else {
        const allowed = ["SUCCESS", "FAILED", "SKIPPED"];
        const finalStatus = String(status || "").toUpperCase();

        if (!allowed.includes(finalStatus)) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "Invalid stage status" });
        }

        await client.query(
          `INSERT INTO pipeline_stages
            (pipeline_run_id, stage_name, status, started_at, completed_at, details)
           VALUES ($1, $2, $3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $4::jsonb)
           ON CONFLICT (pipeline_run_id, stage_name)
           DO UPDATE SET
             status = EXCLUDED.status,
             completed_at = CURRENT_TIMESTAMP,
             details = EXCLUDED.details`,
          [runId, stage, finalStatus, JSON.stringify(details || {})]
        );
      }
    } else if (event === "run_completed") {
      const allowed = ["SUCCESS", "FAILED", "ABORTED"];
      const finalStatus = String(status || "").toUpperCase();

      if (!allowed.includes(finalStatus)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Invalid pipeline status" });
      }

      await client.query(
        `UPDATE pipeline_runs
         SET status = $1, completed_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [finalStatus, runId]
      );
    } else if (event !== "run_started") {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Unknown pipeline event" });
    }

    await client.query("COMMIT");
    res.json({ success: true, runId, event });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Pipeline event error:", error.message);
    res.status(500).json({ error: "Unable to record pipeline event" });
  } finally {
    client.release();
  }
});

// Dashboard history.
router.get("/runs", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        r.id,
        r.provider,
        r.build_number AS "buildNumber",
        r.build_url AS "buildUrl",
        r.branch,
        r.commit_hash AS "commitHash",
        r.status,
        r.triggered_by AS "triggeredBy",
        r.started_at AS "startedAt",
        r.completed_at AS "completedAt",
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'name', s.stage_name,
                'status', s.status,
                'startedAt', s.started_at,
                'completedAt', s.completed_at,
                'details', s.details
              ) ORDER BY s.id
            )
            FROM pipeline_stages s
            WHERE s.pipeline_run_id = r.id
          ),
          '[]'::json
        ) AS stages
      FROM pipeline_runs r
      ORDER BY r.started_at DESC
      LIMIT 25
    `);

    res.json({ count: result.rowCount, runs: result.rows });
  } catch (error) {
    console.error("Pipeline history error:", error.message);
    res.status(500).json({ error: "Unable to retrieve pipeline history" });
  }
});

module.exports = router;
