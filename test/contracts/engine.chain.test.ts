// The payout engine against the REAL PayoutRouter bytecode on Hardhat's EVM (not the TypeScript model):
// proves the engine's calldata, the on-chain refusals and the policy snapshot reader agree with the contract.
// Mock ERC-20s are placed at the real Celo token addresses; a mock venue stands in for Textile.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { network } from "hardhat";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-chain-"));
process.env.RETRY_BASE_MS = "1";

const cfg = await import("../../src/kit/config.js");
const { db } = await import("../../src/kit/store.js");
const { executePlan } = await import("../../src/core/engine.js");
const { buildPlan, parsePayroll } = await import("../../src/core/planner.js");
const { deriveConfig, setupCalls } = await import("../../src/core/setup.js");
const { readPolicySnapshot } = await import("../../src/core/chainPolicy.js");
const { routerAbi, AGENT_SIGNATURES } = await import("../../src/core/routerAbi.js");
const { SimPort } = await import("../../src/core/simPort.js");
const { PortError } = await import("../../src/core/ports.js");
type Mandate = import("../../src/kit/store.js").Mandate;
type Port = import("../../src/core/ports.js").Port;

const { viem, networkHelpers } = await network.create();
const pub = await viem.getPublicClient();
const [ownerW, deskW] = await viem.getWalletClients();
const OWNER = getAddress(ownerW.account.address), DESK = getAddress(deskW.account.address);
const USDT = cfg.STABLES.USDT.address;
const NGN = cfg.LOCALS.NGN.address, IDR = cfg.LOCALS.IDR.address, BRL = cfg.LOCALS.BRL.address;
const P = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const RATES: Record<string, number> = { NGN: 1500, IDR: 16000, BRL: 5.6, ARS: 1650, COP: 3230 };
const FEE = 0.0007;

async function expectRevertText(p: Promise<unknown>, re: RegExp) { await assert.rejects(p, (e: Error) => { assert.match(e.message, re); return true; }); }

// tokens live at FIXED addresses, so storage would leak between scenarios: every world starts from the pristine chain
const pristine = await networkHelpers.takeSnapshot();

/** A fresh world: router, tokens at the real addresses, venue with inventory, owner setup executed on chain. */
async function world(over: Partial<Mandate> = {}) {
  await pristine.restore();
  const router = await viem.deployContract("PayoutRouter");
  const template = await viem.deployContract("MockERC20", ["T", 6]);
  const code = (await pub.getCode({ address: template.address }))!;
  const tokens: Record<string, Awaited<ReturnType<typeof viem.getContractAt<"MockERC20">>>> = {};
  for (const [sym, addr] of [["USDT", USDT], ["NGN", NGN], ["IDR", IDR], ["BRL", BRL]] as const) {
    await networkHelpers.setCode(addr, code as Hex);
    tokens[sym] = await viem.getContractAt("MockERC20", addr);
  }
  const textile = await viem.deployContract("MockTextile");
  for (const sym of ["NGN", "IDR", "BRL"]) await tokens[sym].write.mint([textile.address, 10n ** 30n]);
  await tokens.USDT.write.mint([OWNER, 10_000_000_000n]); // $10,000

  const now = await networkHelpers.time.latest();
  const mandate: Mandate = {
    id: `chain_${Math.random().toString(36).slice(2, 8)}`, createdAt: 0, ownerWallet: OWNER, label: "Acme Guild", status: "active",
    payees: [
      { id: "ada", label: "Ada", address: P(10), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "chidi", label: "Chidi", address: P(11), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "budi", label: "Budi", address: P(12), currency: "IDR", maxPerPayoutUsd: 300 },
      { id: "rina", label: "Rina", address: P(13), currency: "BRL", maxPerPayoutUsd: 300 },
    ],
    dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: now + 30 * 86_400, ...over,
  };
  db.mandates[mandate.id] = mandate;

  // the owner's one-time setup, signed by the OWNER key: exactly the calls the product produces
  const tokenMap = { usdt: USDT, local: { NGN, IDR, BRL } };
  const config = deriveConfig(mandate, DESK, tokenMap, RATES);
  for (const c of setupCalls(router.address, config)) {
    const hash = await ownerW.sendTransaction({ to: c.to, data: c.data });
    assert.equal((await pub.waitForTransactionReceipt({ hash })).status, "success");
  }

  const sellApproved = new Set<string>();
  const port: Port & { textile: typeof textile; tokenContracts: typeof tokens } = {
    owner: OWNER, desk: DESK, router: router.address, usdt: USDT, tokens: tokenMap, textile, tokenContracts: tokens,
    nowSec: async () => Number((await pub.getBlock()).timestamp),
    balanceOf: async (t, w) => pub.readContract({ address: t, abi: template.abi, functionName: "balanceOf", args: [w] }) as Promise<bigint>,
    readPolicy: async (q) => readPolicySnapshot(pub, router.address, OWNER, q, Number((await pub.getBlock()).timestamp)),
    async ownerExec(calls, label) {
      // behave like the Altana session key: only router.release / pay / payBatch are allowed
      for (const c of calls) {
        const name = c.to === router.address ? (decodeFunctionData({ abi: routerAbi, data: c.data }).functionName as string) : "other";
        if (!AGENT_SIGNATURES.some((s) => s.startsWith(`${name}(`))) throw new PortError(`session key may not call ${name}`, "not_allowlisted");
      }
      let hash: Hex = "0x";
      for (const c of calls) {
        try { hash = await ownerW.sendTransaction({ to: c.to, data: c.data }); }
        catch (e) { throw new PortError(`${(e as Error).message}`, "revert"); }
        if ((await pub.waitForTransactionReceipt({ hash })).status !== "success") throw new PortError("reverted", "revert");
      }
      void label;
      return { hash, via: "altana", tagged: false };
    },
    async deskTransfer(token, to, amount) {
      const hash = await deskW.writeContract({ address: token, abi: template.abi, functionName: "transfer", args: [to, amount] });
      await pub.waitForTransactionReceipt({ hash });
      return { hash, via: "direct", tagged: true };
    },
    async deskSwap(sell, buy, amount, { minBuy }) {
      const local = Object.values(cfg.LOCALS).find((l) => l.address === getAddress(buy))!;
      const bought = BigInt(Math.floor((Number(amount) / 1e6) * RATES[local.code] * (1 - FEE) * 10 ** local.decimals));
      if (bought < minBuy) throw new PortError(`quote below limit: ${bought} < ${minBuy}`, "below_limit");
      if (!sellApproved.has(sell)) { await pub.waitForTransactionReceipt({ hash: await deskW.writeContract({ address: sell, abi: template.abi, functionName: "approve", args: [textile.address, 2n ** 255n] }) }); sellApproved.add(sell); }
      let hash: Hex;
      try { hash = await textile.write.swap([sell, buy, amount, bought], { account: deskW.account }); }
      catch (e) { throw new PortError((e as Error).message.split("\n")[0], "venue", true); }
      await pub.waitForTransactionReceipt({ hash });
      return { hash, via: "direct", tagged: true, rfqId: "mock", sold: amount, bought, fee: 0n };
    },
    localPerUsd: async (code) => ({ ok: true, rate: RATES[code] * (1 - FEE) }),
  };
  return { router, port, mandate, config, tokens, textile };
}

async function approved(port: Port, mandate: Mandate, text: string) {
  const parsed = parsePayroll(text); assert.ok(parsed.ok);
  const res = await buildPlan(port, mandate, parsed.lines, "text");
  assert.ok(res.ok, JSON.stringify(res, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  db.plans[res.plan.id] = res.plan; res.plan.state = "approved";
  return res.plan;
}
const bal = async (w: Awaited<ReturnType<typeof world>>, sym: string, who: Address) => (await w.tokens[sym].read.balanceOf([who])) as bigint;

describe("engine on the real PayoutRouter", () => {
  it("owner setup: the policy read back from the chain equals the policy the product derived", async () => {
    const w = await world();
    const onchain = await w.port.readPolicy({ payees: w.mandate.payees.map((p) => getAddress(p.address)), tokens: [USDT, NGN, IDR, BRL], refs: [] });
    const expected = new SimPort({ owner: OWNER, desk: DESK, router: w.router.address });
    expected.applyConfig(w.config);
    assert.equal(onchain.desk, DESK);
    assert.equal(onchain.expiresAt, w.config.expiresAt);
    assert.deepEqual([...onchain.payees].sort(), [...expected.policy.payees].sort());
    assert.deepEqual([...onchain.payLimit.entries()].sort(), [...expected.policy.payLimit.entries()].sort());
    assert.deepEqual([...onchain.releaseLimit.entries()], [...expected.policy.releaseLimit.entries()]);
    assert.equal(await w.tokens.USDT.read.allowance([OWNER, w.router.address]), 600_000_000n * 31n);
  });

  it("payroll across three currencies: exact on-chain balances, desk ends empty, router events match", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,100\nChidi,50\nBudi,80\nRina,40");
    const done = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(done.state, "done");
    assert.equal(await bal(w, "USDT", OWNER), 10_000_000_000n - 270_000_000n);
    for (const sym of ["USDT", "NGN", "IDR", "BRL"]) assert.equal(await bal(w, sym, DESK), 0n, `desk holds no ${sym}`);
    for (const it of done.items) {
      const sym = it.currency;
      assert.equal(await bal(w, sym, getAddress(it.payeeAddress)), BigInt(it.paidLocal!), `${it.payeeId} received exactly the planned amount on chain`);
    }
    const paid = await w.router.getEvents.Paid({ owner: OWNER }, { fromBlock: 0n });
    assert.equal(paid.length, 4);
    const released = await w.router.getEvents.Released({ owner: OWNER }, { fromBlock: 0n });
    assert.equal(released.length, 3);
    assert.ok(released.every((e) => getAddress(e.args.desk!) === DESK), "every release went to the desk and nowhere else");
    // spent counters on chain equal what was released
    const day = BigInt(Math.floor(Number((await pub.getBlock()).timestamp) / 86_400));
    assert.equal(await w.router.read.releaseSpent([OWNER, USDT, day]), 270_000_000n);
  });

  it("the chain refuses a release above the owner's cap even if the app is wrong (tightened after planning)", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,300");
    await w.router.write.setReleaseLimit([USDT, 100_000_000n, 100_000_000n], { account: OWNER });
    const done = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(done.groups[0].state, "failed");
    assert.match(done.groups[0].error!, /OverPerTxLimit/);
    assert.equal(await bal(w, "USDT", OWNER), 10_000_000_000n, "nothing moved");
  });

  it("owner pauses the mandate mid-flight: refused at the next step, converted funds stay safe with the owner", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,100");
    const orig = w.port.deskTransfer.bind(w.port);
    w.port.deskTransfer = async (...a) => { const r = await orig(...a); await w.router.write.setPaused([true], { account: OWNER }); return r; }; // pause right after the return
    const r1 = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(r1.state, "attention");
    assert.match(r1.groups[0].attention!, /PausedByOwner/);
    assert.ok((await bal(w, "NGN", OWNER)) > 0n, "converted funds are in the owner's wallet");
    assert.equal(await bal(w, "NGN", P(10)), 0n, "nobody was paid while paused");
    w.port.deskTransfer = orig;
    await w.router.write.setPaused([false], { account: OWNER });
    const r2 = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(r2.state, "done");
    assert.equal(await bal(w, "NGN", P(10)), BigInt(r2.items[0].paidLocal!));
  });

  it("the venue is down after the release: the USDT is returned on chain", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,100");
    await w.textile.write.setBroken([true]);
    const done = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(done.groups[0].state, "refunded");
    assert.equal(await bal(w, "USDT", OWNER), 10_000_000_000n);
    assert.equal(await bal(w, "USDT", DESK), 0n);
  });

  it("replaying a plan's references straight at the contract is refused; so is anything outside the allowlist", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,100");
    await executePlan(w.port, w.mandate, plan.id);
    const replay = encodeFunctionData({ abi: routerAbi, functionName: "payBatch", args: [NGN, [P(10)], [1n], [plan.items[0].ref as Hex]] });
    await expectRevertText(w.port.ownerExec([{ to: w.router.address, data: replay }], "replay"), /RefAlreadyUsed/);
    const evil = encodeFunctionData({ abi: routerAbi, functionName: "setPayee", args: [P(999), true] });
    await expectRevertText(w.port.ownerExec([{ to: w.router.address, data: evil }], "evil"), /may not call setPayee/);
  });

  it("pre-check reads the live chain: paused, removed payee, exhausted daily cap are all explained before any money moves", async () => {
    const w = await world();
    const errs = async (text: string) => { const p = parsePayroll(text); assert.ok(p.ok); const r = await buildPlan(w.port, w.mandate, p.lines, "text"); return r.ok ? [] : r.errors.map((e) => e.reason); };
    assert.deepEqual(await errs("Ada,100"), []);
    await w.router.write.setPayee([P(10), false], { account: OWNER });
    assert.match((await errs("Ada,100"))[0], /NotPayee/);
    await w.router.write.setPayee([P(10), true], { account: OWNER });
    await w.router.write.setPaused([true], { account: OWNER });
    assert.match((await errs("Ada,100"))[0], /PausedByOwner/);
    await w.router.write.setPaused([false], { account: OWNER });
    for (const t of ["Ada,300", "Budi,250"]) { const plan = await approved(w.port, w.mandate, t); await executePlan(w.port, w.mandate, plan.id); }
    assert.match((await errs("Rina,100"))[0], /OverDailyLimit/);
  });
});

// ---- the verifier recomputes from the chain, and it can FAIL ----
const { verifyRun, summarizeRouter } = await import("../../src/core/chainProof.js");
const { buildRunEvidence } = await import("../../src/core/evidence.js");
type RunEvidence = import("../../src/core/chainProof.js").RunEvidence;
const proofClient = pub as unknown as import("../../src/core/chainProof.js").ProofClient;

async function finishedRun(w: Awaited<ReturnType<typeof world>>, text = "Ada,100\nChidi,50\nBudi,80") {
  const plan = await approved(w.port, w.mandate, text);
  const done = await executePlan(w.port, w.mandate, plan.id);
  assert.equal(done.state, "done");
  const ev = buildRunEvidence({ plan: done, mandate: w.mandate, network: "celo-sepolia", chainId: 31337, router: w.router.address, desk: DESK, tokens: w.port.tokens, tag: "celo_testtag0001", fromBlock: 0 });
  return JSON.parse(JSON.stringify(ev)) as RunEvidence; // exactly what would be written to evidence/*.json
}
const failing = (v: { checks: { ok: boolean; name: string; severity: string }[] }) => v.checks.filter((c) => !c.ok && c.severity === "fail").map((c) => c.name);
const allTagged = async () => ["celo_testtag0001"];

describe("chain proof: recompute from events, and fail on tampering", () => {
  it("an honest run verifies: receipts, Released to the desk, every Paid event, allowlist history, sums, tag", async () => {
    const w = await world();
    const ev = await finishedRun(w);
    assert.equal(ev.txs.filter((t) => t.step === "release").length, 2);
    assert.equal(ev.payouts.length, 3);
    const v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.deepEqual(failing(v), []);
    assert.equal(v.ok, true);
  });

  it("a payout amount changed by one unit is caught", async () => {
    const w = await world(); const ev = await finishedRun(w);
    ev.payouts[0].amount = (BigInt(ev.payouts[0].amount) + 1n).toString();
    const v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.equal(v.ok, false);
    assert.ok(failing(v).some((n) => n.startsWith("payout ")), failing(v).join("; "));
    assert.ok(failing(v).includes("sum of Paid events equals the declared sum"));
  });

  it("a payout claimed for a different payee is caught", async () => {
    const w = await world(); const ev = await finishedRun(w);
    ev.payouts[0].payee = P(99);
    const v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.equal(v.ok, false);
    assert.ok(failing(v).some((n) => n.includes(P(99))));
  });

  it("a payment on chain that the evidence does not declare is caught", async () => {
    const w = await world(); const ev = await finishedRun(w);
    ev.payouts.pop();
    const v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.equal(v.ok, false);
    assert.ok(failing(v).some((n) => n.endsWith("Paid events equal the declared payouts")));
  });

  it("a payout that is not in any pay transaction is caught", async () => {
    const w = await world(); const ev = await finishedRun(w);
    ev.payouts.push({ ...ev.payouts[0], ref: "0x" + "ab".repeat(32) as Hex, tx: "0x" + "cd".repeat(32) as Hex });
    const v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.equal(v.ok, false);
    assert.ok(failing(v).includes("every payout belongs to a recorded pay transaction"));
  });

  it("a release hash swapped for another transaction, or an unknown hash, is caught", async () => {
    const w = await world(); const ev = await finishedRun(w);
    const swap = ev.txs.find((t) => t.step === "swap")!;
    const rel = ev.txs.find((t) => t.step === "release")!;
    rel.hash = swap.hash;
    let v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.ok(failing(v).some((n) => n.endsWith("Released event to the desk")));
    const ev2 = await finishedRun(await world());
    ev2.txs[0].hash = ("0x" + "11".repeat(32)) as Hex;
    v = await verifyRun(proofClient, ev2, { tagOf: allTagged });
    assert.ok(failing(v).some((n) => n.endsWith("receipt")));
  });

  it("a release amount that differs from the chain is caught", async () => {
    const w = await world(); const ev = await finishedRun(w);
    const rel = ev.txs.find((t) => t.step === "release")!;
    rel.amount = (BigInt(rel.amount!) + 1n).toString();
    const v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.ok(failing(v).some((n) => n.endsWith("Released event to the desk")));
  });

  it("allowlist history: no PayeeSet event in the scanned range means the payee cannot be shown to have been allowed", async () => {
    const w = await world(); const ev = await finishedRun(w);
    ev.fromBlock = Number((await pub.getBlock()).number); // after the owner's setup
    const v = await verifyRun(proofClient, ev, { tagOf: allTagged });
    assert.equal(v.ok, false);
    assert.ok(failing(v).some((n) => n.includes("was on the owner's allowlist when paid")));
  });

  it("tag: a direct desk transaction without the tag fails; a relayed one is reported, not enforced", async () => {
    const w = await world(); const ev = await finishedRun(w);
    const directHash = ev.txs.find((t) => t.via === "direct")!.hash.toLowerCase();
    const tagOf = async (h: Hex) => (h.toLowerCase() === directHash ? [] : ["celo_testtag0001"]);
    const v = await verifyRun(proofClient, ev, { tagOf });
    assert.equal(v.ok, false);
    assert.ok(failing(v).some((n) => n.includes("tag celo_testtag0001 credited")));
    const none = await verifyRun(proofClient, ev, { tagOf: async (h) => (ev.txs.find((t) => t.hash === h)?.via === "direct" ? ["celo_testtag0001"] : []) });
    assert.equal(none.ok, true, "relayed calls without a found tag are informational only");
    assert.ok(none.checks.some((c) => c.severity === "info" && !c.detail.includes("tag found")));
  });

  it("router totals rebuilt from events equal the plan, with no database involved", async () => {
    const w = await world(); const ev = await finishedRun(w, "Ada,100\nChidi,50\nBudi,80\nRina,40");
    const s = await summarizeRouter(proofClient, w.router.address, 0);
    assert.equal(s.payouts, 4); assert.equal(s.releases, 3); assert.equal(s.distinctPayees, 4);
    const expected: Record<string, bigint> = {};
    for (const p of ev.payouts) expected[getAddress(p.token)] = (expected[getAddress(p.token)] ?? 0n) + BigInt(p.amount);
    assert.deepEqual(s.volumeByToken, Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.toString()])));
    const chunked = await summarizeRouter(proofClient, w.router.address, 0, 3n, (await pub.getBlock()).number);
    assert.deepEqual(chunked, s, "chunked scanning gives the same answer");
  });
});
