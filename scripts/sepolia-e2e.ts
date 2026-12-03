// Celo Sepolia end-to-end: the real Altana relay + session key + the real PayoutRouter + the real engine, with mock tokens
// and a mock venue (Textile exists on mainnet only). Free test funds only. Answers the go/no-go questions with evidence:
//   Q1  does our ERC-8021 tag survive Altana's relay (is it at the tail of the top-level calldata)?        <- gate G0
//   Q2  does the owner's setup + a limited session grant work, and what does the relay charge?
//   Q3  does a full payroll run through session key + router + desk work?
//   Q4  are non-allowlisted calls, over-limit calls and config calls refused (by Altana / by the router)?
//   Q5  do Altana's own spend caps bind tokens a router PULLS (transferFrom) from the wallet, or only direct transfers?
//   Q6  does revoke stop the session immediately?
// Usage:  npm run sepolia:e2e [-- --expiry-test]      (needs TEST_OWNER_PRIVATE_KEY funded with Celo Sepolia CELO)
import "../src/kit/config.js";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createPublicClient, createWalletClient, encodeFunctionData, formatEther, getAddress, http, keccak256, parseAbi, parseEther, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";
import { toDataSuffix, fromDataSuffix } from "@celo/attribution-tags";
import { concat } from "viem";
import { CELO_SEPOLIA_FAUCET_URL } from "@altananetwork/sdk";
import { loadNetwork } from "../src/live/network.js";
import { deployArtifact } from "../src/live/deploy.js";
import { adminExecute, grantAgentSession, openOwner, persistSession, revokeAgentSession, signerFromPrivateKey } from "../src/live/altana.js";
import { LivePort, testnetDesk, TESTNET_RATES } from "../src/live/livePort.js";
import { routerAbi, AGENT_SIGNATURES } from "../src/core/routerAbi.js";
import { deriveConfig, sessionPermissions, setupCalls } from "../src/core/setup.js";
import { buildPlan, parsePayroll } from "../src/core/planner.js";
import { executePlan } from "../src/core/engine.js";
import { db, saveNow, type Mandate } from "../src/kit/store.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} missing in .env`); return (v.startsWith("0x") ? v : `0x${v}`) as Hex; };
const TAG = process.env.TEST_TAG ?? "celo_smoketest0001"; // any valid code: this tests suffix handling only (testnet is never counted)
const RUN_EXPIRY_TEST = process.argv.includes("--expiry-test");
const mockErc20 = parseAbi(["function mint(address,uint256)", "function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function transfer(address,uint256) returns (bool)"]);

const report: { startedAt: string; network: string; actors: Record<string, string>; steps: { name: string; ok: boolean; detail?: unknown }[]; findings: Record<string, unknown> } =
  { startedAt: new Date().toISOString(), network: "celo-sepolia", actors: {}, steps: [], findings: {} };
const j = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
async function step<T>(name: string, fn: () => Promise<T>, opts: { expectFailure?: boolean } = {}): Promise<T | undefined> {
  try { const r = await fn(); report.steps.push({ name, ok: !opts.expectFailure, detail: r }); console.log(`${opts.expectFailure ? "!! UNEXPECTED SUCCESS" : "ok"}  ${name}`); return r; }
  catch (e) { const m = (e as Error).message.split("\n")[0].slice(0, 300); report.steps.push({ name, ok: !!opts.expectFailure, detail: m }); console.log(`${opts.expectFailure ? "ok (refused as expected)" : "FAILED"}  ${name}: ${m}`); if (!opts.expectFailure) throw e; return undefined; }
}

// ---- keys and funding gate ----
if (!process.env.SESSION_PRIVATE_KEY) { console.log("generating SESSION key..."); spawnSync("node", ["scripts/gen-wallet.mjs", "--name", "SESSION"], { stdio: "inherit" }); const dotenv = await import("dotenv"); dotenv.config({ override: true }); }
const ownerKey = need("TEST_OWNER_PRIVATE_KEY"), deskKey = need("AGENT_PRIVATE_KEY"), sessionKey = need("SESSION_PRIVATE_KEY");
const ownerAcct = privateKeyToAccount(ownerKey), deskAcct = privateKeyToAccount(deskKey);
const rpc = process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org";
const pub = createPublicClient({ chain: celoSepolia, transport: http(rpc) });
const ownerWallet = createWalletClient({ account: ownerAcct, chain: celoSepolia, transport: http(rpc) });
const deskWallet = createWalletClient({ account: deskAcct, chain: celoSepolia, transport: http(rpc) });
report.actors = { owner: ownerAcct.address, desk: deskAcct.address, sessionKey: privateKeyToAccount(sessionKey).address };

const ownerBal = await pub.getBalance({ address: ownerAcct.address });
console.log(`owner ${ownerAcct.address}: ${formatEther(ownerBal)} CELO`);
// the real relay quoted about 0.39 test CELO for the Altana registration alone (npm run altana:quote -- --network celo-sepolia); the desk also needs 0.3 and gas
if (ownerBal < parseEther("1")) { console.log(`\nNOT FUNDED (need at least 1 test CELO). Claim Celo Sepolia CELO for ${ownerAcct.address} at ${CELO_SEPOLIA_FAUCET_URL} (paste the address; 1 CELO per request, or 3 with a GitHub sign-in) and re-run.`); process.exit(0); }

// ---- 1. deployments (once) ----
if (!existsSync("deployments/celo-sepolia.json")) {
  if ((await pub.getBalance({ address: deskAcct.address })) < parseEther("0.3")) {
    await step("fund desk with 0.3 CELO (owner is still a plain EOA here)", async () => { const h = await ownerWallet.sendTransaction({ to: deskAcct.address, value: parseEther("0.3") }); await pub.waitForTransactionReceipt({ hash: h }); return h; });
  }
  const dep = { router: "" as Address, usdt: "" as Address, local: {} as Record<string, Address>, venue: "" as Address };
  await step("deploy PayoutRouter", async () => { const r = await deployArtifact(pub, deskWallet, "PayoutRouter.sol", "PayoutRouter"); dep.router = r.address; return r; });
  const toks: [string, string, number][] = [["USDT", "USDT", 6], ["NGN", "cNGN", 6], ["IDR", "IDRX", 2], ["BRL", "wBRL", 18]];
  for (const [code, sym, dec] of toks) await step(`deploy mock ${sym}`, async () => { const r = await deployArtifact(pub, deskWallet, "mocks/MockTokens.sol", "MockERC20", [sym, dec]); if (code === "USDT") dep.usdt = r.address; else dep.local[code] = r.address; return r; });
  await step("deploy mock venue", async () => { const r = await deployArtifact(pub, deskWallet, "mocks/MockTextile.sol", "MockTextile"); dep.venue = r.address; return r; });
  for (const a of Object.values(dep.local)) await step(`stock venue with ${a}`, async () => { const h = await deskWallet.writeContract({ address: a, abi: mockErc20, functionName: "mint", args: [dep.venue, 10n ** 30n] }); await pub.waitForTransactionReceipt({ hash: h }); return h; });
  mkdirSync("deployments", { recursive: true });
  writeFileSync("deployments/celo-sepolia.json", j(dep));
}
const net = loadNetwork("celo-sepolia");
report.actors.router = net.router;
if ((await pub.readContract({ address: net.tokens.usdt, abi: mockErc20, functionName: "balanceOf", args: [ownerAcct.address] })) < 500_000_000n) {
  await step("mint $1000 mock USDT to the owner", async () => { const h = await deskWallet.writeContract({ address: net.tokens.usdt, abi: mockErc20, functionName: "mint", args: [ownerAcct.address, 1_000_000_000n] }); await pub.waitForTransactionReceipt({ hash: h }); return h; });
}
if ((await pub.getBalance({ address: deskAcct.address })) < parseEther("0.1")) {
  await step("top up desk gas", async () => { const h = await ownerWallet.sendTransaction({ to: deskAcct.address, value: parseEther("0.2") }); await pub.waitForTransactionReceipt({ hash: h }); return h; });
}

// ---- 2. owner opens the wallet, runs the one-time setup, grants a LIMITED session ----
const owner = await openOwner(net, ownerKey);
const NOW = Math.floor(Date.now() / 1000);
const payees = ["amina", "budi", "carla"].map((n, i) => ({ id: n, label: n[0].toUpperCase() + n.slice(1), address: getAddress(`0x${keccak256(toHex(`mandate-sepolia-payee-${n}`)).slice(26)}`), currency: (["NGN", "IDR", "BRL"] as const)[i], maxPerPayoutUsd: 100 }));
const mandate: Mandate = { id: `sepolia_${NOW}`, createdAt: Date.now(), ownerWallet: owner.wallet.address, label: "Sepolia test guild", status: "active", payees, dailyCapUsd: 200, perReleaseMaxUsd: 100, expiresAt: NOW + 2 * 3600 };
db.mandates[mandate.id] = mandate;
const cfg = deriveConfig(mandate, deskAcct.address, net.tokens, TESTNET_RATES);
const FEE_NATIVE = parseEther("0.3");

await step("owner setup (admin-signed): configure, payees, limits, approvals", async () => {
  const calls = setupCalls(net.router, cfg);
  const r = await adminExecute(owner, calls, undefined);
  report.findings.setupFeeToken = r.feeToken;
  return { status: r.status, tx: r.transactionHash, calls: calls.length, feeToken: r.feeToken };
});

const permissions = sessionPermissions(net.router, cfg, AGENT_SIGNATURES, { limit: FEE_NATIVE });
const granted = await step("grant the agent session (allowlist: release/pay/payBatch only; spend caps; 2h expiry)", async () => {
  const g = await grantAgentSession(owner, { permissions, expiry: mandate.expiresAt, sessionSigner: signerFromPrivateKey(sessionKey) });
  mandate.sessionSerialized = persistSession(g); mandate.grantTx = g.transactionHash; saveNow();
  return { status: g.status, tx: g.transactionHash, legs: g.legs.map((l) => ({ kind: l.kind, status: l.status, tx: l.transactionHash })) };
});
const session = (await import("../src/live/altana.js")).restoreSession(mandate.sessionSerialized!, sessionKey);

// ---- 3. a full payroll through session key + router + desk ----
const port = new LivePort({ net, client: owner.client, session, ownerWallet: owner.wallet.address, desk: testnetDesk(net, deskKey, net.tokens), tag: TAG });
const plan = await step("build + approve a payroll plan", async () => {
  const parsed = parsePayroll("Amina,30\nBudi,25\nCarla,20"); if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const res = await buildPlan(port, mandate, parsed.lines, "text"); if (!res.ok) throw new Error(j(res.errors));
  db.plans[res.plan.id] = res.plan; res.plan.state = "approved"; return res.plan;
});
const finished = await step("execute the payroll (3 currencies; release, swap, return, pay)", async () => executePlan(port, mandate, plan!.id));
const txs: { what: string; hash?: string; via?: string }[] = [];
for (const g of finished!.groups) { txs.push({ what: `release ${g.currency}`, hash: g.releaseTx, via: "altana" }, { what: `swap ${g.currency}`, hash: g.swapTx, via: "direct" }, { what: `return ${g.currency}`, hash: g.returnTx, via: "direct" }, { what: `pay ${g.currency}`, hash: g.payTx, via: "altana" }); }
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
report.findings.payrollState = finished!.state;
report.findings.txs = measured;
report.findings.payees = finished!.items.map((i) => ({ payee: i.payeeId, paid: i.paidLocal, tx: i.payoutTx }));
report.findings.deskLeftovers = await Promise.all([net.tokens.usdt, ...Object.values(net.tokens.local)].map(async (t) => ({ token: t, bal: String(await pub.readContract({ address: t as Address, abi: mockErc20, functionName: "balanceOf", args: [deskAcct.address] })) })));

// ---- 3b. CONTROL: the "obvious" payroll agent (the sponsor's idea list: contract allowlist + spend cap, nothing else) ----
// If this session can send the capped amount to ANY address, a cap and a contract allowlist alone are not enough for payroll:
// that is the gap PayoutRouter closes. Recorded as a finding, not a pass/fail.
const attacker = getAddress("0x000000000000000000000000000000000000dEaD");
{
  const naiveKey = keccak256(toHex(`mandate-naive-control-${NOW}`));
  const naivePerms = { calls: [{ to: net.tokens.usdt, signature: "transfer(address,uint256)" }], spend: [{ limit: 20_000_000n, period: "day" as const, token: net.tokens.usdt }, { limit: FEE_NATIVE, period: "day" as const }] };
  const naive = await step("CONTROL: grant a naive payroll session (USDT.transfer allowlisted, $20/day cap, no router)", () => grantAgentSession(owner, { permissions: naivePerms, expiry: NOW + 3600, sessionSigner: signerFromPrivateKey(naiveKey) }).then((g) => ({ status: g.status, tx: g.transactionHash, session: g })));
  const hijack = await owner.client.execute({ session: naive!.session, calls: [{ to: net.tokens.usdt, data: encodeFunctionData({ abi: mockErc20, functionName: "transfer", args: [attacker, 5_000_000n] }) }], chainId: net.chainId }).then(
    (r) => ({ outcome: "EXECUTED", status: r.status, tx: r.transactionHash }), (e: Error) => ({ outcome: "REFUSED", why: e.message.split("\n")[0].slice(0, 300) }));
  report.findings.naiveControl = { ...hijack, meaning: hijack.outcome === "EXECUTED" ? "A cap + contract allowlist did NOT stop a transfer to an arbitrary address (here: the burn address). Recipient control needs something else: PayoutRouter." : "The naive session was refused; re-read the result before claiming this gap" };
  console.log("CONTROL:", j(report.findings.naiveControl));
}

// ---- 4. negative tests: all of these MUST be refused ----
const exec = (calls: { to: Address; data: Hex }[]) => owner.client.execute({ session, calls, chainId: net.chainId });
await step("session key tries router.setPayee(attacker) (config method, not in the allowlist)", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "setPayee", args: [attacker, true] }) }]), { expectFailure: true });
await step("session key tries token.transfer(attacker) directly (not in THIS session's allowlist)", () => exec([{ to: net.tokens.usdt, data: encodeFunctionData({ abi: mockErc20, functionName: "transfer", args: [attacker, 1n] }) }]), { expectFailure: true });
await step("session key tries router.pay to a payee that is NOT on the router allowlist", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "pay", args: [net.tokens.local.NGN!, attacker, 1n, keccak256(toHex("neg-1"))] }) }]), { expectFailure: true });
await step("session key tries router.release above the router per-release cap", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 101_000_000n, keccak256(toHex("neg-2"))] }) }]), { expectFailure: true });
const replayRef = finished!.groups[0].releaseRef as Hex;
await step("session key replays an already-used release reference", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 1_000_000n, replayRef] }) }]), { expectFailure: true });

// ---- 5. Q5: do Altana spend caps bind a token the ROUTER pulls? (second session with a tiny USDT cap; router cap is large) ----
await step("owner raises the ROUTER release cap to $1000 (admin) to isolate the Altana cap", async () => {
  const r = await adminExecute(owner, [{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "setReleaseLimit", args: [net.tokens.usdt, 1_000_000_000n, 1_000_000_000n] }) }]);
  return r.transactionHash;
});
const key2 = keccak256(toHex(`mandate-session-2-${NOW}`));
const perm2 = sessionPermissions(net.router, { ...cfg, releaseLimit: { ...cfg.releaseLimit, perTxMax: 10_000_000n, dailyMax: 10_000_000n }, payLimits: [] }, AGENT_SIGNATURES, { limit: FEE_NATIVE });
const g2 = await step("grant session #2 with only a $10 per-day USDT spend cap", () => grantAgentSession(owner, { permissions: perm2, expiry: NOW + 3600, sessionSigner: signerFromPrivateKey(key2) }).then((g) => ({ status: g.status, tx: g.transactionHash, session: g })));
const session2 = g2!.session;
const pull = await owner.client.execute({ session: session2, calls: [{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 50_000_000n, keccak256(toHex(`pull-${NOW}`))] }) }], chainId: net.chainId }).then(
  (r) => ({ outcome: "EXECUTED", status: r.status, tx: r.transactionHash }), (e: Error) => ({ outcome: "REFUSED", why: e.message.split("\n")[0].slice(0, 300) }));
report.findings.altanaSpendCapVersusRouterPull = { ...pull, meaning: pull.outcome === "REFUSED" ? "Altana's spend cap DOES bind tokens a router pulls via transferFrom (defence in depth works)" : "Altana's spend cap does NOT see router transferFrom pulls: the router's own caps are the binding limit" };
console.log("Q5:", j(report.findings.altanaSpendCapVersusRouterPull));

// ---- 6. revoke: the next call must fail ----
await step("owner revokes session #1", async () => { const r = await revokeAgentSession(owner, session); mandate.status = "revoked"; mandate.revokeTx = r.transactionHash; return r; });
await step("the revoked session tries a harmless allowed call", () => exec([{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 1_000_000n, keccak256(toHex("after-revoke"))] }) }]), { expectFailure: true });

// ---- 7. optional: expiry is enforced ----
if (RUN_EXPIRY_TEST) {
  const key3 = keccak256(toHex(`mandate-session-3-${NOW}`));
  const g3 = await step("grant session #3 expiring in 75 seconds", () => grantAgentSession(owner, { permissions, expiry: Math.floor(Date.now() / 1000) + 75, sessionSigner: signerFromPrivateKey(key3) }).then((g) => ({ session: g })));
  console.log("waiting 90s for expiry..."); await new Promise((r) => setTimeout(r, 90_000));
  await step("an EXPIRED session tries an allowed call", () => owner.client.execute({ session: g3!.session, calls: [{ to: net.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [net.tokens.usdt, 1_000_000n, keccak256(toHex("after-expiry"))] }) }], chainId: net.chainId }), { expectFailure: true });
}

mkdirSync("evidence", { recursive: true });
const out = `evidence/sepolia-e2e-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(out, j(report));
const bad = report.steps.filter((s) => !s.ok);
console.log(`\n${report.steps.length - bad.length}/${report.steps.length} steps behaved as expected. Evidence written to ${out}`);
console.log("Q1 relayed tx:", j(report.findings.relayedTx));
process.exit(bad.length ? 1 : 0);
void concat;
