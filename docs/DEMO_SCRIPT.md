# Demo script (60 to 90 seconds)

Everything shown is real recorded Celo **Sepolia** evidence or a page that labels itself. Say "testnet" out loud in the first sentence, and "mock venue" when the swap appears. Do not show a simulated page as a network transaction, and do not show Sepolia as mainnet.

**Set up (once, before recording):** `npm install --ignore-scripts`, then `SIM=1 npm start`. Open these tabs: `http://localhost:3000/testnet`, `http://localhost:3000/refusals`, and one terminal in the repository. If a public URL exists later, use it and say which one. The `/testnet` page reads only the committed evidence files; the `/refusals` page is a labelled simulation.

| Time | Say | Show | Real or labelled |
|---|---|---|---|
| 0:00 to 0:10 | "AI agents that move money are risky if they hold the wallet. Mandate gives the agent a limited key, and proves afterwards what was paid, what was refused and what was not paid. This is Celo testnet, not mainnet." | `/testnet`, top banner ("testnet, not mainnet") | real record |
| 0:10 to 0:25 | "The owner set up an Altana wallet and granted a session key that can only call three functions on one contract. The contract, not the agent, decides who can be paid and how much." | The Authorization lifecycle table: setup and grant hashes, then open the grant on Blockscout | real, testnet |
| 0:25 to 0:40 | "The agent ran a $75 payroll. Naira and rupiah were paid. The conversion here is a test-only mock venue; Textile does not run on this testnet." | The payroll table: NGN and IDR payout hashes; point at the "mock" column heading | real, testnet |
| 0:40 to 0:50 | "Brazilian real was converted and returned to the owner but not paid: the relay refused that batch. Mandate says so instead of reporting success." | The BRL row ("not sent") and the note under the table | real, testnet |
| 0:50 to 1:05 | "A separate verifier re-derives the run from the chain: receipts, finality, the router's code, every transfer, and that each payee was on the allowlist when paid." | Terminal: `npm run verify -- --network celo-sepolia`, stop on the final `1/1 runs verified against the chain` | real, testnet |
| 1:05 to 1:20 | "The owner revoked the session. The same key then tried an allowed call and Altana refused it. Before that, six out-of-scope attempts were each refused by the layer that owns the rule." | The refusals table on `/testnet`, then the revoke hash | real, testnet |
| 1:20 to 1:30 | "So: limited authority, failures reported as failures, and a verifier that does not trust the app. Nothing has run on mainnet yet; the gaps are listed in the judge guide." | `docs/JUDGE.md`, "Known gaps" | text |

## If something goes wrong while recording
- The verifier needs the public Sepolia RPC. If it is slow, show the saved snapshot `evidence/celo-sepolia-verify-report.json` and say it is a snapshot.
- Never re-run `npm run sepolia:e2e` during the demo: it spends test CELO and the wallets hold too little.
- Do not edit an evidence file to make a page look better. Pages show only what the files hold.

## What to leave out
Anything in `SIM=1` mode that shows a payout, a mandate card or `/proof` totals as if real. Those pages are labelled simulation and are not evidence.
