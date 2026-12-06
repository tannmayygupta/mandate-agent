// Celo Sepolia end-to-end: the real Altana relay + session key + the real PayoutRouter + the real engine, with mock tokens
// and a mock venue (Textile exists on mainnet only). Free test funds only. Answers the go/no-go questions with evidence:
//   Q1  does our ERC-8021 tag survive Altana's relay (is it at the tail of the top-level calldata)?        <- gate G0
//   Q2  does the owner's setup + a limited session grant work, and what does the relay charge?
//   Q3  does a full payroll run through session key + router + desk work?
//   Q4  are non-allowlisted calls, over-limit calls and config calls refused (by Altana / by the router)?
//   Q5  do Altana's own spend caps bind tokens a router PULLS (transferFrom) from the wallet, or only direct transfers?
//   Q6  does revoke stop the session immediately?
// Usage:  npm run sepolia:e2e [-- --expiry-test]      (needs TEST_OWNER_PRIVATE_KEY funded with Celo Sepolia CELO)
//         npm run sepolia:e2e -- --resume <mandateId> [--experiments]
//         finishes a run that stopped part-way (e.g. the owner ran out of relay fees): the same mandate, session and plan are reopened,
//         executePlan continues from the recorded state (one-time references make that safe), then revoke and the refused-after-revoke check
//         run. Setup, grant and the refusals already on record are not repeated; the grant-costing experiments only with --experiments.
import "../src/kit/config.js";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createPublicClient, createWalletClient, encodeFunctionData, formatEther, getAddress, http, keccak256, parseAbi, parseEther, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";
import { toDataSuffix, fromDataSuffix } from "@celo/attribution-tags";
import { concat } from "viem";
import { CELO_SEPOLIA_FAUCET_URL } from "@altananetwork/sdk";
import { loadNetwork } from "../src/live/network.js";
import { deployArtifact } from "../src/live/deploy.js";
import { adminExecute, grantAgentSession, openOwner, persistSession, revokeAgentSession, signerFromPrivateKey, type Session } from "../src/live/altana.js";
import { LivePort, testnetDesk, TESTNET_RATES } from "../src/live/livePort.js";
import { routerAbi, AGENT_SIGNATURES } from "../src/core/routerAbi.js";
import { deriveConfig, sessionPermissions, setupCalls } from "../src/core/setup.js";
import { buildPlan, parsePayroll } from "../src/core/planner.js";
import { executePlan, explain } from "../src/core/engine.js";
import { db, saveNow, type Mandate } from "../src/kit/store.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} missing in .env`); return (v.startsWith("0x") ? v : `0x${v}`) as Hex; };
const TAG = process.env.TEST_TAG ?? "celo_smoketest0001"; // any valid code: this tests suffix handling only (testnet is never counted)
const RUN_EXPIRY_TEST = process.argv.includes("--expiry-test");
const RESUME = (() => { const i = process.argv.indexOf("--resume"); return i > 0 ? process.argv[i + 1] : undefined; })();
const RUN_EXPERIMENTS = !RESUME || process.argv.includes("--experiments");
const mockErc20 = parseAbi(["function mint(address,uint256)", "function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function transfer(address,uint256) returns (bool)"]);

const report: { startedAt: string; network: string; resumes?: string; actors: Record<string, string>; steps: { name: string; ok: boolean; detail?: unknown }[]; findings: Record<string, unknown> } =
  { startedAt: new Date().toISOString(), network: "celo-sepolia", ...(RESUME ? { resumes: RESUME } : {}), actors: {}, steps: [], findings: {} };
const j = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
// the report is written after every step and again on exit, so a run that dies half-way still leaves every hash it produced
const out = `evidence/sepolia-e2e-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
const flush = () => { mkdirSync("evidence", { recursive: true }); writeFileSync(out, j({ ...report, finishedAt: new Date().toISOString() })); };
process.on("exit", flush);
/**
 * refusal: the step must be refused BY THE NAMED LAYER: the error must match `match` (an SDK or transport error is not a refusal,
 * which is how an SDK bug once passed as five refusals). soft: a failure is recorded and the run continues.
 */
interface StepOpts { refusal?: { layer: "Altana protocol" | "PayoutRouter"; match: RegExp }; soft?: boolean }
async function step<T>(name: string, fn: () => Promise<T>, opts: StepOpts = {}): Promise<T | undefined> {
  try { return await stepInner(name, fn, opts); } finally { if (report.steps.length) flush(); }
}
async function stepInner<T>(name: string, fn: () => Promise<T>, opts: StepOpts): Promise<T | undefined> {
  let r: T;
  try { r = await fn(); }
  catch (e) {
    const why = explain(e), m = (e as Error).message.split("\n")[0].slice(0, 600), code = (e as { code?: string }).code;
    if (opts.refusal) {
      const ok = opts.refusal.match.test(`${why} ${m} ${code ?? ""}`);
      report.steps.push({ name, ok, detail: { refusedBy: ok ? opts.refusal.layer : "UNEXPECTED ERROR (not the expected layer)", reason: why, message: m, code } });
      console.log(`${ok ? `ok (refused by ${opts.refusal.layer})` : "FAILED (refused, but not by the expected layer)"}  ${name}: ${why}`);
      return undefined;
    }
    report.steps.push({ name, ok: false, detail: m }); console.log(`FAILED  ${name}: ${m}`); if (!opts.soft) throw e; return undefined;
  }
  report.steps.push({ name, ok: !opts.refusal, detail: r }); console.log(`${opts.refusal ? "!! UNEXPECTED SUCCESS" : "ok"}  ${name}`); return r;
}

// ---- keys and funding gate ----
if (!process.env.SESSION_PRIVATE_KEY) { console.log("generating SESSION key..."); spawnSync("node", ["scripts/gen-wallet.mjs", "--name", "SESSION"], { stdio: "inherit" }); const dotenv = await import("dotenv"); dotenv.config({ override: true }); }
// The Altana owner must never send a plain transaction once the relay has provisioned it (createWallet, which `altana:quote` also
// calls): the relay keeps the EIP-7702 authorization signed at the nonce it saw, and any plain transaction afterwards makes every
// relayed call fail with "invalid auth item nonce" (docs/incidents/2026-12-06-altana-owner-nonce-pinned-by-provisioning.md).
// So with SEPOLIA_OWNER_PRIVATE_KEY set, that key is the Altana owner and TEST_OWNER only funds (owner, desk) with plain transfers.
const ownerKey = process.env.SEPOLIA_OWNER_PRIVATE_KEY ? need("SEPOLIA_OWNER_PRIVATE_KEY") : need("TEST_OWNER_PRIVATE_KEY");
const funderKey = process.env.SEPOLIA_OWNER_PRIVATE_KEY && process.env.TEST_OWNER_PRIVATE_KEY ? need("TEST_OWNER_PRIVATE_KEY") : undefined;
const deskKey = need("AGENT_PRIVATE_KEY"), sessionKey = need("SESSION_PRIVATE_KEY");
const ownerAcct = privateKeyToAccount(ownerKey), deskAcct = privateKeyToAccount(deskKey);
const rpc = process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org";
const pub = createPublicClient({ chain: celoSepolia, transport: http(rpc) });
if ((await pub.getChainId()) !== 11142220) { console.log("the RPC is not Celo Sepolia (chain 11142220): refusing to run"); process.exit(2); }
const funderWallet = createWalletClient({ account: privateKeyToAccount(funderKey ?? ownerKey), chain: celoSepolia, transport: http(rpc) });
const deskWallet = createWalletClient({ account: deskAcct, chain: celoSepolia, transport: http(rpc) });
report.actors = { owner: ownerAcct.address, desk: deskAcct.address, sessionKey: privateKeyToAccount(sessionKey).address, ...(funderKey ? { funder: funderWallet.account.address } : {}) };
const fund = (to: Address, value: bigint, why: string) => step(`${why}: ${formatEther(value)} CELO from ${funderKey ? "the funder" : "the owner (still a plain EOA, never provisioned)"}`, async () => {
  const h = await funderWallet.sendTransaction({ to, value }); const rc = await pub.waitForTransactionReceipt({ hash: h });
  if (rc.status !== "success") throw new Error(`funding transfer ${h} reverted`); return { tx: h, block: Number(rc.blockNumber) };
});

// the real relay quoted about 0.73 test CELO for the Altana account registration (npm run altana:quote -- --network celo-sepolia)
if (funderKey && (await pub.getBalance({ address: ownerAcct.address })) < parseEther("1.5")) {
  const fb = await pub.getBalance({ address: funderWallet.account.address });
  if (fb > parseEther("0.15")) await fund(ownerAcct.address, fb - parseEther("0.05"), "fund the Altana owner");
}
// a load-balanced RPC can answer a balance from a node behind the one that returned the funding receipt: wait for it to catch up
let ownerBal = await pub.getBalance({ address: ownerAcct.address });
const MIN_OWNER = parseEther(RESUME ? "0.3" : "1");
for (let i = 0; i < 15 && ownerBal < MIN_OWNER; i++) { await new Promise((r) => setTimeout(r, 2000)); ownerBal = await pub.getBalance({ address: ownerAcct.address }); }
console.log(`owner ${ownerAcct.address}: ${formatEther(ownerBal)} CELO`);
if (ownerBal < MIN_OWNER) { console.log(`\nNOT FUNDED (need at least ${formatEther(MIN_OWNER)} test CELO). Claim Celo Sepolia CELO for ${funderKey ? funderWallet.account.address : ownerAcct.address} at ${CELO_SEPOLIA_FAUCET_URL} (paste the address; 1 CELO per request, or 3 with a GitHub sign-in) and re-run.`); process.exit(0); }

// ---- 1. deployments (each part once; the file is rewritten after every part) ----
type Dep = { router: Address; deployBlock: number; deployTx: Hex; deployer: Address; usdt?: Address; local?: Record<string, Address>; venue?: Address; tokenDeployments?: Record<string, Hex>; retired?: { usdt?: Address; local?: Record<string, Address>; why: string }[] };
const DEP_FILE = "deployments/celo-sepolia.json";
const dep: Dep = existsSync(DEP_FILE) ? JSON.parse(readFileSync(DEP_FILE, "utf8")) : { router: "" as Address, deployBlock: 0, deployTx: "" as Hex, deployer: deskAcct.address };
const saveDep = () => { mkdirSync("deployments", { recursive: true }); writeFileSync(DEP_FILE, j(dep)); };
const hasSymbol = (a: Address) => pub.readContract({ address: a, abi: parseAbi(["function symbol() view returns (string)"]), functionName: "symbol" }).then((s) => typeof s === "string" && s.length > 0, () => false);
if (!dep.router && (await pub.getBalance({ address: deskAcct.address })) < parseEther("0.3")) await fund(deskAcct.address, parseEther("0.3"), "fund the desk");
if (!dep.router) {
  await step("deploy PayoutRouter", async () => {
    const r = await deployArtifact(pub, deskWallet, "PayoutRouter.sol", "PayoutRouter");
    const rc = await pub.getTransactionReceipt({ hash: r.hash });
    dep.router = r.address; dep.deployTx = r.hash; dep.deployBlock = Number(rc.blockNumber); saveDep();
    return { ...r, block: Number(rc.blockNumber) };
  });
}
// tokens without symbol() break the Altana SDK's quote parsing (incident 2026-12-06): retire them and deploy tokens that have it
if (dep.usdt && !(await hasSymbol(dep.usdt))) { (dep.retired ??= []).push({ usdt: dep.usdt, local: dep.local, why: "mock tokens without symbol(): the Altana SDK rejects relay quotes that move them" }); delete dep.usdt; delete dep.local; saveDep(); }
if (!dep.usdt || !dep.local) {
  const toks: [string, string, number][] = [["USDT", "USDT", 6], ["NGN", "cNGN", 6], ["IDR", "IDRX", 2], ["BRL", "wBRL", 18]];
  const local: Record<string, Address> = {}; dep.tokenDeployments = {};
  for (const [code, sym, dec] of toks) await step(`deploy mock ${sym}`, async () => { const r = await deployArtifact(pub, deskWallet, "mocks/MockTokens.sol", "MockERC20", [sym, dec]); if (code === "USDT") dep.usdt = r.address; else local[code] = r.address; dep.tokenDeployments![sym] = r.hash; return r; });
  dep.local = local; saveDep();
}
if (!dep.venue) await step("deploy mock venue", async () => { const r = await deployArtifact(pub, deskWallet, "mocks/MockTextile.sol", "MockTextile"); dep.venue = r.address; saveDep(); return r; });
for (const a of Object.values(dep.local!)) {
  if ((await pub.readContract({ address: a, abi: mockErc20, functionName: "balanceOf", args: [dep.venue!] })) > 0n) continue;
  await step(`stock venue with ${a}`, async () => { const h = await deskWallet.writeContract({ address: a, abi: mockErc20, functionName: "mint", args: [dep.venue!, 10n ** 30n] }); await pub.waitForTransactionReceipt({ hash: h }); return h; });
}
const net = loadNetwork("celo-sepolia");
report.actors.router = net.router;
if ((await pub.readContract({ address: net.tokens.usdt, abi: mockErc20, functionName: "balanceOf", args: [ownerAcct.address] })) < 500_000_000n) {
  await step("mint $1000 mock USDT to the owner", async () => { const h = await deskWallet.writeContract({ address: net.tokens.usdt, abi: mockErc20, functionName: "mint", args: [ownerAcct.address, 1_000_000_000n] }); await pub.waitForTransactionReceipt({ hash: h }); return h; });
}
if (!RESUME && (await pub.getBalance({ address: deskAcct.address })) < parseEther("0.1")) {
  if (!funderKey) { console.log("the desk needs gas and there is no funder: a plain transfer from the owner now would break its Altana account. Fund the desk directly and re-run."); process.exit(1); }
  await fund(deskAcct.address, parseEther("0.2"), "top up desk gas");
}

// ---- 2. owner opens the wallet, runs the one-time setup, grants a LIMITED session ----
const owner = await openOwner(net, ownerKey);
const NOW = Math.floor(Date.now() / 1000);
const payees = ["amina", "budi", "carla"].map((n, i) => ({ id: n, label: n[0].toUpperCase() + n.slice(1), address: getAddress(`0x${keccak256(toHex(`mandate-sepolia-payee-${n}`)).slice(26)}`), currency: (["NGN", "IDR", "BRL"] as const)[i], maxPerPayoutUsd: 100 }));
let mandate: Mandate;
if (RESUME) {
  const m = db.mandates[RESUME];
  if (!m?.sessionSerialized) { console.log(`--resume ${RESUME}: no such mandate with a session in ${process.env.DATA_DIR ?? "./data"}/state.json`); process.exit(2); }
  if (m.expiresAt && m.expiresAt <= NOW) { console.log(`--resume ${RESUME}: the session expired at ${new Date(m.expiresAt * 1000).toISOString()}; start a new run instead`); process.exit(2); }
  if (getAddress(m.ownerWallet) !== getAddress(owner.wallet.address)) { console.log(`--resume ${RESUME}: the mandate belongs to ${m.ownerWallet}, not ${owner.wallet.address}`); process.exit(2); }
  mandate = m;
} else {
  mandate = { id: `sepolia_${NOW}`, createdAt: Date.now(), ownerWallet: owner.wallet.address, label: "Sepolia test guild", status: "active", payees, dailyCapUsd: 200, perReleaseMaxUsd: 100, expiresAt: NOW + 2 * 3600 };
  db.mandates[mandate.id] = mandate;
}
const cfg = deriveConfig(mandate, deskAcct.address, net.tokens, TESTNET_RATES);
// the session's daily budget for relay fees in test CELO (a fee allowance, not a payout bound: payouts are bounded by the router caps)
const FEE_NATIVE = parseEther(process.env.SEPOLIA_FEE_BUDGET ?? "1");

if (!RESUME) await step("owner setup (admin-signed): configure, payees, limits, approvals", async () => {
  const calls = setupCalls(net.router, cfg);
  const r = await adminExecute(owner, calls, undefined);
  report.findings.setupFeeToken = r.feeToken;
  return { status: r.status, tx: r.transactionHash, calls: calls.length, feeToken: r.feeToken };
});

const permissions = sessionPermissions(net.router, cfg, AGENT_SIGNATURES, { limit: FEE_NATIVE });
if (!RESUME) await step("grant the agent session (allowlist: release/pay/payBatch only; spend caps; 2h expiry)", async () => {
  const g = await grantAgentSession(owner, { permissions, expiry: mandate.expiresAt, sessionSigner: signerFromPrivateKey(sessionKey) });
  mandate.sessionSerialized = persistSession(g); mandate.grantTx = g.transactionHash; saveNow();
  return { status: g.status, tx: g.transactionHash, legs: g.legs.map((l) => ({ kind: l.kind, status: l.status, tx: l.transactionHash })) };
});
const session = (await import("../src/live/altana.js")).restoreSession(mandate.sessionSerialized!, sessionKey);

// ---- 3. a full payroll through session key + router + desk ----
const port = new LivePort({ net, client: owner.client, session, ownerWallet: owner.wallet.address, desk: testnetDesk(net, deskKey, net.tokens), tag: TAG });
const plan = RESUME ? Object.values(db.plans).find((p) => p.mandateId === RESUME) : await step("build + approve a payroll plan", async () => {
  const parsed = parsePayroll("Amina,30\nBudi,25\nCarla,20"); if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const res = await buildPlan(port, mandate, parsed.lines, "text"); if (!res.ok) throw new Error(j(res.errors));
  db.plans[res.plan.id] = res.plan; res.plan.state = "approved"; return res.plan;
});
if (!plan) { console.log(`no plan for mandate ${mandate.id}`); process.exit(2); }
if (RESUME) report.findings.resumedFrom = { planState: plan.state, groups: plan.groups.map((g) => ({ currency: g.currency, state: g.state })) };
report.findings.planId = plan!.id; report.findings.mandateId = mandate.id;
const finished = await step("execute the payroll (3 currencies; release, swap, return, pay)", async () => {
  const p = await executePlan(port, mandate, plan!.id);
  if (p.state !== "done") throw new Error(`plan finished as ${p.state}: ${j(p.groups.map((g) => ({ currency: g.currency, state: g.state, error: g.error, attention: g.attention })))}`);
  return p;
}, { soft: true }) ?? db.plans[plan!.id]!;
const txs: { what: string; hash?: string; via?: string }[] = [];
for (const g of finished.groups) { txs.push({ what: `release ${g.currency}`, hash: g.releaseTx, via: "altana" }, { what: `swap ${g.currency}`, hash: g.swapTx, via: "direct" }, { what: `return ${g.currency}`, hash: g.returnTx, via: "direct" }, { what: `pay ${g.currency}`, hash: g.payTx, via: "altana" }); }
const measured: Record<string, unknown>[] = [];
for (const t of txs) if (t.hash) measured.push({ ...t, tailTagged: await port.tailTagged(t.hash as Hex), creditedBySdk: await port.credited(t.hash as Hex) });
// Q1: where does the suffix end up for a relayed call?
const relayed = txs.find((t) => t.via === "altana" && t.hash);
if (relayed?.hash) {
  const tx = await pub.getTransaction({ hash: relayed.hash as Hex });
  const inputHex = tx.input.toLowerCase();
  const suffix = toDataSuffix(TAG).slice(2).toLowerCase();
  report.findings.relayedTx = { hash: relayed.hash, from: tx.from, to: tx.to, inputBytes: (inputHex.length - 2) / 2,
    suffixAtTail: fromDataSuffix(tx.input)?.codes ?? null, suffixAnywhereInInput: inputHex.includes(suffix) };
}
report.findings.payrollState = finished.state;
report.findings.txs = measured;
report.findings.payees = finished.items.map((i) => ({ payee: i.payeeId, paid: i.paidLocal, tx: i.payoutTx }));
report.findings.deskLeftovers = await Promise.all([net.tokens.usdt, ...Object.values(net.tokens.local)].map(async (t) => ({ token: t, bal: String(await pub.readContract({ address: t as Address, abi: mockErc20, functionName: "balanceOf", args: [deskAcct.address] })) })));

// ---- 4. refusals: each MUST be refused, and by the layer named (Altana protocol or PayoutRouter); nothing here costs gas ----
const attacker = getAddress("0x000000000000000000000000000000000000dEaD");
const exec = (calls: { to: Address; data: Hex }[], s: Session = session) => owner.client.execute({ session: s, calls, chainId: net.chainId });
const ALTANA_REFUSED = /call_not_permitted|not allowed to make this call|Unauthorized|KeyDoesNotExist|key hash 0x[0-9a-f]+ is unknown|session_expired|KeyExpired/i;
const routerErr = (name: string) => new RegExp(`(^|\\s)${name}\\b`);
if (!RESUME) {
await step("session key tries router.setPayee(attacker) (config method, not in the allowlist)", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "setPayee", args: [attacker, true] }) }]), { refusal: { layer: "Altana protocol", match: ALTANA_REFUSED } });
await step("session key tries token.transfer(attacker) directly (not in this session's allowlist)", () => exec([{ to: net.tokens.usdt, data: encodeFunctionData({ abi: mockErc20, functionName: "transfer", args: [attacker, 1n] }) }]), { refusal: { layer: "Altana protocol", match: ALTANA_REFUSED } });
await step("session key tries router.pay to a payee that is NOT on the router allowlist", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "pay", args: [net.tokens.local.NGN!, attacker, 1n, keccak256(toHex(`neg-1-${NOW}`))] }) }]), { refusal: { layer: "PayoutRouter", match: routerErr("NotPayee") } });
await step("session key tries router.release above the router per-release cap", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 101_000_000n, keccak256(toHex(`neg-2-${NOW}`))] }) }]), { refusal: { layer: "PayoutRouter", match: routerErr("OverPerTxLimit") } });
const landedRef = finished.groups.find((g) => g.state !== "pending")?.releaseRef as Hex | undefined;
if (landedRef) await step("session key replays a release reference that already landed", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 1_000_000n, landedRef] }) }]), { refusal: { layer: "PayoutRouter", match: routerErr("RefAlreadyUsed") } });
else report.steps.push({ name: "replay of a landed release reference", ok: false, detail: "not run: no release landed in this run" });
const paidItem = finished.items.find((i) => i.status === "paid");
if (paidItem) await step("session key replays a payout reference that already landed (same payee, token, amount)", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "pay", args: [net.tokens.local[paidItem.currency as "NGN"]!, getAddress(paidItem.payeeAddress), BigInt(paidItem.paidLocal!), paidItem.ref as Hex] }) }]), { refusal: { layer: "PayoutRouter", match: routerErr("RefAlreadyUsed") } });
}

// ---- 5. revoke: the next call must be refused by Altana ----
const revoked = await step("owner revokes the agent session", async () => { const r = await revokeAgentSession(owner, session); mandate.status = "revoked"; mandate.revokeTx = r.transactionHash; saveNow(); return r; }, { soft: true });
if (revoked) await step("the revoked session tries an otherwise-allowed release", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 1_000_000n, keccak256(toHex(`after-revoke-${NOW}`))] }) }]), { refusal: { layer: "Altana protocol", match: ALTANA_REFUSED } });

// ---- 6. CONTROL: the "obvious" payroll agent (contract allowlist + spend cap, nothing else). A finding, not a pass/fail ----
// If this session can send the capped amount to ANY address, a cap and a contract allowlist alone are not enough for payroll:
// that is the gap PayoutRouter closes.
if (RUN_EXPERIMENTS) {
  const naiveKey = keccak256(toHex(`mandate-naive-control-${NOW}`));
  const naivePerms = { calls: [{ to: net.tokens.usdt, signature: "transfer(address,uint256)" }], spend: [{ limit: 20_000_000n, period: "day" as const, token: net.tokens.usdt }, { limit: FEE_NATIVE, period: "day" as const }] };
  const naive = await step("CONTROL: grant a naive payroll session (USDT.transfer allowlisted, $20/day cap, no router)", () => grantAgentSession(owner, { permissions: naivePerms, expiry: NOW + 3600, sessionSigner: signerFromPrivateKey(naiveKey) }).then((g) => ({ status: g.status, tx: g.transactionHash, session: g })), { soft: true });
  if (naive) {
    const hijack = await exec([{ to: net.tokens.usdt, data: encodeFunctionData({ abi: mockErc20, functionName: "transfer", args: [attacker, 5_000_000n] }) }], naive.session).then(
      (r) => ({ outcome: "EXECUTED", status: r.status, tx: r.transactionHash }), (e: Error) => ({ outcome: "REFUSED", why: explain(e) }));
    report.findings.naiveControl = { ...hijack, meaning: hijack.outcome === "EXECUTED" ? "A cap + contract allowlist did NOT stop a transfer to an arbitrary address (here: the burn address). Recipient control needs something else: PayoutRouter." : "The naive session was refused; re-read the result before claiming this gap" };
    console.log("CONTROL:", j(report.findings.naiveControl)); flush();
  }
}

// ---- 7. Q5: do Altana spend caps bind a token the ROUTER pulls? (second session with a tiny USDT cap; router cap is large) ----
if (RUN_EXPERIMENTS) {
await step("owner raises the ROUTER release cap to $1000 (admin) to isolate the Altana cap", async () => {
  const r = await adminExecute(owner, [{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "setReleaseLimit", args: [net.tokens.usdt, 1_000_000_000n, 1_000_000_000n] }) }]);
  return r.transactionHash;
}, { soft: true });
const key2 = keccak256(toHex(`mandate-session-2-${NOW}`));
const perm2 = sessionPermissions(net.router, { ...cfg, releaseLimit: { ...cfg.releaseLimit, perTxMax: 10_000_000n, dailyMax: 10_000_000n }, payLimits: [] }, AGENT_SIGNATURES, { limit: FEE_NATIVE });
const g2 = await step("grant session #2 with only a $10 per-day USDT spend cap", () => grantAgentSession(owner, { permissions: perm2, expiry: NOW + 3600, sessionSigner: signerFromPrivateKey(key2) }).then((g) => ({ status: g.status, tx: g.transactionHash, session: g })), { soft: true });
if (g2) {
  const pull = await exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 50_000_000n, keccak256(toHex(`pull-${NOW}`))] }) }], g2.session).then(
    (r) => ({ outcome: "EXECUTED", status: r.status, tx: r.transactionHash }), (e: Error) => ({ outcome: "REFUSED", why: explain(e), code: (e as { code?: string }).code }));
  const pullWhy = "why" in pull ? `${pull.why} ${pull.code ?? ""}` : "";
  report.findings.altanaSpendCapVersusRouterPull = { ...pull, meaning: pull.outcome === "REFUSED" ? (/spend_limit_exceeded|ExceededSpendLimit|spend limit/i.test(pullWhy) ? "Altana's spend cap DOES bind tokens a router pulls via transferFrom (defence in depth works)" : "refused, but not by a spend-limit error: inconclusive") : "Altana's spend cap does NOT see router transferFrom pulls: the router's own caps are the binding limit" };
  console.log("Q5:", j(report.findings.altanaSpendCapVersusRouterPull));
  await step("owner revokes session #2", () => revokeAgentSession(owner, g2.session), { soft: true });
}
}

// ---- 8. optional: expiry is enforced ----
if (RUN_EXPIRY_TEST) {
  const key3 = keccak256(toHex(`mandate-session-3-${NOW}`));
  const g3 = await step("grant session #3 expiring in 75 seconds", () => grantAgentSession(owner, { permissions, expiry: Math.floor(Date.now() / 1000) + 75, sessionSigner: signerFromPrivateKey(key3) }).then((g) => ({ session: g })), { soft: true });
  if (g3) {
    console.log("waiting 90s for expiry..."); await new Promise((r) => setTimeout(r, 90_000));
    await step("an EXPIRED session tries an allowed call", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 1_000_000n, keccak256(toHex(`after-expiry-${NOW}`))] }) }], g3.session), { refusal: { layer: "Altana protocol", match: ALTANA_REFUSED } });
  }
}

flush();
const bad = report.steps.filter((s) => !s.ok);
console.log(`\n${report.steps.length - bad.length}/${report.steps.length} steps behaved as expected. Evidence written to ${out}`);
console.log("Q1 relayed tx:", j(report.findings.relayedTx));
process.exit(bad.length ? 1 : 0);
void concat;
