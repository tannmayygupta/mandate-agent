# Security model

Status: the model below is enforced by code and tests; it has not yet been exercised on Celo mainnet or the Altana relay (see `docs/CLAIMS.md`).

## Who can do what
| Actor | Can | Cannot |
|---|---|---|
| Agent session key | call `release`, `pay`, `payBatch` within the router's and Altana's limits until expiry | add a payee, raise a limit, pause or unpause, call any other contract or method |
| Desk wallet | convert and return funds in flight | make the final payment: the last hop is always a router call from the owner's wallet |
| This server | build and execute approved plans inside the mandate | pause, revoke or reconfigure (needs the owner's own key) |
| Owner | everything, any time, with their own key | |

## Threats
| Threat | Layer that stops it | What remains |
|---|---|---|
| Agent (or a prompt-injected agent) pays an address not on the list | PayoutRouter (`NotPayee`) | none for payments; a bad list is an owner mistake |
| Agent exceeds its cap | PayoutRouter limits; Altana spend caps | up to the per-day release cap can move into the desk |
| Double payment on retry | one-time `ref` in the router; persisted steps | none known |
| Quote slippage or a bad swap | `minBuy` floor in the engine | makers are third parties |
| Stolen agent keys | session expiry, owner revoke, owner pause | the release cap, in one day, to the desk |
| Owner key theft | out of scope: the owner holds the funds | |
| Crash mid-run | persisted state; failure returns funds or flags `attention` | a human must resolve `attention` |
| An unknown outcome (a relay timeout, a swap whose answer never arrived, a crash between steps) treated as "did not happen" | a router refusal is the only final failure; anything else parks the group and the next run reads the chain (the release reference makes a resend safe) and the desk's balances (a conversion nobody recorded is recognised, not refunded blindly); boot recovery never sweeps a shared desk while any plan is in flight | a swap that lands but whose balance never shows is parked for a human; nothing here has run on a real network |
| A hostile or compromised venue response (a swap to another contract, a spender to approve, more USDT than offered) | `validateFirm`: only the pinned Textile reactor (or an address the operator adds), no native value, never more than offered | the real firm-quote shape has not been seen (Textile quotes only a funded wallet) |
| A hostile token re-entering the router mid-payout | state (reference, daily counter) is written before the token is called; a call back arrives as the token itself, which has no mandate | `test/contracts/router.test.ts`; fee-on-transfer or rebasing tokens are not supported (payees would receive less than accounted): only list standard tokens |
| Forged evidence: a lookalike router or token, a swap replaced by any successful transaction, a payment declared twice, evidence for another chain | `npm run verify` pins router, desk and tokens to published files, requires the ERC-20 transfers of every swap and return, checks release = sold + change and bought = returned = paid + dust, one chain event per payout, chain id and network label | none known; no real run exists to verify yet |
| A forged or replayed agent identity at the Gateway | Self Agent ID signature over the raw body, path, method and timestamp; replay and freshness checks; a zero person id is refused | a real registration has not been checked (NOT RUN) |
| One person using many agents to dodge limits | per-person allowance keyed by the Self nullifier | an app-level limit on the wall-clock UTC day |
| A paid x402 route abused or replayed | the facilitator verifies each signed authorization once (replay refused) | settlement through the real facilitator not run |
| The optional Agent Vault intake feeding hostile text | the text goes through the planner and becomes a proposal the owner approves | the live Agent Vault binding is not written |
| A bad or missing configuration at boot | startup guards list every problem and refuse; mainnet needs `ALLOW_MAINNET=1` | |
| UTC-midnight boundary | documented deliberate simplification | up to 2x a daily cap can move across midnight UTC |

## Reporting
Open an issue on the repository. Never post keys or `.env` contents.
