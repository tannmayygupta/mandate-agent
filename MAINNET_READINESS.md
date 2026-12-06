# Mainnet readiness

Status: **nothing is MAINNET_DEPLOYED or MAINNET_VERIFIED.** This file lists every mainnet action, what is prepared for it and what blocks it. Labels:

| Label | Meaning |
|---|---|
| READY_FOR_DEPLOYMENT | the script exists, was dry-run or tested offline, and needs only funds and the owner's go-ahead |
| READY_FOR_EXECUTION | a runbook step with a command that exists |
| BLOCKED_BY_FUNDING | cannot run without CELO or USDT we do not have |
| BLOCKED_BY_EXTERNAL_SERVICE | needs a person or a third party |
| MAINNET_DEPLOYED | a deployment transaction exists (hash on file) |
| MAINNET_VERIFIED | executed, receipts checked, `npm run verify` passes |

Last updated 2026-12-06. Current wallet state, read from chain: desk `0x8b57…5a3E` 0 CELO, 0 USDT; owner `0xd5bf…8146` 0 CELO, 0 USDT. `CELO_RPC_URL` points at a Chainstack Celo mainnet node (chain id 42220 read through it); no `OWNER_PRIVATE_KEY` exists yet.

## Funding required (read by `npm run preflight`)
| Wallet | Needs | For |
|---|---|---|
| Desk | at least 0.2 CELO and 0.5 USDT (about 0.1 CELO to deploy the router) | router deployment, ERC-8004 registration, gas for the tagged swap and return |
| Owner | at least 20 CELO (the relay quotes about 9.7 required, 19.4 recommended) and at least 3 USDT (use about 5) | the one-time Altana account setup and the payroll principal |
| Total | about 25 CELO (about $3 at the quoted price) and about 5 USDT | the whole first run |

## Actions
| # | Action | Label | Command and notes |
|---|---|---|---|
| 1 | Compile and test the router | READY_FOR_EXECUTION | `npm run contracts:build`, `npm run test:contracts` (done, 67 tests) |
| 2 | Mainnet constants match the chain (tokens, reactor, registries, Permit2, Altana, USDT x402 domain) | READY_FOR_EXECUTION | `npm run check:chain`: passes against a Chainstack node; reads only. The token and reactor addresses equal the list on the hackathon's Corridors page |
| 3 | Deploy the PayoutRouter | READY_FOR_DEPLOYMENT, BLOCKED_BY_FUNDING | `ALLOW_MAINNET=1 npm run deploy:router -- --dry` was run on 2026-12-06 against mainnet through the Chainstack node: it estimated 1,186,067 gas and sent nothing. Then run it without `--dry`. Records `deployments/celo.json` and compares runtime code to the artifact |
| 4 | Verify the router's source on the explorer | BLOCKED_BY_FUNDING | `npm run verify:router` after step 3 |
| 5 | Register the agent on ERC-8004 | READY_FOR_EXECUTION, BLOCKED_BY_FUNDING | `npm run register8004`; the call shape was simulated against the real registry with no transaction (`npm run check:chain`). Set `AGENT_ID`, then `npm run verify:identity`. Do not reuse another project's id |
| 6 | Generate the owner key | READY_FOR_EXECUTION | `npm run wallet:new -- --name OWNER`; it stays in `.env` |
| 7 | Owner init: Altana account, router configuration, session grant | BLOCKED_BY_FUNDING | `npm run owner -- init ...`; the relay accepts our grant (read-only quote) but it has never been sent |
| 8 | First tagged Textile conversion and payout to an outside recipient | BLOCKED_BY_FUNDING, BLOCKED_BY_EXTERNAL_SERVICE | needs the desk to hold USDT before Textile quotes; the firm-quote shape is unseen; needs the recipient's address and consent |
| 9 | Export and verify the run | READY_FOR_EXECUTION | `npm run evidence -- <planId>`, `npm run verify` (reads `deployments/celo.json`) |
| 10 | Revoke and show the next run refused | BLOCKED_BY_FUNDING | `npm run owner -- revoke --bundle <file>` |
| 11 | x402 settlement through the Celo facilitator | BLOCKED_BY_EXTERNAL_SERVICE | needs the seller key (`X402_API_KEY`, `X402_PAY_TO`); optional for the Altana and Corridors tracks |
| 12 | Self Agent ID registration | BLOCKED_BY_EXTERNAL_SERVICE | a person scans a passport: `npm run self:register`; optional |
| 13 | Public URL | READY_FOR_DEPLOYMENT | a host and `PUBLIC_URL`; not funding-dependent, owner's choice |

## Pre-execution checklist (every item before step 3)
1. `npm run typecheck`, `npm test`, `npm run test:contracts`, `npm run contracts:mutate`, `npm run check:numbers`, `npm run check:claims` all pass on the commit being deployed.
2. `npm run preflight` shows the wallets funded and no unexpected TODO.
3. `ALLOW_MAINNET=1` and `ATTRIBUTION_CODE` are set deliberately; the session key differs from the desk key.
4. The owner has decided the limits (daily, per-payout, release cap) and expiry; the recipient list contains only the agreed recipient.
5. The first run is small (a few dollars) with one outside recipient.
6. The Sepolia run (`TESTNET_EVIDENCE.md`) is done or the owner has accepted that it is not.

## Monitoring and incident response
| Event | What to see | What to do |
|---|---|---|
| A group lands in `attention` | the dashboard and `GET /api/plans` show the reason | read the transaction named in the reason; `retry` only after a human has checked the chain (an unknown swap is never guessed) |
| Suspected agent key theft | unexpected `Released` events for the owner on the router, or `/proof` totals | `npm run owner -- pause`, then `npm run owner -- revoke --bundle <file>`: pause stops the router on chain, revoke removes the session key |
| A wrong payee was listed | the owner's own list | `npm run owner -- remove-payee`; payments already made cannot be reversed |
| Venue (Textile) misbehaves | the engine refuses below the floor, the guard refuses a foreign swap target | nothing is paid on a refused swap; the release is returned to the owner |
| The server restarts mid-run | state is persisted per step | boot recovery reads the chain; it never sweeps a shared desk while any plan is in flight |

There is no pager and no alerting service: monitoring is the dashboard, `/proof` and the router's events. That is a limit, not a feature.

## What remains once funded
Steps 3, 4, 5, 7, 8, 9, 10 in that order, each with its receipt checked and written to `TESTNET_EVIDENCE.md` (for Sepolia) or `docs/CLAIMS.md` and `IMPLEMENTATION_STATUS.md` (for mainnet). A first real run will probably need a fix cycle: the relay, the Textile firm quote and the tag crediting have never been seen.
