const { Pool } = require("pg");

const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || "eop_platform",
  user: process.env.DB_USER || process.env.USER,
  password: process.env.DB_PASSWORD || undefined
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL connection error:", err.message);
});

module.exports = pool;
