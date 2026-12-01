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
| A forged or replayed agent identity at the Gateway | Self Agent ID signature over the raw body, path, method and timestamp; replay and freshness checks; a zero person id is refused | a real registration has not been checked (NOT RUN) |
| One person using many agents to dodge limits | per-person allowance keyed by the Self nullifier | an app-level limit on the wall-clock UTC day |
| A paid x402 route abused or replayed | the facilitator verifies each signed authorization once (replay refused) | settlement through the real facilitator not run |
| The optional Agent Vault intake feeding hostile text | the text goes through the planner and becomes a proposal the owner approves | the live Agent Vault binding is not written |
| A bad or missing configuration at boot | startup guards list every problem and refuse; mainnet needs `ALLOW_MAINNET=1` | |
| UTC-midnight boundary | documented deliberate simplification | up to 2x a daily cap can move across midnight UTC |

## Reporting
Open an issue on the repository. Never post keys or `.env` contents.
