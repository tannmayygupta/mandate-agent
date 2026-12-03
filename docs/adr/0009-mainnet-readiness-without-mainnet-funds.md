# 0009. Prove mainnet readiness without mainnet funds: read-only chain checks and a fork rehearsal

Status: accepted (2026-12-04)

We cannot run on Celo mainnet until the wallets are funded, and Textile does **not** run on Celo Sepolia (its testnets are BSC testnet and Base Sepolia only), so a public testnet cannot prove the conversion. We therefore verify everything that can be verified against real Celo state with no funds, in three layers:
1. **Read-only checks of the real chain and relay** (`npm run check:chain`, `npm run altana:quote`): every address, decimal and the x402 EIP-712 domain we hard-code is real; the Altana relay accepts the exact session permissions we would grant, and the fee token we choose; the relay's price for the one-time registration is known before we spend.
2. **A rehearsal on a local fork of Celo mainnet** (`npm run test:fork`): the whole flow (setup, release, conversion stand-in, return, batch payout, pause and resume, replay and unlisted-address refusals, the chain verifier) against the REAL USDT, cNGN, IDRX and wBRL contracts and our router bytecode. Only the swap itself is a stand-in; Textile preview prices are live.
3. **The Celo Sepolia end to end** (`npm run sepolia:e2e`) for the Altana relay, the session key, tag survival, revoke and the naive-session control, with a mock venue. Written; runs when the test wallet is funded.

Rejected: **claiming testnet proof of the swap** (impossible: no Celo Sepolia Textile). **Treating the fork as evidence of a mainnet run** (it is labelled TEST, not CHAIN: nothing was sent to mainnet). **Waiting for funds before checking anything** (it hid a 20x budget error, see the incident note).

Limits: the fork stand-in does not exercise Textile's real quote, claim token, maker liquidity or the tag at the tail of the calldata; the relay is not exercised by the fork. Those remain NOT RUN until the first mainnet transaction.
