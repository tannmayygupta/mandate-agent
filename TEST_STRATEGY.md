# Test strategy

What is tested, with which command, what was observed, and what the tests do **not** show. Counts are checked by `npm run check:numbers`. Status of each component: `IMPLEMENTATION_STATUS.md`.

## Honest scope
Tests prove behaviour against: in-memory simulation, a local Hardhat chain running our real contract bytecode, a local fork of Celo mainnet (real token contracts, stand-in swap), stub clients for Altana, Textile, Self and the x402 facilitator, and a few read-only calls to real services. **No test has exercised the Altana relay, a Textile firm quote, a Celo Sepolia deployment or a mainnet transaction.** Where a test uses a stub, the table says so.

## Commands and last observed results
| Command | What it runs | Last observed (2026-12-04 unless stated) |
|---|---|---|
| `npm run typecheck` | the TypeScript compiler over app, scripts and tests | clean |
| `npm test` | 141 app tests via `tsx --test test/*.test.ts` | 141 pass, 0 fail, 0 skipped, 0 cancelled |
| `npm run test:contracts` | 67 tests on a local Hardhat chain (our real bytecode) | 67 passing, 0 failing |
| `npm run contracts:mutate` | injects 16 bugs into `PayoutRouter.sol` one at a time and re-runs the suite | 16 of 16 killed |
| `npm run test:fork` | the whole flow on a fork of Celo mainnet (real USDT, cNGN, IDRX, wBRL) with a stand-in swap; needs `CELO_RPC_URL`; not in CI | 5 passing on 2026-12-06 through a Chainstack node (about 2 minutes), after a fixture fix described under "Fork run" |
| `npm run check:numbers` | recomputes both counts and compares every quoted number in the docs | all quoted counts match |
| `npm run check:claims` | every path and `npm run` script a document names exists | passes |
| `npm run check:evidence` | every transaction hash a document cites resolves | no hash is cited (nothing to check) |
| `npm run check:chain` | read-only calls to real mainnet: addresses, decimals, registry call shape | passes |
| `npm run textile:wire` | the real keyless Textile preview parses | passes (a firm quote needs a funded taker) |
| `npm run preflight` | read-only live checklist of every real-world blocker | 6 of 15 ready |

Clean-state reproduction (a fresh clone, `npm install --ignore-scripts`, `npm run contracts:build`, typecheck, both suites): see "Clean clone" below.

## Clean clone (2026-12-06)
A fresh `git clone` of commit `46e4844` into an empty directory with no `.env`, then `npm install --ignore-scripts`, `npm run contracts:build`, `npm run typecheck`, `npm test`, `npm run test:contracts`:
* Build and typecheck clean; contract tests 67 passing.
* **App tests failed: 132 of 133 passed.** Root cause: `test/textile.test.ts` read `ATTRIBUTION_CODE` from the developer's `.env`; a clean checkout has none, the attribution encoder rejected an empty code and the whole file crashed (its 9 tests were replaced by one failure, hence 133 and not 141). Every earlier "141 pass" was run on a machine that had a `.env`.
* Fix: the test now sets a valid test code itself. Re-run in the same clean clone with no `.env`: 141 pass, 0 fail, 0 skipped. This is why a reviewer must be able to run the suite on a clean checkout: it found a defect the developer machine could not.

## Fork run (2026-12-06)
`npm run test:fork` had not been re-run since the verifier was hardened. On the first re-run 4 of 5 passed and the full-payroll test failed on three checks of the new verifier: the evidence named chain 42220 while the fork reads 31337; a "celo" run declared no tag; and the swap's bought-token `Transfer` events summed to 0 because the stand-in swap delivered the local token by writing the token's storage, which emits no event. The verifier was right and the fixture was wrong. Fix: the stand-in venue is now the test-only `contracts/mocks/MockTextile.sol` holding an inventory of the real local tokens, so a swap is one transaction with both real ERC-20 `Transfer` events; the evidence uses the fork's own chain id; the tag lookup is declared in the test (the stand-in transactions are untagged) with a comment saying so. Re-run: 5 passing. Still not real: the Textile swap itself (a stand-in venue at the live preview rate), the relay, the keys, and the token inventory (dealt into the venue by storage writes).

## What each layer verifies
| Layer | Files | Verifies (actual outcome asserted) | Does not show |
|---|---|---|---|
| Router unit and adversarial | `test/contracts/router.test.ts` | allowlist, per-payout and per-UTC-day limits, one-time references, expiry, pause, release only to the desk, owner-only configuration, a re-entrant token cannot double-spend, uint128 ceiling, 2- and 18-decimal tokens, odd ERC-20 returns | fee-on-transfer tokens (unsupported) |
| Differential fuzz | `test/contracts/router.fuzz.test.ts` | 3 seeds of 1,500 random operations: contract state equals the TypeScript policy model after every step; each core rule must be exercised; and an invariant: the router's balance in every token is exactly 0 at the end (it never custodies funds) | properties the model does not encode |
| Mutation | `scripts/mutate-router.mjs` | the suite fails when a limit, allowlist, replay guard, pause, counter, ordering or transfer check is broken (16 mutants) | bugs that are not in the 16 shapes |
| Engine | `test/engine.test.ts`, `test/liveport.test.ts`, `test/hardening.test.ts` | crash and resume, lost receipts, refunds, exact accounting, partial fills, below-floor delivery, a release that lands late, a swap that lands but errors, a crash after the swap, cumulative pre-checks, recovery sweep rules, parsing of amounts | real faults: every fault is one we injected |
| Engine on real bytecode | `test/contracts/engine.chain.test.ts` | the engine drives the real router and mock tokens; balances and events agree | the real venue |
| Chain verifier | `test/contracts/engine.chain.test.ts` | 30 tests: honest evidence passes; amount +1, wrong or undeclared payee, swapped release hash, unknown hash, no allowlist history, missing tag, lookalike router or token, a swap replaced by any successful transaction, a payment declared twice, empty evidence, wrong chain, forged dates all fail | evidence from a real network |
| Gateway, Self, x402 | `test/gateway.test.ts`, `test/self.test.ts`, `test/contracts/x402.chain.test.ts` | identity refused without proof, replay and freshness, per-person limits, a real SDK buyer settles on a local chain at the exact mainnet token parameters, replay refused | the real Self registry, the hosted facilitator |
| Altana adapter | `test/altana.test.ts` | the session allowlist is the router and three methods, caps, grant and revoke arguments, no key material persisted | the relay itself (stub client) |
| Textile client | `test/textile.test.ts` | no `includeAttribution`, proof-of-control retry, error classes, `validateFirm` rejects a foreign swap target, native value and over-offer | a real firm quote |
| ERC-8004 | `test/contracts/identity.test.ts` | registration reads the id from the event, the file is honest, the identity is re-checked from the chain, tampering fails | the real registry (local registry that mirrors its surface) |
| API, pages, startup | `test/app.test.ts`, `test/site.test.ts`, `test/startup.test.ts`, `test/kit.test.ts`, `test/docscheck.test.ts` | owner-token auth, bundle validation, reject route, simulation labelling, startup guards listing every problem, number checks | a browser click path |

## Failure-class checklist (from the master prompt) and where each is covered
| Class | Covered by | Gap |
|---|---|---|
| Duplicate and replayed requests, idempotency | one-time router references; `test/engine.test.ts` resume tests; `test/gateway.test.ts` replay | none known offline |
| Transaction timeout and success-with-timeout | relay timeout parks the group; a later run reads the chain | injected only |
| RPC failure | unreadable balances park the swap | injected only |
| Insufficient funds, invalid recipient or token | engine pre-check, router `NotPayee` and token checks | none known |
| Unauthorized and expired authorization | router, Gateway, Altana adapter tests | the relay's own enforcement is unseen |
| Concurrent requests | `executePlan` is serialised (`exclusive` in `src/core/engine.ts`); `test/engine.test.ts` runs two plans at once and asserts they never interleave on the shared desk | only two plans, only in simulation; no HTTP-level concurrent-approval test |
| Restart mid-operation | persisted per-step state; `sweepDecision` tests | no process-kill test; resume is tested by re-calling |
| Reorgs and finality | the verifier waits for receipts only | **gap**: no confirmation-depth policy |
| Accounting consistency | release = sold + change, bought = returned = paid + dust, enforced in the engine and re-checked by the verifier | none known |
| Evidence tampering | the 30 verifier tests | real fixtures do not exist yet |

## Skipped and excluded
No test is skipped (0 skipped in the last run). Excluded from `npm run test:contracts` by design: the fork test (needs a live RPC, minutes long). Excluded from everything: anything that needs funds, the Altana relay or a passport.

## Acceptance
A requirement counts as verified here only when a passing test asserts its outcome. A component is not "verified" by this file: `IMPLEMENTATION_STATUS.md` says what level (offline, testnet, mainnet) each reached. At this moment there is no testnet or mainnet evidence.
