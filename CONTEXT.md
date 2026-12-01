# Mandate: shared language

Read this before changing code, docs or UI copy. Each term has one meaning everywhere (code, pages, docs, forms). `_Avoid_` lists words that blur it.

**Owner**
The person or team whose funds are paid out. Holds the Altana smart wallet and the only keys that can configure, pause, extend or revoke a mandate. The server never holds owner keys.
_Avoid_: customer, admin, user (when you mean the owner).

**Mandate**
The standing, bounded authority an owner gives the agent: who may be paid, how much per payout and per UTC day per token, until when, and to which desk address funds may be released. On chain it is the owner's configuration in `PayoutRouter`; off chain it is the bundle written by `npm run owner -- init`.
_Avoid_: order, job, instruction, policy (policy is the rule set inside a mandate).

**PayoutRouter (router)**
The contract in `contracts/PayoutRouter.sol` that enforces a mandate: payee allowlist, per-payout and per-day limits, one-time refs, expiry, pause, release only to the desk. Holds no funds, has no admin, no upgrade path.

**Session key**
The Altana key the agent uses. It may only call the router's `release`, `pay` and `payBatch`, within Altana spend caps and an expiry, and the owner can revoke it.
_Avoid_: agent key (ambiguous with desk key).

**Desk**
The agent's own wallet (an EOA). It holds funds only between `release` and `return`, converts on Textile FX with the ERC-8021 tag at the tail of the calldata, and returns the result to the owner. It cannot pay anyone as the final hop.
_Avoid_: hot wallet, treasury.

**Payee**
An address the owner listed, with a currency and a maximum per payout. Only payees can be paid.
_Avoid_: recipient (use recipient only for a real person receiving a payout in prose), contractor.

**Plan**
The validated, all-or-nothing list of payouts for one run, built from the owner's payroll input (CSV, JSON or text) and checked against live on-chain limits. A plan is never authority; the mandate is.
_Avoid_: batch, payroll file.

**Run**
The execution of one approved plan. Per currency: release -> swap -> return -> payBatch. Every step is persisted.

**Step states**
Group states: pending, released, swapped, returned, paid, refunded, failed. Plan state `attention` means a human must look; the run can resume.

**Ref**
A one-time payment reference. The router refuses a second payment with the same ref, so retries cannot double-pay.

**Corridor**
A listed USD-stablecoin to local-stablecoin pair on Textile FX (cNGN, IDRX, wARS, wBRL, wMXN, wCOP). Only these count for the Corridors track.

**Refusal**
An action that was blocked, with the **layer** that blocked it: Altana protocol, PayoutRouter, Gateway (identity check), or the Textile quote floor. Always name the layer.

**Tag**
The ERC-8021 attribution suffix assigned at enrollment. Measured per transaction, never assumed (`LivePort.credited`, `LivePort.tailTagged`).

**Gateway**
The entry point for OTHER agents (`src/gateway/`): a paid x402 quote and a proposal route. It can serve, limit or refuse an agent; it can never pay, approve or reconfigure.
_Avoid_: API (too broad), bridge.

**Proposal**
A plan created by another agent through the Gateway, in state `proposed`. Only the owner can approve it.
_Avoid_: request, order.

**Person**
The real human behind an agent, identified by the Self nullifier. Limits are per person: all of a person's agents share one allowance.
_Avoid_: user, wallet (a person can own several agents).

**Intake**
An optional way to read the owner's approved hours from a tracker by signing in through Agent Vault (tokens only; the agent never sees the password). Its output is text that becomes a proposal.
_Avoid_: import, scraper.

**Refusal drill**
One of five checks (`src/core/refusals.ts`) that an action is refused, run against a live mandate without moving money, with the layer that refused. A drill that cannot run is "not run", never a pass.

**Mandate card**
The public, read-from-the-chain view of what an agent may do (`/mandate`): limits, who may be paid, state. Payee names are never shown.

**Run evidence**
A file `evidence/<network>-run-<n>.json` of recorded hashes, addresses and amounts that `npm run verify` re-checks against the chain.

**Evidence labels**
CHAIN (a mainnet tx or read), TEST (a command and a count), SIMULATED, DESIGN, NOT DONE. See `docs/CLAIMS.md`.

**Simulation**
`SIM=1`: an in-memory chain. Always labelled, never evidence.
