# For judges: a five-minute path

**Mandate** lets an AI agent run a payroll in local stablecoins while the owner keeps custody. A contract (`PayoutRouter`) pins who can be paid and how much; the owner can stop it with one transaction. Status today: everything is built and tested offline; **nothing has run on Celo mainnet yet** (see `docs/CLAIMS.md`). This page lists mainnet steps only when they exist.

| Min | Do this | You will see |
|---|---|---|
| 0:00 | Read the top of `README.md` and `docs/CLAIMS.md` | What is proven, what is not run, what is not done |
| 1:00 | `npm install --ignore-scripts && npm run contracts:build` | The contracts compile (Solidity 0.8.28, Hardhat 3) |
| 2:00 | `npm run typecheck && npm test && npm run test:contracts` | 141 app tests and 67 contract tests pass (a differential fuzz against the TypeScript model, a hostile re-entrant token, the chain verifier's forgery tests, recovery from unknown outcomes, x402 settled on a local chain, the Gateway) |
| 3:00 | `npm run contracts:mutate` | 16 injected bugs, 16 caught: the tests can fail |
| 4:00 | `SIM=1 npm start`, open `/`, `/refusals`, `/mandate`, `/proof`, `/app` | The full product in simulation, every page labelled; the five refusals each name the layer that refused. Owner demo token: `demo-owner-token` |
| 5:00 | `npm run check:numbers` and read "Limits" in `docs/CLAIMS.md` | Every quoted count equals the real one; what a stolen key can and cannot do |

## Mainnet evidence
NOT DONE. When it exists it will be listed here with transaction links, the attribution tag, the ERC-8004 id, the recipients outside the team and how they were reached (`docs/users.md`), and `npm run verify`, which recomputes every recorded run from the chain (built and tamper-tested; no run has been recorded yet) and `npm run check:evidence`, which checks that every cited transaction exists.

## Where each integration lives
See `docs/TRACKS.md` (file paths and status per track).
