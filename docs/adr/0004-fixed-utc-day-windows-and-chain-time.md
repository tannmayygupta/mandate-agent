# 0004. Fixed UTC-day limit windows, measured in chain time

Status: accepted (2026-11-22)

Per-token daily payout and release limits reset at UTC midnight (`block.timestamp / 1 days`). The TypeScript model (`src/core/policy.ts`), the planner and the engine use chain time, never the server clock.

Rejected: **rolling windows** (more storage and gas, much harder to fuzz exhaustively). **Server time** (can disagree with the chain and make the pre-check lie).

Known cost, stated in the README and `SECURITY.md`: across midnight UTC up to twice a daily cap can move within seconds. Owners should size the cap to what a payroll needs.
