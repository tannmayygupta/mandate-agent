# For judges: a five-minute path

**Mandate** lets an AI agent run a payroll in local stablecoins while the owner keeps custody. A contract (`PayoutRouter`) pins who can be paid and how much; the owner can stop it with one transaction. Status today: the contract, engine, API and dashboard are built and tested; **nothing has run on Celo mainnet yet** (see `docs/CLAIMS.md`). This page will list mainnet steps only when they exist.

| Min | Do this | You will see |
|---|---|---|
| 0:00 | Read the top of `README.md` and `docs/CLAIMS.md` | What is verified, designed and not done |
| 1:00 | `npm install --ignore-scripts && npm run contracts:build` | Contract compiles (Solidity 0.8.28, Hardhat 3) |
| 2:00 | `npm run typecheck && npm test && npm run test:contracts` | 64 app tests and 41 contract tests pass (includes a differential fuzz against the TypeScript model, the chain verifier's tamper tests and the Gateway) |
| 3:00 | `npm run contracts:mutate` | 14 injected bugs, 14 caught: the tests can fail |
| 4:00 | `SIM=1 npm start`, open the printed address and `/proof` | The full product in simulation. Every page says "simulation"; hashes show as `sim #n` |
| 5:00 | Read "Limits" in `docs/CLAIMS.md` and the trust model in `SECURITY.md` | What a stolen key can and cannot do |

## Mainnet evidence
NOT DONE. When it exists it will be listed here with transaction links, the attribution tag, the ERC-8004 id, the recipients outside the team and how they were reached (`docs/users.md`), and `npm run verify`, which recomputes every recorded run from the chain (built and tested against tampering; no run has been recorded yet).

## Where each integration lives
See `docs/TRACKS.md` (file paths and status per track).
