// Test-only clock for release-time validation. Leave Date constructor real so
// OpenPGP signatures receive the actual current timestamp.
const base = Number(process.env.PLANB_TEST_CLOCK_BASE_MS);
if (Number.isFinite(base) && base > 0) {
  const realNow = Date.now.bind(Date);
  const realStart = realNow();
  Date.now = () => base + (realNow() - realStart);
}
