# Implementation status

The single source of truth for what is built, what has been verified and where. If this file and another document disagree, this file wins; fix the other one in the same commit.

Last updated: 2026-12-06. Related: `TEST_STRATEGY.md` (what each test proves, clean-clone and fork runs), `TESTNET_EVIDENCE.md` (no testnet run yet), `MAINNET_READINESS.md`, `SECURITY_REVIEW.md`, `HACKATHON_READINESS.md`. Counts quoted here are checked by `npm run check:numbers`; paths and commands by `npm run check:claims`.

## Status vocabulary
| Status | Meaning |
|---|---|
| NOT_STARTED | no code |
| IN_PROGRESS | code exists, behaviour incomplete |
| IMPLEMENTED_UNVERIFIED | complete, tested only against fakes or stubs |
| OFFLINE_VERIFIED | complete, and exercised on a local chain or by property tests that can fail (mutation-checked where it matters) |
| TESTNET_VERIFIED | a recorded run on a public test network, hash on file |
| MAINNET_VERIFIED | a recorded run on Celo mainnet, hash on file, `npm run verify` passes |
| BLOCKED_EXTERNAL_DEPENDENCY | needs something we do not control (funds, a person, a third party) |
| FAILED | tried for real and did not work |

**Honest headline:** nothing is TESTNET_VERIFIED or MAINNET_VERIFIED. Every component is as far as it can go without funds, a real recipient or a person with a passport. No component has FAILED, because none has yet been tried on a real network.

## Environments
| Level | What it is | State |
|---|---|---|
| 1. Offline | unit tests, a local Hardhat chain, a fork of mainnet with a stand-in swap, read-only calls to real services | done; the limits are in each component's "remaining risks" |
| 2. Testnet (Celo Sepolia) | the real Altana relay, the router and the engine with free test funds. Textile does not run on Celo Sepolia, so the conversion cannot be proven here and must not be claimed from here | **BLOCKED_EXTERNAL_DEPENDENCY:** the test owner wallet has 0 CELO (nonce 0) on Celo Sepolia, re-checked 2026-12-06 after a funding attempt; at least 1 test CELO is needed. `npm run sepolia:e2e` stopped at its funding gate. Log: `TESTNET_EVIDENCE.md` |
| 3. Mainnet | the real run: deploy, register, one tagged conversion, one payout to an independent person, a revoke | **BLOCKED_EXTERNAL_DEPENDENCY:** needs the owner's explicit approval, about 25 CELO and about 5 USDT, a named independent recipient, and the owner's own key. Nothing points at mainnet without `ALLOW_MAINNET=1` and `ATTRIBUTION_CODE` |

## Summary
| | Component | Final status | Why not further |
|---|---|---|---|
| A | PayoutRouter | OFFLINE_VERIFIED | not deployed anywhere (funds) |
| B | Payout engine | OFFLINE_VERIFIED | no real swap or relay has ever answered it |
| C | Altana session keys | IMPLEMENTED_UNVERIFIED | the account registration costs about 9.69 CELO; the relay's real behaviour is unseen |
| D | Textile FX | IMPLEMENTED_UNVERIFIED | a firm quote needs a funded taker; the real swap target is unseen |
| E | ERC-8004 identity | OFFLINE_VERIFIED | not registered (gas) |
| F | Self Agent ID | OFFLINE_VERIFIED | a person must scan a passport |
| G | x402 | OFFLINE_VERIFIED | needs the seller key and a real payment |
| H | Agent Vault | IMPLEMENTED_UNVERIFIED | fakes only; **recommended to drop** (below) |
| I | Dashboard and pages | IN_PROGRESS | works in simulation only; no public URL; no reject button |
| J | Verifier and evidence | OFFLINE_VERIFIED | no real run exists to verify |

Test totals at this commit: 141 app tests, 67 contract tests. Mutation check: 16 injected router bugs (result: pending, see J).

## A. PayoutRouter
| Field | Content |
|---|---|
| Status | OFFLINE_VERIFIED |
| Missing work | deploy to Celo Sepolia and mainnet; verify source on the explorer; an external audit (not planned) |
| Dependencies | funds for gas (about 0.1 CELO to deploy); the owner's key |
| Implementation | `contracts/PayoutRouter.sol`: no admin, no upgrade, holds no funds, pulls with `transferFrom` from the caller, per-owner namespace, payee allowlist, per-payout and per-UTC-day limits, one-time references, expiry, pause, release only to the desk, state written before the token call |
| Tests | `npm run test:contracts` (67 tests: router unit, hostile re-entrant token, uint128 ceiling, 2- and 18-decimal tokens, 3 differential-fuzz seeds of 1,500 operations against the TypeScript model, engine on real bytecode, verifier, owner operations, identity, x402); `npm run contracts:mutate` (16 injected bugs); `npm run test:fork` (against the real USDT, cNGN, IDRX and wBRL; needs `CELO_RPC_URL`, not in CI) |
| Evidence | commands above. No transaction hash exists |
| Environment | Level 1 only |
| Remaining risks | fee-on-transfer and rebasing tokens are unsupported (payees would get less than accounted); fixed UTC-day windows allow 2x a daily cap across midnight; no external audit |

## B. Payout engine
| Field | Content |
|---|---|
| Status | OFFLINE_VERIFIED |
| Missing work | a run against a real swap and a real relay |
| Dependencies | C and D for the real path |
| Implementation | `src/core/engine.ts` (per-currency groups: release, swap, return, pay; persisted state; idempotent steps; an unknown outcome parks the group as `attention`; a swap nobody recorded is recognised from the desk's balances), `src/core/recovery.ts` (boot sweep only when nothing is in flight and exactly one mandate could receive), `src/core/planner.ts`, `src/core/simPort.ts`, `src/live/livePort.ts` |
| Tests | `npm test` (141 tests; `test/engine.test.ts` covers partial fills, below-floor deliveries, a release that lands late, a swap that lands but errors, a crash after the swap, cumulative pre-checks; `test/liveport.test.ts`; `test/hardening.test.ts`) |
| Evidence | the commands above; incident `docs/incidents/2026-12-04-independent-review-fund-stranding-and-forgeable-evidence.md` (an independent review found 17 defects, 15 fixed, 1 partly, 1 open) |
| Environment | Level 1 |
| Remaining risks | recovery paths have only been exercised with injected faults, never real ones; a swap that lands but whose balance never shows is parked for a human; the price floor rests on a $5 preview |

## C. Altana session keys
| Field | Content |
|---|---|
| Status | IMPLEMENTED_UNVERIFIED |
| Missing work | register the owner's account, grant a session, relay one `release`, relay a revoke, confirm the tag survives the relay, measure how the session's spend cap treats tokens the router pulls |
| Dependencies | about 9.69 CELO on mainnet (19.38 recommended), or about 0.19 on Celo Sepolia, in the owner's wallet |
| Implementation | `src/live/altana.ts` and `src/core/setup.ts` (the session allowlist is the router and exactly three methods; per-token daily caps; fee budget in the same cap; nothing key-shaped is persisted) |
| Tests | `test/altana.test.ts` (stub client); `npm run altana:quote` (read-only: the real relay accepts the exact grant and revoke we would send; USDT is an accepted fee token) |
| Evidence | the relay's quote only. No grant, no relayed call, no revoke |
| Environment | Level 1 plus read-only calls. Level 2 is the cheapest way to start and is the next step once a test wallet is funded: `npm run sepolia:e2e` |
| Remaining risks | the allowlist is `{to, signature}` and cannot express recipients (this is why the router exists); a relay `FAILED` status does not prove the intent did not run (the engine already treats it as unknown); the tag inside a relayed intent is credited per sponsor documentation but unconfirmed on a real transaction (ADR 0003) |

## D. Textile FX
| Field | Content |
|---|---|
| Status | IMPLEMENTED_UNVERIFIED |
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
| Status | OFFLINE_VERIFIED |
| Missing work | register on Celo mainnet; run `npm run verify:identity` against it |
| Dependencies | a little CELO for gas |
| Implementation | `scripts/register8004.ts`, `scripts/verify-identity.ts` (the id is read from the `Registered` event, not the simulated return value; the file lists only what exists) |
| Tests | `test/contracts/identity.test.ts` (local registry); `npm run check:chain` simulates (no transaction) our exact `register(string)` call against both real registries and confirms both are ERC-721 |
| Evidence | read-only checks only |
| Environment | Level 1 plus read-only real calls |
| Remaining risks | an unfunded identity does not count for the hackathon; the real registry's event shape is the only part not seen |

## F. Self Agent ID
| Field | Content |
|---|---|
| Status | OFFLINE_VERIFIED |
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
| Status | OFFLINE_VERIFIED |
| Missing work | one real settled payment through the Celo facilitator |
| Dependencies | the seller key (`X402_API_KEY`, `X402_PAY_TO`); a buyer with a little USDT |
| Implementation | a paid quote route on the Gateway using the SDK's server middleware (`src/gateway/x402.ts`) |
| Tests | `test/contracts/x402.chain.test.ts` (the real buyer and the real facilitator code on a USDT-shaped token with the exact mainnet parameters; replay refused) |
| Evidence | `npm run check:chain` recomputes the USDT EIP-712 domain and equals the token's own |
| Environment | Level 1 |
| Remaining risks | the hosted facilitator's behaviour is unseen |

## H. Agent Vault
| Field | Content |
|---|---|
| Status | IMPLEMENTED_UNVERIFIED |
| Missing work | the live binding (needs the real package, which needs a download the owner must approve) |
| Dependencies | the owner's approval to download; a sponsor account |
| Implementation | `src/intake/agentVault.ts`, `src/intake/payer.ts` (an intake that only produces a proposal, and a guarded payer) |
| Tests | `test/agentvault.test.ts` (12, fakes) |
| Evidence | none |
| Environment | Level 1 with fakes |
| Remaining risks | claiming it would be a claim without evidence. **Recommendation: do not enter this track; keep it off the money path (ADR 0008).** The product does not need it |

## I. Dashboard and pages
| Field | Content |
|---|---|
| Status | IN_PROGRESS |
| Missing work | a public URL; real data on `/proof`. (The Reject button for the Gateway inbox now exists and calls `POST /api/plans/:id/reject`; it was driven only by the route's test, not clicked in a browser) |
| Dependencies | a host (the owner's choice); real runs for real content |
| Implementation | `src/app.ts`, `src/web/`; `/mandate`, `/refusals`, `/proof`, `/app` (owner token); every simulated page says so |
| Tests | `test/site.test.ts`, `test/app.test.ts` |
| Evidence | `SIM=1 npm start` |
| Environment | Level 1 |
| Remaining risks | a judge who opens a deployed URL with no real data sees an honest empty state, which is correct but unimpressive |

## J. Verifier and evidence
| Field | Content |
|---|---|
| Status | OFFLINE_VERIFIED |
| Missing work | verify a real recorded run |
| Dependencies | one real run (Level 3) and `deployments/*.json` for the chain |
| Implementation | `src/core/chainProof.ts` (rebuilds a run from receipts, router events and ERC-20 transfers; pins router, desk and tokens to published files; checks release = sold + change returned, bought = returned, paid <= bought; one chain event per payout; chain id and network label; cross-run checks), `src/core/evidence.ts`, `scripts/verify.ts`, `scripts/export-evidence.ts`, `scripts/check-evidence.ts` |
| Tests | 30 verifier tests in `test/contracts/engine.chain.test.ts` that forge, substitute or double-count and must fail |
| Evidence | commands above. `npm run verify` correctly fails today for want of a deployment file |
| Environment | Level 1 |
| Remaining risks | the verifier has never read a real transaction |

## Runbook (what to do the moment there are funds)
1. `npm run preflight` (read-only; lists every blocker).
2. Level 2 on Celo Sepolia with at least 1 test CELO: `npm run sepolia:e2e`. It proves the relay, the router and the engine. It cannot prove Textile.
3. Level 3, only after the owner says yes: `npm run deploy:router -- --dry`, then the real deploy; `npm run verify:router`; `npm run register8004`; `npm run owner -- init ...`.
4. One small real run with an independent recipient; `npm run evidence -- <planId>`; `npm run verify`.
5. `npm run owner -- revoke`, then show the next run refused.
6. Update this file, `docs/CLAIMS.md` and the README from the evidence; `npm run check:numbers`, `npm run check:claims`, `npm run check:evidence`.

## Acceptance criteria
| Milestone | Passes when |
|---|---|
| M1 offline (now) | `npm run typecheck`, `npm test`, `npm run test:contracts`, `npm run contracts:mutate` clean; all three check scripts pass |
| M2 testnet | a Sepolia deploy, a session grant, a relayed release and a revoke, each with a hash on file; the swap is stated as not proven |
| M3 mainnet | the router is deployed; the ERC-8004 identity exists; one tagged Textile conversion; one payout to an independent person; a revoke and a refused next run; `npm run verify` passes on the recorded run |
| M4 submission | the public URL serves; `loops evaluate` is clean on the final code; the owner presses Submit |

## Decisions in force
* Prioritise Altana and Corridors. They carry the weight in the judging and the product serves both; Self and x402 are add-ons that are already built.
* Do not try to prove Textile on a test network that it does not support.
* Get an independent recipient. A payout to a wallet we own does not count as traction.
* Do not claim Agent Vault.

## Open items only the owner can unblock
Funds (about 25 CELO, about 5 USDT on mainnet; at least 1 test CELO on Celo Sepolia at the test owner address), `OWNER_PRIVATE_KEY`, a named independent recipient and user, a public host, a Self passport scan (optional), an x402 seller key (optional), and the final Submit.
