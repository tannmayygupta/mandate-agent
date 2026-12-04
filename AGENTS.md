# Working in this repository

Mandate: an AI agent runs a payroll in local stablecoins from a wallet the owner keeps custody of; a contract enforces who can be paid and how much.

## Read first
1. `CONTEXT.md`: the vocabulary. Use these words exactly.
2. `docs/adr/`: decisions and what they rejected. If a change contradicts one, say so before making it.
3. `docs/CLAIMS.md`: every claim with its status and evidence. Do not add a claim without evidence; delete a claim that loses its evidence.
4. `docs/JUDGES.md`: the five-minute path a reviewer follows.

## Rules
* **Never commit secrets.** Keys live in `.env` (git-ignored). Never print a key. `.env.example` has placeholders only.
* **Honest numbers.** Counts in docs must match reality: run `npm test` and `npm run test:contracts`, then update every file that quotes them (README, `docs/JUDGES.md`, `docs/CLAIMS.md`, `llms.txt`).
* **Labels on every claim:** CHAIN, TEST, SIMULATED, DESIGN, NOT DONE. Simulation is never evidence.
* **Money-moving code is deterministic.** An AI may draft or summarise; it never signs, decides an amount or holds a key.
* **Do not weaken a bound to make a test pass.** A wider cap, a skipped check or a looser guard is a bug.
* **Idempotency first.** A retried step must never act twice; an unknown outcome is parked (`attention`), not guessed.
* **Every refusal names its layer** (Altana protocol, PayoutRouter, Gateway, Textile floor).
* **Mainnet is explicit.** Nothing points at mainnet without an explicit instruction and an `ATTRIBUTION_CODE`.
* **Docs ship with the code** in the same commit. Write an ADR for a decision others could make differently; write an incident note when something real failed.
* **Ported code is disclosed.** `src/kit/` comes from the Puente project; do not add Puente evidence (tx hashes, ids) to this repository.

## Commands
`npm install --ignore-scripts` · `npm run contracts:build` · `npm run typecheck` · `npm test` · `npm run test:contracts` · `npm run contracts:mutate` · `SIM=1 npm start` · `npm run preflight` (read-only live checklist) · `npm run sepolia:e2e` · `npm run deploy:router -- --dry` · `npm run verify:router` · `npm run check:numbers` · `npm run check:claims` · `npm run check:chain` (read-only mainnet facts) · `npm run textile:wire` (real keyless Textile preview) · `npm run check:evidence` · `npm run verify:identity` · `npm run self:register` · `npm run verify` (re-check recorded runs against the chain) · `npm run evidence -- <planId>` (export a finished plan as run evidence)

## Layout
`contracts/` Solidity (PayoutRouter + test mocks) · `src/core/` pure logic (policy model, planner, engine, setup) · `src/live/` Altana + Celo adapters · `src/kit/` ported infrastructure · `src/app.ts`, `src/web/` API and pages · `scripts/` owner CLI, deploy, e2e, preflight · `test/` app and contract tests · `docs/` documents
