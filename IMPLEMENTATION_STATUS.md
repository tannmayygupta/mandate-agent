# Implementation status

The single source of truth for what is built, what has been verified and where. If this file and another document disagree, this file wins; fix the other one in the same commit.

Last updated: 2026-12-06 (after the Celo Sepolia runs). Related: `TEST_STRATEGY.md` (what each test proves, clean-clone and fork runs), `TESTNET_EVIDENCE.md` (every Sepolia hash and finding), `MAINNET_READINESS.md`, `SECURITY_REVIEW.md`, `HACKATHON_READINESS.md`. Counts quoted here are checked by `npm run check:numbers`; paths and commands by `npm run check:claims`; hashes by `npm run check:evidence`.

## Status vocabulary
| Status | Meaning |
|---|---|
| NOT IMPLEMENTED | no code |
| IMPLEMENTED | complete, tested only against fakes or stubs |
| OFFLINE VERIFIED | complete, and exercised on a local chain or by property tests that can fail (mutation-checked where it matters) |
| TESTNET DEPLOYED | deployed on Celo Sepolia, hash on file, behaviour not yet checked |
| TESTNET VERIFIED | a recorded run on Celo Sepolia, receipts and resulting state checked, hash on file |
| MAINNET READY | scripts, constants and runbook exist and were checked against mainnet without sending anything |
| MAINNET DEPLOYMENT PENDING FUNDING | ready, waiting for funds and the owner's go-ahead |
| BLOCKED BY EXTERNAL DEPENDENCY | needs something we do not control (a person, a key, a third party) |

**Honest headline:** the router, the Altana session flow, the engine (two of three currencies), the revoke, the ERC-8004 identity and the verifier are TESTNET VERIFIED on Celo Sepolia. Nothing has run on mainnet. Textile cannot be shown on a test network; x402 settlement and Self registration wait for a person.

## Environments
| Level | What it is | State |
|---|---|---|
| 1. Offline | unit tests, a local Hardhat chain, a fork of mainnet with a stand-in swap, read-only calls to real services | done; the limits are in each component's "remaining risks" |
| 2. Testnet (Celo Sepolia) | the real Altana relay, the router and the engine with free test funds. Textile does not run on Celo Sepolia, so the conversion uses a test-only mock venue and is never claimed from here | **run on 2026-12-06:** router deployed, owner setup and session grant through the relay, a payroll with NGN and IDR paid and BRL open, 6 refusals by the named layer, revoke and refused next call, ERC-8004 agent 1246; the run passes `npm run verify`. Open: the BRL payout, the spend-cap measurement and the naive control (out of test CELO), x402 settlement (needs a key). Log: `TESTNET_EVIDENCE.md` |
| 3. Mainnet | the real run: deploy, register, one tagged conversion, one payout to an independent person, a revoke | **MAINNET DEPLOYMENT PENDING FUNDING:** needs the owner's explicit approval, about 25 CELO and about 5 USDT, a named independent recipient, and the owner's own key. Nothing points at mainnet without `ALLOW_MAINNET=1` and `ATTRIBUTION_CODE` |

## Summary
| | Component | Final status | Why not further |
|---|---|---|---|
| A | PayoutRouter | TESTNET VERIFIED; mainnet: MAINNET DEPLOYMENT PENDING FUNDING | not on mainnet (funds) |
| B | Payout engine | TESTNET VERIFIED (NGN and IDR paid; BRL payout open) | no real Textile swap has answered it (mainnet only) |
| C | Altana session keys | TESTNET VERIFIED (setup, grant, relayed calls, refusals, revoke) | the BRL `payBatch` was refused in the relay's simulation (cause unknown); spend-cap behaviour on pulled tokens unmeasured |
| D | Textile FX | IMPLEMENTED; firm quote BLOCKED BY EXTERNAL DEPENDENCY | a firm quote needs a funded taker on mainnet; no testnet exists |
| E | ERC-8004 identity | TESTNET VERIFIED (agent 1246); mainnet: MAINNET DEPLOYMENT PENDING FUNDING | not registered on mainnet (gas) |
| F | Self Agent ID | OFFLINE VERIFIED; registration BLOCKED BY EXTERNAL DEPENDENCY | a person must scan a passport |
| G | x402 | OFFLINE VERIFIED; settlement BLOCKED BY EXTERNAL DEPENDENCY | the facilitator needs an API key that a person creates |
| H | Agent Vault | IMPLEMENTED (fakes); **dropped**, not claimed | owner decision (below) |
| I | Dashboard and pages | IMPLEMENTED (simulation pages; `/testnet` shows the recorded Sepolia run) | no public URL (owner's host needed, steps in `docs/DEPLOY.md`) |
| J | Verifier and evidence | TESTNET VERIFIED (PASS on the Sepolia run) | no mainnet run exists |

Test totals at this commit: 156 app tests, 69 contract tests. Mutation check: 16 injected router bugs, 16 caught (2026-12-06).

## A. PayoutRouter
| Field | Content |
|---|---|
| Status | TESTNET VERIFIED; mainnet: MAINNET DEPLOYMENT PENDING FUNDING |
| Missing work | deploy to mainnet; verify source on the explorer; an external audit (not planned) |
| Dependencies | funds for gas (about 0.1 CELO to deploy); the owner's key |
| Implementation | `contracts/PayoutRouter.sol`: no admin, no upgrade, holds no funds, pulls with `transferFrom` from the caller, per-owner namespace, payee allowlist, per-payout and per-UTC-day limits, one-time references, expiry, pause, release only to the desk, state written before the token call |
| Tests | `npm run test:contracts` (69 tests: router unit, hostile re-entrant token, uint128 ceiling, 2- and 18-decimal tokens, 3 differential-fuzz seeds of 1,500 operations against the TypeScript model, engine on real bytecode, verifier, owner operations, identity, x402); `npm run contracts:mutate` (16 injected bugs); `npm run test:fork` (against the real USDT, cNGN, IDRX and wBRL; needs `CELO_RPC_URL`, not in CI) |
| Evidence | Celo Sepolia: deployed at `0x46cabb0713d316b0d12e9d865be3b41b0acd1de9`, tx `0xa87f296becbcde5f1e027fb570f2c0328866cdb5d987b26c4f6d99d64dacf731`; on-chain code equals the artifact; `NotPayee`, `OverPerTxLimit` and two `RefAlreadyUsed` refusals observed from the session key (`TESTNET_EVIDENCE.md`) |
| Environment | Levels 1 and 2 |
| Remaining risks | fee-on-transfer and rebasing tokens are unsupported (payees would get less than accounted); fixed UTC-day windows allow 2x a daily cap across midnight; no external audit |

## B. Payout engine
| Field | Content |
|---|---|
| Status | TESTNET VERIFIED (NGN and IDR paid end to end; the BRL payout is open) |
| Missing work | a run against a real Textile swap (mainnet only); the BRL payout on Sepolia |
| Dependencies | C and D for the real path |
| Implementation | `src/core/engine.ts` (per-currency groups: release, swap, return, pay; persisted state; idempotent steps; an unknown outcome parks the group as `attention`; a swap nobody recorded is recognised from the desk's balances), `src/core/recovery.ts` (boot sweep only when nothing is in flight and exactly one mandate could receive), `src/core/planner.ts`, `src/core/simPort.ts`, `src/live/livePort.ts` |
| Tests | `npm test` (156 tests; `test/engine.test.ts` covers partial fills, below-floor deliveries, a release that lands late, a swap that lands but errors, a crash after the swap, cumulative pre-checks, a relay failure that never reached the router; `test/liveport.test.ts`; `test/hardening.test.ts`) |
| Evidence | Celo Sepolia run `evidence/celo-sepolia-run-1.json` (11 transactions, 2 payouts, BRL declared unpaid), PASS under `npm run verify`; the engine parked the BRL group with the funds returned to the owner and resumed from its recorded state (`--resume`); incident `docs/incidents/2026-12-04-independent-review-fund-stranding-and-forgeable-evidence.md` |
| Environment | Levels 1 and 2 |
| Remaining risks | on the real network the engine met real relay failures (fees, a refused bundle) and parked correctly; other recovery paths have only met injected faults; the price floor rests on a $5 preview |

## C. Altana session keys
| Field | Content |
|---|---|
| Status | TESTNET VERIFIED (account setup, session grant, relayed `release` and `payBatch`, Altana refusals, revoke and the refused call after it) |
| Missing work | why the relay refused the BRL `payBatch` (status 300, no reason given); measure how the session's spend cap treats tokens the router pulls; the naive-control comparison; confirm the hackathon indexer credits a tag inside a relayed intent; mainnet |
| Dependencies | about 9.69 CELO on mainnet (19.38 recommended) in the owner's wallet; on Sepolia about 2 test CELO per fresh run (the relay quoted about 0.73 for registration; later calls cost up to about 0.35 each, estimated from balance changes; the relay wants roughly 1.67x the quote on hand) |
| Implementation | `src/live/altana.ts` and `src/core/setup.ts` (the session allowlist is the router and exactly three methods; per-token daily caps; fee budget in the same cap; nothing key-shaped is persisted) |
| Tests | `test/altana.test.ts` (stub client); `npm run altana:quote` (read-only; uses a throwaway signer so it never provisions the real owner) |
| Evidence | Celo Sepolia: setup `0x4e373811fbff0454bda5f73daa569e349c44b3c283bcca92759672638793a000`, grant `0xcc886bcac25531fd285d44f3ad64e83718c3720423ef63a68613497c2ac31543`, revoke `0x2b21e8213d1c63d88e4a89314805a12ff9456c34d1dfa3001e881f20fda4563c`; relayed releases and payouts in `TESTNET_EVIDENCE.md` |
| Environment | Levels 1 and 2 |
| Remaining risks | a provisioned owner that sends one plain transaction breaks every relayed call (incident 2026-12-06; the runbook forbids it); tokens without `symbol()` cannot be moved by a session (mainnet tokens checked); the allowlist cannot express recipients (this is why the router exists); the tag is inside the relayed input, not at the tail, and the SDK decoder did not find it on Sepolia |

## D. Textile FX
| Field | Content |
|---|---|
| Status | IMPLEMENTED; a firm quote is BLOCKED BY EXTERNAL DEPENDENCY (a funded taker on mainnet; Textile has no testnet) |
| Missing work | one real firm quote and one real tagged swap on mainnet |
| Dependencies | the desk wallet must hold the sell token (about $5 USDT) before Textile will quote it; Textile does not run on Celo Sepolia |
| Implementation | `src/kit/textile.ts` (preview, firm quote, proof-of-control EIP-712, `validateFirm`: only the pinned reactor or an operator-added `TEXTILE_ALLOWED_TARGETS`, no native value, never more than offered), the direct tagged swap in `src/live/livePort.ts` |
| Tests | `test/textile.test.ts` (stub network); `npm run textile:wire` (keyless real preview) |
| Evidence | the real preview answers in the shape the client parses. A firm quote to an unfunded wallet returns HTTP 400 `insufficient_funds`, recorded as a finding |
| Environment | Level 1 plus a real read-only preview. A firm quote is Level 3 only |
| Remaining risks | the real `swap.to` has not been seen: if it is not the reactor, `validateFirm` refuses the first real swap and the group is refunded (safe, but a failure); rate limit of 50 requests a minute is shared with Gateway traffic |

## E. ERC-8004 identity
| Field | Content |
|---|---|
| Status | TESTNET VERIFIED (agent 1246 on the Celo Sepolia registry); mainnet: MAINNET DEPLOYMENT PENDING FUNDING |
| Missing work | register on Celo mainnet; run `npm run verify:identity` against it |
| Dependencies | a little CELO for gas |
| Implementation | `scripts/register8004.ts` (`--network celo-sepolia`; records the id the moment it is minted so a re-run never registers a duplicate), `scripts/verify-identity.ts` (the id is read from the `Registered` event, not the simulated return value; the file lists only what exists) |
| Tests | `test/contracts/identity.test.ts` (local registry); `npm run check:chain` simulates (no transaction) our exact `register(string)` call against both real registries and confirms both are ERC-721 |
| Evidence | Celo Sepolia: register `0x8fb3726dce7f0dd4c1aacbb93a9233bed4e43cc0811419e18afb31d3ac7623ef`, URI update `0x5b143baa58271a01d573a87b1026480721239263bddd8b2c6a53b44e4db9d299`; 6 of 6 checks from chain data (`evidence/celo-sepolia-identity.json`) |
| Environment | Levels 1 and 2 |
| Remaining risks | the testnet identity does not count for the hackathon; the real registry's event shape has now been seen on Sepolia, not on mainnet |

## F. Self Agent ID
| Field | Content |
|---|---|
| Status | OFFLINE VERIFIED; registration BLOCKED BY EXTERNAL DEPENDENCY |
| Missing work | a real registration (a person scans a passport with the Self app) and one real verified request |
| Dependencies | a person with a passport (the owner); `npm run self:register` |
| Implementation | the Gateway verifies the SDK's own signature over body, path, method and timestamp, with replay and freshness checks and one allowance per person (`src/gateway/identity.ts`, `src/gateway/limits.ts`, `src/gateway/routes.ts`) |
| Tests | `test/self.test.ts` (7), `test/gateway.test.ts` |
| Evidence | none from the real registry |
| Environment | Level 1 |
| Remaining risks | the registry lookup is a table in tests; an unreadable registry refuses (fail closed) |

## G. x402
| Field | Content |
|---|---|
| Status | OFFLINE VERIFIED; settlement BLOCKED BY EXTERNAL DEPENDENCY (`X402_API_KEY`, created by a person at x402.celo.org) |
| Missing work | one real settled payment through the Celo facilitator (`npm run x402:sepolia` once the key is set, then mainnet) |
| Dependencies | the facilitator key (one key works on mainnet and Sepolia); a buyer with test USDC (Sepolia) or USDT (mainnet) |
| Implementation | a paid quote route on the Gateway using the SDK's server middleware (`src/gateway/x402.ts`); `scripts/x402-sepolia.ts` runs our route against the hosted Sepolia facilitator with Circle's test USDC and checks the settlement on chain |
| Tests | `test/contracts/x402.chain.test.ts` (the real buyer and the real facilitator code on a USDT-shaped token with the exact mainnet parameters; replay refused) |
| Evidence | `npm run check:chain` recomputes the USDT EIP-712 domain and equals the token's own. Celo Sepolia: the 402 names the right asset, price and PayTo; the hosted facilitator answered settlement with 401 "Missing X-API-Key"; no money moved (`evidence/celo-sepolia-x402.json`) |
| Environment | Level 1; Level 2 up to settlement |
| Remaining risks | a settled payment through the hosted facilitator has not been seen |

## H. Agent Vault
| Field | Content |
|---|---|
| Status | IMPLEMENTED (fakes only); **dropped by the owner's decision, not claimed and not rebuilt** |
| Missing work | none planned |
| Dependencies | the owner's approval to download; a sponsor account |
| Implementation | `src/intake/agentVault.ts`, `src/intake/payer.ts` (an intake that only produces a proposal, and a guarded payer) |
| Tests | `test/agentvault.test.ts` (12, fakes) |
| Evidence | none |
| Environment | Level 1 with fakes |
| Remaining risks | claiming it would be a claim without evidence. **Recommendation: do not enter this track; keep it off the money path (ADR 0008).** The product does not need it |

## I. Dashboard and pages
| Field | Content |
|---|---|
| Status | IMPLEMENTED (works in simulation; every simulated page says so) |
| Missing work | a public URL (deployment steps in `docs/DEPLOY.md`; needs the owner's host account). `/testnet` now serves the recorded Sepolia run with Blockscout links, the dated verifier snapshot, refusals and revoke, read only from the committed files (`test/testnet.test.ts`, 7 tests; served and fetched locally through `SIM=1 npm start`; not looked at in a browser; Docker image not built). `/proof` itself still shows only the live mandate's totals. (The Reject button for the Gateway inbox now exists and calls `POST /api/plans/:id/reject`; it was driven only by the route's test, not clicked in a browser) |
| Dependencies | a host (the owner's choice); real runs for real content |
| Implementation | `src/app.ts`, `src/web/`; `/mandate`, `/refusals`, `/proof`, `/app` (owner token); every simulated page says so |
| Tests | `test/site.test.ts`, `test/app.test.ts`, `test/testnet.test.ts` |
| Evidence | `SIM=1 npm start`, then `/testnet` and `/api/testnet` |
| Environment | Level 1 |
| Remaining risks | a judge who opens a deployed URL with no real data sees an honest empty state, which is correct but unimpressive |

## J. Verifier and evidence
| Field | Content |
|---|---|
| Status | TESTNET VERIFIED |
| Missing work | verify a mainnet run |
| Dependencies | a mainnet run and `deployments/celo.json` |
| Implementation | `src/core/chainProof.ts` (rebuilds a run from receipts, router events and ERC-20 transfers; pins router, desk and tokens to published files; the router's runtime code must equal the compiled artifact; every transaction must be in a finalized block; checks release = sold + change returned, bought = returned, paid <= bought; one chain event per payout; chain id and network label; unpaid currencies are declared, not hidden; cross-run checks), `src/core/evidence.ts`, `scripts/verify.ts`, `scripts/export-evidence.ts`, `scripts/check-evidence.ts` (reads transaction fields in JSON, so a payment reference is not mistaken for a transaction) |
| Tests | 32 tests in `test/contracts/engine.chain.test.ts` (the engine on real bytecode, and verifier cases that forge, substitute, double-count, swap the router's code or cite an unfinalized block and must fail) |
| Evidence | `npm run verify -- --network celo-sepolia`: PASS on `evidence/celo-sepolia-run-1.json` (real receipts, events and transfers); `npm run check:evidence`: every cited hash exists |
| Environment | Levels 1 and 2 |
| Remaining risks | the verifier has read Sepolia transactions, not mainnet ones; the tag check has only met untagged testnet transactions |

## Runbook (what to do the moment there are funds)
1. `npm run preflight` (read-only; lists every blocker).
2. Level 2 on Celo Sepolia (done 2026-12-06; see `TESTNET_EVIDENCE.md`). To reopen it: about 2 test CELO at the test owner, then `npm run sepolia:e2e` (a fresh run includes the spend-cap and naive-control measurements), or `npm run sepolia:e2e -- --resume <mandateId>` against a live session (add `--experiments` to measure there too). It cannot prove Textile.
3. Level 3, only after the owner says yes: `npm run deploy:router -- --dry`, then the real deploy; `npm run verify:router`; `npm run register8004`; `npm run owner -- init ...`.
4. One small real run with an independent recipient; `npm run evidence -- <planId>`; `npm run verify`.
5. `npm run owner -- revoke`, then show the next run refused.
6. Update this file, `docs/CLAIMS.md` and the README from the evidence; `npm run check:numbers`, `npm run check:claims`, `npm run check:evidence`.

## Acceptance criteria
| Milestone | Passes when |
|---|---|
| M1 offline (met) | `npm run typecheck`, `npm test`, `npm run test:contracts`, `npm run contracts:mutate` clean; all three check scripts pass |
| M2 testnet (met, 2026-12-06) | a Sepolia deploy, a session grant, a relayed release and a revoke, each with a hash on file; the swap is stated as not proven |
| M3 mainnet | the router is deployed; the ERC-8004 identity exists; one tagged Textile conversion; one payout to an independent person; a revoke and a refused next run; `npm run verify` passes on the recorded run |
| M4 submission | the public URL serves; `loops evaluate` is clean on the final code; the owner presses Submit |

## Decisions in force
* Prioritise Altana and Corridors. They carry the weight in the judging and the product serves both; Self and x402 are add-ons that are already built.
* Do not try to prove Textile on a test network that it does not support.
* Get an independent recipient. A payout to a wallet we own does not count as traction.
* Do not claim Agent Vault.

## Open items only the owner can unblock
Funds (about 25 CELO, about 5 USDT on mainnet), `OWNER_PRIVATE_KEY`, a named independent recipient and user, a public host, a Self passport scan (optional), the x402 facilitator key `X402_API_KEY` created at x402.celo.org (optional; also unblocks the Sepolia settlement), about 2 more test CELO for the open Sepolia items (optional), and the final Submit.
