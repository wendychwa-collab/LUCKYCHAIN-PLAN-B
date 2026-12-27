// Test-only accelerated wall clock for child processes in SoftHSM integration tests.
// Production services never load this module.
const base = Number(process.env.PLANB_TEST_CLOCK_BASE_MS);
if (Number.isFinite(base) && base > 0) {
  const NativeDate = Date;
  const realNow = NativeDate.now.bind(NativeDate);
  const realStart = realNow();
  const fakeNow = () => base + (realNow() - realStart);
  class TestDate extends NativeDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNow());
      else super(...args);
    }
    static now() {
      return fakeNow();
    }
  }
  globalThis.Date = TestDate;
}
