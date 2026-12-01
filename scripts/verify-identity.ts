// Re-check the agent's ERC-8004 identity from the chain: it exists, the desk wallet owns it, and the registration file names this agent
// and this registry. Exit 1 if any check fails. Usage: npm run verify:identity [-- --network celo|celo-sepolia] [--agent-id N]
import "../src/kit/config.js";
import { createPublicClient, http, type Hex } from "viem";
import { celo, celoSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { REGISTRIES, checkIdentity } from "../src/core/identity8004.js";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const net = (arg("--network") ?? "celo") as keyof typeof REGISTRIES;
const idStr = arg("--agent-id") ?? process.env.AGENT_ID;
if (!idStr) { console.error("no agent id: pass --agent-id N or set AGENT_ID in .env (npm run register8004 prints it)"); process.exit(2); }
const key = process.env.AGENT_PRIVATE_KEY; if (!key) { console.error("AGENT_PRIVATE_KEY missing (only its ADDRESS is used)"); process.exit(2); }
const owner = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex).address;
const client = createPublicClient({ chain: net === "celo" ? celo : celoSepolia, transport: http(net === "celo" ? process.env.CELO_RPC_URL ?? "https://forno.celo.org" : process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org") });
const r = REGISTRIES[net];
const checks = await checkIdentity(client as never, { registry: r.identity, caip2: r.caip2, agentId: BigInt(idStr), owner, fetchUri: async (u) => (await fetch(u)).json() });
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}: ${c.detail}`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
