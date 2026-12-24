import { createHash, randomUUID } from "node:crypto";
import { DRAW_RULES_VERSION, reconcileTicket } from "./settlement.mjs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const defaultMigrationsDir = resolve(moduleDir, "../migrations");

export function multiplyAtomicByMultiplier(amountAtomic, multiplier) {
  const value = String(multiplier || "");
  if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(value)) throw new Error("Prize multiplier is invalid");
  const [whole, fraction = ""] = value.split(".");
  const scale = 10n ** BigInt(fraction.length);
  const multiplierScaled = BigInt(whole) * scale + BigInt(fraction || "0");
  return ((BigInt(amountAtomic) * multiplierScaled + scale / 2n) / scale).toString();
}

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
          if (error?.code === "ENOENT" && process.env.PLANB_ALLOW_EMPTY_STATE_INIT !== "true") {
            throw new Error("Legacy JSON state file is missing; refusing to initialize an empty PostgreSQL state. Export and verify the original state first, or explicitly opt into a brand-new empty staging environment with PLANB_ALLOW_EMPTY_STATE_INIT=true.");
          }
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
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "UPDATE planb_app_state SET state = $1::jsonb, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
        [JSON.stringify(state)]
      );
      if (!result.rowCount) throw new Error("PostgreSQL application state update failed");

      const persistedRoundIds = new Set();
      for (const draw of state.draws || []) {
        if (!draw.round || !Number.isFinite(Date.parse(draw.scheduledAt || ""))) continue;
        await client.query(
          `INSERT INTO draw_rounds(round_id,scheduled_at,state,current_release_version)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (round_id) DO UPDATE SET
             scheduled_at = EXCLUDED.scheduled_at,
             state = CASE WHEN draw_rounds.state = 'correction_pending' THEN draw_rounds.state ELSE EXCLUDED.state END,
             current_release_version = GREATEST(COALESCE(draw_rounds.current_release_version,1),COALESCE(EXCLUDED.current_release_version,1)),
             updated_at = now()`,
          [String(draw.round), draw.scheduledAt, draw.status === "completed" ? "released" : "scheduled", Number(draw.releaseVersion || 1)]
        );
        persistedRoundIds.add(String(draw.round));
      }

      // A single on-chain payment may fund multiple ticket rows. Keep transaction
      // uniqueness in draw_payments rather than on draw_tickets.payment_tx_hash.
      for (const payment of state.payments || []) {
        const txHash = String(payment.txHash || "").toLowerCase();
        if (!txHash) continue;
        const ticketIds = Array.isArray(payment.ticketIds)
          ? payment.ticketIds.map(String)
          : payment.ticketId ? [String(payment.ticketId)] : [];
        if (!ticketIds.length) continue;
        const verifiedAt = Number.isFinite(Date.parse(payment.createdAt || payment.verifiedAt || ""))
          ? new Date(payment.createdAt || payment.verifiedAt).toISOString()
          : new Date().toISOString();
        const paymentValues = [
          txHash,
          String(payment.wallet || "legacy-unbound").toLowerCase(),
          Number(payment.chainId || 97),
          String(payment.amountWei || "0"),
          String(payment.currency || "tBNB"),
          payment.quoteId ? String(payment.quoteId) : null,
          ticketIds,
          verifiedAt
        ];
        const insertedPayment = await client.query(
          `INSERT INTO draw_payments(
            tx_hash,wallet_address,chain_id,amount_atomic,currency_code,quote_id,ticket_ids,verified_at,created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)
          ON CONFLICT (tx_hash) DO NOTHING RETURNING tx_hash`,
          paymentValues
        );
        if (!insertedPayment.rowCount) {
          const existingPayment = await client.query(
            `SELECT wallet_address,chain_id,amount_atomic,currency_code,quote_id,ticket_ids
             FROM draw_payments WHERE tx_hash = $1 FOR UPDATE`,
            [txHash]
          );
          const row = existingPayment.rows[0];
          const sameTicketIds = row && JSON.stringify(row.ticket_ids || []) === JSON.stringify(ticketIds);
          if (!row ||
              String(row.wallet_address).toLowerCase() !== paymentValues[1] ||
              Number(row.chain_id) !== paymentValues[2] ||
              String(row.amount_atomic) !== paymentValues[3] ||
              String(row.currency_code) !== paymentValues[4] ||
              (row.quote_id || null) !== paymentValues[5] ||
              !sameTicketIds) {
            throw new Error("Payment transaction hash is already bound to a different order; refusing partial ticket persistence");
          }
        }
      }

      for (const ticket of state.tickets || []) {
        const payment = ticket.payment || {};
        const ticketId = String(ticket.ticketId || "");
        if (!ticketId) continue;
        if (!Array.isArray(ticket.mainNumbers) || ticket.mainNumbers.length !== 6 ||
            ticket.mainNumbers.some(number => !Number.isInteger(number) || number < 1 || number > 49) ||
            !Number.isInteger(ticket.specialNumber) || ticket.specialNumber < 1 || ticket.specialNumber > 49 ||
            ticket.mainNumbers.includes(ticket.specialNumber)) continue;
        const wallet = String(payment.wallet || "legacy-unbound").toLowerCase();
        const txHash = String(payment.txHash || ("legacy:" + ticketId)).toLowerCase();
        const rawPaidAt = ticket.createdAt || payment.verifiedAt || "";
        const paidAt = Number.isFinite(Date.parse(rawPaidAt)) ? new Date(rawPaidAt).toISOString() : new Date().toISOString();
        await client.query(
          `INSERT INTO draw_tickets(
            ticket_id,wallet_address,round_id,main_numbers,special_number,stake_atomic,currency_code,
            odds_snapshot,rules_version,payment_tx_hash,payment_chain_id,payment_verified_at,created_at,prize_rule_version
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14)
          ON CONFLICT (ticket_id) DO NOTHING`,
          [
            ticketId, wallet, ticket.round && persistedRoundIds.has(String(ticket.round)) ? String(ticket.round) : null,
            ticket.mainNumbers || [], ticket.specialNumber,
            String(payment.amountWei || "0"), String(payment.currency || "unknown"),
            JSON.stringify(ticket.oddsSnapshot || { status: "payout-odds-not-configured" }),
            String(ticket.rulesVersion || "legacy-unavailable"), txHash,
            Number(payment.chainId || 0), paidAt, paidAt,
            Number.isInteger(ticket.prizeRuleVersion) ? ticket.prizeRuleVersion : null
          ]
        );
      }

      for (const settlement of state.settlements || []) {
        const ticketExists = await client.query("SELECT 1 FROM draw_tickets WHERE ticket_id = $1", [String(settlement.ticketId)]);
        if (!ticketExists.rowCount) continue;
        const release = await client.query(
          "SELECT id FROM draw_release_versions WHERE round_id = $1 AND version = $2",
          [String(settlement.round), Number(settlement.drawVersion || 1)]
        );
        if (!release.rowCount) continue;
        await client.query(
          `INSERT INTO ticket_reconciliations(
            id,ticket_id,round_id,release_id,release_version,rules_version,
            matched_main_numbers,special_matched,prize_level,idempotency_key,prize_rule_version,reconciled_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            settlement.id || randomUUID(), String(settlement.ticketId), String(settlement.round),
            release.rows[0].id, Number(settlement.drawVersion || 1), String(settlement.rulesVersion),
            settlement.matchedMainNumbers || [], Boolean(settlement.specialMatched),
            String(settlement.prizeLevel || "NONE"), String(settlement.idempotencyKey),
            Number.isInteger(settlement.prizeRuleVersion) ? settlement.prizeRuleVersion : null,
            settlement.settledAt || new Date().toISOString()
          ]
        );
      }
      await client.query("COMMIT");
      return Number(result.rows[0].revision);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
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

  async function queueCorrection({ round, fromVersion, toVersion, reason, manifest, actorId }) {
    const client = await pool.connect();
    const requestId = randomUUID();
    try {
      await client.query("BEGIN");
      const roundRow = await client.query(
        "SELECT current_release_version FROM draw_rounds WHERE round_id = $1 FOR UPDATE",
        [String(round)]
      );
      if (!roundRow.rowCount || Number(roundRow.rows[0].current_release_version || 0) !== Number(fromVersion)) {
        throw Object.assign(new Error("The current published draw version changed; reload before submitting a correction"), { statusCode: 409 });
      }
      const priorRelease = await client.query(
        "SELECT 1 FROM draw_release_versions WHERE round_id = $1 AND version = $2",
        [String(round), Number(fromVersion)]
      );
      if (!priorRelease.rowCount) throw Object.assign(new Error("The superseded draw version does not exist"), { statusCode: 409 });
      const request = await client.query(
        `INSERT INTO draw_correction_requests(
          id,round_id,from_version,to_version,reason,manifest_digest,manifest,requested_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8) RETURNING id`,
        [requestId, String(round), Number(fromVersion), Number(toVersion), String(reason).trim(),
          String(manifest.commitment.value), JSON.stringify(manifest), String(actorId)]
      );
      await client.query(
        "INSERT INTO draw_correction_events(id,request_id,event_type,actor_id,reason) VALUES ($1,$2,'submitted',$3,$4)",
        [randomUUID(), request.rows[0].id, String(actorId), String(reason).trim()]
      );
      await client.query(
        `INSERT INTO draw_manifest_queue(round_id,release_version,manifest,status)
         VALUES ($1,$2,$3::jsonb,'queued')`,
        [String(round), Number(toVersion), JSON.stringify(manifest)]
      );
      await client.query(
        "INSERT INTO draw_correction_events(id,request_id,event_type,actor_id) VALUES ($1,$2,'queued',$3)",
        [randomUUID(), request.rows[0].id, String(actorId)]
      );
      await client.query(
        "UPDATE draw_rounds SET state = 'correction_pending', updated_at = now() WHERE round_id = $1",
        [String(round)]
      );
      const stateResult = await client.query("SELECT state FROM planb_app_state WHERE singleton = TRUE FOR UPDATE");
      const state = stateResult.rows[0].state;
      const draw = (state.draws || []).find(item => String(item.round) === String(round));
      if (!draw) throw Object.assign(new Error("The draw state row is missing; refusing correction"), { statusCode: 409 });
      draw.correctionPending = true;
      draw.correctionRequestId = requestId;
      await client.query(
        "UPDATE planb_app_state SET state = $1::jsonb, revision = revision + 1, updated_at = now() WHERE singleton = TRUE",
        [JSON.stringify(state)]
      );
      await client.query("COMMIT");
      return { id: requestId, round: String(round), fromVersion: Number(fromVersion), toVersion: Number(toVersion) };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function saveQueuedManifest(round, manifest) {
    const version = Number(manifest.releaseVersion || 1);
    await pool.query(
      `INSERT INTO draw_rounds(round_id,scheduled_at,state,current_release_version)
       VALUES ($1,$2,'scheduled',1)
       ON CONFLICT (round_id) DO NOTHING`,
      [String(round), manifest.releaseAt]
    );
    await pool.query(
      `INSERT INTO draw_manifest_queue(round_id,release_version,manifest,status)
       VALUES ($1,$2,$3::jsonb,'queued')
       ON CONFLICT (round_id,release_version) DO UPDATE SET manifest = EXCLUDED.manifest
       WHERE draw_manifest_queue.status = 'queued'`,
      [String(round), version, JSON.stringify(manifest)]
    );
  }

  async function rejectQueuedManifest(round, version = 1) {
    await pool.query(
      "UPDATE draw_manifest_queue SET status = 'rejected' WHERE round_id = $1 AND release_version = $2 AND status = 'queued'",
      [String(round), Number(version)]
    );
  }

  async function listQueuedManifests() {
    const result = await pool.query("SELECT round_id, release_version, manifest FROM draw_manifest_queue WHERE status = 'queued' ORDER BY queued_at");
    return result.rows;
  }

  async function saveReleaseRecord(round, version, record) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO draw_rounds(round_id,scheduled_at,state,current_release_version)
         VALUES ($1,$2,'released',$3)
         ON CONFLICT (round_id) DO UPDATE SET state = 'released',
           current_release_version = GREATEST(COALESCE(draw_rounds.current_release_version,1),EXCLUDED.current_release_version),
           updated_at = now()`,
        [String(round), record.scheduledAt, Number(version)]
      );
      await client.query(
        `INSERT INTO draw_release_versions(
          id,round_id,version,supersedes_version,manifest_digest,owner_signature_fingerprint,
          main_numbers,special_number,released_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (round_id,version) DO NOTHING`,
        [
          randomUUID(), String(round), Number(version), Number(version) > 1 ? Number(version) - 1 : null,
          String(record.commitment), String(process.env.OWNER_PUBLIC_KEY_FINGERPRINT || "fingerprint-not-configured"),
          record.mainNumbers, record.specialNumber, record.releasedAt
        ]
      );
      const versionCheck = await client.query(
        `SELECT manifest_digest,main_numbers,special_number,released_at,supersedes_version
         FROM draw_release_versions WHERE round_id = $1 AND version = $2`,
        [String(round), Number(version)]
      );
      const storedVersion = versionCheck.rows[0];
      if (!storedVersion || storedVersion.manifest_digest !== String(record.commitment) ||
          JSON.stringify(storedVersion.main_numbers.map(Number)) !== JSON.stringify(record.mainNumbers) ||
          Number(storedVersion.special_number) !== Number(record.specialNumber) ||
          new Date(storedVersion.released_at).toISOString() !== new Date(record.releasedAt).toISOString() ||
          (storedVersion.supersedes_version == null ? null : Number(storedVersion.supersedes_version)) !==
            (Number(version) > 1 ? Number(version) - 1 : null)) {
        throw new Error("A conflicting immutable draw release version already exists");
      }
      await client.query(
        `INSERT INTO draw_release_records(round_id,version,release_record,released_at)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (round_id,version) DO NOTHING`,
        [String(round), Number(version), JSON.stringify(record), record.releasedAt]
      );
      const recordCheck = await client.query(
        `SELECT release_record = $3::jsonb AS same_record
         FROM draw_release_records WHERE round_id = $1 AND version = $2`,
        [String(round), Number(version), JSON.stringify(record)]
      );
      if (recordCheck.rows[0]?.same_record !== true) {
        throw new Error("A conflicting immutable released draw record already exists");
      }
      const queuedManifest = await client.query(
        "SELECT manifest = $3::jsonb AS same_manifest FROM draw_manifest_queue WHERE round_id = $1 AND release_version = $2",
        [String(round), Number(version), JSON.stringify(record.signedManifest || {})]
      );
      if ((Number(version) > 1 && !queuedManifest.rowCount) ||
          (queuedManifest.rowCount && queuedManifest.rows[0].same_manifest !== true)) {
        throw new Error("Released manifest does not match the immutable queued manifest");
      }
      await client.query(
        "UPDATE draw_manifest_queue SET status = 'released', released_at = $3 WHERE round_id = $1 AND release_version = $2",
        [String(round), Number(version), record.releasedAt]
      );
      await client.query(
        "UPDATE draw_rounds SET state = 'released', current_release_version = $2, updated_at = now() WHERE round_id = $1",
        [String(round), Number(version)]
      );
      if (Number(version) > 1) {
        const correction = await client.query(
          "SELECT id FROM draw_correction_requests WHERE round_id = $1 AND to_version = $2",
          [String(round), Number(version)]
        );
        if (!correction.rowCount) throw new Error("Correction release has no immutable correction request");
        await client.query(
          "INSERT INTO draw_correction_events(id,request_id,event_type,actor_id) VALUES ($1,$2,'released','softhsm-worker') ON CONFLICT (request_id,event_type) DO NOTHING",
          [randomUUID(), correction.rows[0].id]
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function getActivePrizeRule() {
    const result = await pool.query(
      "SELECT version,effective_at,rule_payload FROM prize_rule_versions WHERE effective_at <= now() ORDER BY effective_at DESC,version DESC LIMIT 1"
    );
    const row = result.rows[0];
    return row ? { version: Number(row.version), effectiveAt: row.effective_at, rulePayload: row.rule_payload } : null;
  }

  async function getLatestPrizeRule() {
    const result = await pool.query(
      "SELECT version,effective_at,rule_payload FROM prize_rule_versions ORDER BY version DESC LIMIT 1"
    );
    const row = result.rows[0];
    return row ? { version: Number(row.version), effectiveAt: row.effective_at, rulePayload: row.rule_payload } : null;
  }

  async function createPrizeRuleVersion({ firstPrizeMultiplier, secondPrizeMultiplier, actorId }) {
    const first = String(firstPrizeMultiplier || "");
    const second = String(secondPrizeMultiplier || "");
    if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(first) || !/^\d{1,12}(?:\.\d{1,8})?$/.test(second) ||
        Number(first) <= 0 || Number(second) <= 0) {
      throw Object.assign(new Error("Both prize multipliers must be positive decimals with up to 8 decimal places"), { statusCode: 400 });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const next = await client.query("SELECT COALESCE(MAX(version),0) + 1 AS version FROM prize_rule_versions");
      const version = Number(next.rows[0].version);
      const rulePayload = {
        calculation: "stake-atomic-times-multiplier-rounded-half-up",
        currency: "tBNB",
        firstPrizeMultiplier: first,
        secondPrizeMultiplier: second
      };
      await client.query(
        "INSERT INTO prize_rule_versions(id,version,effective_at,rule_payload,created_by) VALUES ($1,$2,now(),$3::jsonb,$4)",
        [randomUUID(), version, JSON.stringify(rulePayload), String(actorId)]
      );
      await client.query("COMMIT");
      return { version, effectiveAt: new Date().toISOString(), rulePayload };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function getReleaseRecord(round, version = 1) {
    const result = await pool.query(
      "SELECT release_record FROM draw_release_records WHERE round_id = $1 AND version = $2",
      [String(round), Number(version)]
    );
    return result.rows[0]?.release_record || null;
  }

  async function reconcileRound(round, version, releaseRecord) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const release = await client.query(
        "SELECT id FROM draw_release_versions WHERE round_id = $1 AND version = $2",
        [String(round), Number(version)]
      );
      if (!release.rowCount) throw new Error("Cannot reconcile a draw without a persisted immutable release version");
      const ticketRows = await client.query(
        "SELECT ticket_id,round_id,main_numbers,special_number,created_at,stake_atomic,currency_code,odds_snapshot,rules_version,prize_rule_version FROM draw_tickets WHERE round_id = $1 ORDER BY created_at,ticket_id",
        [String(round)]
      );
      const stateResult = await client.query("SELECT state FROM planb_app_state WHERE singleton = TRUE FOR UPDATE");
      const state = stateResult.rows[0].state;
      state.settlements = Array.isArray(state.settlements) ? state.settlements : [];
      const known = new Set(state.settlements.map(item => item.idempotencyKey));
      let insertedCount = 0;
      for (const row of ticketRows.rows) {
        const result = reconcileTicket({
          ticketId: row.ticket_id,
          round: String(row.round_id),
          mainNumbers: row.main_numbers.map(Number),
          specialNumber: Number(row.special_number)
        }, {
          round: String(round),
          version: Number(version),
          status: "completed",
          mainNumbers: releaseRecord.mainNumbers,
          specialNumber: releaseRecord.specialNumber
        }, String(row.rules_version || DRAW_RULES_VERSION));
        const inserted = await client.query(
          `INSERT INTO ticket_reconciliations(
            id,ticket_id,round_id,release_id,release_version,rules_version,
            matched_main_numbers,special_matched,prize_level,idempotency_key,prize_rule_version,reconciled_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
          ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
          [
            randomUUID(), result.ticketId, result.round, release.rows[0].id, result.drawVersion,
            result.rulesVersion, result.matchedMainNumbers, result.specialMatched,
            result.prizeLevel, result.idempotencyKey,
            row.prize_rule_version == null ? null : Number(row.prize_rule_version)
          ]
        );
        const reconciliation = inserted.rowCount
          ? inserted.rows[0]
          : (await client.query("SELECT id FROM ticket_reconciliations WHERE idempotency_key = $1", [result.idempotencyKey])).rows[0];
        if (Number(version) > 1 && reconciliation?.id) {
          const previousCredits = await client.query(
            `SELECT id,amount_atomic,currency_code FROM prize_ledger_entries
             WHERE ticket_id = $1 AND entry_type = 'PRIZE_CREDIT'
               AND reconciliation_id IN (
                 SELECT id FROM ticket_reconciliations WHERE round_id = $2 AND release_version < $3
               )`,
            [result.ticketId, String(round), Number(version)]
          );
          for (const credit of previousCredits.rows) {
            await client.query(
              `INSERT INTO prize_ledger_entries(
                id,ticket_id,reconciliation_id,entry_type,amount_atomic,currency_code,idempotency_key,reverses_entry_id
              ) VALUES ($1,$2,$3,'REVERSAL',$4,$5,$6,$7)
              ON CONFLICT (reverses_entry_id) WHERE reverses_entry_id IS NOT NULL DO NOTHING`,
              [
                randomUUID(), result.ticketId, reconciliation.id,
                (-BigInt(credit.amount_atomic)).toString(), credit.currency_code,
                "reversal:" + credit.id + ":" + release.rows[0].id, credit.id
              ]
            );
          }
        }
        let payoutAmountAtomic = null;
        let payoutStatus = result.isWinner ? "pending-prize-amount-rule" : "no-prize";
        const oddsSnapshot = row.odds_snapshot || {};
        const multiplier = result.prizeLevel === "FIRST"
          ? oddsSnapshot.firstPrizeMultiplier
          : result.prizeLevel === "SECOND" ? oddsSnapshot.secondPrizeMultiplier : null;
        if (result.isWinner && multiplier) {
          payoutAmountAtomic = multiplyAtomicByMultiplier(row.stake_atomic, multiplier);
          await client.query(
            `INSERT INTO prize_ledger_entries(
              id,ticket_id,reconciliation_id,entry_type,amount_atomic,currency_code,idempotency_key
            ) VALUES ($1,$2,$3,'PRIZE_CREDIT',$4,$5,$6)
            ON CONFLICT (idempotency_key) DO NOTHING`,
            [
              randomUUID(), result.ticketId, reconciliation.id, payoutAmountAtomic,
              row.currency_code, "prize-credit:" + result.idempotencyKey
            ]
          );
          payoutStatus = "credited-testnet-ledger";
        }
        if (inserted.rowCount && !known.has(result.idempotencyKey)) {
          state.settlements.push({
            ...result,
            settledAt: new Date().toISOString(),
            payoutStatus,
            payoutAmountAtomic,
            payoutCurrency: row.currency_code,
            prizeRuleVersion: row.prize_rule_version == null ? null : Number(row.prize_rule_version)
          });
          known.add(result.idempotencyKey);
          insertedCount += 1;
        }
      }
      const draw = (state.draws || []).find(item => String(item.round) === String(round));
      if (draw) {
        draw.status = "completed";
        draw.releaseVersion = Number(version);
        draw.completedAt = releaseRecord.releasedAt;
        draw.correctionPending = false;
      }
      await client.query(
        "UPDATE planb_app_state SET state = $1::jsonb, revision = revision + 1, updated_at = now() WHERE singleton = TRUE",
        [JSON.stringify(state)]
      );
      await client.query(
        "UPDATE draw_rounds SET state = 'released', current_release_version = $2, updated_at = now() WHERE round_id = $1",
        [String(round), Number(version)]
      );
      if (Number(version) > 1) {
        const correction = await client.query(
          "SELECT id FROM draw_correction_requests WHERE round_id = $1 AND to_version = $2",
          [String(round), Number(version)]
        );
        if (correction.rowCount) {
          await client.query(
            "INSERT INTO draw_correction_events(id,request_id,event_type,actor_id) VALUES ($1,$2,'reconciled','settlement-worker') ON CONFLICT (request_id,event_type) DO NOTHING",
            [randomUUID(), correction.rows[0].id]
          );
        }
      }
      await client.query("COMMIT");
      return { round: String(round), version: Number(version), ticketCount: ticketRows.rowCount, insertedCount };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function appendAudit(event) {
    await pool.query("INSERT INTO planb_audit_log(event) VALUES ($1::jsonb)", [JSON.stringify(event)]);
  }

  async function importQueueFiles(queueDir) {
    let files = [];
    try { files = (await readdir(queueDir)).filter(name => /^\d{1,32}(?:\.v\d+)?\.json$/.test(name)); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
    for (const file of files) {
      const manifest = JSON.parse(await readFile(join(queueDir, file), "utf8"));
      await saveQueuedManifest(String(manifest.round), manifest);
    }
    return files.length;
  }

  async function restoreQueuedFiles(queueDir) {
    const rows = await listQueuedManifests();
    await mkdir(queueDir, { recursive: true, mode: 0o700 });
    for (const row of rows) {
      const target = join(queueDir, Number(row.release_version) > 1
        ? String(row.round_id) + ".v" + String(row.release_version) + ".json"
        : String(row.round_id) + ".json");
      try {
        await readFile(target, "utf8");
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
        await writeFile(target, JSON.stringify(row.manifest, null, 2), { flag: "wx", mode: 0o600 });
      }
    }
    return rows.length;
  }

  const initialState = await loadState();
  await saveState(initialState);

  return {
    pool,
    loadState,
    saveState,
    withAdvisoryLock,
    queueCorrection,
    saveQueuedManifest,
    rejectQueuedManifest,
    listQueuedManifests,
    saveReleaseRecord,
    reconcileRound,
    getActivePrizeRule,
    getLatestPrizeRule,
    createPrizeRuleVersion,
    getReleaseRecord,
    appendAudit,
    importQueueFiles,
    restoreQueuedFiles,
    close: () => pool.end()
  };
}
