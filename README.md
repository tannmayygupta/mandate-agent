# Mandate

**Pay your global team in their own currency. An AI agent runs the payroll; you keep the keys; the chain enforces the limits.**

Built solo for the *Agents Open for Business* hackathon (Celo x Loops House, 20 Nov to 7 Dec 2026). Tracks: Stablecoin Corridors (Textile FX) and Altana Agent Wallets as primary; Self Agent ID as an add-on if registration proves possible.

> **Status (updated as evidence arrives; nothing here is claimed without a way to check it)**
> The contract, planner, payout engine, API and dashboard are built and tested (table below). **Not yet done:** the Altana relay path and Textile conversions have not yet run for real; there is no mainnet deployment, no real payout and no named customer yet. Each is a dated gate in [the plan](#roadmap-and-gates). This file will say so until that changes.

## The problem
Teams, DAOs and communities pay people in many countries every month. Wires are slow and costly, naira and rupiah are hard to get, and nobody dares hand an AI agent their money or keys. So payroll stays manual. Mandate makes agent-run payouts safe enough to adopt: the owner signs a *mandate* (who may be paid, how much, until when), the agent can only act inside it, and every payout can be checked on chain.

## How it works

```
 owner's Altana wallet (owner keeps custody)               desk wallet (the agent's EOA)
 ───────────────────────────────────────────               ─────────────────────────────
  1. release  ──[session key → PayoutRouter.release]──────▶  holds USDT only between steps 1 and 3
                                                              2. swap USDT → cNGN / IDRX / wBRL …
  3. ◀───────────────── return (direct tx) ──────────────────   at Textile FX (firm quote, tagged tx)
  4. pay      ──[session key → PayoutRouter.payBatch]─────▶  recipients (allowlisted on chain)
```

* **The owner's funds sit in their own Altana smart agentic wallet.** The agent holds a *session key* that can only call three router methods (`release`, `pay`, `payBatch`), with spend caps and an expiry, revocable by the owner.
* **`PayoutRouter` (new, `contracts/`) fixes what Altana's allowlist cannot express**: *who* may be paid. Per owner it enforces a payee allowlist, per-payout and per-UTC-day limits per token, one-time payment references (no double pay), an expiry, a pause switch, and that released funds can only go to one owner-chosen desk address. It holds no funds, has no admin and no upgrade path.
* **Conversion is a direct, top-level transaction from the desk wallet** carrying our ERC-8021 tag at the tail of the calldata (the form Celo's indexer reads). One release, one swap, one return and one batch payout per currency per payroll run.
* Every step is persisted; a crash resumes at the right step; any failure after money moves returns it to the owner; payments are idempotent through on-chain references.

### Trust model, stated plainly
| Actor | Can | Cannot |
|---|---|---|
| Agent session key | call `release`/`pay`/`payBatch` within the router's and Altana's caps until expiry | add a payee, raise a limit, pause/unpause, call any other contract or method (asserted on testnet, see [Sepolia run](#verification)) |
| Desk wallet (agent) | convert and return funds in flight | pay anyone directly as part of the flow: the final hop is always a router call from the owner's wallet |
| This server | build and execute plans inside the mandate | pause, revoke or reconfigure (those need the owner's own key, by design) |
| Owner | everything, any time, with their own key | |

**Worst case if the agent's keys are stolen:** the thief can release up to the owner's per-day release cap into the desk and walk away with it; they cannot pay arbitrary addresses from the owner's wallet. Owners should set the cap to what a payroll actually needs. Limits are fixed **UTC-day windows**, so across midnight UTC up to 2x a daily cap can move in a few seconds; this is documented, tested, and a deliberate simplification.

## For reviewers
[docs/JUDGES.md](docs/JUDGES.md) (5-minute path) · [docs/CLAIMS.md](docs/CLAIMS.md) (every claim with its status) · [docs/TRACKS.md](docs/TRACKS.md) · [SECURITY.md](SECURITY.md) · [CONTEXT.md](CONTEXT.md) · [docs/adr/](docs/adr/) · [docs/incidents/](docs/incidents/) · [docs/users.md](docs/users.md) · [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md) · [llms.txt](llms.txt)

## Verification
Everything below runs offline unless marked. `npm install --ignore-scripts && npm run contracts:build`.

| Claim | Command | Result today |
|---|---|---|
| Contract rules hold (every refusal, boundaries, owner isolation, odd tokens, suffix-tolerance) | `npm run test:contracts` | 18 unit tests pass (41 in the whole contract suite, including the owner operations and 10 chain-proof tamper tests) |
| Off-chain pre-check equals the contract | differential fuzz inside the above: 3 seeds x 1,500 random operations (pay, batch, release, config, pause, expiry, time jumps across UTC days), exact outcomes and balances compared; the test fails if any rule is not exercised | pass |
| The tests can actually fail | `npm run contracts:mutate` injects 14 realistic bugs (off-by-one caps, dropped payee check, dropped idempotency, wrong destination, ...) | 14/14 caught (one real gap in my tests was found and closed this way) |
| Payout engine: parsing, validation, exact accounting, every failure branch, crash/resume, lost receipts, ordering | `npm test` | 64 tests pass (includes the Gateway below) |
| `npm run verify` re-checks recorded runs (`evidence/*-run-*.json`) against the chain: receipts, Released to the desk, every Paid event, allowlist history, sums, tag. It must be able to FAIL | tamper tests in `npm run test:contracts` (amount +1, wrong payee, undeclared payment, swapped hash, no allowlist history, missing tag) | tests pass; **no real run has been verified yet** (no evidence files exist) |
| Gateway: x402-paid quote (real middleware, real signing buyer, fake facilitator), Self-verified proposals only (verifier injected), one limit per person, proposals never move money | `npm test` (`test/gateway.test.ts`, 18 tests) | pass; **not run against the real facilitator or a real Self registration** |
| Engine against the **real contract bytecode** (not the model) incl. owner pausing mid-flight | in `npm run test:contracts` | 7 scenarios pass |
| Production dependencies | `npm audit --omit=dev` | 0 vulnerabilities (dev tooling, Hardhat's `zod`, has advisories that do not ship) |
| **Altana relay, session limits, tag survival, spend caps vs router pulls, revoke (Celo Sepolia)** | `npm run sepolia:e2e` | **not run yet: waiting for testnet funds** |
| **Textile conversion, mainnet router, real payouts** | see gates | **not done** |

`SIM=1 npm start` runs the whole product on an in-memory chain. **Every page labels simulation mode, and simulated transaction hashes are rendered as `sim #n`, never as hashes.**

## Tracks and requirements
| Track | Requirement | Where it is met | Status |
|---|---|---|---|
| Corridors (Textile) | tagged Textile conversion on mainnet, used in the flow | desk wallet swap with tag at calldata tail (`src/live/livePort.ts`, `src/kit/textile.ts`) | **pending G1** |
| Corridors | payment in local stablecoin to a recipient outside the team | `router.payBatch` to payees | **pending a real customer** |
| Corridors / all | ERC-8004 identity for the agent | `scripts/register8004.ts` | pending tag + gas |
| Altana | non-custodial wallet, session key with cap + allowlist + expiry, revocable | `src/live/altana.ts`, `src/core/setup.ts`, `scripts/sepolia-e2e.ts` | **pending G0** |
| Self Agent ID | a verifier gating who may propose payroll; limits per person | `src/gateway/identity.ts`, `src/gateway/routes.ts`; tested with an injected verifier | **built, not run**: needs a real passport registration (user) and a mainnet x402 payment |
| x402 (Celo facilitator) | a paid quote endpoint any agent can call | `src/gateway/x402.ts` | **built, not run**: needs the seller key (user) and a funded payer |

## Disclosure: what is ported, what is new, how it was built
* The hackathon rules say code is written during the hackathon (from 20 Nov). `src/kit/` (chain access, the tag wiring, a Textile RFQ client, an x402 buy client, an ERC-8004 helper, a JSON store and a simulation harness) is **ported from my earlier project Puente** ([github.com/tannmayygupta/puente-agent](https://github.com/tannmayygupta/puente-agent), written 8 to 9 Nov 2026) and adapted for new corridors. **Everything else is new in this repository**: `contracts/`, `src/core/` (policy model, planner, engine, setup), `src/live/` (Altana + Celo port), `src/app.ts` and `src/web/`, and all tests.
* AI-assisted development (Claude Code) was used throughout, with every claim above backed by a runnable check.

## For the owner
Everything that can change or stop a mandate runs on the owner's machine with the owner's own key; the server cannot do any of it.
```bash
npm run owner -- init --label "Acme DAO" --payees payees.json --daily 500 --release 250 --days 30
                      # setup + session grant; prints the owner token once; writes a bundle with no secrets
npm run owner -- status | pause | resume | extend --days 30
npm run owner -- revoke --bundle mandate-bundle-<id>.json     # pauses on chain AND revokes the session key
npm run owner -- add-payee --bundle F --label Ada --address 0x.. --currency NGN --max 200
```
The operator imports the bundle with `POST /admin/mandates` (enabled only when `ADMIN_TOKEN` is set; every field is validated and a session blob containing key material is rejected).

## Run
```bash
npm install --ignore-scripts
npm run contracts:build
npm run typecheck && npm test && npm run test:contracts
SIM=1 npm start                     # simulation; owner token printed on the page
npm run wallet:new && npm run wallet:new -- --name TEST_OWNER && npm run wallet:new -- --name SESSION
npm run sepolia:e2e                 # free test funds only
npm run deploy:router -- --dry      # mainnet deployment (needs ATTRIBUTION_CODE); then `npm run verify:router`
```

## Roadmap and gates
| Gate | Date | What decides it |
|---|---|---|
| G0 | after testnet funds | does the Altana relay work as documented; is our tag at the tail of relayed transactions (measured per transaction, never assumed) |
| G1 | 30 Nov | one real tagged Textile conversion and one payout to a recipient outside the team |
| G2 | 2 Dec | Self Agent ID go / no-go |
| Submit | 5 Dec (IST evening) | deadline 7 Dec 09:00 GMT |

Known open risks: Altana's relay may not preserve a tag at the calldata tail (design already puts the conversion, the transaction that must be tagged, on the desk wallet's direct path); Textile needs an API key for the owner-side proof flow; a named customer is not yet secured.

## License
MIT
