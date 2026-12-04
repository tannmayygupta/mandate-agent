# 2026-12-04: an independent review found paths that strand funds and evidence that could be forged

Status: closed for everything fixed below; the items under "Not fixed" remain open. Nothing here has run on a real network.

## Summary
A reviewer who had not written the code (a separate agent, given the money-moving files and told to find defects with concrete scenarios) read the engine, the live port, the verifier, the gateway and the router. It found 17 defects. The router itself was found sound (state is written before the token is called, batches are atomic, limits and ERC-20 return handling are right). The defects were in what surrounds it: recovery paths that could strand or misdirect funds, and a verifier that could pass a self-consistent forgery. All of them sit on paths that have never touched a real network, which is why offline tests had not found them.

## Identifiers
`src/core/engine.ts`, `src/live/livePort.ts`, `src/core/chainProof.ts`, `src/core/recovery.ts`, `src/kit/textile.ts`, `src/server.ts`, `src/app.ts`, `src/core/planner.ts`, `src/mandateBundle.ts`, `scripts/verify.ts`. Tests: `test/engine.test.ts`, `test/liveport.test.ts`, `test/hardening.test.ts`, `test/textile.test.ts`, `test/gateway.test.ts`, `test/contracts/engine.chain.test.ts`, `test/contracts/router.test.ts`.

## Findings and what was done
| # | Defect | Severity | Disposition |
|---|---|---|---|
| 1 | Boot recovery swept the shared desk to whichever mandate had no plan in attention, so mandate A's owner could receive mandate B's in-flight funds | high | **Fixed.** `sweepDecision` sweeps only when no plan anywhere is in flight and exactly one active mandate could be the recipient |
| 2 | Any swap error was read as "the conversion did not happen" and the release was refunded; a swap that landed late left the local token stranded on the desk and every re-run failing | high | **Fixed.** After an error, and when a re-run finds USDT gone and the local token present, the engine accounts from the desk's own balances (decision kind `recovery`) and records that the swap hash is unknown |
| 3 | A relay timeout or `FAILED` status made the release group terminally `failed`, although the intent can still confirm later | high | **Fixed.** Only the router's own refusal is final. Any other error parks the group (`attention`); the next run reads the chain first, and the one-time reference makes a resend safe |
| 4 | `sold` measured from the desk's USDT balance included gas paid in USDT, so the "venue took more than released" guard could fire after the swap ran | medium | **Fixed.** `sold` is clamped to the amount offered |
| 5 | The verifier trusted the evidence for the router, token and desk addresses, and passed empty evidence | high | **Fixed.** `npm run verify` pins router and desk to `deployments/*.json` and tokens to the published constants, and fails on empty evidence |
| 6 | The desk signed whatever transaction, and approved whichever spender, the venue's HTTP response named | medium | **Fixed in code, unverified against Textile.** `validateFirm` accepts only the pinned reactor (or `TEXTILE_ALLOWED_TARGETS`), no native value, and never more than was offered. Textile will not return a firm quote to a wallet without funds, so the real `swap.to` has not been seen: if it is not the reactor, the first real swap is refused and refunded |
| 7 | `/proof` totals counted every owner's events on a permissionless router | medium | **Fixed.** Totals count only the mandates' owner wallets |
| 8 | The Gateway inbox (20 proposals) could be filled and never cleared | medium | **Fixed.** `POST /api/plans/:id/reject` (owner token). The dashboard has no button for it yet |
| 9 | Payout matching was not one-to-one: declaring one payee twice could hide a payment to another | medium | **Fixed.** One chain event backs one declared payout; references must be unique |
| 10 | `parseUsd` turned the string `"49,99"` into $4,999.00 | medium | **Fixed.** A comma is accepted only as a thousands separator |
| 11 | A payee label could equal another payee's id, and the first match won | low | **Fixed.** Bundles with a name that could mean two payees are refused |
| 12 | The price floor rests on a $5 preview that may be stale; a below-floor delivery was paid out with no bound | low | **Partly.** A below-floor delivery is now recorded as an `anomaly` decision. It is still paid out on the measured amount. Not bounded |
| 13 | The plan pre-check ignored the plan's own earlier payouts against the daily payout limit | low | **Fixed.** Payouts are applied in sequence on the cloned policy |
| 14 | Gateway and x402 traffic share Textile's 50-requests-a-minute budget with the engine's firm quotes | low | **Not fixed.** Noted |
| 15 | A bundle's session could belong to a different wallet than `ownerWallet` | low | **Fixed.** The import refuses it |
| 16 | A disk error inside the release step turned a landed release into `failed` | low | **Fixed.** State is persisted outside the `try` |
| 17 | The lost-receipt recovery recorded a fake hash that crashed the verifier | low | **Fixed.** The verifier treats a missing field as a failed check |

Two things the review did not report but the fix work surfaced: the swap and return steps were verified only by "the receipt succeeded", so any unrelated successful transaction could stand in for them. The verifier now requires the ERC-20 `Transfer` events of each step and checks release = sold + change returned, bought = returned, and paid <= bought for every paid currency. And the verifier did not compare the evidence's chain id with the chain it was reading.

## Why
Ours. The engine was tested against faults we thought of (a failed swap, a lost release receipt). The review attacked the assumptions under those tests: that an error means "did not happen", that "failed" is final, that one desk serves one owner, that evidence describes the router it names.

## What changed
Each fix has a test that fails on the old code (the engine tests were run against the previous `engine.ts` to confirm). Contract tests gained a hostile token that re-enters the router mid-payout and two numeric-extreme tests, plus two mutants (state written after the token call; no replay protection on release).

## Not fixed, and not exercised on any real path
* Altana session spend-cap semantics, and whether the relay credits our tag inside a relayed intent (`src/core/setup.ts`).
* The real Textile firm-quote shape (see 6).
* USDT `approve` from non-zero to non-zero on a re-run of the owner's setup.
* An unbounded `getContractEvents` scan from the deploy block against a public RPC.
* The fee-currency adapter the desk uses when it holds little CELO.
* A swap that lands but whose balance never becomes visible is parked (`unconfirmed`), not guessed; a human must read the transaction.

## Lesson
A recovery path is a second product with its own failure modes. Test "unknown" as a first-class outcome, and give the reviewer the code, not your conclusions.
