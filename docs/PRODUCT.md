# Product: what Mandate is for, and why it is not just an agent wallet

Status: the product is built and tested offline. The mainnet journey below is **not yet run**; each step says what runs today. Evidence and status per component: `IMPLEMENTATION_STATUS.md`.

## The problem
Small remote teams and DAOs pay contractors in many countries. The people paid want their own money (naira, rupiah, reais), not dollars they must convert. The owner would like an AI agent to run the payroll, but will not give an agent a wallet key. The choices today:
* **Hand the agent a funded wallet with a spend cap and a contract allowlist.** The cap limits how much, not to whom: a hijacked or prompt-injected agent can send the whole cap to any address.
* **Do it by hand every month.** Safe, slow, and the reason the agent was wanted.

## The product, in one sentence
Mandate lets an AI agent run a payroll in local stablecoins from a wallet the owner keeps custody of, while a contract the owner configured, not the agent, decides who can be paid, how much per payout and per UTC day, and until when; the owner stops it with one transaction.

## Who needs it, and what happens without it
| Who | Job | Without Mandate |
|---|---|---|
| An owner of a small remote team or DAO | pay contractors in their own currency each month | pays by hand, or trusts an agent with a key and a cap that does not name recipients |
| The contractor | receive cNGN, IDRX, wBRL, wARS, wMXN or wCOP | receives dollars and converts them, at their own cost |
| A developer building a payroll or treasury agent | give the agent bounded authority | rebuilds recipient pinning, idempotency and recovery per project |

No named customer exists yet; `docs/users.md` stays empty until one agrees. The sections above are the intended user, not a claim of adoption.

## What is technically different (and the evidence)
| Difference | Why it matters | Evidence |
|---|---|---|
| The recipient list is enforced on chain. Altana's session allowlist is `{to, signature}` and cannot say "only to these people"; `PayoutRouter` does | a hijacked agent cannot redirect money | `test/contracts/router.test.ts`, `test/contracts/router.fuzz.test.ts`, `npm run contracts:mutate` |
| The router has no admin, no upgrade path, holds no funds and takes no fee | nothing to trust except the owner's own configuration | `contracts/PayoutRouter.sol` |
| The agent only ever touches the owner's money through three router methods; the last hop to a person is always an on-chain-checked router call | the desk wallet that converts currencies cannot pay anyone | `test/engine.test.ts`, `test/contracts/engine.chain.test.ts` |
| Every step is idempotent and an unknown outcome parks instead of guessing | a timeout cannot double-pay or strand money silently | `test/engine.test.ts` (recovery tests), incident `docs/incidents/2026-12-04-independent-review-fund-stranding-and-forgeable-evidence.md` |
| A run can be re-checked from the chain without trusting our dashboard: receipts, the ERC-20 transfers of each hop, the router's events, the allowlist at the time of payment | a judge or an auditor does not have to believe us | `npm run verify`, 30 tamper and consistency tests in `test/contracts/engine.chain.test.ts` |

Not claimed: that this is the first or only payroll agent. Payroll and payout was a crowded idea in this hackathon (by our own reading, about half of the 63 gallery entries on 3 December), so the difference above is the point, not the category.

## Architecture
```
 owner (own key) ──configure/pause/revoke──▶ PayoutRouter (no admin, no funds)
      │                                          ▲  release / pay / payBatch only
      ▼                                          │
 owner's Altana wallet ◀── session key (cap, allowlist = router methods, expiry) ── agent (this server)
      │ release USDT                              │
      ▼                                           │ per currency
   desk wallet ──direct, tagged swap──▶ Textile FX ──▶ local stablecoin ──return──▶ owner's wallet ──payBatch──▶ people
```
Other agents reach it through a Gateway (an x402-paid quote; proposals that need an agent with a verified person behind it). A proposal never moves money; only the owner approves.

## The journey a judge sees, and what runs today
| # | Step | Today |
|---|---|---|
| 1 | an agent or owner submits a payroll ("Ada 120, Budi 80") | runs (simulation) |
| 2 | the owner has granted a session key with a cap, a call allowlist and an expiry | built; **not run on Altana** |
| 3 | the plan is checked against the live on-chain policy before any money moves | runs (simulation, local chain, mainnet fork) |
| 4 | the agent releases USDT to the desk, converts each currency at Textile, returns it, pays through the router | runs in simulation and on a local fork with a stand-in swap; **no real swap yet** |
| 5 | the run is exported as evidence and `npm run verify` re-checks it from the chain | built and tamper-tested; **no real run recorded** |
| 6 | an unauthorized payment (unlisted payee, over the cap, unverified agent, bad quote) is refused, and the page names the layer | runs (`/refusals`) |
| 7 | the owner revokes; the next run is refused | built (`npm run owner -- revoke`); **not run on Altana** |

Only the rows marked "runs" may be shown as working. Every simulated page says so.

## Path to adoption (a plan, not a result)
1. One real owner and one real recipient run one small payroll on mainnet; both are named with consent in `docs/users.md`.
2. Repeat monthly for the same owner; that is the evidence of use.
3. Publish `PayoutRouter` and the verifier as a small library so a payroll or treasury agent can adopt the recipient-pinning without our server.
4. Wait for a sponsor to confirm how a session's spend cap binds tokens a contract pulls; the design assumes it does not and does not depend on it.

## Production gaps stated plainly
One server process with a JSON file for state (no multi-instance); a shared desk wallet across mandates; Textile, the Altana relay, the x402 facilitator and Self's registry are third parties; no external audit of the router; fixed UTC-day windows allow up to twice a daily cap across midnight UTC.
