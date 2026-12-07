# Claims vs evidence

Status as of 2026-12-06. Per-component status in `IMPLEMENTATION_STATUS.md`. Anything without evidence is deleted before submission. Update this file in the same commit as the code or number it describes; `npm run check:numbers` fails when a quoted test count is stale.

Legend: **CHAIN** = a Celo mainnet transaction or read, with a link | **TESTNET** = a Celo Sepolia transaction with test funds, hash on file (`TESTNET_EVIDENCE.md`); it counts for no hackathon gate | **TEST** = a command and a count that runs offline | **SIMULATED** = in-memory chain, not evidence | **DESIGN** = specified, not run | **NOT DONE**

## Tracks
| Track | Entering | Gate status | Deliberately NOT claimed |
|---|---|---|---|
| Stablecoin Corridors (Textile FX) | planned | **gate not met**: no mainnet conversion, no payout to an outside recipient, no mainnet ERC-8004 id yet | any mainnet result; a Textile swap on Sepolia (Textile has no testnet; the Sepolia venue is a mock) |
| Altana Smart Agentic Wallets | planned | **gate not met**: nothing has run on Altana mainnet. On Sepolia (TESTNET): session grant, relayed payroll calls, refusals and a revoke | any mainnet relay behaviour |
| Self Agent ID | add-on | built and tested offline; **gate not met**: no real Self registration, no settled x402 payment, no demo | that a real person-verified agent has used it |
| Agent Vault | not entered (owner decision) | the optional intake and guarded payer are built and tested against fakes; the real package is not installed and nothing has run | any Agent Vault integration claim; it is not central to the product |

## What ran on Celo Sepolia (TESTNET, test funds, 2026-12-06)
| Claim | Evidence |
|---|---|
| The PayoutRouter is deployed and its on-chain code equals the compiled artifact | `0x46cabb0713d316b0d12e9d865be3b41b0acd1de9`, `deployments/celo-sepolia.json`; checked by `npm run verify -- --network celo-sepolia` |
| The owner's Altana account was set up and a session key granted through the real relay; the session key can call only `release`, `pay` and `payBatch` on the router | setup and grant hashes in `TESTNET_EVIDENCE.md` |
| A payroll ran through the relay: NGN and IDR were released, converted on a test-only mock venue, returned and paid; BRL was converted and returned but **not paid** (open, below) | `evidence/celo-sepolia-run-1.json`; the verifier passes it and lists BRL as unpaid |
| Six out-of-scope attempts were refused by the layer that owns the rule: two by Altana (a configuration method, a direct token transfer), four by the router (`NotPayee`, `OverPerTxLimit`, two `RefAlreadyUsed`) | `TESTNET_EVIDENCE.md`, refusals table |
| The owner revoked the session key, and the next call from it was refused by Altana | revoke hash in `TESTNET_EVIDENCE.md` |
| ERC-8004 agent 1246 is registered on the official Sepolia registry and re-checks from chain data | `evidence/celo-sepolia-identity.json`, `npm run verify:identity -- --network celo-sepolia --agent-id 1246` |
| The x402 route answers 402 with the right asset, price and PayTo against the hosted Sepolia facilitator; **settlement was refused for want of an API key, no money moved** | `evidence/celo-sepolia-x402.json` |

## What is verified (TEST)
| Claim | Evidence |
|---|---|
| The router enforces: payee allowlist, per-payout and per-UTC-day limits, one-time refs, expiry, pause, release only to the desk, owner-only configuration, odd-token handling, a hostile token that re-enters mid-payout, 2- and 18-decimal tokens, the uint128 ceiling | `npm run test:contracts`: 69 contract tests pass (router unit incl. re-entrancy, 3 differential-fuzz seeds, engine-on-real-bytecode and verifier, owner-ops, identity, x402) |
| The TypeScript policy model equals the contract | differential fuzz in `test/contracts/router.fuzz.test.ts`: 3 seeds x 1,500 random operations, each core rule must be exercised |
| The tests can fail | `npm run contracts:mutate`: 16 injected bugs, 16 caught (run 2026-12-06; the mutation job also runs in CI) |
| Planner, engine (crash/resume, lost receipts, every failure branch, partial fills, a release or swap whose outcome is unknown, a relay failure that never reached the router), API, kit, Gateway, pages | `npm test`: 156 app tests pass |
| An unknown outcome is parked, never guessed: a relay timeout does not fail a release, a swap that lands after an error is recognised from the desk's balances and not refunded, boot recovery never sweeps a shared desk while any plan is in flight, a venue response naming any contract but the pinned reactor is refused | `test/engine.test.ts`, `test/hardening.test.ts`, `test/textile.test.ts`, `src/core/recovery.ts`. Found by an independent review: `docs/incidents/2026-12-04-independent-review-fund-stranding-and-forgeable-evidence.md`. **Tested with injected faults; on Sepolia two real relay failures were parked the same way (TESTNET)** |
| The chain verifier fails on forgery and tampering: amount +1, wrong or undeclared payee, swapped release hash, unknown hash, no allowlist history, missing tag on a direct tx, a lookalike router or token, router code that is not the compiled router, a transaction not yet finalized, a swap replaced by any successful transaction, a payment declared twice, empty evidence, the wrong chain | 32 tests in `test/contracts/engine.chain.test.ts`; `src/core/chainProof.ts`, `scripts/verify.ts` (pins router, desk and tokens to published files) |
| x402 settles on a local chain: the real SDK buyer signs, the real SDK facilitator code verifies and submits `transferWithAuthorization` to a USDT-shaped token with the exact mainnet parameters; the PayTo address receives exactly the price; a replayed authorization is refused; an unfunded payer gets nothing | `test/contracts/x402.chain.test.ts` (4 tests). **Not run against `api.x402.celo.org`** |
| Self wire format: a request signed by the SDK's own `SelfAgent` is accepted; a body edited after signing, a different path, a replay, a stale timestamp, an unregistered agent and an unreadable registry are all refused; two agents of one person share one limit | `test/self.test.ts` (7 tests, registry lookup is a table). **Not run against a real registration** |
| The Gateway: an agent without identity is refused (401, layer `gateway:identity`); a verified agent can only create a PROPOSAL; per-person limits; paused or expired mandates refused; no gateway route pays or approves | `test/gateway.test.ts` |
| ERC-8004: registration reads the agent id from the Registered event (not the simulated return value), the file lists only what exists, and the identity is re-checked from the chain (owner, file names this agent and registry, x402 flag matches services); tampering fails | `test/contracts/identity.test.ts` (6 tests, local registry). **Not registered on Celo mainnet** (Sepolia: agent 1246, above) |
| Altana adapter: the session allowlist is the router and exactly the three agent methods; per-token daily caps; fee budget merged into the same cap; grant and revoke pass the right arguments; a persisted session holds no key material | `test/altana.test.ts` (7 tests, stub client). **Not run on the mainnet relay** (Sepolia, above) |
| Textile client: the firm-quote request never contains `includeAttribution`; a proof-of-control 401 is retried with a real EIP-712 signature by the desk; errors are classified retryable or not | `test/textile.test.ts` (stub network). `npm run textile:wire` reads the real keyless preview and parses it; a firm quote needs a wallet that holds the sell token, so the real firm-quote shape (and the real swap target) is **not seen** |
| The refusals: unlisted payee, over the cap, unverified agent, bad quote and a stopped mandate are each refused by the layer they name, without moving money; the price floor is exact at the boundary | `test/site.test.ts`, `src/core/refusals.ts` |
| Pages: payee names never appear publicly; nothing is shown live without the owner's consent; labels are escaped; empty states say so | `test/site.test.ts` |
| Agent Vault intake types only tokens, always closes the browser, and its output is only ever a proposal; the guarded payer pays only `gateway.usebuy.ai`, under our own $1 ceiling, and maps Agent Vault's refusals to typed errors | `test/agentvault.test.ts` (12 tests, fakes). **Not run with the real package** |
| **Mainnet rehearsal on a local fork** (nothing sent to mainnet): the whole flow against the REAL USDT, cNGN, IDRX and wBRL contracts and our router: a payroll across three currencies with exact balances on the real tokens, the desk ends empty, router events match, the chain verifier passes; a release above a tightened cap is refused; pause mid-flight then resume; replay and an unlisted address refused | `npm run test:fork` (5 fork tests, needs `CELO_RPC_URL`, about 4 minutes, not in CI). TEST, **not** CHAIN. The Textile swap is a stand-in (live preview prices); the relay is not exercised |
| **Read-only checks of real mainnet** (CHAIN reads, no funds): every hard-coded token, reactor, registry, Permit2 and Altana address has code; token symbols and decimals equal our config (IDRX has 2, the wFIAT tokens 18); the USDT x402 EIP-712 domain ("Tether USD", "1") recomputed equals the token's own DOMAIN_SEPARATOR; both ERC-8004 identity registries (mainnet and Celo Sepolia) are ERC-721 and accept our exact `register(string)` call when simulated (an `eth_call`, nothing sent) | `npm run check:chain` |
| **Read-only checks of the real Altana relay**: it accepts the exact session grant and revoke Mandate would send; USDT is an accepted relay fee token; the one-time registration is quoted at 9.69 CELO required (19.38 recommended) on mainnet; on Celo Sepolia the quote moved between about 0.19 and 0.73 test CELO over the week | `npm run altana:quote` (`--network celo-sepolia`); nothing is sent |
| Startup: every problem is listed at once; mainnet needs `ALLOW_MAINNET=1`; the session key must differ from the desk key; no secret value is printed | `test/startup.test.ts` |
| Production dependencies have no known vulnerabilities | `npm audit --omit=dev`: 0 vulnerabilities at the last run; CI runs it |
| The product runs end to end in simulation | `SIM=1 npm start`; every page labels simulation, hashes render as `sim #n` |

## Designed but not proven (DESIGN)
| Claim | Note |
|---|---|
| A relayed Altana call carrying the tag inside the signed intent is credited by the hackathon indexer | stated in the attribution-tags BUILDERS.md; our code appends the tag to every relayed call. On Sepolia the tag bytes are present inside the relayed transaction's input, not at its tail, and the SDK decoder did not report them; **crediting is not confirmed** |
| A session that only allowlists `USDT.transfer` can pay any address (the naive control) | `scripts/sepolia-e2e.ts` records it; **not run** (the Sepolia run ran out of test CELO before it) |
| Altana's own spend cap binds tokens the router pulls from the wallet | measured by the same script; **not run** (same reason) |
| The desk's direct swap carries the tag at the tail and the platform finds it | `LivePort.tailTagged`; not run on mainnet (the Sepolia run is untagged) |

## NOT DONE
Mainnet deployment of the router; ERC-8004 registration on Celo mainnet; any mainnet payout; a payout to an independent recipient; a named user; independent users; a revoke on Altana mainnet; any settled x402 payment through the real facilitator (Sepolia stopped at the missing API key); any real Self Agent ID registration; the BRL payout on Sepolia; any mainnet run recorded in `evidence/` and verified with `npm run verify`; the public live deployment; the Loops evaluator pass on the final code.

## Limits stated plainly
* Limits are fixed UTC-day windows: across midnight UTC up to 2x a daily cap can move in a few seconds (documented, tested, deliberate).
* If the agent's keys are stolen the thief can release up to the owner's per-day release cap into the desk and walk away with it; they cannot pay arbitrary addresses from the owner's wallet.
* The per-person Gateway allowance is an app-level limit on the wall-clock UTC day; the router's own limits use chain time.
* Textile makers, the Altana relay, the x402 facilitator and Self's registry are third parties we do not control.
