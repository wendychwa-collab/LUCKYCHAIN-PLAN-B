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
    "INSERT INTO draw_rounds(round_id,scheduled_at,state,current_release_version) VALUES($1,now(),'released',1)",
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

  assert.equal(await store.getCurrentReleaseVersion(round), 1);
  assert.equal(await store.getReleaseRecord(round, 2), null,
    "a version row without an immutable release record is not a published result");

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
