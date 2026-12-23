// Test-only accelerated wall clock for child processes in the SoftHSM integration test.
// Production services never load this module.
const base = Number(process.env.PLANB_TEST_CLOCK_BASE_MS);
if (Number.isFinite(base) && base > 0) {
  const realNow = Date.now.bind(Date);
  const realStart = realNow();
  Date.now = () => base + (realNow() - realStart);
}
