// Independently re-check every recorded run in evidence/ against the chain. Exit code 1 if any check fails, 2 if there is nothing to check.
// Usage: npm run verify [-- --network celo|celo-sepolia] [--file evidence/x.json]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { celo, celoSepolia } from "viem/chains";
import { fromDataSuffix, verifyTx } from "@celo/attribution-tags";
import { verifyRun, type ProofClient, type RunEvidence } from "../src/core/chainProof.js";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const only = arg("--network"), fileArg = arg("--file");
const dir = "evidence";
const files = fileArg ? [fileArg] : existsSync(dir) ? readdirSync(dir).filter((f) => /-run-.*\.json$/.test(f)).map((f) => join(dir, f)).sort() : [];
if (!files.length) { console.log("no run evidence found in evidence/*-run-*.json: nothing to verify (this is NOT a pass)"); process.exit(2); }

let failed = 0, checked = 0;
for (const f of files) {
  const run = JSON.parse(readFileSync(f, "utf8")) as RunEvidence;
  if (only && run.network !== only) continue;
  const chain = run.network === "celo" ? celo : celoSepolia;
  const rpc = run.network === "celo" ? process.env.CELO_RPC_URL ?? "https://forno.celo.org" : process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org";
  const client = createPublicClient({ chain, transport: http(rpc) });
  const tagOf = async (hash: Hex) => {
    // SDK decoder first (reads ERC-4337 and Altana intents too; null also means an RPC error, so retry once), then the plain tail of the input
    for (let i = 0; i < 2; i++) { try { const r = await verifyTx({ client: client as never, hash }); if (r?.codes?.length) return r.codes; } catch { /* retry */ } }
    const tx = await client.getTransaction({ hash });
    return fromDataSuffix(tx.input)?.codes ?? [];
  };
  const v = await verifyRun(client as unknown as ProofClient, run, { tagOf });
  checked++;
  console.log(`\n${v.ok ? "PASS" : "FAIL"}  ${f}  (${run.network}, ${run.txs.length} txs, ${run.payouts.length} payouts)`);
  for (const c of v.checks) console.log(`  ${c.ok ? "ok  " : c.severity === "info" ? "info" : "FAIL"}  ${c.name}: ${c.detail}`);
  if (!v.ok) failed++;
}
if (!checked) { console.log("no evidence file matched the filter (this is NOT a pass)"); process.exit(2); }
console.log(`\n${checked - failed}/${checked} runs verified against the chain`);
process.exit(failed ? 1 : 0);
