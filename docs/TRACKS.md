# Tracks: what is built, where, and its status

Status as of 2026-12-06. Agent Vault is not entered (decided). "Built" means code and tests exist; "run on Sepolia" means it happened on Celo Sepolia with test funds (`TESTNET_EVIDENCE.md`; it counts for no gate); "run" alone would mean mainnet. **Nothing below has run on Celo mainnet.** Test counts are in `docs/CLAIMS.md`.

## Stablecoin Corridors (Textile FX): built, not run
* Requirement: a tagged Textile conversion on Celo mainnet in a listed corridor, used in the flow; a local-stablecoin payment to a recipient outside the team; ERC-8004.
* Built: the Textile RFQ client `src/kit/textile.ts` (our tag only: `includeAttribution` is never sent; proof-of-control retry); the desk's direct swap `src/live/livePort.ts` (`deskSwap`); the conversion step and the price floor in `src/core/engine.ts` (`minBuyFor`, `quoteAcceptable`); corridor configuration `src/kit/config.ts` (NGN, IDR, BRL, ARS, MXN, COP).
* Tested: `test/textile.test.ts` (stub network), `test/engine.test.ts`, `test/contracts/engine.chain.test.ts` (mock venue on the real router), and the fork rehearsal `npm run test:fork` (the real cNGN, IDRX and wBRL contracts, live Textile preview prices).
* Textile does NOT run on Celo Sepolia (its testnets are BSC testnet and Base Sepolia), so the real conversion can only be verified on Celo mainnet.
* Not run: any mainnet swap, any payout to an outside recipient. On Celo Sepolia the conversion uses a test-only mock venue and is never claimed as Textile. Not claimed: arbitrage, self-trading, acting as a maker (none exists in the product).

## Altana Smart Agentic Wallets: built, run on Sepolia, not run on mainnet
* Requirement: the agent acts from an Altana wallet on mainnet; a session key with cap, allowlist or expiry shown in the demo; a revoke transaction and the agent stopped; ERC-8004.
* Built: session grant, revoke and relay calls `src/live/altana.ts`; the permissions (router + exactly the three agent methods, per-token daily caps, fee budget) `src/core/setup.ts` (`sessionPermissions`); recipient pinning `contracts/PayoutRouter.sol`; the owner CLI `scripts/owner.ts` (`revoke` pauses on chain and revokes the key); the Sepolia end-to-end with a negative-test and naive-session control `scripts/sepolia-e2e.ts`.
* Tested: `test/altana.test.ts` (stub client): least authority, caps, grant/revoke arguments, no key material persisted.
* Run on Celo Sepolia (2026-12-06, test funds): account setup, session grant, relayed `release`/`payBatch`, six layer-correct refusals, revoke and the refused next call (`TESTNET_EVIDENCE.md`). Open there: the BRL payout, the spend-cap measurement, the naive control (out of test CELO); the tag is inside relayed input but the SDK decoder did not report it. Not run on mainnet.

## ERC-8004 identity (all tracks): built; registered on Celo Sepolia; not on mainnet
* Built: `src/core/identity8004.ts` (honest registration file, registration reading the id from the Registered event, re-check from the chain), `src/kit/identity.ts` (binds it to the desk wallet), `scripts/register8004.ts`, `scripts/verify-identity.ts`, `GET /agent.json`. Mainnet registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`.
* Tested: `test/contracts/identity.test.ts` against a local registry that mirrors the real surface.
* Run: Celo Sepolia agent 1246 (`evidence/celo-sepolia-identity.json`). Not registered on Celo mainnet.

## Self Agent ID: built, not run
* Requirement: the agent is registered on Self Agent ID on mainnet; at least one x402 payment through Celo's facilitator; the service checks the human proof before it serves or limits; the demo shows a verified agent served and an unverified agent turned away; per-person limits shared across one person's agents; ERC-8004; a public X post.
* Built: the identity check `src/gateway/identity.ts` (`selfIdentityGate`, the one place the human proof decides who is served); per-person limits keyed by the Self nullifier `src/gateway/limits.ts`; the proposal route `src/gateway/routes.ts` (`POST /gateway/proposals/:mandateId`); the registration script `scripts/self-register.ts`. Decision record: [ADR 0007](adr/0007-the-gateway-proposes-it-never-pays.md). SDK finding: [incident](incidents/2026-12-01-self-sdk-nullifier-zero-with-unlimited-sybil.md).
* Tested: `test/self.test.ts` (the SDK's real signer through our gate), `test/gateway.test.ts`, the refusal drill in `test/site.test.ts`.
* Not run: no real passport registration, no real registry check, no demo, no X post.

## x402 (Celo facilitator): built, tested on a local chain; Sepolia 402 seen, settlement blocked
* Built: `src/gateway/x402.ts` (seller middleware with the explicit USDT price object, mainnet and testnet assets, the hosted facilitator client), `GET /x402/quote` in `src/gateway/routes.ts`, `scripts/x402-sepolia.ts`. The buy client in `src/kit/buy.ts` (ported from Puente) is not used by the product flow. An optional seller check, `VET402_API_KEY`: when set, [vet402](https://vet402.com/docs/api) is asked about the buy URL before the agent wallet signs; a `BLOCK` answer throws like a spent daily cap. Without the key, for a URL vet402 has no record of for that method, or when vet402 does not answer within 3 seconds, nothing changes.
* Tested: `test/contracts/x402.chain.test.ts` settles a real SDK payment on a local chain with the exact mainnet parameters.
* Run on Celo Sepolia: the unpaid request is refused with 402 naming the right asset, price and PayTo; settlement was refused for want of `X402_API_KEY` (a person creates it at x402.celo.org); no money moved (`evidence/celo-sepolia-x402.json`). Not settled through `api.x402.celo.org` either. Settlement transactions are sent by the facilitator and do not carry our tag.

## Agent Vault: optional, built against fakes, not entered as a track
* Built: `src/intake/agentVault.ts` (read the owner's approved hours by signing in through Agent Vault tokens; the result is only a proposal), `src/intake/payer.ts` (guarded x402 payer for buy routes from the Agent Vault wallet), `POST /api/payroll/intake` and a dashboard button. Decision record: [ADR 0008](adr/0008-agent-vault-intake-is-optional-and-off-the-money-path.md).
* Tested: `test/agentvault.test.ts` (fakes that follow the documented surface).
* Not run, and one piece is not written: the real `@agentvault/playwright` package is not on npm and is not installed, so the live `launch()` binding does not exist. It is not claimed.

## The five refusals (the demo spine)
`src/core/refusals.ts` runs five drills against a mandate without moving money and `/refusals` shows them with the layer that refused: an unlisted payee (PayoutRouter), more than the cap (PayoutRouter; Altana's spend cap on tokens the router pulls is still unmeasured), an unverified agent (Gateway), a bad quote (the engine's price floor), and a stopped mandate (PayoutRouter; a revoke also removes the session key at Altana, shown on Sepolia). A drill that cannot run is shown as not run, never as a pass.
