# Architecture

Every box below exists in this repository. Boxes that exist but have not run on the real network are marked in the table under the diagram. Nothing is drawn that is not implemented.

## The payout lifecycle

```mermaid
flowchart TD
  A["Payout instruction<br/>typed payroll, or a proposal from the Gateway"] --> B["Validation and planning<br/>src/core/planner.ts"]
  B -->|invalid or over the mandate| X1["Refused before any money moves<br/>item status refused"]
  B --> C["Plan proposed, owner approves<br/>plan state proposed to approved"]
  C --> D{"Mandate active?<br/>src/core/policy.ts"}
  D -->|revoked, expired or paused| X2["Refused: PayoutRouter or Altana protocol<br/>nothing is sent"]
  D -->|active| E["RELEASE<br/>session key via the Altana relay calls router.release<br/>USDT goes only to the desk wallet"]
  E -->|router refuses: cap, ref reused, paused| X3["Group failed, items failed<br/>final: only the router's own refusal is final"]
  E -->|relay timeout or unknown outcome| X4["Parked: attention<br/>chain is read first on the next run, one-time ref prevents a double release"]
  E --> F["SWAP, desk wallet<br/>Textile FX on mainnet; MockTextile on Sepolia<br/>price floor: minBuyFor and quoteAcceptable"]
  F -->|below the floor, venue error, provider failure| X5["Quote refused or swap failed<br/>released USDT is returned to the owner: state refunded"]
  F --> G["RETURN to the owner<br/>desk wallet transfers the bought tokens"]
  G -->|return fails| X6["Parked: attention<br/>funds are in the desk, nothing assumed"]
  G --> H["PAY: session key calls router.payBatch<br/>owner wallet pays only allowlisted payees"]
  H -->|payee not listed, over per-payout or daily limit, ref reused| X7["Router refuses: NotPayee, OverPerTxLimit, RefAlreadyUsed"]
  H -->|relay refuses the batch before broadcast| X8["Currency stays returned, declared unpaid<br/>converted tokens safe in the owner wallet, retry reuses the reference"]
  H --> I["Group paid"]
  I --> J["Independent verifier<br/>scripts/verify.ts, src/core/chainProof.ts<br/>receipts, events, transfers, code, finality"]
  J -->|any check fails| X9["FAIL: the run is not accepted"]
  J --> K["Final status per currency: paid, refunded, failed, unpaid, attention"]
  K --> L["Dashboard and pages<br/>/testnet, /proof, /refusals, /mandate, /app"]
  O["Owner: pause or revoke, own key only<br/>scripts/owner.ts"] -.->|one transaction| D
```

## Who can do what (trust boundaries)

```mermaid
flowchart LR
  Owner["Owner wallet (Altana smart account)<br/>holds the money, signs setup and revoke"]
  Key["Agent session key<br/>release, pay, payBatch on the router only<br/>caps and expiry set by the owner"]
  Router["PayoutRouter contract<br/>no admin, holds no funds<br/>payee allowlist, per-payout and per-day limits, one-time refs"]
  Desk["Desk wallet<br/>converts and returns, cannot make the final payment"]
  GW["Gateway<br/>x402-paid quote, Self Agent ID gate, proposals only"]
  Ver["Verifier<br/>reads the public chain, no keys"]
  Owner -->|grants| Key
  Key -->|release| Router
  Router -->|USDT to desk only| Desk
  Desk -->|bought tokens| Owner
  Key -->|payBatch| Router
  Router -->|pays| Payee["Allowlisted payee"]
  GW -.->|proposal, never money| Owner
  Ver -.->|reads| Router
```

## Status of each component

| Component | Code | Labels |
|---|---|---|
| Planner, engine, recovery | `src/core/planner.ts`, `engine.ts`, `recovery.ts` | OFFLINE VERIFIED (`npm test`); TESTNET VERIFIED for NGN and IDR; BRL payout not sent |
| PayoutRouter | `contracts/PayoutRouter.sol` | OFFLINE VERIFIED (69 contract tests, 16 of 16 mutants caught); TESTNET DEPLOYED and TESTNET VERIFIED; mainnet: MAINNET DEPLOYMENT PENDING FUNDING |
| Altana session grant, relay, revoke | `src/live/altana.ts`, `src/core/setup.ts` | OFFLINE VERIFIED (stub client); TESTNET VERIFIED on the Sepolia relay; not run on mainnet |
| Textile FX client and price floor | `src/kit/textile.ts`, `src/core/engine.ts` | IMPLEMENTED, OFFLINE VERIFIED; firm quote BLOCKED BY EXTERNAL DEPENDENCY (needs a funded taker on mainnet). Sepolia uses the test-only `contracts/mocks/MockTextile.sol` |
| Verifier | `scripts/verify.ts`, `src/core/chainProof.ts` | OFFLINE VERIFIED (forgery tests); TESTNET VERIFIED: PASS on the recorded run |
| ERC-8004 identity | `src/core/identity8004.ts`, `scripts/register8004.ts` | OFFLINE VERIFIED; TESTNET VERIFIED (agent 1246); mainnet pending funding |
| Gateway: x402 quote | `src/gateway/x402.ts` | OFFLINE VERIFIED (settled on a local chain); settlement BLOCKED BY EXTERNAL DEPENDENCY (facilitator API key) |
| Gateway: Self Agent ID gate | `src/gateway/identity.ts` | OFFLINE VERIFIED; registration BLOCKED BY EXTERNAL DEPENDENCY (passport scan) |
| Dashboard and pages | `src/app.ts`, `src/web/` | IMPLEMENTED; `/testnet` shows the recorded Sepolia run; the other pages are SIMULATION ONLY and say so |
| Agent Vault intake | `src/intake/` | IMPLEMENTED against fakes; not entered as a track |

## Failure branches, by cause

| Cause | What happens | Evidence |
|---|---|---|
| Unauthorized call (not in the session allowlist) | refused by the Altana protocol, nothing is sent | six refusals, `TESTNET_EVIDENCE.md` |
| Expired or revoked session | refused by Altana: "Key hash is unknown" | revoke and refused call, `docs/JUDGE.md` |
| Policy refusal (payee, cap, reference) | refused by the router with a named error | refusal table, `docs/JUDGE.md` |
| Provider or relay failure before broadcast | the engine keeps it retryable; it is not reported as a router refusal | BRL `payBatch`, status code 300 |
| Insufficient funds or gas | the relay quote reports an asset deficit; the engine stops, nothing is assumed | `sepolia-e2e` records |
| Transaction revert | the receipt shows it; the verifier fails any run that cites one as success | `test/contracts/engine.chain.test.ts` |
| Incomplete settlement (swap landed, return or payout did not) | parked as `attention`; the next run reads the chain first | `test/engine.test.ts` |
