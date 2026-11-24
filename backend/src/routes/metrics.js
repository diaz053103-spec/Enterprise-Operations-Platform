const express = require("express");
const router = express.Router();

const PROMETHEUS_URL =
  process.env.PROMETHEUS_URL || "http://localhost:9090";

async function queryPrometheus(query) {
  const url = new URL("/api/v1/query", PROMETHEUS_URL);
  url.searchParams.set("query", query);

  const response = await fetch(url, {
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(`Prometheus returned HTTP ${response.status}`);
  }

  const payload = await response.json();

  if (payload.status !== "success") {
    throw new Error("Prometheus query was unsuccessful");
  }

  return payload.data.result;
}

function getValue(results, strategy = "first") {
  const values = results
    .map(item => Number(item.value?.[1]))
    .filter(Number.isFinite);

  if (values.length === 0) return null;

  if (strategy === "max") return Math.max(...values);

  return values[0];
}

function round(value) {
  return value === null ? null : Number(value.toFixed(2));
}

router.get("/", async (req, res) => {
  try {
    const queries = await Promise.all([
      queryPrometheus(
        '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])))'
      ),
      queryPrometheus(
        "100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)"
      ),
      queryPrometheus(
        '100 * (1 - node_filesystem_avail_bytes{mountpoint="/",fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{mountpoint="/",fstype!~"tmpfs|overlay"})'
      ),
      queryPrometheus('up{job="eop-linux-01"}')
    ]);

    const [cpu, memory, disk, availability] = queries;

    const online = getValue(availability) === 1;

    res.json({
      status: "success",
      source: "Prometheus",
      server: "eop-linux-01",
      instance: "192.168.64.2:9100",
      availability: {
        status:
          getValue(availability) === null
            ? "UNKNOWN"
            : online ? "ONLINE" : "OFFLINE",
        value: getValue(availability)
      },
      cpu: {
        value: round(getValue(cpu)),
        unit: "%"
      },
      memory: {
        value: round(getValue(memory)),
        unit: "%"
      },
      disk: {
        value: round(getValue(disk, "max")),
        unit: "%"
      },
      collectedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error("Metrics API error:", error.message);

    res.status(503).json({
      status: "error",
      message: "Unable to retrieve infrastructure metrics",
      details: error.message
    });
  }
});

module.exports = router;
