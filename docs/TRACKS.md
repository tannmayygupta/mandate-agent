# Tracks: what is built, where, and its status

Status as of 2026-12-01. "Built" means code and tests exist; "run" means it has happened on a real network. Nothing below has run on Celo mainnet.

## Stablecoin Corridors (Textile FX): planned
* Requirement: a tagged Textile conversion on Celo mainnet in a listed corridor, used in the flow; a local-stablecoin payment to a recipient outside the team; ERC-8004.
* Built: Textile RFQ client `src/kit/textile.ts` (tag appended by us, `includeAttribution` never set); the desk's direct swap `src/live/livePort.ts` (`deskSwap`); conversion step and slippage floor in `src/core/engine.ts`; corridor config `src/kit/config.ts`.
* Not run: any mainnet swap, any payout to an outside recipient.
* Not claimed: arbitrage, self-trading or acting as a maker (none of these are in the product).

## Altana Smart Agentic Wallets: planned
* Requirement: the agent acts from an Altana wallet on mainnet; a session key with cap, allowlist or expiry shown in the demo; a revoke transaction and the agent stopped; ERC-8004.
* Built: session grant/revoke and relay calls `src/live/altana.ts`; session permissions `src/core/setup.ts`; recipient pinning `contracts/PayoutRouter.sol`; owner CLI `scripts/owner.ts` (`revoke` pauses on chain and revokes the key); Sepolia end-to-end with a negative-test and naive-session control `scripts/sepolia-e2e.ts`.
* Not run: anything on Altana (testnet wallet unfunded).

## ERC-8004 identity (all tracks)
* Built: `scripts/register8004.ts`, `src/kit/identity.ts`, `GET /agent.json`. Registry on Celo mainnet `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`.
* Not run: no identity is registered.

## Self Agent ID: not built
No verifier, no registration. Undecided.

## x402 / buy: not built
`src/kit/` contains a buy and x402 client ported from Puente; no Mandate endpoint uses it yet.

## Agent Vault: not entered
