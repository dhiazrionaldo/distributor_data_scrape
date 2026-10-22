/**
 * No test spends money.
 *
 * Several code paths build a real API client when their key is present and no
 * fake is injected — the scoring tail of a sweep is one. On a developer's
 * machine those keys ARE set, because the app needs them, so a suite that
 * relied on them being absent would spend real money the first time someone
 * ran it at their desk. Cleared here rather than per-file: a new test should
 * be safe because it is a test, not because its author remembered.
 *
 * A test that wants a key sets it itself, as the route tests do.
 */
delete process.env.ANTHROPIC_API_KEY
delete process.env.GOOGLE_MAPS_API_KEY
