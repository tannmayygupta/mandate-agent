# 0005. The router holds no funds, has no admin and no upgrade path

Status: accepted (2026-11-22)

`PayoutRouter` pulls funds from the owner at payment time and sends them straight to the payee. It never custodies tokens. Configuration is per owner and only that owner can change it. There is no deployer role, no proxy and no global pause.

Why: the product's claim is that the agent cannot misdirect money. A contract with a privileged admin or an upgrade key would move that trust to whoever holds the key.

Rejected: **an upgradeable proxy** (an upgrade key can rewrite the rules). **A global pause by the deployer** (a new trust assumption for no payroll benefit; the owner already has a per-owner pause). **Holding funds in the router** (custody risk).

Consequence: a bug cannot be patched in place; a fixed contract is a new deployment that owners opt into. This is why the contract has a differential fuzz and a mutation check (ADR 0006).
