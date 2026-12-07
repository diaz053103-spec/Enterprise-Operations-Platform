const express = require("express");

const router = express.Router();

const OWNER = "diaz053103-spec";
const REPO = "Enterprise-Operations-Platform";
const WORKFLOW = "eop-ci.yml";

router.get("/", async (req, res) => {
  try {
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "EOP-Security-Dashboard"
    };

    const runsResponse = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=5`,
      { headers, signal: AbortSignal.timeout(12000) }
    );

    if (!runsResponse.ok) {
      return res.status(502).json({
        error: `GitHub Actions API returned HTTP ${runsResponse.status}`
      });
    }

    const runData = await runsResponse.json();
    const latest = runData.workflow_runs?.[0] || null;

    let jobs = [];

    if (latest) {
      const jobsResponse = await fetch(
        `https://api.github.com/repos/${OWNER}/${REPO}/actions/runs/${latest.id}/jobs?per_page=100`,
        { headers, signal: AbortSignal.timeout(12000) }
      );

      if (jobsResponse.ok) {
        const jobData = await jobsResponse.json();
        jobs = (jobData.jobs || []).map(job => ({
          name: job.name,
          status: job.status,
          conclusion: job.conclusion,
          startedAt: job.started_at,
          completedAt: job.completed_at,
          steps: (job.steps || []).map(step => ({
            name: step.name,
            status: step.status,
            conclusion: step.conclusion,
            number: step.number
          }))
        }));
      }
    }

    res.json({
      repository: `${OWNER}/${REPO}`,
      workflow: WORKFLOW,
      totalRuns: runData.total_count || 0,
      recentRuns: (runData.workflow_runs || []).map(run => ({
        id: run.id,
        name: run.name,
        branch: run.head_branch,
        commit: run.head_sha,
        status: run.status,
        conclusion: run.conclusion,
        url: run.html_url,
        createdAt: run.created_at,
        updatedAt: run.updated_at
      })),
      latest: latest ? {
        id: latest.id,
        name: latest.name,
        branch: latest.head_branch,
        commit: latest.head_sha,
        status: latest.status,
        conclusion: latest.conclusion,
        url: latest.html_url,
        createdAt: latest.created_at,
        updatedAt: latest.updated_at
      } : null,
      jobs
    });
  } catch (error) {
    console.error("GitHub security summary error:", error.message);
    res.status(502).json({ error: "Unable to retrieve GitHub Actions results" });
  }
});

module.exports = router;
