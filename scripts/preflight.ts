// What is still missing before a real, counted run? Read-only: prints a checklist with LIVE status and the single next action.
// Never prints a secret (only addresses and balances). Usage: npm run preflight
import "../src/kit/config.js";
import { existsSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createPublicClient, formatEther, formatUnits, getAddress, http, keccak256, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo, celoSepolia } from "viem/chains";
import { toDataSuffix } from "@celo/attribution-tags";
import { STABLES } from "../src/kit/config.js";

type Row = { name: string; ok: boolean; detail: string; action?: string; blocker?: boolean };
const rows: Row[] = [];
const add = (r: Row) => rows.push(r);
const timeout = <T>(p: Promise<T>, ms = 12_000) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
const addrOf = (env: string): Address | null => { const k = process.env[env]; if (!k) return null; try { return privateKeyToAccount((k.startsWith("0x") ? k : `0x${k}`) as Hex).address; } catch { return null; } };
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

const main = createPublicClient({ chain: celo, transport: http(process.env.CELO_RPC_URL ?? "https://forno.celo.org") });
const test = createPublicClient({ chain: celoSepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org") });

// 1. repository public (required at registration and at judging)
try {
  const remote = (() => { try { return execSync("git remote get-url origin", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } })();
  if (!remote) add({ name: "public GitHub repo", ok: false, detail: "no `origin` remote", action: "create an EMPTY public repo tannmayygupta/mandate-agent, then tell Claude (push is via git@github-personal, never the work account)", blocker: true });
  else {
    const m = remote.match(/[:/]([^/:]+\/[^/]+?)(\.git)?$/);
    const r = await timeout(fetch(`https://api.github.com/repos/${m?.[1]}`, { headers: { "user-agent": "preflight" } }));
    add({ name: "public GitHub repo", ok: r.status === 200, detail: `${remote} -> HTTP ${r.status}${r.status === 404 ? " (private or missing)" : ""}`, action: r.status === 200 ? undefined : "make the repository public", blocker: r.status !== 200 });
  }
} catch (e) { add({ name: "public GitHub repo", ok: false, detail: (e as Error).message }); }

// 2. attribution tag (issued at enrollment; cannot be added to a transaction later)
const tag = process.env.ATTRIBUTION_CODE ?? "";
let tagOk = false;
if (tag) { try { toDataSuffix(tag); tagOk = true; } catch { /* invalid */ } }
add({ name: "attribution tag (ERC-8021)", ok: tagOk, detail: tag ? (tagOk ? `${tag.slice(0, 5)}... valid format` : "set but not a valid code") : "ATTRIBUTION_CODE is empty", action: "enroll at loops.house/agents-open-for-business, add the agent wallet, copy the tag into .env as ATTRIBUTION_CODE", blocker: true });

// 3. keys exist (values never printed)
const agent = addrOf("AGENT_PRIVATE_KEY"), session = addrOf("SESSION_PRIVATE_KEY"), owner = addrOf("OWNER_PRIVATE_KEY"), testOwner = addrOf("TEST_OWNER_PRIVATE_KEY");
add({ name: "desk/agent wallet key", ok: !!agent, detail: agent ?? "missing", action: "npm run wallet:new" });
add({ name: "session key", ok: !!session, detail: session ?? "missing", action: "npm run wallet:new -- --name SESSION" });
add({ name: "owner key for mainnet (OWNER_PRIVATE_KEY, the customer's or yours)", ok: !!owner, detail: owner ?? "missing: the owner holds the funds and signs the one-time setup", action: "npm run wallet:new -- --name OWNER (keys stay in .env, never shared)" });

// 4. mainnet balances: deployment gas + a tiny first conversion
async function balances(label: string, a: Address | null, needCelo: string, needUsdt: string) {
  if (!a) return;
  try {
    const [c, u] = await Promise.all([timeout(main.getBalance({ address: a })), timeout(main.readContract({ address: STABLES.USDT.address, abi: erc20, functionName: "balanceOf", args: [a] }) as Promise<bigint>)]);
    const okC = c >= BigInt(Math.round(Number(needCelo) * 1e18)), okU = u >= BigInt(Math.round(Number(needUsdt) * 1e6));
    const why = label === "owner" ? "the owner's Altana setup is paid in CELO: the live relay quote says about 9.7 CELO is required and 19.4 recommended (about $1.10 at today's price), far above what the faucet gives (0.25 per claim): buy about 25 CELO on an exchange (withdraw on the Celo network) or swap a few USDT into CELO; and about $3 of USDT for payouts" : "the desk needs about 0.2 CELO for gas and a little USDT: the faucet gives 0.25 CELO and 0.10 USDT per claim (codes are on the hackathon FAQ)";
    add({ name: `${label} mainnet balance`, ok: okC && okU, detail: `${a}: ${formatEther(c)} CELO, ${formatUnits(u, 6)} USDT (need >= ${needCelo} CELO and >= ${needUsdt} USDT)`, action: okC && okU ? undefined : why, blocker: true });
  } catch (e) { add({ name: `${label} mainnet balance`, ok: false, detail: (e as Error).message }); }
}
await balances("desk", agent, "0.2", "0.5");
await balances("owner", owner ?? testOwner, "20", "3");

// 5. router on mainnet
if (existsSync("deployments/celo.json")) {
  try {
    const d = JSON.parse(readFileSync("deployments/celo.json", "utf8"));
    const code = await timeout(main.getCode({ address: d.router }));
    add({ name: "PayoutRouter on mainnet", ok: !!code && code !== "0x", detail: `${getAddress(d.router)} code ${code && code !== "0x" ? keccak256(code).slice(0, 12) + "..." : "none"}` });
  } catch (e) { add({ name: "PayoutRouter on mainnet", ok: false, detail: (e as Error).message }); }
} else add({ name: "PayoutRouter on mainnet", ok: false, detail: "not deployed", action: "npm run contracts:build && npm run deploy:router (needs the tag and ~0.1 CELO or USDT gas on the desk)" });

// 6. ERC-8004 identity
add({ name: "ERC-8004 identity registered", ok: !!process.env.AGENT_ID, detail: process.env.AGENT_ID ? `AGENT_ID=${process.env.AGENT_ID}` : "AGENT_ID not set", action: "npm run register8004, then put AGENT_ID in .env (after the tag exists)" });

// 7. outside services reachable
try {
  const r = await timeout(fetch("https://api.textilecredit.com/v2/rfq/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chainId: 42220, sellToken: STABLES.USDT.address, buyToken: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", sellAmount: "5000000" }) }));
  const j = (await r.json().catch(() => null)) as { data?: { status?: string; buyAmount?: string } } | null;
  add({ name: "Textile FX reachable (keyless preview USDT->cNGN, $5)", ok: r.status === 200 && j?.data?.status === "preview", detail: j?.data?.buyAmount ? `$5 would buy ${(Number(j.data.buyAmount) / 1e6).toFixed(0)} cNGN` : `HTTP ${r.status}` });
} catch (e) { add({ name: "Textile FX reachable", ok: false, detail: (e as Error).message }); }
add({ name: "Textile API key (only needed if the owner wallet is the swap taker; our design uses the desk, so optional)", ok: !!process.env.TEXTILE_API_KEY, detail: process.env.TEXTILE_API_KEY ? "set" : "not set (fine for the desk-converts design)" });
try {
  const { CELO } = await import("@altananetwork/sdk");
  const r = await timeout(fetch(CELO.relayUrl ?? "https://relay.altana.network", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "wallet_getCapabilities", params: [] }) }));
  add({ name: "Altana relay reachable (mainnet)", ok: r.status < 500, detail: `HTTP ${r.status}` });
} catch (e) { add({ name: "Altana relay reachable", ok: false, detail: (e as Error).message }); }

// 8. Celo Sepolia end-to-end evidence (answers the tag/relay/limits questions for free)
const sepoliaOwner = addrOf("SEPOLIA_OWNER_PRIVATE_KEY");
if (sepoliaOwner || testOwner) {
  const held = [...new Set([sepoliaOwner, testOwner].filter((a): a is Address => !!a))];
  try {
    const bals = await Promise.all(held.map((a) => timeout(test.getBalance({ address: a }))));
    const total = bals.reduce((s, b) => s + b, 0n);
    add({ name: "Sepolia test CELO for another run", ok: total >= 2_000_000_000_000_000_000n,
      detail: `${held.map((a, i) => `${a}: ${formatEther(bals[i])}`).join(", ")} CELO (a fresh run needs about 2: on 2026-12-06 the relay quoted about 0.73 for the account registration, each later relayed call cost up to about 0.35 judging by balance changes, and the relay wants about 1.67x the quote on hand)`,
      action: `https://faucet.celo.org/celo-sepolia: paste ${testOwner ?? sepoliaOwner} (no wallet connection needed), 1 CELO per request, 4 a day; sign in with GitHub for 3 CELO per request. Never send CELO from the provisioned Altana owner with a plain transfer` });
  } catch (e) { add({ name: "Sepolia test CELO for another run", ok: false, detail: (e as Error).message }); }
}
add({ name: "Sepolia end-to-end evidence recorded", ok: existsSync("evidence") && (require_fs_has("evidence", "sepolia-e2e")), detail: existsSync("evidence") ? "see evidence/" : "never run", action: "npm run sepolia:e2e (free)" });
function require_fs_has(dir: string, prefix: string) { try { return (execSync(process.platform === "win32" ? `dir /b ${dir}` : `ls ${dir}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().includes(prefix)); } catch { return false; } }

// 9. a live public URL
const url = process.env.PUBLIC_URL;
if (url && !url.includes("localhost")) { try { const r = await timeout(fetch(`${url.replace(/\/$/, "")}/api/health`)); add({ name: "public URL up", ok: r.status === 200, detail: `${url} -> ${r.status}` }); } catch (e) { add({ name: "public URL up", ok: false, detail: (e as Error).message }); } }
else add({ name: "public URL up", ok: false, detail: "PUBLIC_URL not set to a deployed address", action: "deploy (Dockerfile) and set PUBLIC_URL; judges must be able to open it without a wallet" });

// ---- print ----
const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n));
console.log(`\nPRE-FLIGHT  ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n`);
for (const r of rows) console.log(`${r.ok ? "  OK " : " TODO"}  ${pad(r.name, 58)} ${r.detail}`);
const todo = rows.filter((r) => !r.ok && r.action);
console.log(`\n${rows.filter((r) => r.ok).length}/${rows.length} ready.`);
if (todo.length) { console.log("\nNEXT ACTIONS (in order):"); todo.forEach((r, i) => console.log(` ${i + 1}. ${r.name}: ${r.action}`)); }
