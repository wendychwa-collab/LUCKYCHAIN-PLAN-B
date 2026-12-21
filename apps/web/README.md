# LuckyChain Web — Early Preview

This is the first frontend foundation for the free cultural-puzzle experience.

## Scope in this increment

- Responsive Chinese-first landing page.
- Current-round preview with additive clue presentation.
- Clear separation between demo content and real on-chain activity.
- No wallet connection, payment, betting, prize claims, or live draw controls.
- No backend or database integration yet.

## Run locally

Requires Node.js 20.9+.

```bash
cd apps/web
npm install
npm run dev
```

Type-check and production build:

```bash
npm run typecheck
npm run build
```

All displayed round and clue data is illustrative only. Do not represent it as a live round or real VRF result.
