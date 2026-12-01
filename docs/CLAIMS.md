# Claims vs evidence

Status as of 2026-12-01 (after commit `6e57b9b`). Anything without evidence is deleted before submission. Update this file in the same commit as the code or number it describes.

Legend: **CHAIN** = a Celo mainnet transaction or read, with a link | **TEST** = a command and a count that runs offline | **SIMULATED** = in-memory chain, not evidence | **DESIGN** = specified, not run | **NOT DONE**

## Tracks
| Track | Entering | Gate status | Deliberately NOT claimed |
|---|---|---|---|
| Stablecoin Corridors (Textile FX) | planned | **gate not met**: no mainnet conversion, no payout to an outside recipient, no ERC-8004 id yet | any mainnet result |
| Altana Smart Agentic Wallets | planned | **gate not met**: nothing has run on Altana mainnet; no session key demo; no revoke demo | relay behaviour (unverified) |
| Self Agent ID | undecided | not built | any Self integration |
| Agent Vault | not entered | not built | any Agent Vault integration |

## What is verified
| Claim | Status | Evidence |
|---|---|---|
| The router enforces: payee allowlist, per-payout and per-UTC-day limits, one-time refs, expiry, pause, release only to the desk, owner-only configuration, odd-token handling | TEST | `npm run test:contracts`: 31 tests pass (18 router unit, 3 differential-fuzz seeds, 7 engine-on-real-bytecode, 3 owner-ops) |
| The TypeScript policy model equals the contract | TEST | differential fuzz in `test/contracts/router.fuzz.test.ts`: 3 seeds x 1,500 random operations, exact outcomes and balances compared, each core rule must be exercised |
| The contract tests can fail | TEST | `npm run contracts:mutate`: 14 injected bugs, 14 caught |
| Planner, engine (crash/resume, lost receipts, every failure branch), API, kit | TEST | `npm test`: 45 tests pass |
| Production dependencies have no known vulnerabilities | TEST (point in time) | `npm audit --omit=dev`, 0 vulnerabilities at the last run; CI runs it |
| The product runs end to end in simulation | SIMULATED | `SIM=1 npm start`; every page labels simulation, hashes render as `sim #n` |
| The owner can pause, resume, revoke, extend and edit payees with their own key | TEST | `test/contracts/ownerOps.test.ts`, `scripts/owner.ts` (not yet run against a real Altana wallet) |

## What is designed but not proven
| Claim | Status | Note |
|---|---|---|
| A relayed Altana call carrying the tag inside the signed intent is credited by the hackathon indexer | DESIGN | stated in `celo-org/attribution-tags` BUILDERS.md; our code appends the tag to every relayed call and measures it with the SDK decoder (`LivePort.credited`); **not yet confirmed on a real transaction** |
| A session that only allowlists `USDT.transfer` can pay any address (the "naive control") | DESIGN | `scripts/sepolia-e2e.ts` records it; **not run** (testnet wallet unfunded) |
| The desk's direct swap carries the tag at the tail and is found by the platform | DESIGN | `LivePort.tailTagged`; not run |
| A crash after money moved resumes or refunds correctly on a real chain | TEST (mock chain) | `test/contracts/engine.chain.test.ts`; not run on Celo |

## NOT DONE
Mainnet deployment of the router; ERC-8004 registration; any real payout; a named user; independent users; a revoke transaction on Altana; the x402 quote API; any Self Agent ID gate; `npm run verify` (recompute proof from chain events); the public live deployment; the UI redesign.

## Limits stated plainly
* Limits are fixed UTC-day windows: across midnight UTC up to 2x a daily cap can move in a few seconds (documented, tested, deliberate).
* If the agent's keys are stolen the thief can release up to the owner's per-day release cap into the desk and walk away with it; they cannot pay arbitrary addresses from the owner's wallet.
* Textile makers and the Altana relay are third parties we do not control.
