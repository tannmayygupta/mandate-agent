# Testnet evidence (Celo Sepolia)

Status: **NO TESTNET RUN HAS HAPPENED.** Nothing in this repository is TESTNET_VERIFIED. This file records what was checked and why the run did not start. It is updated only with real results: transaction hashes, addresses and logs.

## Attempt log
| When (UTC, 2026-12-06) | Check | Result |
|---|---|---|
| after funding attempt | RPC `forno.celo-sepolia.celo-testnet.org` `eth_chainId` | `0xaa044c` = 11142220 (Celo Sepolia), as configured (`SEPOLIA_RPC_URL` is unset, so the default is used) |
| | configured owner address (`TEST_OWNER_ADDRESS`) | `0xd5bf826eeAc75EeCc00C7628aF7671De1BB38146`, equal to the address in the instructions |
| | owner balance and nonce | **0 CELO, nonce 0**: nothing has ever arrived at or left this address on this chain |
| | desk wallet `0x8b5751D15b4e67334DFb74a818723bC4e4b05a3E` | 0 CELO, nonce 0 |
| | owner balance through a second RPC (`rpc.ankr.com/celo_sepolia`) | 0 CELO (earlier check), so the zero is not a stale node |
| | `npm run sepolia:e2e` | stopped at its own funding gate: `NOT FUNDED (need at least 1 test CELO)`. No transaction was sent. The gate was not skipped, weakened or bypassed |

## Blocker
The owner address holds 0 test CELO on Celo Sepolia. A funding transaction either was not sent, went to a different address or network, or is not yet confirmed. No transaction hash for it has been provided.

## What a real run will record here
Router address and deployment hash, the owner's Altana account registration, the session grant, one relayed `release` / `pay` / `payBatch`, refused calls (non-allowlisted target, over-limit, configuration call), the spend-cap measurement on tokens the router pulls, the revoke and the refused call after it, each with a receipt checked on chain. The conversion step uses a mock venue because Textile does not run on Celo Sepolia, so the swap is **never** claimed from this network.

## Status of each stage
| Stage | Status |
|---|---|
| Router deploy on Sepolia | NOT RUN |
| Altana account registration and session grant | NOT RUN |
| Relayed router calls and tag at the tail of the calldata | NOT RUN |
| Refusals (Altana protocol, PayoutRouter) | NOT RUN |
| Spend-cap behaviour on pulled tokens | NOT RUN |
| Revoke and refused next call | NOT RUN |
