// Every transaction hash cited in README, docs and evidence files must exist on Celo mainnet or Celo Sepolia. Exit 1 if any does not.
// With no hash cited it says so (and passes: there is nothing to check). Usage: npm run check:evidence
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { celo, celoSepolia } from "viem/chains";
import { findHashes, findTxHashesInJson } from "../src/core/docsCheck.js";

const files: string[] = ["README.md", "llms.txt"].filter(existsSync);
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(md|txt|json)$/.test(f)) files.push(p); } };
for (const d of ["docs", "evidence"]) if (existsSync(d)) walk(d);

const cited = new Map<string, string[]>();
for (const f of files) {
  const text = readFileSync(f, "utf8");
  for (const h of f.endsWith(".json") ? findTxHashesInJson(text) : findHashes(text)) cited.set(h.value, [...(cited.get(h.value) ?? []), `${f}:${h.line}`]);
}
if (!cited.size) { console.log("no transaction hashes are cited in the README, docs or evidence: nothing to check"); process.exit(0); }

const clients = [["celo", createPublicClient({ chain: celo, transport: http(process.env.CELO_RPC_URL ?? "https://forno.celo.org") })], ["celo-sepolia", createPublicClient({ chain: celoSepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org") })]] as const;
let missing = 0;
for (const [hash, where] of cited) {
  let found: string | null = null;
  for (const [name, c] of clients) { try { const tx = await c.getTransaction({ hash: hash as Hex }); if (tx) { found = name; break; } } catch { /* not on this network */ } }
  console.log(`${found ? "ok     " : "MISSING"} ${hash} ${found ? `(${found})` : ""} cited at ${where.slice(0, 3).join(", ")}`);
  if (!found) missing++;
}
console.log(missing ? `\n${missing} of ${cited.size} cited transactions were not found` : `\nall ${cited.size} cited transactions exist`);
process.exit(missing ? 1 : 0);
