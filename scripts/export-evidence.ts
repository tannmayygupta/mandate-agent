// Write evidence/<network>-run-<n>.json for a finished plan from the recorded state (hashes, addresses, amounts only; no secrets).
// Usage: npm run evidence -- <planId> [--network celo|celo-sepolia] [--from-block N] [--allow-open]
import "../src/kit/config.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { loadNetwork } from "../src/live/network.js";
import { db } from "../src/kit/store.js";
import { buildRunEvidence } from "../src/core/evidence.js";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const planId = process.argv[2];
const netName = (arg("--network") ?? process.env.NETWORK ?? "celo") as "celo" | "celo-sepolia";
const plan = db.plans[planId ?? ""];
if (!plan) { console.error(`usage: npm run evidence -- <planId>\nknown plans: ${Object.keys(db.plans).join(", ") || "none"}`); process.exit(1); }
// --allow-open: a plan stopped at "attention" is exported as it stands; every unpaid currency is written into the file as `unpaid`
const allowOpen = process.argv.includes("--allow-open");
if (plan.state !== "done" && plan.state !== "partial" && !(allowOpen && plan.state === "attention")) { console.error(`plan is ${plan.state}: only finished plans are exported${plan.state === "attention" ? " (pass --allow-open to export it with its unpaid currencies declared)" : ""}`); process.exit(1); }
const mandate = db.mandates[plan.mandateId];
const net = loadNetwork(netName);
const dep = existsSync(`deployments/${netName}.json`) ? JSON.parse(readFileSync(`deployments/${netName}.json`, "utf8")) as { deployBlock?: number } : {};
const fromBlock = Number(arg("--from-block") ?? dep.deployBlock ?? NaN);
if (!Number.isFinite(fromBlock)) { console.error("unknown router deployment block: pass --from-block N (or redeploy with `npm run deploy:router`, which records it)"); process.exit(1); }
const key = process.env.AGENT_PRIVATE_KEY; if (!key) { console.error("AGENT_PRIVATE_KEY missing in .env (only the desk ADDRESS is derived from it; the key is never written)"); process.exit(1); }
const desk = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex).address;

mkdirSync("evidence", { recursive: true });
const n = readdirSync("evidence").filter((f) => f.startsWith(`${netName}-run-`)).length + 1;
const ev = buildRunEvidence({ plan, mandate, network: netName, chainId: net.chainId, router: net.router, desk, tokens: net.tokens, ...(net.countsForHackathon && process.env.ATTRIBUTION_CODE ? { tag: process.env.ATTRIBUTION_CODE } : {}), fromBlock });
const file = `evidence/${netName}-run-${n}.json`;
writeFileSync(file, JSON.stringify(ev, null, 2) + "\n");
console.log(`wrote ${file}: ${ev.txs.length} txs, ${ev.payouts.length} payouts${ev.unpaid ? `, UNPAID: ${ev.unpaid.map((u) => `${u.currency} (${u.state})`).join(", ")}` : ""}. Check it: npm run verify -- --file ${file}`);
