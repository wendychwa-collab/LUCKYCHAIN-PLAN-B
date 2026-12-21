# LUCKYCHAIN PLAN B

Independent manual-draw test version. Reuses the existing web frontend and replaces the backend with a dedicated PLAN B API.

## Test scope
- OWNER manually enters a round, six main numbers and one special number.
- Brand name is editable in admin settings; default: LUCKYCHAIN.
- Chinese draw description and structured fields are published to BNB testnet.
- Contract fields: brand, round, six main numbers, special number, Chinese description, timestamp. No draw-mode or publisher-address field.
- Wallet signing is client-side; server never stores the signing private key.
- Security controls remain extensible for later hardening. This test build is not production-ready.
