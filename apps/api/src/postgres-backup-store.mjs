import { Pool } from "pg";

/**
 * Minimal database access for the SoftHSM backup table.
 * Intentionally does not run app-state migrations or import legacy JSON:
 * restore must work before the application state exists.
 */
export async function createSoftHsmBackupStore({
  databaseUrl = process.env.DATABASE_URL
} = {}) {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for SoftHSM backup storage");
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 2,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
    keepAlive: true,
    ssl: process.env.PLANB_PG_SSL === "disable" ? false : { rejectUnauthorized: true },
    application_name: "planb-softhsm-backup"
  });
  try {
    await pool.query("SELECT 1");
    return {
      pool,
      close: () => pool.end()
    };
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }
}
