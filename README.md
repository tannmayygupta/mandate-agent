# Mandate

**Payroll an AI can run but cannot misdirect.** A policy-controlled payout agent: it executes cross-border payroll with restricted authority, and every claimed payment can be verified independently from the chain.

**The problem.** An agent that moves money is only safe if it never holds the wallet. A plain agent wallet with a spend cap and a contract allowlist can still send the whole cap to *any* address, and an app that says "paid" proves nothing.

**What Mandate does.** The owner keeps the money in their own wallet. The agent holds a session key that can call three functions on one contract. That contract (`PayoutRouter`, no admin, no funds) pins who can be paid, how much per payout and per UTC day, and until when; the owner can stop everything with one transaction. Remote contributors are paid in their own local stablecoin (cNGN, IDRX, wBRL, wARS, wMXN, wCOP). A separate verifier then re-derives the run from the chain.

**An operation is not "paid" because the application says so. It is paid when the transaction evidence checks out, and a failed or unknown step is reported as such.**

| Guarantee | In one line | Check it |
|---|---|---|
| **1. Authority control** | the agent cannot do anything outside its session, and nothing after a revoke | [Check 1](docs/JUDGE.md#check-1-the-agent-cannot-keep-authority-after-the-owner-revokes-it): setup, grant, revoke and six refusals on Celo Sepolia |
| **2. Payment execution that admits failure** | release, convert, return, pay; a step that did not complete is declared, never guessed | [Check 2](docs/JUDGE.md#check-2-a-payment-is-not-trusted-just-because-the-application-says-so): NGN and IDR paid, **BRL not paid and declared so** |
| **3. Independent verification** | a verifier reads receipts, events, transfers, finality and the router's code, not our database | [Check 3](docs/JUDGE.md#check-3-a-separate-verifier-re-derives-the-run-from-the-chain): `npm run verify -- --network celo-sepolia` |

**Where this was run.** Celo **Sepolia**, with free test funds. **Nothing has run on Celo mainnet.** Textile does not run on Sepolia, so the conversion there is a test-only mock venue and no Textile swap is claimed. Offline: 156 app tests, 69 contract tests, 16 of 16 injected router bugs caught.

```bash
npm install --ignore-scripts && npm run contracts:build
npm run verify -- --network celo-sepolia     # re-checks the recorded run against the public chain, no key needed
SIM=1 npm start                              # then open /testnet (recorded evidence) and /refusals (labelled simulation)
```

| Evidence at a glance (Celo Sepolia, chain 11142220) | Result | Full hashes |
|---|---|---|
| Router deployed, on-chain code equals the compiled contract (5,189 bytes) | TESTNET VERIFIED | [EVIDENCE_LEDGER.md](docs/EVIDENCE_LEDGER.md) |
| Altana setup, session grant, revoke, and a refused call after the revoke | TESTNET VERIFIED | [docs/JUDGE.md](docs/JUDGE.md) |
| $75 payroll: NGN and IDR paid; BRL converted and returned, **not paid** | partial, declared | [docs/JUDGE.md](docs/JUDGE.md), `evidence/celo-sepolia-run-1.json` |
| Six out-of-scope attempts, each refused by the layer that owns the rule | TESTNET VERIFIED | [docs/JUDGE.md](docs/JUDGE.md) |
| ERC-8004 agent 1246 (Sepolia registry) | TESTNET VERIFIED | `evidence/celo-sepolia-identity.json` |
| Independent verifier on the recorded run | PASS | `evidence/celo-sepolia-verify-report.json` |
| x402 settlement; Self Agent ID; Textile firm quote; anything on mainnet | BLOCKED BY EXTERNAL DEPENDENCY, or NOT RUN | [Known gaps](docs/JUDGE.md#known-gaps-so-you-do-not-have-to-find-them) |

Status in one sentence: implemented and offline verified, with the execution workflow deployed and independently verified on Celo Sepolia; mainnet deployment and execution are pending funding and external dependencies.

Built solo for the *Agents Open for Business* hackathon (Celo x Loops House, 20 Nov to 7 Dec 2026). **Disclosure:** `src/kit/` (chain access, tag wiring, Textile and buy clients) is ported from my earlier project Puente (8 to 9 Nov 2026); everything else is new in this repository. AI assistance (Claude Code) was used throughout ([docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md)).

| | |
|---|---|
| **Status** | Built and tested offline; run with test funds on Celo Sepolia ([what ran](#on-celo-sepolia-test-funds)); **nothing has run on Celo mainnet yet** ([what is not](#live-on-celo-mainnet)). |
| **Judge path** | [docs/JUDGE.md](docs/JUDGE.md) (three claims, each checkable) · [docs/JUDGES.md](docs/JUDGES.md) (command path, 5 minutes) · [docs/EVIDENCE_LEDGER.md](docs/EVIDENCE_LEDGER.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) · [docs/SUBMISSION.md](docs/SUBMISSION.md) · [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) · [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md) (also served at `/testnet`; deployment steps in [docs/DEPLOY.md](docs/DEPLOY.md)) · [docs/PRODUCT.md](docs/PRODUCT.md) · [docs/CLAIMS.md](docs/CLAIMS.md) · [docs/TRACKS.md](docs/TRACKS.md) · [SECURITY.md](SECURITY.md) · [docs/adr/](docs/adr/) · [docs/incidents/](docs/incidents/) · [llms.txt](llms.txt) |
| **Run it** | `npm install --ignore-scripts && npm run contracts:build && npm test && npm run test:contracts` (156 app tests, 69 contract tests) · `SIM=1 npm start` (labelled simulation) |
| **Check the claims** | `npm run check:numbers` (quoted counts equal real counts) · `npm run verify -- --network celo-sepolia` (the recorded Sepolia run re-checked against the chain) · `npm run check:evidence` (every cited hash exists) · `npm run contracts:mutate` (16 injected bugs, all caught) |

## In 30 seconds
- The owner's money stays in the owner's Altana wallet. The agent holds a session key that can only call three router methods.
- `PayoutRouter` (a contract with no admin and no funds) pins **who** can be paid and how much per payout and per UTC day. Altana's allowlist cannot express recipients; this can.
- Per currency: release to a desk wallet, convert at Textile FX with a price floor (tagged, direct transaction), return, then the router pays the listed people.
- Other agents reach it through a Gateway: an x402-paid quote, and proposals that need an agent with a verified person behind it. A proposal never moves money.
- Every refusal names the layer that refused ([five refusals](docs/TRACKS.md)). Every step is persisted and idempotent.

## What is proven today
Labels: **TEST** = a command and a count that runs offline. **TESTNET** = ran on Celo Sepolia with test funds, hash on file. **NOT RUN** = built and tested against fakes or a local chain, never run on the real network.

| Area | Status | Check |
|---|---|---|
| Router rules: payee allowlist, per-payout and per-UTC-day limits, one-time refs, expiry, pause, release only to the desk | TEST | `npm run test:contracts` (69 contract tests, including a hostile re-entrant token) |
| Policy model equals the contract; tests can fail | TEST | differential fuzz (3 seeds x 1,500 operations); `npm run contracts:mutate`: 16 of 16 mutants caught |
| Payout engine: crash/resume, lost receipts, refunds, exact accounting; an unknown outcome parks instead of guessing (a late release, a swap that lands but errors, a crash after the swap) | TEST | `npm test` (156 app tests) |
| Chain verifier: receipts, Released to the desk, every Paid event, allowlist history, the ERC-20 transfers of every swap and return, release = sold + change, bought = returned = paid + dust, pinned router/desk/tokens, router code equals the artifact, finality, chain id, tag; fails on forgery | TEST; PASS on the Sepolia run | `test/contracts/engine.chain.test.ts`; `npm run verify -- --network celo-sepolia` |
| x402: real buyer, real facilitator code, USDT-shaped token, exact mainnet parameters, settled on a local chain; replays refused | TEST, NOT RUN on `api.x402.celo.org` | `test/contracts/x402.chain.test.ts` |
| Self Agent ID on the wire: the SDK's own signer; raw body, path, replay, freshness; one limit per person | TEST, NOT RUN against a real registration | `test/self.test.ts`, `test/gateway.test.ts` |
| ERC-8004: register, id read from the event, honest file, re-check from chain | TEST on a local registry; TESTNET agent 1246; NOT RUN on mainnet | `test/contracts/identity.test.ts`, `npm run verify:identity` |
| Altana adapter: least-authority permissions, caps, grant, revoke, no key material persisted | TEST with a stub client; TESTNET on the Sepolia relay; NOT RUN on mainnet | `test/altana.test.ts`, `npm run sepolia:e2e` |
| Textile client: no `includeAttribution`, proof of control, error classes, a venue response naming any contract but the pinned reactor (or more than offered) refused | TEST with a stub network, NOT RUN on mainnet; the real keyless preview parses (`npm run textile:wire`), a firm quote needs a funded wallet | `test/textile.test.ts` |
| Agent Vault: optional intake (sign in through tokens) and a guarded x402 payer | TEST with fakes, NOT RUN with the real package | `test/agentvault.test.ts` |
| Startup guards: every problem at once, mainnet needs `ALLOW_MAINNET=1`, no secret printed | TEST | `test/startup.test.ts` |
| **Mainnet rehearsal with no funds:** the whole flow on a local fork of Celo mainnet against the real USDT, cNGN, IDRX and wBRL contracts (the swap is a stand-in) | TEST (5 fork tests; nothing sent to mainnet) | `npm run test:fork` |
| **Real-chain read checks:** every hard-coded address, decimal and the USDT x402 domain match mainnet; the real Altana relay accepts our session grant and revoke, and quotes the one-time setup at about 20 CELO (about $1.10) | CHAIN reads, nothing sent | `npm run check:chain`, `npm run altana:quote` |

## On Celo Sepolia (test funds)
As of 2026-12-06, TESTNET: test CELO and test tokens, on a network that counts for no hackathon gate. Every hash is in [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md).

| What ran | Result |
|---|---|
| Router deployed (`0x46cabb0713d316b0d12e9d865be3b41b0acd1de9`), on-chain code equals the artifact | done |
| Owner's Altana account set up and a session key granted through the real relay | done |
| A payroll in three currencies through the relay (the conversion is a test-only mock venue: Textile has no testnet) | NGN and IDR paid; **BRL converted and returned, not paid** (the relay refused the batch in its own simulation, cause unknown) |
| Six out-of-scope attempts by the session key | all six refused by the layer that owns the rule (Altana 2, router 4) |
| Revoke, then the revoked key tries an allowed call | refused by Altana |
| ERC-8004 identity | agent 1246 on the official Sepolia registry |
| Independent verifier on the recorded run | PASS (`npm run verify -- --network celo-sepolia`) |
| x402 paid quote against the hosted Sepolia facilitator | 402 correct; settlement refused for want of the facilitator API key; no money moved |

## Live on Celo mainnet
**None of this exists yet.** Each row names the command that will produce it.

| Item | Status | Command |
|---|---|---|
| `PayoutRouter` deployed and verified | NOT DONE | `npm run deploy:router`, `npm run verify:router` |
| Agent identity (ERC-8004) | NOT DONE | `npm run register8004`, `npm run verify:identity` |
| First tagged transaction (tag `celo_3117013300e2`) | NOT DONE | measured by `LivePort.credited`; `loops project get` |
| A tagged Textile conversion and a payout to a recipient outside the team | NOT DONE | `npm run owner -- init`, then a run; `npm run evidence -- <planId>`; `npm run verify` |
| A revoke transaction and the next run refused | NOT DONE | `npm run owner -- revoke` |
| An x402 settlement through Celo's facilitator | NOT DONE | needs `X402_API_KEY` (a person creates it at x402.celo.org) and `X402_PAY_TO`; `npm run x402:sepolia` first |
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
npm run sepolia:e2e                 # Altana relay + router + engine on Celo Sepolia (spends test CELO)
npm run verify -- --network celo-sepolia   # re-check the recorded Sepolia run against the chain
npm run deploy:router -- --dry      # mainnet deployment; needs ALLOW_MAINNET=1 and ATTRIBUTION_CODE
```

## Roadmap and gates
| Gate | Decides |
|---|---|
| A | the tag is seen on chain, the router is deployed, the ERC-8004 identity exists, `loops project get` shows the wallet, the identity and a first tagged transaction |
| B | one real tagged Textile conversion and one payout to a recipient outside the team |
| C | repeat runs, a revoke transaction and the refused next run, independent payers |
| D | docs from evidence, the Loops evaluator clean, submit |

Known open risks: on Sepolia the tag sits inside the relayed transaction's input, not at its tail, and the SDK decoder did not report it, so crediting of relayed calls is unconfirmed; the relay refused one payout batch for a reason it did not give; Altana's spend cap on tokens the router pulls is unmeasured; no named customer yet; mainnet funds and the owner wallet are pending.

## License
MIT
