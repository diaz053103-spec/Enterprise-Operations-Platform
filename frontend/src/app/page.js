"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

function Pill({ value }) {
  const v = String(value || "UNKNOWN").toUpperCase();
  let type = "neutral";
  if (["HEALTHY", "RESOLVED", "CLOSED", "SUCCESS", "COMPLETED"].includes(v)) type = "good";
  if (["OPEN", "CRITICAL", "FAILED", "UNHEALTHY", "DOWN"].includes(v)) type = "bad";
  if (["INVESTIGATING", "MITIGATED", "RUNNING", "HIGH", "MEDIUM"].includes(v)) type = "warn";
  return <span className={`pill ${type}`}><i />{v}</span>;
}

function Node({ label, sub, state, symbol, className = "" }) {
  return (
    <div className={`topo-node ${className}`}>
      <div className="node-icon">{symbol}</div>
      <div className="node-label">{label}</div>
      <div className="node-sub">{sub}</div>
      <div className="node-state"><i />{state}</div>
    </div>
  );
}

export default function Home() {
  const [health, setHealth] = useState(null);
  const [servers, setServers] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [pipelineRuns, setPipelineRuns] = useState([]);
  const [securityData, setSecurityData] = useState(null);
  const [pipelineError, setPipelineError] = useState("");
  const [securityError, setSecurityError] = useState("");
  const [metrics, setMetrics] = useState(null);
  const [metricsError, setMetricsError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [updating, setUpdating] = useState("");
  const [remediationBusy, setRemediationBusy] = useState("");
  const [remediationData, setRemediationData] = useState({});
  const [section, setSection] = useState("COMMAND");
  const [selectedServer, setSelectedServer] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const paths = ["/api/health", "/api/servers", "/api/incidents", "/api/deployments"];
      const responses = await Promise.all(paths.map(p => fetch(`${API}${p}`, { cache: "no-store" })));
      const data = await Promise.all(responses.map(async r => {
        if (!r.ok) throw new Error(`API returned HTTP ${r.status}`);
        return r.json();
      }));

      setHealth(data[0]);
      setServers(Array.isArray(data[1]) ? data[1] : data[1].servers || []);
      const incidentList = Array.isArray(data[2]) ? data[2] : data[2].incidents || [];
      setIncidents(incidentList);
      setDeployments(Array.isArray(data[3]) ? data[3] : data[3].deployments || []);

      // Load remediation history for every incident so automated actions
      // appear without requiring an operator to open or execute anything.
      const historyEntries = await Promise.all(
        incidentList.map(async incident => {
          try {
            const response = await fetch(
              `${API}/api/remediations/${incident.id}/runs`,
              { cache: "no-store" }
            );
            if (!response.ok) return null;
            const history = await response.json();
            return [incident.id, Array.isArray(history) ? history : []];
          } catch {
            return null;
          }
        })
      );

      setRemediationData(prev => {
        const next = { ...prev };
        for (const entry of historyEntries) {
          if (!entry) continue;
          const [id, history] = entry;
          if (!history.length) {
            if (next[id]) next[id] = { ...next[id], history: [] };
            continue;
          }
          const latest = history[0];
          next[id] = {
            ...next[id],
            status: latest.status,
            message: latest.execution_output || "",
            verification: latest.verification || null,
            history
          };
        }
        return next;
      });
      try {
        const metricsResponse = await fetch(`${API}/api/metrics`, {
          cache: "no-store"
        });

        if (!metricsResponse.ok) {
          throw new Error(`Metrics API returned HTTP ${metricsResponse.status}`);
        }

        const metricsData = await metricsResponse.json();

        if (metricsData.status !== "success") {
          throw new Error("Metrics data unavailable");
        }

        setMetrics(metricsData);
        setMetricsError("");
      } catch (metricsFailure) {
        setMetrics(null);
        setMetricsError(metricsFailure.message || "Metrics unavailable");
      }

      // Optional dashboard feeds must not take the core control plane offline.
      const [pipelineResult, securityResult] = await Promise.allSettled([
        fetch(`${API}/api/pipelines/runs`, { cache: "no-store" }),
        fetch(`${API}/api/security`, { cache: "no-store" })
      ]);

      if (pipelineResult.status === "fulfilled" && pipelineResult.value.ok) {
        const payload = await pipelineResult.value.json();
        setPipelineRuns(Array.isArray(payload.runs) ? payload.runs : []);
        setPipelineError("");
      } else {
        setPipelineError("Pipeline history unavailable");
      }

      if (securityResult.status === "fulfilled" && securityResult.value.ok) {
        setSecurityData(await securityResult.value.json());
        setSecurityError("");
      } else {
        setSecurityError("GitHub security data unavailable");
      }

      setLastUpdated(new Date());
      setError("");
    } catch (e) {
      setError(e.message || "API connection unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, [refresh]);

  const active = useMemo(
    () => incidents.filter(i => !["RESOLVED", "CLOSED"].includes(String(i.status).toUpperCase())),
    [incidents]
  );

  const high = active.filter(i => ["HIGH", "CRITICAL"].includes(String(i.severity).toUpperCase())).length;
  const healthy = servers.filter(s => String(s.status).toUpperCase() === "HEALTHY").length;
  const dbHealthy = health?.database ? String(health.database).toLowerCase().includes("connect") : Boolean(health?.status === "healthy");
  const platformHealthy = health?.status === "healthy";

  async function changeStatus(id, status) {
    setUpdating(String(id));
    try {
      const r = await fetch(`${API}/api/incidents/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status })
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || "Incident update failed");
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setUpdating("");
    }
  }

  async function executeRemediation(id) {
    if (!window.confirm(
      "Execute the approved Node Exporter restart on eop-linux-01?"
    )) return;

    setRemediationBusy(String(id));
    setRemediationData(prev => ({
      ...prev,
      [id]: { status: "RUNNING", message: "Executing Ansible remediation..." }
    }));

    try {
      const response = await fetch(
        `${API}/api/remediations/${id}/execute`,
        { method: "POST" }
      );
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.details || result.error || "Remediation failed");
      }

      const historyResponse = await fetch(
        `${API}/api/remediations/${id}/runs`,
        { cache: "no-store" }
      );
      const history = historyResponse.ok
        ? await historyResponse.json()
        : [];

      setRemediationData(prev => ({
        ...prev,
        [id]: {
          status: result.status,
          message: result.message,
          verification: result.verification,
          history
        }
      }));

      await refresh();
    } catch (e) {
      setRemediationData(prev => ({
        ...prev,
        [id]: {
          ...prev[id],
          status: "FAILED",
          message: e.message || "Remediation failed"
        }
      }));
    } finally {
      setRemediationBusy("");
    }
  }

  const server = servers[selectedServer] || null;

  return (
    <main className="control-room">
      <header className="masthead">
        <div className="identity">
          <div className="identity-symbol">E<span>O</span>P</div>
          <div className="identity-caption">ENTERPRISE OPERATIONS PLATFORM <b>/</b> CONTROL PLANE</div>
        </div>
        <nav className="top-nav">
          {["COMMAND", "INFRASTRUCTURE", "INCIDENTS", "SECURITY", "CI/CD", "DEPLOYMENTS"].map((item) =>
            <button key={item} className={section === item ? "nav-active" : ""} onClick={() => setSection(item)}>{item}</button>
          )}
        </nav>
        <div className="masthead-right">
          <span className={`api-indicator ${error ? "offline" : ""}`} />
          <span>{error ? "API OFFLINE" : "LOCAL SYSTEM"}</span>
          <button className="sync-button" onClick={refresh}>↻ SYNC</button>
        </div>
      </header>

      <div className="status-strip">
        <span>SYS.STATUS <b className={error ? "red-text" : "green-text"}>{error ? "DEGRADED" : "OPERATIONAL"}</b></span>
        <span>ENVIRONMENT <b>LOCAL LAB</b></span>
        <span>REGISTERED NODES <b>{servers.length.toString().padStart(2, "0")}</b></span>
        <span>ACTIVE ALERTS <b className={active.length ? "orange-text" : "green-text"}>{active.length.toString().padStart(2, "0")}</b></span>
        <span className="strip-time">{lastUpdated ? `LAST SYNC ${lastUpdated.toLocaleTimeString()}` : "AWAITING SYNC"}</span>
      </div>

      <section className="intro">
        <div>
          <div className="kicker">01 — SYSTEM OVERVIEW / LIVE TELEMETRY</div>
          <h1>Operations<span> command.</span></h1>
          <p>Infrastructure visibility. Incident response. Operational control.</p>
        </div>
        <div className="clock-block">
          <div className="clock-label">CONTROL PLANE</div>
          <div className="clock-value">{lastUpdated ? lastUpdated.toLocaleTimeString() : "--:--:--"}</div>
          <div className="clock-sub">AUTO REFRESH / 15 SEC</div>
        </div>
      </section>

      {error && <div className="connection-error">⚠ API CONNECTION ISSUE — {error}. Verify the backend is running on port 3001.</div>}

      {section === "COMMAND" && <>
        <section className="main-grid">
          <div className="topology-panel">
            <div className="section-head">
              <div><span className="kicker">02 — NETWORK MAP</span><h2>Infrastructure topology</h2></div>
              <span className="live-label"><i /> LIVE VIEW</span>
            </div>
            <div className="topology">
              <svg className="connections" viewBox="0 0 700 350" preserveAspectRatio="none">
                <path d="M350 75 L350 135 L175 135 L175 220" />
                <path d="M350 135 L525 135 L525 220" />
                <path d="M175 220 L350 220 L350 285" />
                <path d="M525 220 L350 285" />
                <path className="connection-glow" d="M350 75 L350 135 L175 135 L175 220" />
                <path className="connection-glow" d="M350 135 L525 135 L525 220" />
              </svg>
              <div className="topology-core">
                <div className="core-orbit orbit-one" />
                <div className="core-orbit orbit-two" />
                <div className="core-center"><span>EOP</span><small>CORE</small></div>
                <div className="core-caption">OPERATIONS CONTROL</div>
              </div>
              <Node className="node-ubuntu" label="UBUNTU SERVER" sub={server?.hostname || servers[0]?.hostname || "eop-linux-01"} state={servers[0]?.status || "UNKNOWN"} symbol="▣" />
              <Node className="node-api" label="NODE API" sub="PORT 3001" state={health?.status === "healthy" ? "CONNECTED" : "UNKNOWN"} symbol="⌘" />
              <Node className="node-db" label="POSTGRESQL" sub="PORT 5432" state={dbHealthy ? "CONNECTED" : "UNKNOWN"} symbol="▤" />
              <Node className="node-web" label="NEXT.JS UI" sub="PORT 3000" state="ONLINE" symbol="◈" />
              <div className="topology-legend"><span><i className="legend-green" /> HEALTHY</span><span><i className="legend-purple" /> SERVICE</span><span><i className="legend-orange" /> ATTENTION</span></div>
            </div>
          </div>

          <aside className="event-panel">
            <div className="section-head">
              <div><span className="kicker">03 — OPERATIONS FEED</span><h2>Event stream</h2></div>
              <span className="feed-count">{incidents.length.toString().padStart(2, "0")} EVENTS</span>
            </div>
            <div className="event-stream">
              <div className="event-entry"><span className="event-time">{lastUpdated ? lastUpdated.toLocaleTimeString() : "--:--"}</span><i className="event-dot green-dot" /><div><strong>Platform synchronization</strong><small>{error ? "API connection unavailable" : "Operational data refreshed"}</small></div></div>
              {incidents.slice(0, 8).map((item, i) =>
                <div className="event-entry" key={item.id || i}>
                  <span className="event-time">{item.openedAt ? new Date(item.openedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "RECENT"}</span>
                  <i className={`event-dot ${["RESOLVED", "CLOSED"].includes(String(item.status).toUpperCase()) ? "green-dot" : "orange-dot"}`} />
                  <div><strong>{item.title || "Incident event"}</strong><small>{item.incidentKey || `INC-${item.id}`} / {item.status} / {item.severity}</small></div>
                </div>
              )}
              {incidents.length === 0 && <div className="feed-empty">No incident events recorded.</div>}
            </div>
            <button className="panel-link" onClick={() => setSection("INCIDENTS")}>OPEN INCIDENT CONSOLE ↗</button>
          </aside>
        </section>

        <section className="telemetry-grid">
          <div className="telemetry-box">
            <span className="telemetry-label">MANAGED SERVERS</span>
            <div className="telemetry-value">{servers.length.toString().padStart(2, "0")}<small> NODES</small></div>
            <div className="telemetry-track"><i style={{ width: `${servers.length ? healthy / servers.length * 100 : 0}%` }} /></div>
            <div className="telemetry-foot">{healthy} HEALTHY / {servers.length - healthy} OTHER</div>
          </div>
          <div className="telemetry-box">
            <span className="telemetry-label">ACTIVE INCIDENTS</span>
            <div className="telemetry-value">{active.length.toString().padStart(2, "0")}<small> OPEN</small></div>
            <div className="telemetry-track orange-track"><i style={{ width: `${Math.min(active.length * 20, 100)}%` }} /></div>
            <div className="telemetry-foot">{incidents.length - active.length} RESOLVED OR CLOSED</div>
          </div>
          <div className="telemetry-box">
            <span className="telemetry-label">HIGH PRIORITY</span>
            <div className="telemetry-value">{high.toString().padStart(2, "0")}<small> ALERTS</small></div>
            <div className="telemetry-track red-track"><i style={{ width: `${Math.min(high * 25, 100)}%` }} /></div>
            <div className="telemetry-foot">HIGH / CRITICAL SEVERITY</div>
          </div>
          <div className="telemetry-box">
            <span className="telemetry-label">DEPLOYMENT RECORDS</span>
            <div className="telemetry-value">{deployments.length.toString().padStart(2, "0")}<small> TOTAL</small></div>
            <div className="telemetry-track purple-track"><i style={{ width: `${Math.min(deployments.length * 10, 100)}%` }} /></div>
            <div className="telemetry-foot">RECORDED RELEASE ACTIVITY</div>
          </div>
        </section>


        <section className="telemetry-grid">
          <div className="telemetry-box">
            <span className="telemetry-label">LIVE CPU UTILIZATION</span>
            <div className="telemetry-value">
              {metrics?.cpu?.value != null ? `${Number(metrics.cpu.value).toFixed(1)}%` : "--"}
            </div>
            <div className="telemetry-track">
              <i style={{ width: `${Math.min(Math.max(metrics?.cpu?.value || 0, 0), 100)}%` }} />
            </div>
            <div className="telemetry-foot">UBUNTU / NODE EXPORTER</div>
          </div>

          <div className="telemetry-box">
            <span className="telemetry-label">LIVE MEMORY UTILIZATION</span>
            <div className="telemetry-value">
              {metrics?.memory?.value != null ? `${Number(metrics.memory.value).toFixed(1)}%` : "--"}
            </div>
            <div className="telemetry-track purple-track">
              <i style={{ width: `${Math.min(Math.max(metrics?.memory?.value || 0, 0), 100)}%` }} />
            </div>
            <div className="telemetry-foot">RAM CONSUMPTION</div>
          </div>

          <div className="telemetry-box">
            <span className="telemetry-label">LIVE DISK UTILIZATION</span>
            <div className="telemetry-value">
              {metrics?.disk?.value != null ? `${Number(metrics.disk.value).toFixed(1)}%` : "--"}
            </div>
            <div className="telemetry-track orange-track">
              <i style={{ width: `${Math.min(Math.max(metrics?.disk?.value || 0, 0), 100)}%` }} />
            </div>
            <div className="telemetry-foot">ROOT FILESYSTEM</div>
          </div>

          <div className="telemetry-box">
            <span className="telemetry-label">SERVER AVAILABILITY</span>
            <div className="telemetry-value">
              {metrics?.availability?.status || "UNKNOWN"}
            </div>
            <div className="telemetry-track">
              <i style={{
                width: metrics?.availability?.status === "ONLINE" ? "100%" : "0%"
              }} />
            </div>
            <div className="telemetry-foot">
              {metricsError ? "METRICS CONNECTION UNAVAILABLE" : "PROMETHEUS / EOP-LINUX-01"}
            </div>
          </div>
        </section>

        <section className="lower-grid">
          <div className="lower-panel">
            <div className="section-head"><div><span className="kicker">04 — RESOURCE INVENTORY</span><h2>Registered machines</h2></div><button className="panel-link" onClick={() => setSection("INFRASTRUCTURE")}>VIEW ALL ↗</button></div>
            {servers.length === 0 ? <div className="feed-empty">No infrastructure records found.</div> :
              servers.slice(0, 4).map((s, i) =>
                <button className={`machine-row ${selectedServer === i ? "machine-selected" : ""}`} key={s.id || i} onClick={() => setSelectedServer(i)}>
                  <span className="machine-icon">▣</span>
                  <span className="machine-name"><strong>{s.hostname || s.name || "Unnamed server"}</strong><small>{s.address || s.ip_address || s.ip || "IP unavailable"} / {s.operatingSystem || s.operating_system || s.os || "OS unknown"}</small></span>
                  <Pill value={s.status} />
                  <span className="machine-arrow">↗</span>
                </button>
              )}
          </div>
          <div className="lower-panel selected-machine">
            <span className="kicker">05 — SELECTED RESOURCE</span>
            <h2>{server?.hostname || "No machine selected"}</h2>
            {server ? <>
              <div className="machine-big-status"><Pill value={server.status} /></div>
              <div className="machine-details">
                <div><small>IP ADDRESS</small><strong>{server.address || server.ip_address || server.ip || "—"}</strong></div>
                <div><small>OPERATING SYSTEM</small><strong>{server.operatingSystem || server.operating_system || server.os || "—"}</strong></div>
                <div><small>MANAGEMENT</small><strong>{server.managementMethod || server.management_method || server.management || "—"}</strong></div>
                <div><small>ROLE</small><strong>{server.role || "—"}</strong></div>
              </div>
            </> : <p className="muted">Select a registered machine to inspect its inventory details.</p>}
          </div>
        </section>
      </>}

      {section === "INFRASTRUCTURE" && <section className="console-panel">
        <div className="section-head"><div><span className="kicker">06 — ASSET MANAGEMENT</span><h2>Infrastructure registry</h2></div><span className="feed-count">{servers.length} REGISTERED</span></div>
        {servers.map((s, i) => <div className="registry-row" key={s.id || i}><div><strong>{s.hostname || s.name}</strong><small>{s.ip_address || s.ip} / {s.operating_system || s.os}</small></div><span>{s.management_method || s.management || "—"}</span><Pill value={s.status} /></div>)}
        {!servers.length && <div className="feed-empty">No registered servers.</div>}
      </section>}

      {section === "INCIDENTS" && <section className="console-panel">

        <div className="section-head"><div><span className="kicker">07 — SERVICE MANAGEMENT</span><h2>Incident response console</h2></div><span className="feed-count">{incidents.length} RECORDS</span></div>

        {incidents.map((item, i) => {
          const remediation = remediationData[item.id] || {};
          const terminal = ["RESOLVED", "CLOSED"].includes(String(item.status).toUpperCase());

          return <div className="incident-response-card" key={item.id || i}>
            <div className="incident-console-row">

              <div className="incident-main"><strong>{item.title}</strong><small>{item.incidentKey || `INC-${item.id}`} / {item.hostname || "Unassigned server"}</small></div>

              <Pill value={item.severity} /><Pill value={item.status} />

              <select disabled={updating === String(item.id)} value={item.status || "OPEN"} onChange={e => changeStatus(item.id, e.target.value)}>
                {["OPEN", "INVESTIGATING", "MITIGATED", "RESOLVED", "CLOSED"].map(s => <option key={s}>{s}</option>)}
              </select>

              <button
                className="panel-link"
                disabled={terminal || remediationBusy === String(item.id)}
                onClick={() => executeRemediation(item.id)}
              >
                {remediationBusy === String(item.id) ? "EXECUTING..." : "RUN REMEDIATION"}
              </button>
            </div>

            {remediation.history?.length > 0 && <div className="remediation-result">
              <div className="remediation-result-head">
                <div>
                  <span className="kicker">AUTOMATION & RESPONSE</span>
                  <strong>REMEDIATION ACTIVITY</strong>
                </div>
                <Pill value={remediation.status} />
              </div>

              {remediation.history.map(run => {
                const verification = run.verification || {};
                const recap = verification.recap || {};
                const automated = String(run.initiated_by || "").toUpperCase() === "EOP_AUTOMATION";

                return <div className="remediation-run" key={run.id}>
                  <div className="remediation-run-top">
                    <div>
                      <strong>RUN #{run.id} · {run.action}</strong>
                      <small>{new Date(run.started_at).toLocaleString()}</small>
                    </div>
                    <div className="remediation-run-tags">
                      <span className={`remediation-origin ${automated ? "automated" : "operator"}`}>
                        {automated ? "AUTOMATED" : "OPERATOR-INITIATED"}
                      </span>
                      <Pill value={run.status} />
                    </div>
                  </div>

                  <div className="remediation-run-meta">
                    <span>INITIATED BY <b>{run.initiated_by || "UNKNOWN"}</b></span>
                    <span>COMPLETED <b>{run.completed_at ? new Date(run.completed_at).toLocaleString() : "IN PROGRESS"}</b></span>
                  </div>

                  {verification.result && <div className="remediation-verification">
                    <div className="remediation-verification-title">
                      <strong>EXECUTION VERIFICATION</strong>
                      <Pill value={verification.result} />
                    </div>
                    {verification.target && <small>TARGET: {verification.target}</small>}
                    {verification.checks?.map((check, index) =>
                      <div className="verification-check" key={index}>
                        <span>✓</span>{check}
                      </div>
                    )}
                    {Object.keys(recap).length > 0 && <div className="remediation-recap">
                      <span>OK <b>{recap.ok ?? "—"}</b></span>
                      <span>CHANGED <b>{recap.changed ?? "—"}</b></span>
                      <span>FAILED <b>{recap.failed ?? "—"}</b></span>
                      <span>SKIPPED <b>{recap.skipped ?? "—"}</b></span>
                      <span>UNREACHABLE <b>{recap.unreachable ?? "—"}</b></span>
                    </div>}
                  </div>}

                  {run.status === "FAILED" && run.execution_output &&
                    <details className="remediation-output">
                      <summary>VIEW EXECUTION ERROR</summary>
                      <pre>{run.execution_output}</pre>
                    </details>}
                </div>;
              })}
            </div>}
          </div>;
        })}

        {!incidents.length && <div className="feed-empty">No incidents found.</div>}

      </section>}

      {section === "DEPLOYMENTS" && <section className="console-panel">
        <div className="section-head"><div><span className="kicker">08 — RELEASE ENGINEERING</span><h2>Deployment history</h2></div><span className="feed-count">{deployments.length} RECORDS</span></div>
        {deployments.map((d, i) => <div className="registry-row" key={d.id || i}><div><strong>{d.application || d.name || d.deployment_name || `Deployment ${d.id}`}</strong><small>{d.version || d.commit_hash || "Version unavailable"}</small></div><span>{d.environment || "—"}</span><Pill value={d.status} /></div>)}
        {!deployments.length && <div className="feed-empty">No deployments recorded yet.</div>}
      </section>}

      {section === "SECURITY" && <section className="console-panel">
        <div className="section-head">
          <div>
            <span className="kicker">09 — SECURITY OPERATIONS</span>
            <h2>Security & supply chain visibility</h2>
          </div>
          <span className="feed-count">GITHUB ACTIONS / LIVE</span>
        </div>

        <div className="security-summary-grid">
          <div className="security-card">
            <span className="telemetry-label">WORKFLOW STATUS</span>
            <div className="security-card-value">
              <Pill value={securityData?.latest?.conclusion || securityData?.latest?.status || "UNKNOWN"} />
            </div>
            <small>{securityData?.latest?.name || "Waiting for workflow data"}</small>
          </div>
          <div className="security-card">
            <span className="telemetry-label">RECORDED WORKFLOW RUNS</span>
            <div className="security-card-number">{securityData?.totalRuns ?? "—"}</div>
            <small>GitHub Actions history</small>
          </div>
          <div className="security-card">
            <span className="telemetry-label">SECRET SCANNING</span>
            <div className="security-card-value">
              <Pill value={
                securityData?.jobs?.flatMap(j => j.steps || []).find(x => /gitleaks|secret/i.test(x.name))?.conclusion || "UNKNOWN"
              } />
            </div>
            <small>Gitleaks workflow step</small>
          </div>
          <div className="security-card">
            <span className="telemetry-label">VULNERABILITY SCANNING</span>
            <div className="security-card-value">
              <Pill value={
                securityData?.jobs?.flatMap(j => j.steps || []).find(x => /trivy|dependenc|infrastructure/i.test(x.name))?.conclusion || "UNKNOWN"
              } />
            </div>
            <small>Trivy workflow step</small>
          </div>
        </div>

        {securityError && <div className="connection-error">{securityError}. The main platform remains operational.</div>}

        <div className="security-detail-grid">
          <div className="security-subpanel">
            <div className="section-head">
              <div><span className="kicker">SCAN EXECUTION</span><h2>Latest security job steps</h2></div>
            </div>
            {!securityData?.jobs?.length ? (
              <div className="feed-empty">No GitHub job details are available yet.</div>
            ) : securityData.jobs.flatMap(job => job.steps || []).map((step, i) => (
              <div className="registry-row" key={`${step.number}-${i}`}>
                <div><strong>{step.name}</strong><small>STEP {step.number}</small></div>
                <Pill value={step.conclusion || step.status} />
              </div>
            ))}
          </div>

          <div className="security-subpanel">
            <div className="section-head">
              <div><span className="kicker">REPOSITORY</span><h2>Security pipeline</h2></div>
            </div>
            <div className="security-repo">
              <span>PROJECT</span><strong>{securityData?.repository || "diaz053103-spec/Enterprise-Operations-Platform"}</strong>
            </div>
            <div className="security-repo">
              <span>WORKFLOW</span><strong>{securityData?.workflow || "eop-ci.yml"}</strong>
            </div>
            <div className="security-repo">
              <span>BRANCH</span><strong>{securityData?.latest?.branch || "—"}</strong>
            </div>
            <div className="security-repo">
              <span>COMMIT</span><strong>{securityData?.latest?.commit?.slice(0, 12) || "—"}</strong>
            </div>
            {securityData?.latest?.url && <a className="security-link" href={securityData.latest.url} target="_blank" rel="noreferrer">OPEN GITHUB WORKFLOW ↗</a>}
            <p className="security-note">Scan status reflects GitHub Actions results. Trivy JSON findings are retrieved from GitHub artifacts and retained in the EOP database.</p>
          </div>
        </div>

        <div className="security-subpanel">
          <div className="section-head">
            <div>
              <span className="kicker">TRIVY / SOFTWARE SUPPLY CHAIN</span>
              <h2>Vulnerability findings</h2>
            </div>
            <span className="feed-count">
              {securityData?.vulnerabilityReport?.available
                ? `${securityData.vulnerabilityReport.total} FINDINGS`
                : "REPORT PENDING"}
            </span>
          </div>

          {!securityData?.vulnerabilityReport?.available ? (
            <div className="feed-empty">
              {securityData?.vulnerabilityReport?.message || "Waiting for a completed Trivy scan report."}
            </div>
          ) : (
            <>
              <div className="security-summary-grid">
                {["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"].map(severity => (
                  <div className="security-card" key={severity}>
                    <span className="telemetry-label">{severity}</span>
                    <div className="security-card-number">
                      {securityData.vulnerabilityReport.counts?.[severity] ?? 0}
                    </div>
                    <small>Detected vulnerabilities</small>
                  </div>
                ))}
              </div>

              {!securityData.vulnerabilityReport.findings?.length ? (
                <div className="feed-empty">No package vulnerabilities were reported by Trivy.</div>
              ) : securityData.vulnerabilityReport.findings.map((finding, i) => (
                <div className="registry-row" key={`${finding.vulnerabilityId}-${finding.packageName}-${i}`}>
                  <div>
                    <strong>{finding.vulnerabilityId} — {finding.packageName}</strong>
                    <small>
                      {finding.target} / Installed: {finding.installedVersion}
                      {" / "}Fixed: {finding.fixedVersion}
                    </small>
                    <small>{finding.title}</small>
                  </div>
                  <Pill value={finding.severity} />
                  {finding.primaryUrl && (
                    <a className="security-link compact-link"
                       href={finding.primaryUrl}
                       target="_blank"
                       rel="noreferrer">DETAILS ↗</a>
                  )}
                </div>
              ))}
              <p className="security-note">
                Showing up to 100 findings from the latest completed scan.
                Full scan history is retained in the EOP database.
              </p>
            </>
          )}
        </div>

        <div className="section-head security-history-head">
          <div><span className="kicker">RECENT EXECUTIONS</span><h2>Workflow history</h2></div>
          <span className="feed-count">{securityData?.recentRuns?.length || 0} RUNS</span>
        </div>
        {(securityData?.recentRuns || []).map(run => (
          <div className="registry-row" key={run.id}>
            <div><strong>{run.name}</strong><small>{run.branch || "Unknown branch"} / {run.commit?.slice(0, 10) || "No commit"}</small></div>
            <Pill value={run.conclusion || run.status} />
            <a className="security-link compact-link" href={run.url} target="_blank" rel="noreferrer">VIEW ↗</a>
          </div>
        ))}
        {!securityData?.recentRuns?.length && <div className="feed-empty">No workflow runs returned.</div>}
      </section>}

      {section === "CI/CD" && <section className="console-panel">
        <div className="section-head">
          <div>
            <span className="kicker">10 — DELIVERY ENGINEERING</span>
            <h2>Continuous integration & deployment</h2>
          </div>
          <span className="feed-count">JENKINS / PIPELINE TELEMETRY</span>
        </div>

        <div className="security-summary-grid">
          <div className="security-card">
            <span className="telemetry-label">RECORDED BUILDS</span>
            <div className="security-card-number">{pipelineRuns.length.toString().padStart(2, "0")}</div>
            <small>Latest 25 pipeline records</small>
          </div>
          <div className="security-card">
            <span className="telemetry-label">SUCCESSFUL BUILDS</span>
            <div className="security-card-number">{pipelineRuns.filter(r => r.status === "SUCCESS").length.toString().padStart(2, "0")}</div>
            <small>Successful recorded runs</small>
          </div>
          <div className="security-card">
            <span className="telemetry-label">FAILED BUILDS</span>
            <div className="security-card-number">{pipelineRuns.filter(r => r.status === "FAILED").length.toString().padStart(2, "0")}</div>
            <small>Failed recorded runs</small>
          </div>
          <div className="security-card">
            <span className="telemetry-label">LATEST BUILD</span>
            <div className="security-card-value"><Pill value={pipelineRuns[0]?.status || "NO DATA"} /></div>
            <small>{pipelineRuns[0]?.buildNumber ? `Build #${pipelineRuns[0].buildNumber}` : "Awaiting Jenkins report"}</small>
          </div>
        </div>

        {pipelineError && <div className="connection-error">{pipelineError}. Jenkins reporting will appear here after configuration.</div>}

        {!pipelineRuns.length ? (
          <div className="pipeline-empty">
            <div className="pipeline-empty-icon">⌘</div>
            <h3>Awaiting Jenkins pipeline telemetry</h3>
            <p>The reporting endpoint is ready. Once Jenkins is configured with its reporting credential and event hooks, build history and stage results will populate here automatically.</p>
          </div>
        ) : pipelineRuns.map(run => (
          <div className="pipeline-run-card" key={run.id}>
            <div className="pipeline-run-header">
              <div>
                <span className="kicker">{run.provider} / BUILD {run.buildNumber}</span>
                <h3>{run.branch || "Branch unavailable"}</h3>
                <small>{run.commitHash?.slice(0, 12) || "Commit unavailable"} / {run.triggeredBy || "Unknown trigger"}</small>
              </div>
              <Pill value={run.status} />
            </div>
            <div className="pipeline-stages">
              {(run.stages || []).map((stage, i) => (
                <div className="pipeline-stage" key={`${run.id}-${stage.name}`}>
                  <span className="stage-index">{String(i + 1).padStart(2, "0")}</span>
                  <div><strong>{stage.name}</strong><small>{stage.completedAt ? new Date(stage.completedAt).toLocaleString() : "Stage timing unavailable"}</small></div>
                  <Pill value={stage.status} />
                </div>
              ))}
              {!run.stages?.length && <small className="muted">No stage events recorded for this build.</small>}
            </div>
            <div className="pipeline-run-footer">
              <span>STARTED {run.startedAt ? new Date(run.startedAt).toLocaleString() : "—"}</span>
              {run.buildUrl && <a className="security-link" href={run.buildUrl} target="_blank" rel="noreferrer">OPEN JENKINS BUILD ↗</a>}
            </div>
          </div>
        ))}
      </section>}

      <footer className="control-footer"><span>EOP / ENTERPRISE OPERATIONS PLATFORM</span><span>CONTROL PLANE BUILD 0.2.0</span><span>LOCAL LAB / DEVELOPMENT</span></footer>
    </main>
  );
}
