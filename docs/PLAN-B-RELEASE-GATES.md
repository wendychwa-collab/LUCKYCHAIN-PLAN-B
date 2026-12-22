# PLAN B staged release gates

This document is the acceptance checklist for the current API/Worker hardening PR. Passing a stage means the listed checks passed on the referenced commit; later commits still require CI revalidation.

## 1. API → Worker → SoftHSM integration

- [x] API accepts only OWNER-signed encrypted manifests.
- [x] Worker starts as an API-managed child process.
- [x] Worker reports ready only after SoftHSM token login and key lookup succeed.
- [x] Signed release time is enforced.
- [x] HSM performs the RSA private operation without exporting the private key.
- [x] Worker validates the draw and commitment, then writes a release record.
- [x] API independently verifies the OWNER signature and commitment before reporting completion.
- [x] Independent Worker release test and API end-to-end test passed on the latest validated PR head `e9ef2df556ba71a40bed1ac94ee3e2371463bfa8`.

Evidence: [Latest Crypto Worker CI run 51015732638](https://github.com/wendychwa-collab/LUCKYCHAIN-PLAN-B/actions/runs/51015732638).

## 2. Web ↔ API contract

- [x] Homepage no longer sends an unauthenticated redundant completion POST; it refreshes the next-draw endpoint, which syncs verified releases.
- [x] API draw-list response includes the configured brand name expected by the results page.
- [x] API smoke tests cover the brand mapping, write authorization, plaintext rejection, duplicate rounds, and body-size limit.
- [x] Web production build and API smoke tests passed on the latest validated PR head `e9ef2df556ba71a40bed1ac94ee3e2371463bfa8`.

Evidence: [Latest PLAN B CI run 51015732466](https://github.com/wendychwa-collab/LUCKYCHAIN-PLAN-B/actions/runs/51015732466).

## 3. Security controls

- [x] API rejects admin tokens shorter than 32 bytes.
- [x] Admin writes require a bearer token; missing/invalid token is rejected.
- [x] API rejects plaintext draw submissions.
- [x] Saved browser PGP public key must match the server-pinned OWNER fingerprint.
- [x] OWNER detached signatures are checked against a pinned public-key fingerprint.
- [x] API request body is limited to 1 MiB by byte count.
- [x] Browser content key is cleared in a `finally` block on success and failure.
- [x] API no longer returns raw internal exception messages for 5xx responses.
- [ ] Complete a production-grade identity/session design, rate limiting, audit retention, and external security review.

## 4. Reliability and recovery

- [x] Worker uses bounded exponential retry backoff for transient failures.
- [x] Worker writes release files through unique temporary files and atomic rename.
- [x] Worker recovers if the release file was committed but the queue marker was not renamed before a process stop.
- [x] API serializes state mutations to prevent concurrent requests from overwriting each other's draw records.
- [x] Concurrent distinct-round submission test passed on commit `c77723f8a4ae46d116608e52dfdf59b5db2fc3cc`.
- [x] Crash-recovery scenario passed in the SoftHSM integration test on commit `e9ef2df556ba71a40bed1ac94ee3e2371463bfa8`.
- [ ] Add durable transactional queue/state storage, multi-instance locking, dead-letter/quarantine handling, and an automatic process supervisor.

Evidence: [Latest Crypto Worker CI run 51015732638](https://github.com/wendychwa-collab/LUCKYCHAIN-PLAN-B/actions/runs/51015732638).

## 5. Deployment gate

- [x] Latest PR head passes both workflows: [PLAN B CI](https://github.com/wendychwa-collab/LUCKYCHAIN-PLAN-B/actions/runs/51015732466) and [Crypto Worker CI](https://github.com/wendychwa-collab/LUCKYCHAIN-PLAN-B/actions/runs/51015732638).
- [ ] Review all remaining PR changes and security-sensitive code.
- [ ] Configure persistent storage and backup/restore testing.
- [ ] Configure production-grade OWNER authentication, rate limits, audit logs, monitoring, alerting, and process supervision.
- [ ] Verify the chosen production HSM's PKCS#11 capabilities and run hardware-backed integration tests.
- [ ] Complete deployment rehearsal and rollback test.
- [ ] Only then approve merge and production deployment.

**Current rule:** this PR remains unmerged and is not production-deployable. SoftHSM2 is software emulation, and the current file-backed single-instance API/Worker setup is a test implementation.
