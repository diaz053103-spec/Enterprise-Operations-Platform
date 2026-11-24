"use client";

import { useCallback, useEffect, useState } from "react";

const API = "http://localhost:3001";

const navItems = [
  ["◈", "Overview"],
  ["▤", "Servers"],
  ["◎", "Incidents"],
  ["⇧", "Deployments"],
];

function StatCard({ label, value, detail, color, icon }) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <span className={`stat-icon ${color}`}>{icon}</span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-detail">{detail}</div>
      <div className={`stat-line ${color}`} />
    </div>
  );
}

function Status({ value }) {
  const status = (value || "UNKNOWN").toUpperCase();
  return <span className={`status status-${status}`}>{status}</span>;
}

function Severity({ value }) {
  const severity = (value || "LOW").toUpperCase();
  return <span className={`severity severity-${severity}`}>{severity}</span>;
}

export default function Dashboard() {
  const [health, setHealth] = useState(null);
  const [servers, setServers] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [section, setSection] = useState("Overview");
  const [updating, setUpdating] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const responses = await Promise.all([
        fetch(`${API}/api/health`),
        fetch(`${API}/api/servers`),
        fetch(`${API}/api/incidents`),
        fetch(`${API}/api/deployments`),
      ]);

      if (responses.some((response) => !response.ok)) {
        throw new Error("One or more API services returned an error.");
      }

      const [healthData, serverData, incidentData, deploymentData] =
        await Promise.all(responses.map((response) => response.json()));

      setHealth(healthData);
      setServers(serverData.servers || []);
      setIncidents(incidentData.incidents || []);
      setDeployments(deploymentData.deployments || []);
      setError("");
      setLastUpdated(new Date());
    } catch (err) {
      setError("Unable to connect to the EOP Operations API.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function updateIncident(id, status) {
    setUpdating(id);
    try {
      const response = await fetch(
        `${API}/api/incidents/${id}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        }
      );

      if (!response.ok) throw new Error("Update failed");
      await refresh();
    } catch {
      setError("Incident update failed. Please try again.");
    } finally {
      setUpdating(null);
    }
  }

  const activeIncidents = incidents.filter((incident) =>
    ["OPEN", "INVESTIGATING", "MITIGATED"].includes(incident.status)
  );

  const criticalCount = incidents.filter(
    (incident) =>
      incident.severity === "CRITICAL" &&
      ["OPEN", "INVESTIGATING", "MITIGATED"].includes(incident.status)
  ).length;

  const healthyServers = servers.filter(
    (server) => server.status === "HEALTHY"
  ).length;

  const serverHealth = servers.length
    ? Math.round((healthyServers / servers.length) * 100)
    : 0;

  const contentTitle = {
    Overview: "Operations Overview",
    Servers: "Server Inventory",
    Incidents: "Incident Management",
    Deployments: "Deployment History",
  }[section];

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">E</div>
          <div>
            <div className="brand-name">EOP<span>.</span></div>
            <div className="brand-sub">OPERATIONS PLATFORM</div>
          </div>
        </div>

        <div className="nav-label">WORKSPACE</div>
        <nav>
          {navItems.map(([icon, label]) => (
            <button
              key={label}
              onClick={() => setSection(label)}
              className={`nav-item ${section === label ? "selected" : ""}`}
            >
              <span className="nav-icon">{icon}</span>
              {label}
              {label === "Incidents" && activeIncidents.length > 0 && (
                <span className="nav-count">{activeIncidents.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="connection-card">
            <div className="connection-heading">
              <span className={`live-dot ${health?.status === "healthy" ? "" : "offline"}`} />
              SYSTEM CONNECTION
            </div>
            <div className="connection-status">
              {health?.status === "healthy" ? "Connected" : "Disconnected"}
            </div>
            <div className="connection-sub">PostgreSQL · Node.js API</div>
          </div>
          <div className="profile">
            <div className="profile-avatar">EA</div>
            <div>
              <div className="profile-name">EOP Administrator</div>
              <div className="profile-role">System Operator</div>
            </div>
            <span className="profile-menu">•••</span>
          </div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span><span>/</span><strong>{section}</strong>
          </div>
          <div className="top-actions">
            <div className="environment"><span /> LOCAL ENVIRONMENT</div>
            <button className="refresh-button" onClick={refresh}>↻ Refresh</button>
          </div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">INFRASTRUCTURE CONTROL CENTER</div>
              <h1>{contentTitle}</h1>
              <p>Monitor infrastructure, manage incidents, and track operations.</p>
            </div>
            <div className="updated">
              <span className="live-dot" />
              {lastUpdated
                ? `Updated ${lastUpdated.toLocaleTimeString()}`
                : "Connecting to services"}
            </div>
          </div>

          {error && <div className="error-banner">⚠ {error}</div>}

          {loading ? (
            <div className="loading">Initializing operations environment...</div>
          ) : (
            <>
              {section === "Overview" && (
                <>
                  <div className="metrics-grid">
                    <StatCard
                      label="TOTAL SERVERS"
                      value={servers.length}
                      detail={`${healthyServers} healthy servers`}
                      color="cyan"
                      icon="▣"
                    />
                    <StatCard
                      label="SERVER HEALTH"
                      value={`${serverHealth}%`}
                      detail="Based on registered inventory"
                      color="green"
                      icon="◉"
                    />
                    <StatCard
                      label="ACTIVE INCIDENTS"
                      value={activeIncidents.length}
                      detail={`${incidents.length} total recorded`}
                      color="orange"
                      icon="◎"
                    />
                    <StatCard
                      label="CRITICAL ALERTS"
                      value={criticalCount}
                      detail="Active critical incidents"
                      color="red"
                      icon="!"
                    />
                  </div>

                  <div className="content-grid">
                    <div className="panel server-panel">
                      <div className="panel-header">
                        <div>
                          <h2>Infrastructure Inventory</h2>
                          <p>Registered managed systems</p>
                        </div>
                        <button className="text-button" onClick={() => setSection("Servers")}>View all ↗</button>
                      </div>
                      <ServerTable servers={servers.slice(0, 5)} />
                    </div>

                    <div className="panel health-panel">
                      <div className="panel-header">
                        <div>
                          <h2>Infrastructure Health</h2>
                          <p>Current server availability</p>
                        </div>
                        <span className="live-tag">LIVE</span>
                      </div>
                      <div className="health-number">{serverHealth}<span>%</span></div>
                      <div className="health-bar">
                        <div style={{ width: `${serverHealth}%` }} />
                      </div>
                      <div className="health-legend">
                        <span><i className="legend-green" /> Healthy <b>{healthyServers}</b></span>
                        <span><i className="legend-red" /> Other <b>{servers.length - healthyServers}</b></span>
                      </div>
                      <div className="health-note">
                        {servers.length
                          ? "Health reflects the latest recorded inventory status."
                          : "No servers have been registered yet."}
                      </div>
                    </div>
                  </div>

                  <div className="panel incident-panel">
                    <div className="panel-header">
                      <div>
                        <h2>Active Incident Queue</h2>
                        <p>Issues requiring operational attention</p>
                      </div>
                      <button className="text-button" onClick={() => setSection("Incidents")}>Manage incidents ↗</button>
                    </div>
                    <IncidentTable
                      incidents={activeIncidents.slice(0, 5)}
                      updateIncident={updateIncident}
                      updating={updating}
                    />
                  </div>

                  <div className="panel deployment-panel">
                    <div className="panel-header">
                      <div>
                        <h2>Recent Deployments</h2>
                        <p>Application release activity</p>
                      </div>
                      <button className="text-button" onClick={() => setSection("Deployments")}>View history ↗</button>
                    </div>
                    <DeploymentTable deployments={deployments.slice(0, 5)} />
                  </div>
                </>
              )}

              {section === "Servers" && (
                <div className="panel full-panel">
                  <div className="panel-header">
                    <div><h2>Registered Servers</h2><p>Infrastructure managed by EOP</p></div>
                    <span className="live-tag">{servers.length} SYSTEMS</span>
                  </div>
                  <ServerTable servers={servers} />
                </div>
              )}

              {section === "Incidents" && (
                <div className="panel full-panel">
                  <div className="panel-header">
                    <div><h2>Incident Queue</h2><p>Track and manage operational incidents</p></div>
                    <span className="live-tag">{incidents.length} RECORDS</span>
                  </div>
                  <IncidentTable
                    incidents={incidents}
                    updateIncident={updateIncident}
                    updating={updating}
                  />
                </div>
              )}

              {section === "Deployments" && (
                <div className="panel full-panel">
                  <div className="panel-header">
                    <div><h2>Deployment Activity</h2><p>Release and configuration history</p></div>
                    <span className="live-tag">{deployments.length} RECORDS</span>
                  </div>
                  <DeploymentTable deployments={deployments} />
                </div>
              )}
            </>
          )}

          <footer className="footer">
            <span>EOP · ENTERPRISE OPERATIONS PLATFORM</span>
            <span>API AUTO-REFRESH · 15 SECONDS</span>
          </footer>
        </div>
      </section>
    </main>
  );
}

function ServerTable({ servers }) {
  if (!servers.length) return <div className="empty-state">No registered servers found.</div>;

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>HOSTNAME</th><th>IP ADDRESS</th><th>OPERATING SYSTEM</th><th>MANAGEMENT</th><th>STATUS</th></tr>
        </thead>
        <tbody>
          {servers.map((server) => (
            <tr key={server.id}>
              <td className="primary-cell">{server.hostname}</td>
              <td className="mono">{server.address}</td>
              <td>{server.operatingSystem || "—"}</td>
              <td>{server.management || "—"}</td>
              <td><Status value={server.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IncidentTable({ incidents, updateIncident, updating }) {
  if (!incidents.length) {
    return <div className="empty-state">No incidents match this view. All clear.</div>;
  }

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>INCIDENT</th><th>HOST</th><th>SEVERITY</th><th>STATUS</th><th>OPENED</th><th>ACTION</th></tr>
        </thead>
        <tbody>
          {incidents.map((incident) => (
            <tr key={incident.id}>
              <td>
                <div className="primary-cell">{incident.incidentKey}</div>
                <div className="secondary-cell">{incident.title}</div>
              </td>
              <td>{incident.hostname || "Unassigned"}</td>
              <td><Severity value={incident.severity} /></td>
              <td><Status value={incident.status} /></td>
              <td className="mono">{new Date(incident.openedAt).toLocaleDateString()}</td>
              <td>
                {["OPEN", "INVESTIGATING", "MITIGATED"].includes(incident.status) ? (
                  <select
                    className="status-select"
                    value={incident.status}
                    disabled={updating === incident.id}
                    onChange={(event) => updateIncident(incident.id, event.target.value)}
                  >
                    <option value="OPEN">Open</option>
                    <option value="INVESTIGATING">Investigating</option>
                    <option value="MITIGATED">Mitigated</option>
                    <option value="RESOLVED">Resolved</option>
                    <option value="CLOSED">Closed</option>
                  </select>
                ) : <span className="muted">Completed</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeploymentTable({ deployments }) {
  if (!deployments.length) return <div className="empty-state">No deployment activity recorded yet.</div>;

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>APPLICATION</th><th>VERSION</th><th>ENVIRONMENT</th><th>SERVER</th><th>STATUS</th><th>STARTED</th></tr>
        </thead>
        <tbody>
          {deployments.map((deployment) => (
            <tr key={deployment.id}>
              <td className="primary-cell">{deployment.application}</td>
              <td className="mono">{deployment.version || "—"}</td>
              <td>{deployment.environment}</td>
              <td>{deployment.hostname || "—"}</td>
              <td><Status value={deployment.status} /></td>
              <td className="mono">{new Date(deployment.startedAt).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
