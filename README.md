# Mandate

**Payroll an AI can run but cannot misdirect.**

Mandate pays remote contributors in their own local stablecoin (cNGN, IDRX, wBRL, wARS, wMXN, wCOP) while the owner keeps custody of the money in their own wallet. An AI agent runs the payroll, but a contract, not a promise, decides who can be paid, how much and until when, and the owner can stop it with one transaction. That beats a plain agent wallet, where a spend cap and a contract allowlist can still send the whole cap to *any* address.

Built solo for the *Agents Open for Business* hackathon (Celo x Loops House, 20 Nov to 7 Dec 2026). **Disclosure:** `src/kit/` (chain access, tag wiring, Textile and buy clients) is ported from my earlier project Puente (8 to 9 Nov 2026); everything else is new in this repository. AI assistance (Claude Code) was used throughout ([docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md)).

| | |
|---|---|
| **Status** | Built and tested offline; **nothing has run on Celo mainnet yet** (see [what is proven](#what-is-proven-today) and [what is not](#live-on-celo-mainnet)). |
| **Judge path** | [docs/JUDGES.md](docs/JUDGES.md) (5 minutes) · [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) · [docs/PRODUCT.md](docs/PRODUCT.md) · [docs/CLAIMS.md](docs/CLAIMS.md) · [docs/TRACKS.md](docs/TRACKS.md) · [SECURITY.md](SECURITY.md) · [docs/adr/](docs/adr/) · [docs/incidents/](docs/incidents/) · [llms.txt](llms.txt) |
| **Run it** | `npm install --ignore-scripts && npm run contracts:build && npm test && npm run test:contracts` (141 app tests, 67 contract tests) · `SIM=1 npm start` (labelled simulation) |
| **Check the claims** | `npm run check:numbers` (quoted counts equal real counts) · `npm run verify` (recorded runs re-checked against the chain) · `npm run contracts:mutate` (16 injected bugs, all caught) · per-component status in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) |

## In 30 seconds
- The owner's money stays in the owner's Altana wallet. The agent holds a session key that can only call three router methods.
- `PayoutRouter` (a contract with no admin and no funds) pins **who** can be paid and how much per payout and per UTC day. Altana's allowlist cannot express recipients; this can.
- Per currency: release to a desk wallet, convert at Textile FX with a price floor (tagged, direct transaction), return, then the router pays the listed people.
- Other agents reach it through a Gateway: an x402-paid quote, and proposals that need an agent with a verified person behind it. A proposal never moves money.
- Every refusal names the layer that refused ([five refusals](docs/TRACKS.md)). Every step is persisted and idempotent.

## What is proven today
Labels: **TEST** = a command and a count that runs offline. **NOT RUN** = built and tested against fakes or a local chain, never run on the real network.

| Area | Status | Check |
|---|---|---|
| Router rules: payee allowlist, per-payout and per-UTC-day limits, one-time refs, expiry, pause, release only to the desk | TEST | `npm run test:contracts` (67 contract tests, including a hostile re-entrant token) |
| Policy model equals the contract; tests can fail | TEST | differential fuzz (3 seeds x 1,500 operations); `npm run contracts:mutate`: 16 of 16 mutants caught |
| Payout engine: crash/resume, lost receipts, refunds, exact accounting; an unknown outcome parks instead of guessing (a late release, a swap that lands but errors, a crash after the swap) | TEST | `npm test` (141 app tests) |
| Chain verifier: receipts, Released to the desk, every Paid event, allowlist history, the ERC-20 transfers of every swap and return, release = sold + change, bought = returned = paid + dust, pinned router/desk/tokens, chain id, tag; fails on forgery | TEST | 30 verifier tests; `npm run verify` (no recorded run exists yet) |
| x402: real buyer, real facilitator code, USDT-shaped token, exact mainnet parameters, settled on a local chain; replays refused | TEST, NOT RUN on `api.x402.celo.org` | `test/contracts/x402.chain.test.ts` |
| Self Agent ID on the wire: the SDK's own signer; raw body, path, replay, freshness; one limit per person | TEST, NOT RUN against a real registration | `test/self.test.ts`, `test/gateway.test.ts` |
| ERC-8004: register, id read from the event, honest file, re-check from chain | TEST on a local registry, NOT RUN on Celo | `test/contracts/identity.test.ts`, `npm run verify:identity` |
| Altana adapter: least-authority permissions, caps, grant, revoke, no key material persisted | TEST with a stub client, NOT RUN on the relay | `test/altana.test.ts` |
| Textile client: no `includeAttribution`, proof of control, error classes, a venue response naming any contract but the pinned reactor (or more than offered) refused | TEST with a stub network, NOT RUN on mainnet; the real keyless preview parses (`npm run textile:wire`), a firm quote needs a funded wallet | `test/textile.test.ts` |
| Agent Vault: optional intake (sign in through tokens) and a guarded x402 payer | TEST with fakes, NOT RUN with the real package | `test/agentvault.test.ts` |
| Startup guards: every problem at once, mainnet needs `ALLOW_MAINNET=1`, no secret printed | TEST | `test/startup.test.ts` |
| **Mainnet rehearsal with no funds:** the whole flow on a local fork of Celo mainnet against the real USDT, cNGN, IDRX and wBRL contracts (the swap is a stand-in) | TEST (5 fork tests; nothing sent to mainnet) | `npm run test:fork` |
| **Real-chain read checks:** every hard-coded address, decimal and the USDT x402 domain match mainnet; the real Altana relay accepts our session grant and revoke, and quotes the one-time setup at about 20 CELO (about $1.10) | CHAIN reads, nothing sent | `npm run check:chain`, `npm run altana:quote` |

## Live on Celo mainnet
**None of this exists yet.** Each row names the command that will produce it.

| Item | Status | Command |
|---|---|---|
| `PayoutRouter` deployed and verified | NOT DONE | `npm run deploy:router`, `npm run verify:router` |
| Agent identity (ERC-8004) | NOT DONE | `npm run register8004`, `npm run verify:identity` |
| First tagged transaction (tag `celo_3117013300e2`) | NOT DONE | measured by `LivePort.credited`; `loops project get` |
| A tagged Textile conversion and a payout to a recipient outside the team | NOT DONE | `npm run owner -- init`, then a run; `npm run evidence -- <planId>`; `npm run verify` |
| A revoke transaction and the next run refused | NOT DONE | `npm run owner -- revoke` |
| An x402 settlement through Celo's facilitator | NOT DONE | needs the seller key (`X402_API_KEY`, `X402_PAY_TO`) |
| A Self Agent ID registration | NOT DONE | `npm run self:register` (a person scans a passport) |

## The named user and the job
**Not yet.** No named owner and no independent user exist; recipients are being recruited and every contact is logged in [docs/users.md](docs/users.md). When there is one, this section will state who, what job, what it saved (measured on a recorded run) and who funded the money.

## How the tracks are served
| Track | What the sponsor's product does here | Without it | Status |
|---|---|---|---|
| Stablecoin Corridors (Textile FX) | the conversion into the person's own currency, with a floor on every swap | people would receive dollars, not their money | built; gate not met |
| Altana Smart Agentic Wallets | owner custody, a limited session key, one-transaction revoke | the owner has to hand over keys | built; gate not met |
| Self Agent ID | only an agent with a verified person behind it may propose a payroll; one limit per person | one person can use many agents to dodge limits | built; gate not met |
| x402 on Celo | any agent can pay for a quote (how other teams' agents become independent payers) | no machine-payable service | built; gate not met |
| ERC-8004 | the agent's public identity | nobody can look it up | built; not registered |
| Agent Vault | optional intake: read the owner's approved hours without the agent seeing the password | typed payroll still works | built against fakes; **not entered as a track** unless it runs for real |

The hackathon's criteria and where each is answered (status as of today):

| Criterion (25% each for Corridors and Altana) | Where to look | Status |
|---|---|---|
| Quality of execution: works on mainnet end to end, clear repo, reproducible core flow | this README, [docs/JUDGES.md](docs/JUDGES.md), `SIM=1 npm start` | repo and offline flow: yes; **mainnet: not yet** |
| Clear value proposition | the first paragraph | yes |
| Traction with tagged on-chain activity, independent users, repeat use | [docs/users.md](docs/users.md), `/proof` | **none yet** |
| A named user and a real job done | [The named user](#the-named-user-and-the-job) | **none yet** |

## Trust model, stated plainly
| Actor | Can | Cannot |
|---|---|---|
| Agent session key | call `release`/`pay`/`payBatch` within the router's and Altana's caps until expiry | add a payee, raise a limit, pause/unpause, call any other contract or method |
| Desk wallet (agent) | convert and return funds in flight | make the final payment: the last hop is always a router call from the owner's wallet |
| Gateway | create proposals for verified agents; sell quotes | pay, approve, pause, revoke or reconfigure |
| This server | build and execute approved plans inside the mandate | pause, revoke or reconfigure (those need the owner's own key) |
| Owner | everything, any time, with their own key | |

**Worst case if the agent's keys are stolen:** the thief can release up to the owner's per-day release cap into the desk and walk away with it; they cannot pay arbitrary addresses from the owner's wallet. Limits are fixed UTC-day windows, so across midnight UTC up to 2x a daily cap can move in a few seconds: documented, tested, deliberate ([ADR 0004](docs/adr/0004-fixed-utc-day-windows-and-chain-time.md)).

## For the owner
Everything that can change or stop a mandate runs on the owner's machine with the owner's own key; the server cannot do any of it.
```bash
npm run owner -- init --label "Acme DAO" --payees payees.json --daily 500 --release 250 --days 30
npm run owner -- status | pause | resume | extend --days 30
npm run owner -- revoke --bundle mandate-bundle-<id>.json     # pauses on chain AND revokes the session key
npm run owner -- add-payee --bundle F --label Ada --address 0x.. --currency NGN --max 200
```
The operator imports the bundle with `POST /admin/mandates` (enabled only when `ADMIN_TOKEN` is set; every field is validated).

## Run
```bash
npm install --ignore-scripts
npm run contracts:build
npm run typecheck && npm test && npm run test:contracts
SIM=1 npm start                     # simulation: landing, /mandate, /refusals, /proof, /app (demo token: demo-owner-token)
npm run preflight                   # read-only live checklist of every real-world blocker
npm run sepolia:e2e                 # Altana relay + router + engine on Celo Sepolia (free test funds)
npm run deploy:router -- --dry      # mainnet deployment; needs ALLOW_MAINNET=1 and ATTRIBUTION_CODE
```

## Roadmap and gates
| Gate | Decides |
|---|---|
| A | the tag is seen on chain, the router is deployed, the ERC-8004 identity exists, `loops project get` shows the wallet, the identity and a first tagged transaction |
| B | one real tagged Textile conversion and one payout to a recipient outside the team |
| C | repeat runs, a revoke transaction and the refused next run, independent payers |
| D | docs from evidence, the Loops evaluator clean, submit |

Known open risks: the Altana relay's handling of our tag is documented but unconfirmed on a real transaction; no named customer yet; mainnet funds and the owner wallet are pending.

## License
MIT
