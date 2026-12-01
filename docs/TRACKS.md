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

## Self Agent ID: built and tested offline, not run
* Requirement: the agent is registered on Self Agent ID on mainnet; at least one x402 payment through Celo's facilitator; the service checks the human proof before it serves or limits; the demo shows a verified agent served and an unverified agent turned away; per-person limits shared across one person's agents; ERC-8004; a public X post.
* Built: the identity check `src/gateway/identity.ts` (`selfIdentityGate`, the one place the human proof decides who is served); per-person limits keyed by the Self nullifier `src/gateway/limits.ts`; the proposal route `src/gateway/routes.ts` (`POST /gateway/proposals/:mandateId`: verified agents may only propose, the owner approves). Decision record: `docs/adr/0007-the-gateway-proposes-it-never-pays.md`. Finding about the SDK: `docs/incidents/2026-12-01-self-sdk-nullifier-zero-with-unlimited-sybil.md`.
* Not run: no real passport registration, no real verification, no demo, no X post.

## x402 (Celo facilitator): built and tested offline, not run
* Built: `src/gateway/x402.ts` (seller middleware with the explicit USDT price object and the hosted facilitator client), `GET /x402/quote` in `src/gateway/routes.ts`. The buy client in `src/kit/buy.ts` (ported from Puente) is not used by the product flow.
* Not run: no settlement through `api.x402.celo.org`; needs the seller key and a funded payer. Settlement transactions are sent by the facilitator and do not carry our tag.

## Agent Vault: not entered
