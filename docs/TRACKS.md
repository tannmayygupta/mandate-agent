# Tracks: what is built, where, and its status

Status as of 2026-12-06. Agent Vault is not entered (decided). "Built" means code and tests exist; "run" means it has happened on a real network. **Nothing below has run on Celo mainnet.** Test counts are in `docs/CLAIMS.md`.

## Stablecoin Corridors (Textile FX): built, not run
* Requirement: a tagged Textile conversion on Celo mainnet in a listed corridor, used in the flow; a local-stablecoin payment to a recipient outside the team; ERC-8004.
* Built: the Textile RFQ client `src/kit/textile.ts` (our tag only: `includeAttribution` is never sent; proof-of-control retry); the desk's direct swap `src/live/livePort.ts` (`deskSwap`); the conversion step and the price floor in `src/core/engine.ts` (`minBuyFor`, `quoteAcceptable`); corridor configuration `src/kit/config.ts` (NGN, IDR, BRL, ARS, MXN, COP).
* Tested: `test/textile.test.ts` (stub network), `test/engine.test.ts`, `test/contracts/engine.chain.test.ts` (mock venue on the real router), and the fork rehearsal `npm run test:fork` (the real cNGN, IDRX and wBRL contracts, live Textile preview prices).
* Textile does NOT run on Celo Sepolia (its testnets are BSC testnet and Base Sepolia), so the real conversion can only be verified on Celo mainnet.
* Not run: any mainnet swap, any payout to an outside recipient. Not claimed: arbitrage, self-trading, acting as a maker (none exists in the product).

## Altana Smart Agentic Wallets: built, not run
* Requirement: the agent acts from an Altana wallet on mainnet; a session key with cap, allowlist or expiry shown in the demo; a revoke transaction and the agent stopped; ERC-8004.
* Built: session grant, revoke and relay calls `src/live/altana.ts`; the permissions (router + exactly the three agent methods, per-token daily caps, fee budget) `src/core/setup.ts` (`sessionPermissions`); recipient pinning `contracts/PayoutRouter.sol`; the owner CLI `scripts/owner.ts` (`revoke` pauses on chain and revokes the key); the Sepolia end-to-end with a negative-test and naive-session control `scripts/sepolia-e2e.ts`.
* Tested: `test/altana.test.ts` (stub client): least authority, caps, grant/revoke arguments, no key material persisted.
* Not run: anything on the Altana relay (the testnet wallet is unfunded). The measurements it will record: tag survival through the relay, whether Altana's spend cap binds tokens the router pulls, the revoke.

## ERC-8004 identity (all tracks): built, not registered
* Built: `src/core/identity8004.ts` (honest registration file, registration reading the id from the Registered event, re-check from the chain), `src/kit/identity.ts` (binds it to the desk wallet), `scripts/register8004.ts`, `scripts/verify-identity.ts`, `GET /agent.json`. Mainnet registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`.
* Tested: `test/contracts/identity.test.ts` against a local registry that mirrors the real surface.
* Not run: no identity is registered on Celo.

## Self Agent ID: built, not run
* Requirement: the agent is registered on Self Agent ID on mainnet; at least one x402 payment through Celo's facilitator; the service checks the human proof before it serves or limits; the demo shows a verified agent served and an unverified agent turned away; per-person limits shared across one person's agents; ERC-8004; a public X post.
* Built: the identity check `src/gateway/identity.ts` (`selfIdentityGate`, the one place the human proof decides who is served); per-person limits keyed by the Self nullifier `src/gateway/limits.ts`; the proposal route `src/gateway/routes.ts` (`POST /gateway/proposals/:mandateId`); the registration script `scripts/self-register.ts`. Decision record: [ADR 0007](adr/0007-the-gateway-proposes-it-never-pays.md). SDK finding: [incident](incidents/2026-12-01-self-sdk-nullifier-zero-with-unlimited-sybil.md).
* Tested: `test/self.test.ts` (the SDK's real signer through our gate), `test/gateway.test.ts`, the refusal drill in `test/site.test.ts`.
* Not run: no real passport registration, no real registry check, no demo, no X post.

## x402 (Celo facilitator): built, tested on a local chain, not run
* Built: `src/gateway/x402.ts` (seller middleware with the explicit USDT price object, mainnet and testnet assets, the hosted facilitator client), `GET /x402/quote` in `src/gateway/routes.ts`. The buy client in `src/kit/buy.ts` (ported from Puente) is not used by the product flow.
* Tested: `test/contracts/x402.chain.test.ts` settles a real SDK payment on a local chain with the exact mainnet parameters.
* Not run: no settlement through `api.x402.celo.org` (needs the seller key and a funded payer). Settlement transactions are sent by the facilitator and do not carry our tag.

## Agent Vault: optional, built against fakes, not entered as a track
* Built: `src/intake/agentVault.ts` (read the owner's approved hours by signing in through Agent Vault tokens; the result is only a proposal), `src/intake/payer.ts` (guarded x402 payer for buy routes from the Agent Vault wallet), `POST /api/payroll/intake` and a dashboard button. Decision record: [ADR 0008](adr/0008-agent-vault-intake-is-optional-and-off-the-money-path.md).
* Tested: `test/agentvault.test.ts` (fakes that follow the documented surface).
* Not run, and one piece is not written: the real `@agentvault/playwright` package is not on npm and is not installed, so the live `launch()` binding does not exist. It is not claimed.

## The five refusals (the demo spine)
`src/core/refusals.ts` runs five drills against a mandate without moving money and `/refusals` shows them with the layer that refused: an unlisted payee (PayoutRouter), more than the cap (PayoutRouter, and Altana's spend cap measured on testnet), an unverified agent (Gateway), a bad quote (the engine's price floor), and a stopped mandate (PayoutRouter; a revoke also removes the session key at Altana). A drill that cannot run is shown as not run, never as a pass.
