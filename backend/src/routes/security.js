const express = require("express");
const AdmZip = require("adm-zip");
const pool = require("../config/database");

const router = express.Router();

const OWNER = "diaz053103-spec";
const REPO = "Enterprise-Operations-Platform";
const WORKFLOW = "eop-ci.yml";
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const reportCache = new Map();

function githubHeaders() {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "EOP-Security-Dashboard"
  };

  if (process.env.GITHUB_ACTIONS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_ACTIONS_TOKEN}`;
  }

  return headers;
}

function summarizeFindings(results = []) {
  const findings = [];

  for (const result of results) {
    for (const item of result.Vulnerabilities || []) {
      findings.push({
        target: result.Target || "Unknown target",
        vulnerabilityId: item.VulnerabilityID || "UNKNOWN",
        packageName: item.PkgName || "Unknown package",
        installedVersion: item.InstalledVersion || "Unknown",
        fixedVersion: item.FixedVersion || "No fix listed",
        severity: item.Severity || "UNKNOWN",
        title: item.Title || item.Description || "No description available",
        primaryUrl: item.PrimaryURL || null,
        publishedDate: item.PublishedDate || null,
        lastModifiedDate: item.LastModifiedDate || null
      });
    }
  }

  const counts = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
    UNKNOWN: 0
  };

  for (const finding of findings) {
    const severity = counts[finding.severity] === undefined
      ? "UNKNOWN"
      : finding.severity;
    counts[severity]++;
  }

  return { findings, counts };
}

async function saveScan(run, findings, counts) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      `INSERT INTO security_scan_runs
       (workflow_run_id, branch, commit_hash, scanned_at, total_findings, severity_counts)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP, $4, $5::jsonb)
       ON CONFLICT (workflow_run_id) DO UPDATE SET
         branch = EXCLUDED.branch,
         commit_hash = EXCLUDED.commit_hash,
         scanned_at = CURRENT_TIMESTAMP,
         total_findings = EXCLUDED.total_findings,
         severity_counts = EXCLUDED.severity_counts`,
      [
        run.id,
        run.head_branch,
        run.head_sha,
        findings.length,
        JSON.stringify(counts)
      ]
    );

    await client.query(
      "DELETE FROM security_findings WHERE workflow_run_id = $1",
      [run.id]
    );

    if (findings.length) {
      const rows = findings.map(f => ({
        target: f.target,
        vulnerability_id: f.vulnerabilityId,
        package_name: f.packageName,
        installed_version: f.installedVersion,
        fixed_version: f.fixedVersion,
        severity: f.severity,
        title: f.title,
        primary_url: f.primaryUrl,
        published_date: f.publishedDate,
        last_modified_date: f.lastModifiedDate
      }));

      await client.query(
        `INSERT INTO security_findings
         (workflow_run_id, target, vulnerability_id, package_name,
          installed_version, fixed_version, severity, title, primary_url,
          published_date, last_modified_date)
         SELECT $1, x.target, x.vulnerability_id, x.package_name,
                x.installed_version, x.fixed_version, x.severity,
                x.title, x.primary_url, x.published_date, x.last_modified_date
         FROM jsonb_to_recordset($2::jsonb) AS x(
           target text,
           vulnerability_id text,
           package_name text,
           installed_version text,
           fixed_version text,
           severity text,
           title text,
           primary_url text,
           published_date timestamptz,
           last_modified_date timestamptz
         )
         ON CONFLICT (workflow_run_id, target, vulnerability_id, package_name)
         DO UPDATE SET
           installed_version = EXCLUDED.installed_version,
           fixed_version = EXCLUDED.fixed_version,
           severity = EXCLUDED.severity,
           title = EXCLUDED.title,
           primary_url = EXCLUDED.primary_url,
           published_date = EXCLUDED.published_date,
           last_modified_date = EXCLUDED.last_modified_date`,
        [run.id, JSON.stringify(rows)]
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function retrieveTrivyReport(run) {
  if (!process.env.GITHUB_ACTIONS_TOKEN) {
    return {
      available: false,
      message: "GitHub Actions token is not configured on the backend."
    };
  }

  const cached = reportCache.get(run.id);
  if (cached && Date.now() - cached.cachedAt < 180000) {
    return cached.report;
  }

  const headers = githubHeaders();

  const artifactsResponse = await fetch(
    `${API}/actions/runs/${run.id}/artifacts?per_page=100`,
    { headers, signal: AbortSignal.timeout(15000) }
  );

  if (!artifactsResponse.ok) {
    throw new Error(`GitHub artifact lookup returned HTTP ${artifactsResponse.status}`);
  }

  const artifactData = await artifactsResponse.json();
  const artifact = (artifactData.artifacts || []).find(
    item => item.name === "trivy-json-report" && !item.expired
  );

  if (!artifact) {
    return {
      available: false,
      message: "No Trivy JSON artifact is available for this completed workflow run.",
      runId: run.id
    };
  }

  const archiveResponse = await fetch(artifact.archive_download_url, {
    headers,
    signal: AbortSignal.timeout(30000)
  });

  if (!archiveResponse.ok) {
    throw new Error(`Trivy artifact download returned HTTP ${archiveResponse.status}`);
  }

  const archive = new AdmZip(Buffer.from(await archiveResponse.arrayBuffer()));
  const reportEntry = archive.getEntry("trivy-results.json");

  if (!reportEntry) {
    throw new Error("The Trivy artifact did not contain trivy-results.json");
  }

  const reportJson = JSON.parse(reportEntry.getData().toString("utf8"));
  const { findings, counts } = summarizeFindings(reportJson.Results || []);

  await saveScan(run, findings, counts);

  const report = {
    available: true,
    runId: run.id,
    scannedAt: run.updated_at,
    total: findings.length,
    counts,
    findings: findings.slice(0, 100)
  };

  reportCache.set(run.id, { cachedAt: Date.now(), report });
  return report;
}

router.get("/", async (req, res) => {
  try {
    const headers = githubHeaders();

    const runsResponse = await fetch(
      `${API}/actions/workflows/${WORKFLOW}/runs?per_page=10`,
      { headers, signal: AbortSignal.timeout(12000) }
    );

    if (!runsResponse.ok) {
      return res.status(502).json({
        error: `GitHub Actions API returned HTTP ${runsResponse.status}`
      });
    }

    const runData = await runsResponse.json();
    const latest = runData.workflow_runs?.[0] || null;
    const completedRun = (runData.workflow_runs || []).find(
      run => run.status === "completed"
    ) || null;

    let jobs = [];

    if (latest) {
      const jobsResponse = await fetch(
        `${API}/actions/runs/${latest.id}/jobs?per_page=100`,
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

    let vulnerabilityReport = {
      available: false,
      message: "No completed workflow run is available yet."
    };

    if (completedRun) {
      try {
        vulnerabilityReport = await retrieveTrivyReport(completedRun);
      } catch (error) {
        console.error("Trivy report retrieval error:", error.message);
        vulnerabilityReport = {
          available: false,
          message: error.message,
          runId: completedRun.id
        };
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
      jobs,
      vulnerabilityReport
    });
  } catch (error) {
    console.error("GitHub security summary error:", error.message);
    res.status(502).json({
      error: "Unable to retrieve GitHub Actions results"
    });
  }
});

module.exports = router;
