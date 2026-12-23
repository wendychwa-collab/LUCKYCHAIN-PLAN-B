import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPostgresStore } from "../src/postgres-store.mjs";

const databaseUrl = process.env.PLANB_TEST_DATABASE_URL || "";
const runPointerIntegration = process.env.PLANB_RUN_POINTER_INTEGRATION === "true";

test("generic state sync cannot promote an unapproved draw release candidate", { skip: !databaseUrl || !runPointerIntegration }, async t => {
  const store = await createPostgresStore({
    databaseUrl,
    defaultState: { settings: {}, draws: [], payments: [], tickets: [], settlements: [] }
  });
  t.after(() => store.close());

  const round = "POINTER-" + randomUUID().replaceAll("-", "");
  const scheduledRound = "SCHEDULED-" + randomUUID().replaceAll("-", "");
  const firstId = randomUUID();
  const candidateId = randomUUID();
  await store.pool.query(
    "INSERT INTO draw_rounds(round_id,scheduled_at,state,current_release_version) VALUES($1,now(),'scheduled',NULL)",
    [round]
  );
  await store.pool.query(
    `INSERT INTO draw_release_versions(
      id,round_id,version,supersedes_version,manifest_digest,owner_signature_fingerprint,
      main_numbers,special_number,released_at
    ) VALUES
      ($1,$2,1,NULL,'candidate-v1','synthetic-fingerprint',ARRAY[1,2,3,4,5,6]::smallint[],7,now()),
      ($3,$2,2,1,'candidate-v2','synthetic-fingerprint',ARRAY[1,2,3,4,5,8]::smallint[],9,now())`,
    [firstId, round, candidateId]
  );

  assert.equal(await store.getCurrentReleaseVersion(round), null);
  assert.equal(await store.getReleaseRecord(round, 2), null,
    "a version row without an immutable release record is not a published result");
  await assert.rejects(
    () => store.pool.query("UPDATE draw_rounds SET current_release_version=1 WHERE round_id=$1", [round]),
    /draw_rounds_current_release_record_fk|foreign key/i
  );
  assert.equal(await store.getCurrentReleaseVersion(round), null,
    "the database must reject a pointer to a candidate-only version");
  await store.pool.query(
    "INSERT INTO draw_release_records(round_id,version,release_record,released_at) VALUES($1,1,$2::jsonb,now())",
    [round, JSON.stringify({ releaseVersion: 1, synthetic: true })]
  );
  await store.pool.query(
    "UPDATE draw_rounds SET state='released',current_release_version=1 WHERE round_id=$1",
    [round]
  );
  assert.equal(await store.getCurrentReleaseVersion(round), 1,
    "the pointer may advance only after the immutable release record exists");

  const versionTwoRecord = {
    round,
    releaseVersion: 2,
    mainNumbers: [1, 2, 3, 4, 5, 8],
    specialNumber: 9,
    releasedAt: new Date().toISOString()
  };
  await store.pool.query(
    "INSERT INTO draw_release_records(round_id,version,release_record,released_at) VALUES($1,2,$2::jsonb,now())",
    [round, JSON.stringify(versionTwoRecord)]
  );
  await assert.rejects(
    () => store.reconcileRound(round, 2, versionTwoRecord),
    /correction request/i
  );
  assert.equal(await store.getCurrentReleaseVersion(round), 1,
    "a later version without an immutable correction request must not replace the current release");

  const state = await store.loadState();
  state.draws.push({
    round, scheduledAt: new Date().toISOString(), status: "completed",
    releaseVersion: 2, mainNumbers: [1,2,3,4,5,8], specialNumber: 9
  });
  state.draws.push({
    round: scheduledRound, scheduledAt: new Date().toISOString(), status: "scheduled"
  });
  await store.saveState(state);

  assert.equal(await store.getCurrentReleaseVersion(round), 1,
    "generic application-state persistence must not advance the authoritative release pointer");
  assert.equal(await store.getCurrentReleaseVersion(scheduledRound), null,
    "scheduled rounds must not claim release version 1 before a signed release exists");
});
