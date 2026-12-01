# 0006. Test the contract with a differential fuzz and a mutation check

Status: accepted (2026-11-22)

Because the router cannot be upgraded (ADR 0005), unit tests alone are not enough. The TypeScript model of the rules (`src/core/policy.ts`) is run against the real bytecode on random operation sequences (3 seeds x 1,500 operations: pay, batch, release, config, pause, expiry, time jumps across UTC days) and every outcome and balance must match. The test fails if any core rule is never exercised. `npm run contracts:mutate` injects 14 realistic bugs (off-by-one caps, a dropped payee check, a dropped idempotency check, a wrong destination, ...) and requires every one to be caught.

Rejected: **unit tests only** (they test the cases we thought of). **A formal-verification toolchain** (not feasible in the hackathon window).

What it found: see `docs/incidents/2026-11-22-fuzz-did-not-reach-its-own-rules.md` and `2026-11-22-expiry-off-by-one-survived-mutation.md`.
