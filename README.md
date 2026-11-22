# Mandate

**Pay your global team in their own currency. An AI paymaster does the work, you keep the keys, and the chain enforces the limits.**

Built solo for the *Agents Open for Business* hackathon (Celo x Loops House, 20 Nov to 7 Dec 2026). Tracks: Stablecoin Corridors (Textile FX) and Altana Agent Wallets as primary; Self Agent ID as an add-on.

> Status: day 1 of the build. This README is updated as real, verified mainnet evidence appears; nothing is claimed here that has not been verified.

## The problem
Teams, DAOs and communities pay people in many countries every month. Wires are slow and costly, access to naira or rupiah is hard, and nobody dares give an AI agent their money or keys. Mandate makes agent-run payouts safe to adopt: the owner signs a mandate (payees, caps, currencies, expiry), the agent can only act inside it, and every payout is provable.

## How it works (design)
1. The owner holds funds in their own **Altana** smart agentic wallet and grants the desk agent a **session key**: spend cap, allowlist, expiry, revocable in one transaction.
2. A **PayoutRouter** contract (new, in `contracts/`) limits *who* can be paid, which Altana's call allowlist alone cannot express.
3. The agent plans a payroll, gets **Textile FX** firm quotes (USD₮ to cNGN, IDRX, wBRL, wARS, wCOP), converts with a tagged swap and pays each payee.
4. Other agents can buy a payout over **x402**; **Self Agent ID** decides which agents are served and at what limit.
5. A public proof page and verifier recompute every claim from the chain.

## Disclosure: what is ported and what is new
The hackathon rules say code is written during the hackathon (from 20 Nov). To save time on plumbing, `src/kit/` is **ported from the builder's earlier project Puente** ([github.com/tannmayygupta/puente-agent](https://github.com/tannmayygupta/puente-agent), written 8 to 9 Nov 2026 for a previous hackathon): chain access and transaction queue, the attribution-tag wiring, the Textile RFQ client, the buy client, the ERC-8004 helper, a simulated-chain test harness and a JSON store. These files were adapted here for new corridors (cNGN, IDRX) and a new data model. **Everything else is new in this repository**: mandates and plans, the Altana integration, the PayoutRouter contract, the planner and executor, the API and dashboard, and the tests that cover them.

## Run
```bash
npm install --ignore-scripts
npm run wallet:new && npm run wallet:new -- --name TEST_OWNER
npm run typecheck && npm test
npm run altana:smoke      # Celo Sepolia: grant, execute, refuse, revoke, tag survival
```

## License
MIT
