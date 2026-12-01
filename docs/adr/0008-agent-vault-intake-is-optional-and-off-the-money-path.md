# 0008. Agent Vault is an optional intake, off the money path

Status: accepted (2026-12-01)

Agent Vault keeps a person's logins and cards out of an agent's hands. In payroll the natural use is reading the owner's approved hours from a tracker without the agent seeing the password, and paying for small `buy` services from its x402 wallet under a spending rule. We built both as optional adapters: `src/intake/agentVault.ts` (sign in with tokens, read one element, always close the browser) and `src/intake/payer.ts` (pay only `https://gateway.usebuy.ai` routes, under our own $1 ceiling).

Hard rules: the intake returns untrusted text that goes through the same planner as typed payroll and becomes a **proposal** the owner approves; it never reaches the money path. The payer cannot pay any other host. Neither is switched on unless configured.

Rejected: **making Agent Vault central** (a payroll product does not need it, and a bolted-on integration would be claimed as more than it is). **Installing the package now** (it is a tarball from `app.agentvault.io`, not on npm; downloading it needs the owner's decision and an account). **Letting the agent create spending rules** (the docs list no API for it; only the human creates them in the dashboard).

Consequence: tests use fakes that follow the documented surface; the live `launch()` binding is not written and nothing here is run with the real package. The track is not claimed unless it runs for real (`docs/CLAIMS.md`).
