# 0007. The Gateway lets verified agents PROPOSE; it never pays, approves or reconfigures

Status: accepted (2026-12-01)

Other agents reach Mandate through a Gateway: a paid x402 quote (`GET /x402/quote`, open to any agent that pays) and a proposal route (`POST /gateway/proposals/:mandateId`) that needs an agent with a verified human behind it (Self Agent ID). A proposal is a plan in state `proposed`. Only the owner's token can approve it, and the router still enforces every limit when it runs. There is no gateway route that pays, approves, pauses or changes a mandate (asserted by a test).

Limits are per **person**: all agents with the same Self nullifier share one daily proposal count and one daily USD allowance. The gateway reads the owner's mandate on chain before accepting a proposal and refuses if it is paused, expired or not configured. Every refusal names its layer (`gateway:identity`, `gateway:person-limit`, `gateway:inbox`, `payout-router`, `planner`, `textile`, `x402`).

Rejected: **letting a verified agent execute** (a verified human is not an authorised payer; the owner decides). **A limit per wallet** (one person could spin up many agents). **Treating payment as identity** (x402 proves a payment, not a person; so the quote is open and proposals are identity-gated). **Failing open when the registry is unreadable** (the gate returns 503 and refuses).

Limits of this decision: the per-person allowance is an app-level limit on the wall-clock UTC day (the router's own limits use chain time, see ADR 0004). In simulation the identity and payment gates are header stubs (`x-sim-agent`, `x-sim-human`, `x-sim-paid`) that are never mounted on a live network.
