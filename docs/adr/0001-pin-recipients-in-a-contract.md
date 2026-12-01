# 0001. Pin who can be paid in a contract (PayoutRouter)

Status: accepted (2026-11-22)

Altana's session permissions are `{to, signature}`: a contract and a method. They cannot express *which address* a transfer goes to. A payroll session that allowlists `USDT.transfer` and has a spend cap can still send its whole cap to any address. We therefore added `PayoutRouter`: per owner it enforces a payee allowlist, per-payout and per-UTC-day limits, one-time refs, expiry and pause, and the session key may only call the router.

Rejected: **relying on the cap plus the allowlist** (the cap becomes the damage, not a guard). **One session key per recipient** (does not scale, and keys cannot be edited cheaply). **An allowlist inside the agent or server** (a compromised agent ignores it). **An upgradeable router** (a hidden admin would undo the point; see ADR 0005).

Consequence: the agent's final hop is a router call from the owner's wallet. The control `scripts/sepolia-e2e.ts` is meant to show the naive session paying an arbitrary address; it has not been run yet.
