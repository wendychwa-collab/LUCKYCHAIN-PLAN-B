# LUCKYCHAIN PLAN B

Separate manual-draw test project. This phase intentionally does not publish results on-chain.

## Phase 1 scope
- Free-tier testing only.
- OWNER enters draw data as PGP-encrypted text.
- The website stores the PGP public key.
- The OWNER's browser uses the matching private key to decrypt locally; private key/passphrase are never sent to the API.
- The OWNER confirms the decrypted six main numbers and special number, then schedules a draw.
- The homepage draw animation starts at the scheduled GMT+8 time and reveals the exact configured numbers.
- The results page lists scheduled and completed draws.
- No Remix, Solidity deployment, wallet connection, chain transaction, or transaction hash is required in this phase.

## Encrypted payload format
Encrypt this JSON text with the public key saved in the admin:

```json
{
  "round": "20261221",
  "mainNumbers": [3, 8, 16, 22, 31, 45],
  "specialNumber": 19
}
```

The six main numbers and special number must be seven distinct integers from 1 to 49. The schedule date/time is selected separately in the admin and interpreted as Asia/Shanghai (GMT+8).

## Local development
1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `apps/web/.env.local.example` to `apps/web/.env.local`.
4. Run `npm run dev`.
5. Open the web app and visit `/plan-b-admin` for OWNER setup.

The API defaults to port 4000 and the Next.js app uses its normal development port.

## API endpoints
- `GET /health`
- `GET /api/settings`
- `PUT /api/settings`
- `GET /api/draws`
- `GET /api/draws/next`
- `POST /api/draws`
- `POST /api/draws/:round/complete`

## Important test limitations
Free hosts may sleep or lose local file data. The browser animation only runs while a browser session is open; if no visitor has the homepage open at the scheduled time, the animation starts on the next visit. This is a visual/manual test system, not yet a tamper-resistant or production lottery system.

The dormant Solidity contract is not used by this phase.
