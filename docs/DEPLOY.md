# Deploying the public pages

What this deploys: the dashboard shell and the public pages. **It does not deploy a mainnet product.** Run with `SIM=1` the server uses an in-memory chain and says so on every page; `/testnet` always shows the recorded Celo Sepolia evidence from the files in `evidence/` and `deployments/` and is labelled testnet on every line. Nothing here needs a key, a wallet or any funds.

| Page | Shows |
|---|---|
| `/testnet` | recorded Sepolia transactions (Blockscout links), the verifier snapshot, refusals, revoke, ERC-8004 agent, what is not proven |
| `/refusals`, `/mandate`, `/app`, `/` | the product in labelled simulation |
| `/proof` | totals recomputed from the chain; in simulation it says nothing real exists |
| `/api/testnet`, `/api/health` | the same evidence as JSON; liveness |

## Status
Not deployed. A public URL needs an account with a host, which is the owner's to create. Verified locally on 2026-12-06: `SIM=1 PORT=8099 npm start` served `/api/health` and `/testnet` with 20 transaction links, the "testnet, not mainnet" notice and the verifier PASS. The Docker image was not built here.

## Option 1: any host that runs a Docker image (Render, Railway, Fly.io, a VPS)
1. Create a service from this repository (or push the image) using the repository's `Dockerfile` (Node 22, `PORT` defaults to 8080 and hosts that set `PORT` override it).
2. Set the environment variable `SIM=1`. Nothing else is required. Do **not** set any key (`AGENT_PRIVATE_KEY`, `OWNER_PRIVATE_KEY`, `ADMIN_TOKEN`).
3. Optionally set `PUBLIC_URL` to the address the host gives you.
4. Deploy, open `<url>/testnet` and `<url>/api/health`.
5. Put the URL in the Loops project and in `README.md` and `docs/CLAIMS.md` only after you have opened it.

The image does not need a volume: simulation state is in memory and the evidence files are part of the image. A restart resets the simulation, never the recorded evidence.

## Option 2: run it yourself
```bash
npm install --ignore-scripts
SIM=1 PORT=8080 npm start        # then open http://localhost:8080/testnet
```

## Refreshing the evidence on the page
After any new Sepolia run: `npm run verify -- --network celo-sepolia --json evidence/celo-sepolia-verify-report.json` (re-reads the chain and rewrites the dated snapshot), `npm run check:evidence`, commit, redeploy. The page shows exactly what the files hold; it cannot show a result that is not in them.

## What a mainnet deployment would add
Not part of this guide and not done: `ALLOW_MAINNET=1`, a router deployment, an owner key, funds. See `MAINNET_READINESS.md`.
