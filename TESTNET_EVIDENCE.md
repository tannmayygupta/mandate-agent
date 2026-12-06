# Testnet evidence (Celo Sepolia, chain 11142220)

Everything here happened on **Celo Sepolia with free test funds**. None of it is mainnet activity and none of it counts for the hackathon. Every hash below is checked to exist by `npm run check:evidence`; the payroll run is re-checked from the chain by `npm run verify -- --network celo-sepolia`. The same record is rendered by the app at `/testnet` (see `docs/DEPLOY.md`). Raw records: `evidence/sepolia-e2e-*.json` (one per attempt, written after every step), `evidence/celo-sepolia-run-1.json`, `evidence/celo-sepolia-identity.json`, `evidence/celo-sepolia-x402.json`, `deployments/celo-sepolia.json`.

Explorer: open any hash below at `https://celo-sepolia.blockscout.com/tx/<hash>` and any address at `https://celo-sepolia.blockscout.com/address/<address>`.

Textile does not run on Celo Sepolia. The conversion step on this network is the test-only `contracts/mocks/MockTextile.sol` at fixed test rates, and the tokens are test-only `MockERC20`s. **No Textile swap is claimed from this network.**

## Actors (public addresses only)
| Role | Address |
|---|---|
| Altana owner (EOA upgraded by the relay) | `0x69a56207B7ff443F6Dfb21EEa4DBFaAECe93dE3A` |
| Desk / agent wallet, router deployer, ERC-8004 owner, x402 PayTo | `0x8b5751D15b4e67334DFb74a818723bC4e4b05a3E` |
| Session key | `0x69d1d9A5C6550963f926065B049894f3d0cC5F75` |
| Funder (plain transfers only) and x402 test buyer | `0xd5bf826eeAc75EeCc00C7628aF7671De1BB38146` |

## Deployments
| Contract | Address | Deployment tx |
|---|---|---|
| PayoutRouter | `0x46cabb0713d316b0d12e9d865be3b41b0acd1de9` (block 43285574) | `0xa87f296becbcde5f1e027fb570f2c0328866cdb5d987b26c4f6d99d64dacf731` |
| Mock USDT (6 decimals) | `0x01e01faabc8ea6d8d7e90c5c7a273a0964e8b022` | `0x93a0161e279c045a7a4eb89bfe62727a65a6afeb2bedfc4e873e0cafcc70ddda` |
| Mock cNGN (6) | `0x9729c72b4f60cbb384cacd7221a5dbb023ff5d33` | `0x2cecdc010f321c98ef10a94d467f830292f942a9984f346e5853a48337a466c8` |
| Mock IDRX (2) | `0xd0e51adfb40855f2e63b880153cd318a5d61b5ce` | `0x99ef09a4d13fcec71574354b37ad004f7de35a29c4d23254f53725f2073a6cc6` |
| Mock wBRL (18) | `0xf0176c60311c31e97e9ef1761c9a4a04c255db9c` | `0xa252068564626585d1967fa474d1e28fc80fa997593ed62bc71daa06db2c0ea0` |
| Mock venue | `0x6de568e075826ecf8147ead0c95bd26dfc4f22f0` | recorded in `deployments/celo-sepolia.json` |

The verifier compared the router's on-chain runtime code with the compiled artifact: 5,189 bytes, identical. A first set of mock tokens without `symbol()` is retired (listed under `retired` in the deployment file; reason below).

## Results by stage
| Stage | Result | Evidence |
|---|---|---|
| Owner setup through the Altana relay (account registration, router configuration, payees, limits, approvals; admin-signed) | TESTNET VERIFIED | `0x4e373811fbff0454bda5f73daa569e349c44b3c283bcca92759672638793a000` |
| Session grant (allowlist: the router and `release`, `pay`, `payBatch` only; per-token daily caps; 2 hour expiry) | TESTNET VERIFIED | `0xcc886bcac25531fd285d44f3ad64e83718c3720423ef63a68613497c2ac31543` |
| Payroll of $75 across NGN, IDR and BRL, run by the engine with the session key | **partial**: NGN and IDR paid in full; BRL released, converted and returned to the owner, payout not sent | `evidence/celo-sepolia-run-1.json`; table below |
| Independent verifier on the recorded run | TESTNET VERIFIED: PASS, every check, including finality and the router code check. Re-checked 2026-12-06: last transaction in block 43286423, finalized block 43293040, router code 5189 bytes on chain and 5189 compiled | `npm run verify -- --network celo-sepolia`; snapshot `evidence/celo-sepolia-verify-report.json` |
| Refusals (each must name its layer; an SDK or transport error is not counted as a refusal) | TESTNET VERIFIED: 6 of 6 refused by the expected layer | table below |
| Revoke, then the revoked key tries an allowed call | TESTNET VERIFIED | revoke `0x2b21e8213d1c63d88e4a89314805a12ff9456c34d1dfa3001e881f20fda4563c`; next call refused by Altana: "Key hash 0xb7ae…a8ee is unknown" |
| ERC-8004 identity on the official Sepolia registry `0x8004A818BFB912233c491871b3d84c89A494BD9e` | TESTNET VERIFIED: agent **1246**, owned by the desk wallet; 6 of 6 checks from chain data | register `0x8fb3726dce7f0dd4c1aacbb93a9233bed4e43cc0811419e18afb31d3ac7623ef`, URI update `0x5b143baa58271a01d573a87b1026480721239263bddd8b2c6a53b44e4db9d299`; `npm run verify:identity -- --network celo-sepolia --agent-id 1246` |
| x402 through the hosted Sepolia facilitator | BLOCKED BY EXTERNAL DEPENDENCY: the 402 named the right asset, price and PayTo, and the middleware reached settlement (it settles only after the facilitator's `/verify` accepts); `/settle` answered 401 "Missing X-API-Key". No money moved (balances checked) | `evidence/celo-sepolia-x402.json`; `npm run x402:sepolia` |
| Naive control session (a `USDT.transfer` allowlist and a cap, no router) | NOT RUN: the owner ran out of test CELO for the grant | first-run record |
| Does Altana's spend cap bind tokens the router pulls with `transferFrom`? | NOT MEASURED: same reason | first-run record |

### The payroll, transaction by transaction
| Currency | Release (relayed, session key) | Swap (desk, mock venue) | Return to owner (desk) | Payout `payBatch` (relayed, session key) |
|---|---|---|---|---|
| NGN, $30 | `0xb3d37503779d142960f5ccc7fbf0908719492d430b62abd032d07c89ffbfa4e1` | `0xe33dbc7c9c1405d541991ac24320d7ddde290efc2fdd5599245574eda283fd38` | `0x7a3cbb86239151904a2318ab896bc7fc19ccf7a07719b975bdebf5bfafe921f5` | `0x487007da1feb85f651b97063cbdf1704751e6b400fb1ad7a0706880a28d9439e`: 44,968.5 mock cNGN to one payee |
| IDR, $25 | `0xd0ca3ec2f9bc58728eac6bb7d2ad404d287480bce8cca9bdd99978a96791e775` | `0x0e25284dc08bb43a1377b0ef0dac843702b09440304f27d4677a17d306627796` | `0x32dc1b472c3943593d1cd1b92e81671800139376406c8c3ad82ac4d5cb1f3a3b` | `0x6489f75e27fca8bd36ea29c30b33ea9640cc86731e9ca045fcfe9bfd46cb8e86`: 399,720 mock IDRX to one payee |
| BRL, $20 | `0xdfaef4ff37127b7426c6189905dac291bc1ecc714c28dca52324f7e7d060fce9` | `0x898084f87dc980bf7b92b64b9b931c7f2155bf43eacaf119fe2b6947e1f57b36` | `0x71ea97d8ff817ba80b04df41d382cb885e34b26c435d57848276f22364ffc726` | not sent (below) |

The desk ended holding 0 of every token. The converted 111.9216 mock wBRL is in the owner's wallet.

### Refusals
| Attempt by the session key | Refused by | Reason returned |
|---|---|---|
| `router.setPayee(attacker)` (configuration method) | Altana protocol | "This session key is not allowed to make this call" |
| `token.transfer(attacker)` directly | Altana protocol | same |
| `router.pay` to an address not on the owner's allowlist | PayoutRouter | `NotPayee` |
| `router.release` of $101 against a $100 per-release cap | PayoutRouter | `OverPerTxLimit(101000000, 100000000)` |
| replay of a release reference that already landed | PayoutRouter | `RefAlreadyUsed` |
| replay of a payout reference that already landed | PayoutRouter | `RefAlreadyUsed` |
| any call after the revoke | Altana protocol | "Key hash … is unknown" |

None of these produced a transaction: each was refused before anything was broadcast, so there is no hash to cite; the reasons are recorded in the first-run and resume-run files.

## Findings from the real network
1. **A provisioned Altana owner must never send a plain transaction.** A relay quote provisions the account with an EIP-7702 authorization at the EOA's current nonce; a later plain transfer from that EOA moved the nonce and every relayed call then failed with "invalid auth item nonce". Fixed by a fresh owner that only receives, a separate funder, and a throwaway key in `altana:quote`. `docs/incidents/2026-12-06-altana-owner-nonce-pinned-by-provisioning.md`.
2. **Tokens without `symbol()` break relayed calls.** The relay's quote lists asset movements and the Altana SDK requires a string symbol for each ERC-20; the first mock tokens had none and every session call failed validation. The mocks now have `symbol()`; the real mainnet tokens' symbols are checked by `npm run check:chain`.
3. **Relay fees on Sepolia are large and need a margin.** The relay quoted about 0.73 test CELO for the account registration (`npm run altana:quote -- --network celo-sepolia`); later relayed calls, a grant included, cost up to about 0.35 each, an estimate from the owner's balance changes rather than a recorded quote. The relay refuses ("Quote has asset deficits") unless the wallet holds roughly 1.67x the quoted fee. The session's native fee budget is set to 1 test CELO a day (`SEPOLIA_FEE_BUDGET`); it is a fee allowance, not a payout bound.
4. **The BRL payout did not go through, and the cause is not known.** First attempt: the owner had too little test CELO for the fee. Retry with fees available: the relay reported the bundle FAILED (status code 300) with no receipt, i.e. refused at its own simulation, naming no reason. The identical `payBatch` simulated from the owner straight against the router succeeds (balance, allowance and caps are fine), so the router accepts it. The session that could retry it is now revoked; a retry needs a new grant. Open.
5. **The engine once called a relay fee failure "refused by the router".** It now reports any error that is not a router revert as "the router was never reached" and leaves the payout retryable (`test/engine.test.ts`).
6. **Our ERC-8021 tag survives inside a relayed call but not at the tail.** In the relayed release `0xb3d3…a4e1` the tag bytes are inside the 1,476-byte input; the tail decoder finds nothing and the attribution SDK's `verifyTx` did not decode it on Sepolia. Whether the hackathon indexer credits relayed calls is therefore still unconfirmed (DESIGN in `docs/CLAIMS.md`). The testnet desk sends untagged transactions by design.
7. **The x402 facilitator needs an API key to settle, also on Sepolia.** Celo's instructions say a person creates it by signing in with a wallet at x402.celo.org; an agent must not mint it.

## Funding (test CELO only)
Faucet claim to the owner `0xd1543442fbc5f405a517fb36a0419e413001fa04f8cd0e2004d687e0415fff33`; desk to owner `0x8a3107bdd26d4f2aadb808f0d89e06243932a762a4a53deb619fb20220144883`; funder to owner `0xb12b508d29eeb3c7af37b0eb89f4920f79e1d1e6110f26b5fcb031684f7ff880`. Test USDC for the x402 buyer came from Circle's faucet. Earlier attempts and their funding are in the `evidence/sepolia-e2e-*.json` files.

## Reproduce
`npm run sepolia:e2e` (a fresh run; needs about 2 test CELO at the owner), `npm run sepolia:e2e -- --resume <mandateId>` (finish a stopped run), `npm run evidence -- <planId> --network celo-sepolia [--allow-open]`, `npm run verify -- --network celo-sepolia`, `npm run register8004 -- --network celo-sepolia`, `npm run x402:sepolia` (needs `X402_API_KEY`).
