// Independently re-check every recorded run in evidence/ against the chain. Exit code 1 if any check fails, 2 if there is nothing to check.
// Usage: npm run verify [-- --network celo|celo-sepolia] [--file evidence/x.json] [--json evidence/<network>-verify-report.json]
// --json writes the verdict (every check, the date, the command) so a public page can show a dated snapshot; the page says it is a snapshot.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { celo, celoSepolia } from "viem/chains";
import { fromDataSuffix, verifyTx } from "@celo/attribution-tags";
import { crossRunChecks, verifyRun, type Pins, type ProofClient, type RunEvidence } from "../src/core/chainProof.js";
import { readDeployment } from "../src/live/network.js";
import { loadArtifact } from "../src/live/artifacts.js";
import { LOCALS, STABLES } from "../src/kit/config.js";

/** What the evidence is tied to: the committed deployment record and the published token constants, never the evidence itself. */
function pinsFor(net: RunEvidence["network"]): Pins | undefined {
  const d = readDeployment(net) as (ReturnType<typeof readDeployment> & { deployer?: `0x${string}` }) | null;
  if (!d) return undefined;
  const tokens = net === "celo" ? [STABLES.USDT.address, ...Object.values(LOCALS).map((l) => l.address)] : [d.usdt, ...Object.values(d.local ?? {})].filter((x): x is `0x${string}` => !!x);
  return { router: d.router, ...(d.deployer ? { desk: d.deployer } : {}), tokens };
}

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const only = arg("--network"), fileArg = arg("--file"), jsonOut = arg("--json");
const report: { date: string; command: string; runs: { file: string; ok: boolean; checks: unknown[] }[] } = { date: new Date().toISOString(), command: `npm run verify${only ? ` -- --network ${only}` : ""}`, runs: [] };
const dir = "evidence";
const files = fileArg ? [fileArg] : existsSync(dir) ? readdirSync(dir).filter((f) => /-run-.*\.json$/.test(f)).map((f) => join(dir, f)).sort() : [];
if (!files.length) { console.log("no run evidence found in evidence/*-run-*.json: nothing to verify (this is NOT a pass)"); process.exit(2); }

let failed = 0, checked = 0;
const all = files.map((f) => JSON.parse(readFileSync(f, "utf8")) as RunEvidence).filter((r) => !only || r.network === only);
if (all.length > 1) {
  const cross = crossRunChecks(all);
  console.log("\ncross-run checks");
  for (const c of cross) console.log(`  ${c.ok ? "ok  " : "FAIL"}  ${c.name}: ${c.detail}`);
  if (cross.some((c) => !c.ok)) failed++;
}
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
  const pins = pinsFor(run.network);
  const finalizedBlock = async () => (await client.getBlock({ blockTag: "finalized" })).number;
  let routerCode: { expected: Hex; get: (a: `0x${string}`) => Promise<Hex | undefined> } | undefined;
  try { routerCode = { expected: loadArtifact("PayoutRouter.sol", "PayoutRouter").deployedBytecode, get: (address) => client.getCode({ address }) }; } catch { /* reported below */ }
  // public RPCs refuse blocks far behind head, so the block's timestamp can also come from the explorer's API
  const explorerApi = run.network === "celo" ? "https://celo.blockscout.com" : "https://celo-sepolia.blockscout.com";
  const blockTime = async (n: bigint) => {
    const res = await fetch(`${explorerApi}/api/v2/blocks/${n}`);
    if (!res.ok) throw new Error(`explorer answered ${res.status}`);
    const t = Date.parse(((await res.json()) as { timestamp?: string }).timestamp ?? "");
    if (!Number.isFinite(t)) throw new Error("explorer returned no timestamp");
    return Math.floor(t / 1000);
  };
  const v = await verifyRun(client as unknown as ProofClient, run, { tagOf, strictNetwork: true, pins, finalizedBlock, routerCode, blockTime });
  if (!routerCode) v.checks.push({ name: "router code is the compiled PayoutRouter", ok: false, detail: "no compiled artifact: run `npm run contracts:build` so the on-chain code can be compared", severity: "fail" }), v.ok = false;
  if (!pins) v.checks.push({ name: "the router is tied to a published deployment", ok: false, detail: `deployments/${run.network}.json is missing: this evidence cannot be tied to a router we published (a lookalike contract would verify)`, severity: "fail" }), v.ok = false;
  checked++;
  report.runs.push({ file: f.replace(/\\/g, "/"), ok: v.ok, checks: v.checks });
  console.log(`\n${v.ok ? "PASS" : "FAIL"}  ${f}  (${run.network}, ${run.txs.length} txs, ${run.payouts.length} payouts)`);
  for (const c of v.checks) console.log(`  ${c.ok ? "ok  " : c.severity === "info" ? "info" : "FAIL"}  ${c.name}: ${c.detail}`);
  if (!v.ok) failed++;
}
if (!checked) { console.log("no evidence file matched the filter (this is NOT a pass)"); process.exit(2); }
console.log(`\n${checked - failed}/${checked} runs verified against the chain`);
if (jsonOut) { writeFileSync(jsonOut, JSON.stringify(report, null, 2) + "\n"); console.log(`verdict written to ${jsonOut}`); }
process.exit(failed ? 1 : 0);
