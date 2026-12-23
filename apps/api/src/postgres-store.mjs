import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const defaultMigrationsDir = resolve(moduleDir, "../migrations");

export async function createPostgresStore({
  databaseUrl = process.env.DATABASE_URL,
  migrationsDir = defaultMigrationsDir,
  legacyStatePath,
  defaultState
}) {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for PostgreSQL storage");
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: databaseUrl,
    max: Number(process.env.PLANB_PG_POOL_MAX || 5),
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    keepAlive: true,
    ssl: process.env.PLANB_PG_SSL === "disable" ? false : { rejectUnauthorized: true },
    application_name: "luckychain-plan-b-api"
  });

  try {
    await pool.query("SELECT 1");
    await pool.query(`CREATE TABLE IF NOT EXISTS planb_schema_migrations (
      version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const files = (await readdir(migrationsDir)).filter(name => /^\d+.*\.sql$/.test(name)).sort();
    for (const file of files) {
      const seen = await pool.query("SELECT 1 FROM planb_schema_migrations WHERE version = $1", [file]);
      if (seen.rowCount) continue;
      const sql = await readFile(join(migrationsDir, file), "utf8");
      await pool.query(sql);
      await pool.query("INSERT INTO planb_schema_migrations(version) VALUES ($1) ON CONFLICT DO NOTHING", [file]);
    }

    const stateRow = await pool.query("SELECT singleton FROM planb_app_state WHERE singleton = TRUE");
    if (!stateRow.rowCount) {
      let state = structuredClone(defaultState);
      if (legacyStatePath) {
        try {
          const raw = await readFile(legacyStatePath, "utf8");
          const parsed = JSON.parse(raw);
          state = {
            ...structuredClone(defaultState),
            ...parsed,
            settings: { ...defaultState.settings, ...(parsed.settings || {}) },
            draws: Array.isArray(parsed.draws) ? parsed.draws : [],
            payments: Array.isArray(parsed.payments) ? parsed.payments : [],
            tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
            settlements: Array.isArray(parsed.settlements) ? parsed.settlements : []
          };
          const counts = {
            draws: state.draws.length,
            payments: state.payments.length,
            tickets: state.tickets.length,
            settlements: state.settlements.length
          };
          await pool.query(
            "INSERT INTO planb_legacy_state_imports(sha256, raw_text, record_counts) VALUES ($1,$2,$3::jsonb) ON CONFLICT (sha256) DO NOTHING",
            [createHash("sha256").update(raw).digest("hex"), raw, JSON.stringify(counts)]
          );
        } catch (error) {
          if (error?.code !== "ENOENT") throw new Error("Legacy JSON import refused: " + error.message);
        }
      }
      await pool.query(
        "INSERT INTO planb_app_state(singleton,state,revision) VALUES (TRUE,$1::jsonb,1) ON CONFLICT (singleton) DO NOTHING",
        [JSON.stringify(state)]
      );
    }
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }

  async function loadState() {
    const result = await pool.query("SELECT state FROM planb_app_state WHERE singleton = TRUE");
    if (!result.rowCount) throw new Error("PostgreSQL application state row is missing");
    return result.rows[0].state;
  }

  async function saveState(state) {
    const result = await pool.query(
      "UPDATE planb_app_state SET state = $1::jsonb, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
      [JSON.stringify(state)]
    );
    if (!result.rowCount) throw new Error("PostgreSQL application state update failed");
    return Number(result.rows[0].revision);
  }

  async function withAdvisoryLock(task) {
    const client = await pool.connect();
    let locked = false;
    try {
      await client.query("SELECT pg_advisory_lock($1, $2)", [18743, 260123]);
      locked = true;
      return await task();
    } finally {
      if (locked) await client.query("SELECT pg_advisory_unlock($1, $2)", [18743, 260123]).catch(() => {});
      client.release();
    }
  }

  async function saveQueuedManifest(round, manifest) {
    await pool.query(
      `INSERT INTO draw_manifest_queue(round_id,manifest,status)
       VALUES ($1,$2::jsonb,'queued')
       ON CONFLICT (round_id) DO UPDATE SET manifest = EXCLUDED.manifest
       WHERE draw_manifest_queue.status = 'queued'`,
      [String(round), JSON.stringify(manifest)]
    );
  }

  async function listQueuedManifests() {
    const result = await pool.query("SELECT round_id, manifest FROM draw_manifest_queue WHERE status = 'queued' ORDER BY queued_at");
    return result.rows;
  }

  async function saveReleaseRecord(round, version, record) {
    await pool.query(
      `INSERT INTO draw_release_records(round_id,version,release_record,released_at)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (round_id,version) DO NOTHING`,
      [String(round), Number(version), JSON.stringify(record), record.releasedAt]
    );
    await pool.query(
      "UPDATE draw_manifest_queue SET status = 'released', released_at = $2 WHERE round_id = $1",
      [String(round), record.releasedAt]
    );
  }

  async function getReleaseRecord(round, version = 1) {
    const result = await pool.query(
      "SELECT release_record FROM draw_release_records WHERE round_id = $1 AND version = $2",
      [String(round), Number(version)]
    );
    return result.rows[0]?.release_record || null;
  }

  async function appendAudit(event) {
    await pool.query("INSERT INTO planb_audit_log(event) VALUES ($1::jsonb)", [JSON.stringify(event)]);
  }

  async function restoreQueuedFiles(queueDir) {
    const rows = await listQueuedManifests();
    await mkdir(queueDir, { recursive: true, mode: 0o700 });
    for (const row of rows) {
      const target = join(queueDir, String(row.round_id) + ".json");
      try {
        await readFile(target, "utf8");
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
        await writeFile(target, JSON.stringify(row.manifest, null, 2), { flag: "wx", mode: 0o600 });
      }
    }
    return rows.length;
  }

  return {
    pool,
    loadState,
    saveState,
    withAdvisoryLock,
    saveQueuedManifest,
    listQueuedManifests,
    saveReleaseRecord,
    getReleaseRecord,
    appendAudit,
    restoreQueuedFiles,
    close: () => pool.end()
  };
}
