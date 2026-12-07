# Loops submission: field values

Event: `agents-open-for-business` · deadline Monday 7 Dec 2026, 09:00 GMT. Field names below are the ones `npx loopshouse project fields --event agents-open-for-business` returns.

**Registration status (checked with `npx loopshouse project get --event agents-open-for-business` on 2026-12-06 and 2026-12-07): the project does NOT exist yet (`exists: false`).** Only the attribution tag and the agent wallet are enrolled. Nothing here has been submitted or published. Creating the project publishes under the owner's account, so it is the owner's explicit go-ahead, and this file says what to run. Anything only the owner can supply is marked `[OWNER INPUT REQUIRED]`.

```bash
# 1. create it (name is the only mandatory flag); then fill fields as assets land
npx loopshouse project create --event agents-open-for-business --name "Mandate" \
  --tagline "Payroll an AI can run but cannot misdirect." \
  --repoUrl https://github.com/tannmayygupta/mandate-agent \
  --logo docs/assets/logo.png --screenshot docs/assets/testnet-evidence.jpg
# 2. update with the description below, then answers, e.g.
npx loopshouse project update --event agents-open-for-business --description "<paste the description>" \
  --answer "Agent wallet=0x8b5751D15b4e67334DFb74a818723bC4e4b05a3E" \
  --answer "Attribution tag=celo_3117013300e2"
# 3. confirm it exists, and read back what is missing
npx loopshouse project get --event agents-open-for-business
npx loopshouse project fields --event agents-open-for-business
```

(If a flag differs in your installed version, `npx loopshouse project create --help` shows it.)

## Built-in fields

| Field | Value | State |
|---|---|---|
| Project name | Mandate | ready |
| Tagline | Payroll an AI can run but cannot misdirect. | ready |
| Repository URL | https://github.com/tannmayygupta/mandate-agent (public; resolves) | ready |
| Logo | `docs/assets/logo.png` (1024 x 1024 placeholder mark made for this entry; `--logo docs/assets/logo.png`). Replace it if the owner has a real logo | ready (placeholder) |
| Walkthrough video URL | `[OWNER INPUT REQUIRED]` (record `docs/DEMO_SCRIPT.md`, 60 to 90 s, and upload it) | missing |
| Screenshots | `docs/assets/testnet-evidence.jpg`: the `/testnet` page served locally from the committed evidence (`--screenshot docs/assets/testnet-evidence.jpg`). It shows the testnet banner, the verifier PASS snapshot and the Sepolia deployments. Add the payroll and refusal sections as more shots if time allows | ready (one) |
| Demo URL | `[OWNER INPUT REQUIRED]` (no deployment exists; steps in `docs/DEPLOY.md`. A local run is not a public URL) | missing |
| Description | below | ready |

### Description (paste)

> Mandate is a policy-controlled payout agent: it executes cross-border payroll with restricted agent authority, and every claimed payment can be independently verified from the chain.
>
> The owner keeps the money in their own Altana wallet. The agent holds only a session key that may call three functions on one contract, `PayoutRouter`. That contract has no admin and no funds; it pins who can be paid, how much per payout and per UTC day, and until when. Altana's own allowlist cannot express recipients, so the router closes that gap. The owner can stop everything with one transaction.
>
> A run releases dollars to a desk wallet, converts them into the person's local stablecoin, returns them to the owner, and the router then pays the listed people. A separate verifier re-derives the run from receipts, events and transfers, checks the router's on-chain code and finality, and fails any run that does not add up. A failed or unknown step is parked, never reported as paid.
>
> Recorded on Celo Sepolia with test funds (not mainnet): the owner's Altana setup and session grant; a $75 payroll of which NGN and IDR were paid and BRL was converted and returned but not paid (declared as unpaid); six out-of-scope attempts refused by the layer that owns each rule; the owner's revoke and the refused next call; ERC-8004 agent 1246; and the verifier passing the run. 156 app tests and 69 contract tests pass; 16 of 16 injected router bugs are caught.
>
> Not claimed: any Celo mainnet transaction, a real Textile swap (Sepolia used a test-only mock venue), a settled x402 payment, a Self Agent ID registration, or any named user.

## Extra fields

| Field | Value | State |
|---|---|---|
| Agent wallet | `0x8b5751D15b4e67334DFb74a818723bC4e4b05a3E` (the desk and ERC-8004 owner wallet; public address only). It has sent nothing on mainnet: its mainnet balance is 0 CELO | ready |
| Attribution tag | `celo_3117013300e2` (enrolled; no counted mainnet transaction carries it yet) | ready |
| Team contacts | `[OWNER INPUT REQUIRED]` name, email, Telegram, X | missing |
| Region | `[OWNER INPUT REQUIRED]` (optional) | missing |
| Payout wallet on Celo | `[OWNER INPUT REQUIRED]` (prizes are paid here) | missing |
| ERC-8004 agent ID | **no mainnet id exists.** Celo Sepolia agent 1246 (testnet only; `evidence/celo-sepolia-identity.json`). The field is required on mainnet: `npm run register8004` needs `ALLOW_MAINNET=1`, `ATTRIBUTION_CODE` and a little CELO in the desk wallet | NOT DONE |
| Self Agent ID (mainnet) | not registered: a person must scan a passport (`npm run self:register`). Optional unless entering the Self track | NOT DONE |
| x402 PayTo address | not a seller on mainnet; the Sepolia attempt was refused for want of a facilitator API key | not applicable |
| Named user | `[OWNER INPUT REQUIRED]` none exists; `docs/users.md` logs every contact. Do not name anyone without their consent | missing |
| buy transaction hashes | not used | not applicable |
| Altana Agent Wallets track details | below | partly |
| Stablecoin Corridors track details | below | not met |
| Agent Vault track details | not entered (decided; the intake is built against fakes) | not entered |
| Self Agent ID track details | not entered | not entered |
| Public X post | `[OWNER INPUT REQUIRED]` | missing |
| Founder and project X handles, follow @Celo and @CeloDevs | `[OWNER INPUT REQUIRED]` | missing |

### Altana Agent Wallets track details (paste, labelled testnet)

> TESTNET (Celo Sepolia, chain 11142220): not mainnet, and no mainnet Altana wallet exists yet.
> Owner Altana wallet: 0x69a56207B7ff443F6Dfb21EEa4DBFaAECe93dE3A (Sepolia). Agent session key: 0x69d1d9A5C6550963f926065B049894f3d0cC5F75.
> Session limits: calls allowlisted to the PayoutRouter (0x46cabb0713d316b0d12e9d865be3b41b0acd1de9) and only release, pay and payBatch; per-token daily spend caps; 2 hour expiry.
> Grant tx: 0xcc886bcac25531fd285d44f3ad64e83718c3720423ef63a68613497c2ac31543. Owner setup tx: 0x4e373811fbff0454bda5f73daa569e349c44b3c283bcca92759672638793a000.
> Revoke tx: 0x2b21e8213d1c63d88e4a89314805a12ff9456c34d1dfa3001e881f20fda4563c. After it, the same key's allowed call was refused by Altana ("Key hash 0xb7ae…a8ee is unknown").
> Open: Altana's spend cap on tokens the router pulls with transferFrom was not measured; the BRL payBatch was refused by the relay's simulation (cause unknown).

### Stablecoin Corridors track details (paste)

> NOT MET on mainnet. No Textile conversion has run: Textile has no Celo testnet, a firm quote needs a funded taker on mainnet, and the mainnet wallets hold 0 CELO. The Textile client, its price floor and a mainnet fork rehearsal against the real cNGN, IDRX and wBRL contracts exist and are tested offline (`npm run test:fork`); on Sepolia a test-only mock venue stood in and is never claimed as Textile. No sample Textile conversion hash exists.

## Track alignment (implementation, offline, testnet, mainnet)

| Track (as named by the event) | Expects | Mandate feature and code | Offline | Testnet | Mainnet | Missing |
|---|---|---|---|---|---|---|
| Altana Agent Wallets | agent acts from an Altana wallet on mainnet; session key with cap, allowlist, expiry; a revoke and the agent stopped | owner custody, least-authority session, recipient pinning, revoke: `src/live/altana.ts`, `src/core/setup.ts`, `contracts/PayoutRouter.sol` | OFFLINE VERIFIED | TESTNET VERIFIED: setup, grant, relayed calls, six refusals, revoke, refused next call | NOT RUN | mainnet wallet and revoke; spend-cap on pulled tokens unmeasured |
| Stablecoin Corridors | tagged Textile conversion on mainnet in a listed corridor; local-stablecoin payment to a recipient outside the team | conversion with a price floor: `src/kit/textile.ts`, `src/core/engine.ts` | OFFLINE VERIFIED (+ fork rehearsal) | mock venue only; NGN and IDR paid to test payees | NOT RUN | funded taker, firm quote, outside recipient |
| ERC-8004 (every track) | an agent id on Celo mainnet | `src/core/identity8004.ts`, `scripts/register8004.ts` | OFFLINE VERIFIED | agent 1246 on the Sepolia registry | NOT RUN | mainnet registration (gas) |
| Self Agent ID | agent registered; an x402 payment; the service checks the human proof | `src/gateway/identity.ts`, `src/gateway/limits.ts` | OFFLINE VERIFIED | not run | NOT RUN | a passport scan; x402 settlement |
| x402 | a settlement through Celo's facilitator | `src/gateway/x402.ts` | OFFLINE VERIFIED (local chain) | 402 correct; settlement refused (401, no API key) | NOT RUN | `X402_API_KEY` |
| Agent Vault | not entered | `src/intake/` | OFFLINE VERIFIED (fakes) | n/a | n/a | n/a |

## Risk to state to the owner plainly
The event's own gates are mainnet: a project on Celo mainnet, an ERC-8004 id, tagged activity, a named user. Mandate has none of those yet, so the entry rests on offline and testnet evidence. That is a scoring risk, not a presentation problem, and no document here changes it.
