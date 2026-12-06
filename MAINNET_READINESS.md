# Mainnet readiness

Status: **IMPLEMENTED, OFFLINE VERIFIED, MAINNET DEPLOYMENT PENDING FUNDING.** Nothing has been deployed to or sent on Celo mainnet. The same code and scripts ran on Celo Sepolia (`TESTNET_EVIDENCE.md`). This file lists every mainnet action, what is prepared for it and what blocks it. Labels:

| Label | Meaning |
|---|---|
| MAINNET READY | the script exists, was dry-run against mainnet or run on Sepolia, and needs only funds and the owner's go-ahead |
| MAINNET DEPLOYMENT PENDING FUNDING | cannot run without CELO or USDT we do not have |
| BLOCKED BY EXTERNAL DEPENDENCY | needs a person or a third party |

Last updated 2026-12-06. Wallet state read from chain by `npm run preflight` at 16:23 UTC: desk `0x8b57…5a3E` 0 CELO, 0 USDT; test owner `0xd5bf…8146` 0 CELO, 0 USDT on mainnet. `CELO_RPC_URL` points at a Chainstack Celo mainnet node (chain id 42220 read through it); no `OWNER_PRIVATE_KEY` exists yet.

## Funding required (read by `npm run preflight`)
| Wallet | Needs | For |
|---|---|---|
| Desk | at least 0.2 CELO and 0.5 USDT (about 0.1 CELO to deploy the router) | router deployment, ERC-8004 registration, gas for the tagged swap and return |
| Owner | at least 20 CELO (the relay quotes about 9.7 required, 19.4 recommended) and at least 3 USDT (use about 5) | the one-time Altana account setup and the payroll principal |
| Total | about 25 CELO (about $3 at the quoted price) and about 5 USDT | the whole first run |

## Actions
| # | Action | Label | Command and notes |
|---|---|---|---|
| 1 | Compile and test the router | MAINNET READY | `npm run contracts:build`, `npm run test:contracts` (done, 69 tests); `npm run contracts:mutate` (16 of 16 injected bugs caught) |
| 2 | Mainnet constants match the chain (tokens, reactor, registries, Permit2, Altana, USDT x402 domain) | MAINNET READY | `npm run check:chain`: passes against a Chainstack node; reads only. The token and reactor addresses equal the list on the hackathon's Corridors page |
| 3 | Deploy the PayoutRouter | MAINNET READY, MAINNET DEPLOYMENT PENDING FUNDING | `ALLOW_MAINNET=1 npm run deploy:router -- --dry` was run on 2026-12-06 against mainnet through the Chainstack node: it estimated 1,186,067 gas and sent nothing. Then run it without `--dry`. Records `deployments/celo.json` and compares runtime code to the artifact. The same script deployed the Sepolia router |
| 4 | Verify the router's source on the explorer | MAINNET DEPLOYMENT PENDING FUNDING | `npm run verify:router` after step 3 |
| 5 | Register the agent on ERC-8004 | MAINNET READY, MAINNET DEPLOYMENT PENDING FUNDING | `npm run register8004`; ran on Sepolia (agent 1246) and the call shape was simulated against the mainnet registry (`npm run check:chain`). Set `AGENT_ID`, then `npm run verify:identity`. Do not reuse another project's id |
| 6 | Generate the owner key | MAINNET READY | `npm run wallet:new -- --name OWNER`; it stays in `.env` |
| 7 | Owner init: Altana account, router configuration, session grant | MAINNET READY, MAINNET DEPLOYMENT PENDING FUNDING | `npm run owner -- init ...`; the same setup and grant ran through the Sepolia relay. Read the rules below first |
| 8 | First tagged Textile conversion and payout to an outside recipient | MAINNET DEPLOYMENT PENDING FUNDING, BLOCKED BY EXTERNAL DEPENDENCY | needs the desk to hold USDT before Textile quotes; the firm-quote shape is unseen; needs the recipient's address and consent |
| 9 | Export and verify the run | MAINNET READY | `npm run evidence -- <planId>`, `npm run verify` (reads `deployments/celo.json`); PASS on the Sepolia run. The verifier waits for finality: run it some minutes after the last transaction |
| 10 | Revoke and show the next run refused | MAINNET READY, MAINNET DEPLOYMENT PENDING FUNDING | `npm run owner -- revoke --bundle <file>`; shown on Sepolia |
| 11 | x402 settlement through the Celo facilitator | BLOCKED BY EXTERNAL DEPENDENCY | needs `X402_API_KEY`, which a person creates at x402.celo.org (an agent must not mint it); the same key works on Sepolia, so `npm run x402:sepolia` should come first. `X402_PAY_TO` is the receiving address. Optional for the Altana and Corridors tracks |
| 12 | Self Agent ID registration | BLOCKED BY EXTERNAL DEPENDENCY | a person scans a passport: `npm run self:register`; optional |
| 13 | Public URL | MAINNET READY | a host and `PUBLIC_URL`; not funding-dependent, owner's choice |

## Rules learned on Sepolia that bind the mainnet run
1. **Once the owner is provisioned at Altana, it never sends a plain transaction.** A plain transfer from the owner's own address advances the nonce its delegation is pinned to, and every relayed call then fails ("invalid auth item nonce"). Fund the owner from another wallet; move nothing out of it except through the relay. Incident: `docs/incidents/2026-12-06-altana-owner-nonce-pinned-by-provisioning.md`.
2. **Every ERC-20 the relay moves must have a string `symbol()`.** The relay refused a token without one. `npm run check:chain` fails if any configured mainnet token (USDT, USDC, USAT, cNGN, IDRX, wBRL and the other locals) lacks one; all pass today.
3. **Hold a margin over the relay's quoted fee.** On Sepolia the relay refused unless the wallet held about 1.67x its quote. The mainnet figures above (9.7 required, 19.4 recommended) already follow the relay's own recommendation.
4. **A relay `FAILED` with no receipt is a refusal in the relay's simulation, not a revert on chain.** The Sepolia BRL payout (the 18-decimal test wBRL, third currency of the payroll) met exactly this while the same call succeeded in a direct simulation against the router. Cause unknown. The engine parks it with the converted money in the owner's wallet. The first mainnet run should be small and in one currency, so a refusal costs little and is easy to read.
5. **Verify after finality.** On Sepolia the finalized block trailed the head by more than 1,500 blocks; the verifier fails a run whose transactions are not yet final rather than passing it early.

## Pre-execution checklist (every item before step 3)
1. `npm run typecheck`, `npm test`, `npm run test:contracts`, `npm run contracts:mutate`, `npm run check:numbers`, `npm run check:claims` all pass on the commit being deployed.
2. `npm run preflight` shows the wallets funded and no unexpected TODO.
3. `ALLOW_MAINNET=1` and `ATTRIBUTION_CODE` are set deliberately; the session key differs from the desk key.
4. The owner has decided the limits (daily, per-payout, release cap) and expiry; the recipient list contains only the agreed recipient.
5. The first run is small (a few dollars) with one outside recipient.
6. The Sepolia run (`TESTNET_EVIDENCE.md`) is done (2026-12-06; the BRL payout and the spend-cap measurement are open there), and the owner has read the rules above.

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
Steps 3, 4, 5, 7, 8, 9, 10 in that order, each with its receipt checked and written to `TESTNET_EVIDENCE.md` (for Sepolia) or `docs/CLAIMS.md` and `IMPLEMENTATION_STATUS.md` (for mainnet). A first real run will probably need a fix cycle: the relay has been seen on Sepolia only, and the Textile firm quote and the tag crediting have never been seen.
