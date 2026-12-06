// End-to-end tests of the payout pipeline on the in-memory port (router rules = the model proven equal to the contract).
// Covers: parsing, plan validation, pre-checks, the happy path with exact accounting, every failure branch (money is never
// lost or left on the desk), crash/resume at each step, idempotency, and the session-key allowlist.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { encodeFunctionData, getAddress, type Address } from "viem";
import { tempDataDir } from "./tempDir.js";

process.env.SIM = "1";
process.env.RETRY_BASE_MS = "1";
process.env.DATA_DIR = tempDataDir("mandate-engine-");

const cfg = await import("../src/kit/config.js");
const { db } = await import("../src/kit/store.js");
const { SimPort } = await import("../src/core/simPort.js");
const { parsePayroll, buildPlan, parseUsd } = await import("../src/core/planner.js");
const { executePlan, sweepDesk, splitLocal } = await import("../src/core/engine.js");
const { deriveConfig, setupCalls } = await import("../src/core/setup.js");
const { routerAbi } = await import("../src/core/routerAbi.js");
const { PortError } = await import("../src/core/ports.js");
type Mandate = import("../src/kit/store.js").Mandate;
type Plan = import("../src/kit/store.js").Plan;

const USDT = cfg.STABLES.USDT.address;
const NGN = cfg.LOCALS.NGN.address, IDR = cfg.LOCALS.IDR.address, BRL = cfg.LOCALS.BRL.address;
const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const OWNER = A(0xa001), DESK = A(0xde5c), ROUTER = A(0x7007);
let counter = 0;

function fixture(over: Partial<Mandate> = {}) {
  const id = `m_${++counter}`;
  const port = new SimPort({ owner: OWNER, desk: DESK, router: ROUTER });
  const mandate: Mandate = {
    id, createdAt: 0, ownerWallet: OWNER, label: "Acme Guild", status: "active",
    payees: [
      { id: "ada", label: "Ada", address: A(10), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "chidi", label: "Chidi", address: A(11), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "budi", label: "Budi", address: A(12), currency: "IDR", maxPerPayoutUsd: 300 },
      { id: "rina", label: "Rina", address: A(13), currency: "BRL", maxPerPayoutUsd: 300 },
    ],
    dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: port.clock + 30 * 86_400, ...over,
  };
  db.mandates[id] = mandate;
  const rates = { NGN: 1500, IDR: 16000, BRL: 5.6, ARS: 1650, COP: 3230 };
  port.applyConfig(deriveConfig(mandate, DESK, port.tokens, rates));
  port.credit(USDT, OWNER, 10_000_000_000n); // $10,000 in the owner's wallet
  return { port, mandate };
}

const J = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? v.toString() : v)); // assertion messages are evaluated eagerly
async function propose(port: InstanceType<typeof SimPort>, mandate: Mandate, text: string): Promise<Plan> {
  const parsed = parsePayroll(text);
  assert.ok(parsed.ok, J(parsed));
  const res = await buildPlan(port, mandate, parsed.lines, "text");
  assert.ok(res.ok, J(res));
  db.plans[res.plan.id] = res.plan;
  res.plan.state = "approved";
  return res.plan;
}
const planErrors = async (port: InstanceType<typeof SimPort>, mandate: Mandate, text: string) => {
  const parsed = parsePayroll(text);
  if (!parsed.ok) return parsed.errors.map((e) => e.reason);
  const res = await buildPlan(port, mandate, parsed.lines, "text");
  return res.ok ? [] : res.errors.map((e) => e.reason);
};
const usd = (v: bigint) => Number(v) / 1e6;
const sum = (xs: bigint[]) => xs.reduce((s, v) => s + v, 0n);
const kinds = (p: InstanceType<typeof SimPort>) => p.log.map((l) => l.kind);

describe("parsing payroll input", () => {
  test("exact decimal parsing", () => {
    assert.equal(parseUsd("120"), 120_000_000n);
    assert.equal(parseUsd("$1,200.50"), 1_200_500_000n);
    assert.equal(parseUsd("49.99 USD"), 49_990_000n);
    assert.equal(parseUsd("0.000001"), 1n);
    for (const bad of ["0", "-5", "1.2345678", "abc", "", "1e3", "12.", ".5"]) assert.equal(parseUsd(bad), null, bad);
  });
  test("CSV, JSON and plain sentences produce the same lines", () => {
    const csv = parsePayroll("payee,usd\nAda,100\nBudi,80.5");
    const json = parsePayroll('[{"payee":"Ada","usd":100},{"payee":"Budi","usd":"80.5"}]');
    const text = parsePayroll("pay Ada $100 and Budi 80.5 usd");
    for (const r of [csv, json, text]) { assert.ok(r.ok); assert.deepEqual(r.lines.map((l) => [l.who, l.usd6]), [["Ada", 100_000_000n], ["Budi", 80_500_000n]]); }
  });
  test("bad input is rejected with a reason per line, never guessed", () => {
    const r = parsePayroll("Ada,100\nBudi,12abc\n,5");
    assert.ok(!r.ok && r.errors.length === 2);
    assert.ok(!parsePayroll("   ").ok);
    assert.ok(!parsePayroll("{not json").ok);
  });
});

describe("plan validation", () => {
  test("only mandate payees; one bad line rejects the whole payroll with every reason", async () => {
    const { port, mandate } = fixture();
    const errs = await planErrors(port, mandate, "Ada,100\nMallory,50\nBudi,9999");
    assert.equal(errs.length, 2);
    assert.match(errs[0], /not on this mandate's payee list/);
    assert.match(errs[1], /above Budi's limit/);
  });
  test("accepts an address as well as a label, rejects duplicates, enforces minimums and the per-release cap", async () => {
    const { port, mandate } = fixture();
    assert.deepEqual(await planErrors(port, mandate, `${A(10)},100\nBudi,50`), []);
    assert.match((await planErrors(port, mandate, "Ada,100\nada,5"))[0], /appears twice/);
    assert.match((await planErrors(port, mandate, "Ada,0.4"))[0], /minimum/);
    assert.match((await planErrors(port, mandate, "Rina,0.6"))[0], /conversion size/); // BRL group total below ~$1.1
    assert.match((await planErrors(port, mandate, "Ada,300\nChidi,300"))[0], /per-release limit/); // 600 > 400
  });
  test("pre-check against the live on-chain policy explains refusals BEFORE money moves", async () => {
    const f1 = fixture(); f1.port.policy.paused = true;
    assert.match((await planErrors(f1.port, f1.mandate, "Ada,100"))[0], /PausedByOwner/);
    const f2 = fixture(); f2.port.policy.payees.delete(A(10));
    assert.match((await planErrors(f2.port, f2.mandate, "Ada,100"))[0], /NotPayee/);
    const f3 = fixture(); f3.port.clock = f3.mandate.expiresAt + 1; f3.mandate.expiresAt = f3.port.clock + 100; // chain says expired, off-chain record not updated
    f3.port.policy.expiresAt = f3.port.clock - 5;
    assert.match((await planErrors(f3.port, f3.mandate, "Ada,100"))[0], /Expired/);
    const f4 = fixture(); f4.port.policy = (await import("../src/core/policy.js")).newPolicy();
    assert.match((await planErrors(f4.port, f4.mandate, "Ada,100"))[0], /NotConfigured/);
  });
  test("payouts that TOGETHER exceed the on-chain daily payout limit are refused before any conversion, not by the chain afterwards", async () => {
    const { port, mandate } = fixture({ dailyCapUsd: 400, perReleaseMaxUsd: 400 });
    // limits sized for a weaker naira (1000/USD) than today's preview (1500/USD): each payout passes alone, the two together do not
    port.applyConfig(deriveConfig(mandate, DESK, port.tokens, { NGN: 1000, IDR: 16000, BRL: 5.6, ARS: 1650, COP: 3230 }));
    const errs = await planErrors(port, mandate, "Ada,200\nChidi,200");
    assert.equal(errs.length, 1, J(errs));
    assert.match(errs[0], /OverDailyLimit/);
    assert.deepEqual(await planErrors(port, mandate, "Ada,200"), [], "one of them alone is fine");
  });
  test("a mandate that is revoked or expired cannot be planned against", async () => {
    const f1 = fixture({ status: "revoked" });
    assert.match((await planErrors(f1.port, f1.mandate, "Ada,100"))[0], /revoked/);
    const f2 = fixture(); f2.port.clock = f2.mandate.expiresAt + 10;
    assert.match((await planErrors(f2.port, f2.mandate, "Ada,100"))[0], /expired/);
  });
  test("the daily release cap is respected across plans in the same UTC day", async () => {
    const { port, mandate } = fixture(); // cap $600/day, $400/release
    for (const text of ["Ada,300", "Budi,250"]) { const p = await propose(port, mandate, text); await executePlan(port, mandate, p.id); }
    const errs = await planErrors(port, mandate, "Rina,100"); // 300 + 250 + 100 > 600
    assert.match(errs[0], /OverDailyLimit/);
    port.clock += 86_400; // next UTC day
    assert.deepEqual(await planErrors(port, mandate, "Rina,100"), []);
  });
});

describe("happy path: exact accounting and the safety invariants", () => {
  test("three currencies: one release, one tagged swap, one return and one batch payout each; desk ends empty", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100\nChidi,50\nBudi,80\nRina,40");
    assert.equal(plan.groups.length, 3);
    const done = await executePlan(port, mandate, plan.id);
    assert.equal(done.state, "done");
    assert.ok(done.items.every((i) => i.status === "paid"));
    assert.ok(done.groups.every((g) => g.state === "paid" && g.releaseTx && g.swapTx && g.returnTx && g.payTx));
    assert.equal(port.get(USDT, OWNER), 10_000_000_000n - 270_000_000n, "the owner paid exactly $270");
    for (const t of [USDT, NGN, IDR, BRL]) assert.equal(port.get(t, DESK), 0n, "the desk keeps nothing");
    // sequence per group: release (relay), swap (direct, tagged), return (direct), pay (relay)
    assert.deepEqual(kinds(port), Array.from({ length: 3 }, () => ["owner-exec", "desk-swap", "desk-transfer", "owner-exec"]).flat());
    for (const l of port.log) if (l.kind === "desk-swap") assert.ok(l.tagged && l.via === "direct", "conversions are direct, top-level, tagged");
    assert.ok(done.groups.every((g) => g.taggedSwap === true));
  });
  test("each payee receives the exact pro-rata share, rounded DOWN to the payout precision; dust stays with the owner", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100\nChidi,50\nBudi,80\nRina,40");
    await executePlan(port, mandate, plan.id);
    for (const g of plan.groups) {
      const local = cfg.LOCALS[g.currency];
      const items = g.itemIdx.map((i) => plan.items[i]);
      const bought = BigInt(g.boughtLocal!);
      const paid = items.map((i) => BigInt(i.paidLocal!));
      const unit = 10n ** BigInt(local.decimals - local.payoutDp);
      for (const p of paid) assert.equal(p % unit, 0n, "multiple of the payout precision");
      assert.ok(sum(paid) <= bought && bought - sum(paid) < unit * BigInt(items.length), "only rounding dust is left");
      for (const it of items) assert.equal(port.get(local.address, getAddress(it.payeeAddress)), BigInt(it.paidLocal!), "the payee's on-ledger balance equals the plan");
      assert.equal(port.get(local.address, OWNER), bought - sum(paid), "dust stays in the owner's wallet");
      // the conversion rate is the firm rate within the venue fee of the 1500 NGN/USD sim price
      const rate = Number(bought) / 10 ** local.decimals / (Number(g.usd6) / 1e6);
      assert.ok(Math.abs(rate / g.rate! - 1) < 1e-9);
    }
    const ada = BigInt(plan.items[0].paidLocal!);
    assert.ok(Math.abs(Number(ada) / 1e6 - 100 * 1500 * 0.9993) < 0.02, "Ada gets about 149,895 cNGN for $100");
  });
  test("the agent only ever sends the three allowed router methods through the owner's wallet", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100\nBudi,80");
    await executePlan(port, mandate, plan.id);
    const used = new Set(port.log.filter((l) => l.kind === "owner-exec").flatMap((l) => l.detail as string[]));
    assert.deepEqual([...used].sort(), ["payBatch", "release"]);
  });
  test("a session key cannot reach owner-only config or any other contract (Altana allowlist behaviour)", async () => {
    const { port } = fixture();
    const evil = encodeFunctionData({ abi: routerAbi, functionName: "setPayee", args: [A(666), true] });
    await assert.rejects(port.ownerExec([{ to: ROUTER, data: evil }], "x"), /may not call setPayee/);
    await assert.rejects(port.ownerExec([{ to: USDT, data: "0xa9059cbb" }], "x"), /may not call/);
    assert.ok(!port.policy.payees.has(A(666)));
  });
  test("setup calls cover configure, payees, limits and approvals, and never include agent methods", async () => {
    const { mandate } = fixture();
    const c = deriveConfig(mandate, DESK, new SimPort({ owner: OWNER, desk: DESK, router: ROUTER }).tokens, { NGN: 1500, IDR: 16000, BRL: 5.6 });
    const calls = setupCalls(ROUTER, c);
    const names = calls.filter((x) => x.to === ROUTER).map((x) => (routerAbiName(x.data)));
    assert.deepEqual(names.slice(0, 2), ["configure", "setPayees"]);
    assert.ok(names.includes("setReleaseLimit") && names.filter((n) => n === "setPayLimit").length === 3);
    assert.ok(!names.some((n) => ["release", "pay", "payBatch"].includes(n)));
    assert.equal(calls.filter((x) => x.to !== ROUTER).length, 4, "approve USDT and three local tokens");
    assert.equal(c.releaseLimit.dailyMax, 600_000_000n);
  });
});
function routerAbiName(data: `0x${string}`): string {
  const item = (routerAbi as readonly { type: string; name?: string }[]).filter((x) => x.type === "function").find((x) => {
    const sig = `${x.name}(${((x as { inputs?: { type: string }[] }).inputs ?? []).map((i) => i.type).join(",")})`;
    return data.startsWith(selector(sig));
  });
  return item?.name ?? "?";
}
import { toFunctionSelector } from "viem";
const selector = (sig: string) => toFunctionSelector(sig);

describe("failure handling: money is never lost and never left on the desk", () => {
  test("venue fails after the release: the USDT goes back to the owner, nothing is paid", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    port.faults.swapFailures = 1;
    const done = await executePlan(port, mandate, plan.id);
    assert.equal(done.state, "failed");
    assert.equal(done.groups[0].state, "refunded");
    assert.equal(port.get(USDT, OWNER), 10_000_000_000n, "owner is whole again");
    assert.equal(port.get(USDT, DESK), 0n);
    assert.equal(done.items[0].status, "failed");
    assert.match(done.items[0].note!, /returned to the owner/);
  });
  test("a quote worse than the slippage guard is NOT executed and is refunded", async () => {
    const { port, mandate } = fixture();
    port.faults.badQuoteBps = 300; // 3% worse than the preview, guard is 1%
    const done = await executePlan(port, mandate, (await propose(port, mandate, "Ada,100")).id);
    assert.equal(done.groups[0].state, "refunded");
    assert.match(done.groups[0].error!, /below limit/);
    assert.equal(port.get(USDT, OWNER), 10_000_000_000n);
    const { port: p2, mandate: m2 } = fixture();
    p2.faults.badQuoteBps = 50; // within the guard
    assert.equal((await executePlan(p2, m2, (await propose(p2, m2, "Ada,100")).id)).state, "done");
  });
  test("the router refuses the release (owner tightened the cap after the plan): nothing moves", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,300");
    port.policy.releaseLimit.set(USDT, { perTxMax: 100_000_000n, dailyMax: 100_000_000n }); // owner lowers the cap to $100
    const done = await executePlan(port, mandate, plan.id);
    assert.equal(done.state, "failed");
    assert.equal(done.groups[0].state, "failed");
    assert.match(done.groups[0].error!, /OverPerTxLimit/);
    assert.equal(port.get(USDT, OWNER), 10_000_000_000n);
    assert.deepEqual(kinds(port), [], "no transaction was sent");
  });
  test("the return fails: funds wait on the desk, the group is flagged, and a re-run resumes WITHOUT a second release or swap", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    port.faults.transferFailures = 50;
    let r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "attention");
    assert.equal(r.groups[0].state, "swapped");
    assert.match(r.groups[0].attention!, /returning the funds/);
    assert.ok(port.get(NGN, DESK) > 0n, "the converted funds are on the desk, accounted for");
    port.faults.transferFailures = 0;
    r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done");
    assert.equal(port.log.filter((l) => l.label === "release NGN").length, 1, "released once");
    assert.equal(port.log.filter((l) => l.kind === "desk-swap").length, 1, "swapped once");
    assert.equal(port.get(NGN, DESK), 0n);
  });
  test("both the swap AND the refund fail: funds stay on the desk, flagged; the re-run converts them (no second release)", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    port.faults.swapFailures = 1; port.faults.transferFailures = 3;
    let r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "attention");
    assert.equal(r.groups[0].state, "released");
    assert.equal(port.get(USDT, DESK), 100_000_000n);
    r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done");
    assert.equal(port.log.filter((l) => l.label === "release NGN").length, 1);
  });
  test("a partial fill whose USDT-change return fails: the re-run returns only the change (never the local token twice), then pays", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    port.faults.partialFillBps = 9000; // the venue takes 90% of the USDT: $10 of change must come back
    const orig = port.deskTransfer.bind(port);
    let failChange = true;
    port.deskTransfer = async (token, to, amount, label) => { if (failChange && token === USDT) throw new PortError("rpc error (simulated)", "rpc", true); return orig(token, to, amount, label); };
    let r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "attention");
    assert.equal(r.groups[0].state, "swapped");
    assert.ok(r.groups[0].returnTx, "the local-token return landed and was recorded");
    assert.equal(r.groups[0].changeTx, undefined);
    assert.equal(port.get(USDT, DESK), 10_000_000n, "only the change is still on the desk");
    assert.equal(port.get(NGN, DESK), 0n, "the converted funds already reached the owner");
    failChange = false;
    r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done", J(r.groups[0]));
    const localReturns = port.log.filter((l) => l.kind === "desk-transfer" && (l.detail as { token: Address }).token === NGN);
    assert.equal(localReturns.length, 1, "the local token went back exactly once");
    assert.equal(port.log.filter((l) => l.label === "return USDT change").length, 1, "the change went back exactly once");
    assert.ok(r.groups[0].changeTx);
    assert.equal(port.get(USDT, DESK) + port.get(NGN, DESK), 0n, "nothing is left on the desk");
    assert.equal(port.get(NGN, A(10)), BigInt(r.items[0].paidLocal!));
  });
  test("a swap that delivers below the floor is recorded as an anomaly and the run continues on the measured amount", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    port.faults.badQuoteBps = 300; // 3% under the preview; the floor is 1%
    const orig = port.deskSwap.bind(port);
    port.deskSwap = (s, b, a, o) => orig(s, b, a, { ...o, minBuy: 0n }); // a venue that under-delivers after the dry run
    const before = db.decisions.length;
    const r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done");
    const anomaly = db.decisions.slice(before).find((d) => d.kind === "anomaly");
    assert.ok(anomaly, "the shortfall is on the record");
    assert.match(anomaly!.reason, /below the floor/);
    assert.equal(port.get(NGN, A(10)), BigInt(r.items[0].paidLocal!), "the payee received exactly the measured amount");
    assert.equal(port.get(NGN, DESK), 0n);
  });
  test("the payout is refused (payee removed on chain): converted funds are safe with the owner; fixing the cause and re-running pays", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100\nChidi,50");
    port.policy.payees.delete(A(11)); // the owner removed Chidi between planning and execution
    let r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "attention");
    assert.equal(r.groups[0].state, "returned");
    assert.match(r.groups[0].attention!, /NotPayee/);
    assert.ok(r.items.every((i) => i.status === "refused"), "the batch is atomic: nobody was paid");
    assert.equal(port.get(NGN, A(10)), 0n);
    assert.ok(port.get(NGN, OWNER) > 0n, "the local stablecoin is safe in the owner's wallet");
    assert.equal(port.get(NGN, DESK), 0n);
    port.policy.payees.add(A(11)); // owner re-adds Chidi
    r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done");
    assert.ok(r.items.every((i) => i.status === "paid"));
    assert.equal(port.log.filter((l) => l.kind === "desk-swap").length, 1, "converted once");
  });
  test("the relay rejects the payout before it reaches the router (fees): reported as a relay failure, not a router refusal; a re-run pays", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    const orig = port.ownerExec.bind(port);
    let fail = true;
    port.ownerExec = async (calls, label) => {
      if (fail && label.startsWith("pay")) throw new PortError("Quote has asset deficits and is expected to fail. Add funds and try again.", "relay");
      return orig(calls, label);
    };
    let r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "attention");
    assert.equal(r.groups[0].state, "returned");
    assert.doesNotMatch(r.groups[0].attention!, /refused by the router/);
    assert.match(r.groups[0].attention!, /router was never reached .*asset deficits/);
    assert.ok(r.items.every((i) => i.status === "planned"), "nobody was refused: the payout was never submitted to the router");
    assert.ok(port.get(NGN, OWNER) > 0n, "the converted funds are with the owner");
    fail = false;
    r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done");
    assert.equal(port.get(NGN, A(10)), BigInt(r.items[0].paidLocal!));
  });
  test("the relay loses the receipt although the release LANDED: the engine detects it on chain and does not release twice", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    port.faults.dropReceipt = 1; // the first owner execution (release) lands but the caller times out
    const r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done");
    assert.equal(port.log.filter((l) => l.label === "release NGN").length, 1, "exactly one release reached the chain");
    assert.equal(port.get(USDT, OWNER), 10_000_000_000n - 100_000_000n);
  });
  test("the same for the payout batch: a lost receipt never causes a double payment", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    // let the release through, then drop the receipt of the pay step
    const orig = port.ownerExec.bind(port);
    let calls = 0;
    port.ownerExec = async (c, l) => { calls++; if (calls === 2) port.faults.dropReceipt = 1; return orig(c, l); };
    const r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done");
    assert.equal(port.log.filter((l) => l.label === "pay NGN").length, 1);
    assert.equal(port.get(NGN, A(10)), BigInt(r.items[0].paidLocal!));
  });
  test("transient relay failures are retried; a persistent one parks the group as UNKNOWN (never failed), and a re-run finishes with exactly one release", async () => {
    const { port, mandate } = fixture();
    port.faults.relayFailures = 1;
    assert.equal((await executePlan(port, mandate, (await propose(port, mandate, "Ada,100")).id)).state, "done");
    const { port: p2, mandate: m2 } = fixture();
    const plan = await propose(p2, m2, "Ada,100");
    p2.faults.relayFailures = 5;
    let r = await executePlan(p2, m2, plan.id);
    assert.equal(r.state, "attention");
    assert.equal(r.groups[0].state, "pending", "a relay error does not prove the release did not run, so it is not a final refusal");
    assert.match(r.groups[0].attention!, /release outcome unknown/);
    assert.match(r.groups[0].attention!, /relay rejected/);
    assert.equal(p2.get(USDT, OWNER), 10_000_000_000n);
    p2.faults.relayFailures = 0;
    r = await executePlan(p2, m2, plan.id);
    assert.equal(r.state, "done");
    assert.equal(p2.log.filter((l) => l.label === "release NGN").length, 1);
  });
  test("the release confirms LATE after the caller gave up: the next run finds it on chain and never releases twice", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    const g = plan.groups[0];
    const orig = port.ownerExec.bind(port);
    port.ownerExec = async () => { throw new PortError("relay still PENDING after waiting (simulated)", "timeout", true); };
    let r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "attention");
    assert.equal(r.groups[0].state, "pending");
    port.ownerExec = orig;
    // the intent runs after all
    await orig([{ to: ROUTER, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [USDT, BigInt(g.usd6), g.releaseRef as `0x${string}`] }) }], "late release");
    r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done", J(r.groups[0]));
    assert.equal(port.log.filter((l) => l.kind === "owner-exec" && JSON.stringify(l.detail).includes("release")).length, 1, "exactly one release reached the chain");
    assert.equal(port.get(USDT, OWNER), 10_000_000_000n - 100_000_000n);
  });
  test("the swap lands but the caller sees an error: the desk's balances show it, so nothing is refunded and the run continues", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    const orig = port.deskSwap.bind(port);
    port.deskSwap = async (...a) => { await orig(...a); throw new PortError("timed out waiting for the swap receipt (simulated; the swap DID land)", "timeout", true); };
    const before = db.decisions.length;
    const r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done", J(r.groups[0]));
    assert.equal(r.groups[0].refundTx, undefined, "no refund was attempted");
    assert.equal(port.log.filter((l) => l.kind === "desk-swap").length, 1, "one swap");
    assert.equal(r.groups[0].swapTx, undefined, "its hash is unknown and the record says so");
    assert.ok(db.decisions.slice(before).some((d) => d.kind === "recovery"));
    assert.equal(port.get(NGN, A(10)), BigInt(r.items[0].paidLocal!));
    assert.equal(port.get(USDT, DESK) + port.get(NGN, DESK), 0n);
  });
  test("a crash after the swap but before it was recorded: the next run recognises the conversion from the desk and finishes", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    const g = plan.groups[0];
    await port.ownerExec([{ to: ROUTER, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [USDT, BigInt(g.usd6), g.releaseRef as `0x${string}`] }) }], "release NGN");
    g.state = "released"; plan.state = "executing"; // exactly what was saved before the crash
    await port.deskSwap(USDT, NGN, BigInt(g.usd6), { minBuy: 0n }); // the swap that happened without being recorded
    const r = await executePlan(port, mandate, plan.id);
    assert.equal(r.state, "done", J(r.groups[0]));
    assert.equal(port.log.filter((l) => l.kind === "desk-swap").length, 1, "no second swap");
    assert.equal(port.get(NGN, A(10)), BigInt(r.items[0].paidLocal!));
    assert.equal(port.get(USDT, DESK) + port.get(NGN, DESK), 0n);
  });
  test("sweepDesk returns anything left on the desk to the owner", async () => {
    const { port } = fixture();
    port.credit(USDT, DESK, 5_000_000n); port.credit(NGN, DESK, 123n);
    const swept = await sweepDesk(port, [USDT, NGN, IDR]);
    assert.equal(swept.length, 2);
    assert.equal(port.get(USDT, DESK) + port.get(NGN, DESK), 0n);
    assert.equal(port.get(NGN, OWNER), 123n);
  });
});

describe("idempotency, ordering and guards", () => {
  test("a finished plan cannot be run again, and replaying its payment refs on chain is refused", async () => {
    const { port, mandate } = fixture();
    const plan = await propose(port, mandate, "Ada,100");
    await executePlan(port, mandate, plan.id);
    await assert.rejects(executePlan(port, mandate, plan.id), /plan is done/);
    const g = plan.groups[0];
    const replay = encodeFunctionData({ abi: routerAbi, functionName: "payBatch", args: [NGN, [A(10)], [1n], [plan.items[0].ref as `0x${string}`]] });
    await assert.rejects(port.ownerExec([{ to: ROUTER, data: replay }], "replay"), /RefAlreadyUsed/);
    const replayRelease = encodeFunctionData({ abi: routerAbi, functionName: "release", args: [USDT, 1_000_000n, g.releaseRef as `0x${string}`] });
    await assert.rejects(port.ownerExec([{ to: ROUTER, data: replayRelease }], "replay"), /RefAlreadyUsed/);
  });
  test("a plan that is not approved, or whose mandate was revoked, does not move anything", async () => {
    const { port, mandate } = fixture();
    const parsed = parsePayroll("Ada,100"); assert.ok(parsed.ok);
    const res = await buildPlan(port, mandate, parsed.lines, "text"); assert.ok(res.ok);
    db.plans[res.plan.id] = res.plan; // still "proposed"
    await assert.rejects(executePlan(port, mandate, res.plan.id), /must be approved/);
    res.plan.state = "approved"; mandate.status = "revoked";
    await assert.rejects(executePlan(port, mandate, res.plan.id), /mandate is revoked/);
    assert.deepEqual(kinds(port), []);
    await assert.rejects(executePlan(port, { ...mandate, id: "other", status: "active" }, res.plan.id), /does not belong/);
  });
  test("two plans submitted at once run strictly one after the other (the desk wallet is shared)", async () => {
    const { port, mandate } = fixture();
    const p1 = await propose(port, mandate, "Ada,100");
    const p2 = await propose(port, mandate, "Budi,80");
    const [r1, r2] = await Promise.all([executePlan(port, mandate, p1.id), executePlan(port, mandate, p2.id)]);
    assert.equal(r1.state, "done"); assert.equal(r2.state, "done");
    const labels = port.log.map((l) => l.label);
    assert.ok(labels.indexOf("release IDR") > labels.lastIndexOf("pay NGN"), `interleaved: ${labels.join(" | ")}`);
  });
  test("splitLocal: for random amounts the shares never exceed what was bought and respect the precision", () => {
    let s = 12345; const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
    for (let n = 0; n < 500; n++) {
      const code = (["NGN", "IDR", "BRL", "COP"] as const)[Math.floor(rnd() * 4)];
      const local = cfg.LOCALS[code];
      const k = 1 + Math.floor(rnd() * 8);
      const usd6s = Array.from({ length: k }, () => BigInt(500_000 + Math.floor(rnd() * 400_000_000)));
      const bought = BigInt(Math.floor(rnd() * 1e9)) * 10n ** BigInt(local.decimals > 6 ? local.decimals - 6 : 0) + BigInt(Math.floor(rnd() * 1000));
      const shares = splitLocal(bought, usd6s, code);
      const unit = 10n ** BigInt(local.decimals - local.payoutDp);
      assert.ok(sum(shares) <= bought, "never pays out more than was bought");
      assert.ok(bought - sum(shares) < unit * BigInt(k) + BigInt(k), "dust is below one unit per payee");
      for (const x of shares) assert.equal(x % unit, 0n);
    }
  });
});
void usd;
