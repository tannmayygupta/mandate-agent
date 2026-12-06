# Security review (self-review)

**This is not an external audit.** No third party has audited the contract or the server. It records what was reviewed, by what method, what was found and what is open. The model of who can do what is in `SECURITY.md`; findings from the independent review are in `docs/incidents/2026-12-04-independent-review-fund-stranding-and-forgeable-evidence.md`.

Date: 2026-12-06. Scope: `contracts/PayoutRouter.sol`, `src/core/engine.ts`, `src/core/recovery.ts`, `src/live/livePort.ts`, `src/live/altana.ts`, `src/kit/textile.ts`, `src/core/chainProof.ts`, `scripts/verify.ts`, `src/gateway/`, `src/app.ts`, `src/mandateBundle.ts`. Out of scope: Textile, the Altana relay and contracts, the x402 facilitator, Self's registry, Celo itself.

## Method and actual results
| Method | Result |
|---|---|
| Independent code review by a second agent that was given the code, not conclusions | 17 defects in the surrounding code, none in the router; 15 fixed, 1 partly, 1 open |
| Unit and negative tests | `npm test`: 150 app tests pass; `npm run test:contracts`: 69 contract tests pass |
| Differential fuzz of the router against the TypeScript model | 3 seeds of 1,500 random operations, each core rule exercised (`test/contracts/router.fuzz.test.ts`) |
| Mutation testing of the router | `npm run contracts:mutate`: 16 injected bugs, 16 caught (run 2026-12-06) |
| Hostile token | a token that re-enters the router mid-payout (`contracts/mocks/ReentrantToken.sol`, `test/contracts/router.test.ts`) |
| Numeric extremes | uint128 ceiling, 2- and 18-decimal tokens |
| Failure and recovery | injected faults: partial fills, late release, swap that lands but errors, crash after swap, a relay failure before the router (`test/engine.test.ts`); on Sepolia, two real relay failures parked correctly with the money in the owner's wallet |
| Evidence tampering | 32 engine and verifier tests on real bytecode, including forgeries, a substituted router code and an unfinalized block (`test/contracts/engine.chain.test.ts`) |
| Real-chain reads | `npm run check:chain` (no funds): constants, token `symbol()` and decimals, registry call shape |
| Real-network run (Celo Sepolia, test funds) | the session key could call only the router's three methods; the router refused an unlisted payee, a release over the per-release cap and two replayed references; Altana refused a configuration method and a direct token transfer; after the revoke the next call was refused (`TESTNET_EVIDENCE.md`) |
| Dependency audit | `npm audit --omit=dev` was clean at the last run; CI runs it |

## Findings still open or only partly closed
| Item | Severity | State |
|---|---|---|
| The price floor rests on a $5 preview that may be stale; a below-floor delivery is recorded as an anomaly but still paid on the measured amount | low | partly fixed |
| Gateway and x402 traffic share Textile's 50-requests-a-minute budget with the engine's firm quotes | low | not fixed |
| A swap that lands but whose balance never becomes visible is parked for a human, never guessed | by design | open operational burden |
| `validateFirm` pins the Textile reactor as the swap target; the real firm-quote shape has never been seen, so the first real swap may be refused | medium | unverified against the real service |
| Altana session spend-cap semantics for tokens the router pulls, and whether the relay credits our tag inside a relayed intent | medium | still never measured: the Sepolia run ran out of test CELO before the spend-cap experiment; the tag is present inside relayed input but the SDK decoder did not report it |
| The relay refused the Sepolia BRL `payBatch` in its own simulation (status 300, no reason) though a direct router simulation succeeds | medium | open; funds were not at risk (the converted money stayed with the owner) |
| A provisioned Altana owner that sends a plain transaction breaks its own relayed calls | medium (availability) | documented rule and incident; not preventable in our code |
| The verifier accepted transactions before finality | medium | fixed: it now fails a run whose transactions are not in a finalized block, and fails if the router's on-chain code differs from the artifact |
| USDT `approve` from non-zero to non-zero if the owner's setup is repeated | low | not exercised |
| An unbounded `getContractEvents` scan from the deploy block on a public RPC | low | not exercised |
| Fee-currency adapter the desk uses when it holds little CELO | low | not exercised |
| Fee-on-transfer and rebasing tokens | n/a | unsupported; list only standard tokens |
| Fixed UTC-day windows allow up to 2x a daily cap across midnight UTC | accepted | documented (`docs/adr/0004-fixed-utc-day-windows-and-chain-time.md`) |
| One server process, a JSON state file, one shared desk wallet across mandates | accepted | not production grade |
| Thief with the agent's keys can release up to the owner's per-day release cap to the desk | accepted | bounded; cannot pay arbitrary addresses |

## What this audit does not show
It does not show that the system is safe on mainnet. On Celo Sepolia the relay, the router, the registry write and the revoke behaved as designed with test funds; Textile and the explorer's source verification are untested anywhere real. Recovery code has met faults we injected and two real relay failures. The router is small and well exercised, deployed only on a test network, and no external reviewer has read it.

## Before real money
Deploy only with limits the owner can afford to lose; start with a few dollars; keep the owner key on the owner's machine; pause and revoke are single commands (`MAINNET_READINESS.md`).
