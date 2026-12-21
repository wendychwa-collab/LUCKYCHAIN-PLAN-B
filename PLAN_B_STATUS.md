# PLAN B implementation status

## Completed in the initial scaffold
- Private, separate repository.
- Existing Next.js frontend source copied from the approved frontend branch (49 text/config files).
- Dynamic brand label component; homepage and results page read the current brand from the PLAN B API.
- Independent lightweight Node API with health, brand settings, draft draw, and transaction confirmation endpoints.
- API validates one round, six distinct main numbers and a distinct special number in range 1–49.
- OWNER console at `/plan-b-admin` for brand configuration and manual result entry.
- Solidity publisher contract stores the brand, round, six main numbers, special number, Chinese description and timestamp. Draw mode and publisher address are not custom record/event fields.
- Wallet signing is initiated in the browser; no signing private key is stored by the API.

## Still required before a complete testnet demonstration
1. Install dependencies and run a clean Next.js build/typecheck.
2. Deploy the API and configure its persistent data volume.
3. Compile and test the Solidity contract, deploy to BNB testnet and configure the frontend contract address.
4. Verify transaction receipt and on-chain read-back, then show transaction hash and explorer URL on the public result page.
5. Run end-to-end tests for duplicate rounds, invalid numbers, brand edits and wallet rejection/retry.

## Important test limitations
- The API uses lightweight JSON-file persistence and is intended only for a single-instance test deployment with a persistent disk. It is not production database architecture.
- Optional `PLANB_ADMIN_TOKEN` hook is reserved for later admin authorization; do not expose the test API publicly without an access layer.
- A normal EVM transaction still exposes the transaction sender in the network transaction metadata even though publisher address is not stored in the custom draw record or event.
- Historical records retain the brand name used at the time of publication.
