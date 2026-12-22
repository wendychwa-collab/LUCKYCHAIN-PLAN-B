# PLAN B implementation status

## Current test-version direction (2026-12-21)
- Free-tier testing only. No paid Render services, persistent disks, or paid infrastructure.
- No blockchain integration in this phase: no Remix, contract compilation/deployment, wallet signing, transaction hashes, or on-chain publishing.
- OWNER admin at `/plan-b-admin` supports editable brand name, PGP public-key storage, draw-time configuration, encrypted draw input, local PGP decryption, and scheduled draw creation.
- PGP private key and optional passphrase are entered only into the OWNER's browser and are not sent to the API. The API stores the public key only.
- The backend validates one round, six distinct main numbers and one distinct special number (all 1–49), and a future scheduled timestamp.
- Homepage polls the API for the next scheduled draw. When the scheduled timestamp arrives, the existing draw-stage animation reveals the exact six main numbers and special number in order.
- Results page shows scheduled/completed draw records; results are not marked complete until the frontend finishes revealing the seventh number.
- The old Solidity contract file is retained in the repository as dormant future work only. It is not part of the test flow.

## Current limitations
- Free hosting may sleep, restart, or lose local JSON-file data. Do not treat the free test deployment as reliable production infrastructure.
- The scheduled animation runs in a browser session. If nobody has the homepage open at the scheduled time, it will begin when a visitor next opens the page; the frontend cannot animate while no browser is running.
- Browser-side PGP decryption requires the matching private key. A public key alone cannot decrypt ciphertext.
- OWNER authentication and HTTPS deployment controls still need to be added before exposing the admin to the public internet.
- Legacy frontend pages outside the homepage, admin, and results archive may still contain old prototype content and have not all been converted to the new manual-draw API.

## Verification status
- GitHub Actions has started the updated CI workflow, but the latest run reports both jobs as failed. The connected GitHub interface did not provide job steps/logs, so the cause is not yet established.
- Do not treat the current code as a verified passing build or a deployed test site.

## Next verification steps
1. Diagnose the GitHub Actions job failure, then run API smoke tests and the Next.js production build.
2. Configure a free-tier API host and free-tier frontend host, with no paid resources.
3. Verify PGP key-pair matching, encrypted payload parsing, scheduled trigger, exact seven-number reveal, and result archive end to end.

## Isolated crypto-worker development (2026-12-21)

- A separate branch, feature/softhsm2-independent-crypto-worker, contains an isolated SoftHSM2 test worker.
- The worker accepts signed encrypted manifests from a local queue directory, checks the OWNER OpenPGP detached signature, waits for the signed releaseAt time, unwraps an AES-256-GCM content key through PKCS#11 RSA-OAEP-SHA256, validates the seven distinct numbers, and checks the SHA-256 commitment.
- A local provisioning script, test OWNER key generator, manifest preparation utility, unit tests, and SoftHSM end-to-end test were added.
- This branch has not been merged, deployed, or connected to the existing website API.
- No real OWNER private key, PIN, production draw data, or paid service is required or permitted in this test stage.
- SoftHSM2 is software emulation, not a physical HSM. Its token files and PIN remain on the same host; a host administrator or compromised host may bypass the worker timer and decrypt early. The time check is application logic, not a hardware-enforced release policy.
- GitHub Actions worker CI has failed on the latest visible runs. The connected GitHub interface did not expose the job logs; diagnostic artifact capture has been added, so test status remains unverified until a readable run passes.
- Next steps: diagnose and pass the SoftHSM integration test; then add an authenticated, private worker-to-API result handoff and replace the existing public plaintext draw-creation path. Do not expose the current API/admin publicly before that hardening.

## Follow-up validation work (2026-12-22)

- Corrected the PKCS#11 RSA-OAEP empty source-data parameter to NULL, matching the pkcs11js SoftHSM example.
- Provisioning now explicitly requests a sensitive private key and checks for both "always sensitive" and "never extractable" attributes before exporting the public key.
- The worker's released result now carries the original signed encrypted manifest so an independent client can verify the OWNER signature itself; the integration test now performs this independent signature and commitment check.
- Corrected a test assertion whose expected error text did not match the validation message.
- CI now uses Node.js 20 LTS and has a runner-start diagnostic step.
- A draft PR #1 was opened for review only: https://github.com/wendychwa-collab/LUCKYCHAIN-PLAN-B/pull/1. It is not merged.
- Latest observable GitHub Actions job for the earlier CI commit completed as failure with zero recorded steps and no downloadable job log. A rerun was requested. This is not evidence that the crypto tests themselves failed; the runner/job-start problem must be distinguished from test failures.
- Stage 1 is still NOT accepted: the SoftHSM end-to-end test must complete successfully in a real runner before API integration begins.

- Additional trust-root hardening: the worker now requires the OWNER public-key fingerprint to be pinned separately from the public-key file. The integration test generates and pins a disposable test fingerprint, and includes a negative test for a substituted fingerprint.
- The crypto worker has been removed from the root npm workspaces so the existing website/API dependency installation is unaffected during this isolated test phase.
- The worker's integration test also asserts that the queued manifest has no plaintext main/special number fields and that the released package includes the original signed manifest for independent verification.
