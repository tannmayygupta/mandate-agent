// Differential fuzz test: the compiled PayoutRouter and the TypeScript model (src/core/policy.ts) receive the SAME random
// operations (pay, batch, release, config changes, pause, expiry changes, time jumps across UTC days). Every outcome
// (success, or the exact custom error) and every balance must match. A disagreement means either the contract or the
// off-chain pre-check the engine uses is wrong.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keccak256, toHex, getAddress, zeroAddress, type Address } from "viem";
import { network } from "hardhat";
import { applyPay, applyPayBatch, applyRelease, dayOf, newPolicy, type PolicyModel, type Refusal } from "../../src/core/policy.js";

const { viem, networkHelpers } = await network.create();
const wallets = await viem.getWalletClients();
const [ownerW, deskW, p1W, p2W, otherW] = wallets;
const owner = ownerW.account.address, desk = deskW.account.address, p1 = p1W.account.address, p2 = p2W.account.address, other = otherW.account.address;
const DAY = 86_400;

function rng(seed: number) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function errName(e: unknown): string {
  const m = `${(e as Error)?.message ?? e} ${(e as { shortMessage?: string })?.shortMessage ?? ""}`;
  const names = ["NotConfigured", "Expired", "PausedByOwner", "NotPayee", "TokenNotAllowed", "OverPerTxLimit", "OverDailyLimit", "RefAlreadyUsed", "ZeroAmount", "InvalidLimit", "ZeroAddress", "LengthMismatch", "TransferFailed"];
  const hit = names.find((n) => m.includes(n));
  if (!hit) throw new Error(`unrecognised revert: ${m.slice(0, 300)}`);
  return hit;
}

async function runSeed(seed: number, steps: number) {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const router = await viem.deployContract("PayoutRouter");
  const usdt = await viem.deployContract("MockERC20", ["USDT", 6]);
  const ngn = await viem.deployContract("MockERC20", ["cNGN", 6]);
  const third = await viem.deployContract("MockERC20", ["XXX", 6]); // never given a limit
  const tokens = [usdt, ngn, third];
  const BIG = 10n ** 30n;
  for (const t of tokens) { await t.write.mint([owner, BIG]); await t.write.approve([router.address, BIG], { account: owner }); }

  const m: PolicyModel = newPolicy();
  const payees = [p1, p2, other, getAddress("0x00000000000000000000000000000000000000aa")] as Address[];
  let now = (await networkHelpers.time.latest()) + 10;
  let refN = 0;
  const consumed: `0x${string}`[] = []; // references that were actually used, so RefAlreadyUsed is really reachable
  const freshRef = () => keccak256(toHex(`seed${seed}-${refN++}`));
  const someRef = () => (consumed.length && r() < 0.2 ? pick(consumed) : freshRef());
  const pickLivePayee = () => { const live = payees.filter((p) => m.payees.has(getAddress(p))); return live.length && r() < 0.75 ? pick(live) : pick(payees); };
  const expectedPaid = new Map<string, bigint>(); // `${token}|${who}` -> amount received through the router
  // keys are normalised: the desk can also be a payee, and Hardhat hands out lowercase account addresses
  const credit = (token: Address, who: Address, amt: bigint) => {
    const k = `${getAddress(token)}|${getAddress(who)}`;
    expectedPaid.set(k, (expectedPaid.get(k) ?? 0n) + amt);
  };
  let ok = 0, refused = 0;
  const refusals = new Map<string, number>();

  const checkValidLimit = (per: bigint, daily: bigint): string | null => (daily === 0n ? (per !== 0n ? "InvalidLimit" : null) : per === 0n || per > daily ? "InvalidLimit" : null);

  // initial configuration so most operations are meaningful
  async function tx(fn: () => Promise<unknown>, expect: string | null, label: string) {
    await networkHelpers.time.setNextBlockTimestamp(now);
    let got: string | null = null;
    try { await fn(); } catch (e) { got = errName(e); }
    assert.equal(got, expect, `seed ${seed} step ${label} @${now}: contract said ${got ?? "OK"}, model said ${expect ?? "OK"}`);
    if (got) { refused++; refusals.set(got, (refusals.get(got) ?? 0) + 1); } else ok++;
  }

  const amountFor = (limit: { perTxMax: bigint; dailyMax: bigint } | undefined, spent: bigint): bigint => {
    if (!limit || limit.dailyMax === 0n) return BigInt(Math.floor(r() * 1000));
    const rem = limit.dailyMax > spent ? limit.dailyMax - spent : 0n;
    // mostly "a full-size payout" so the daily cap is actually reached; plus boundary and invalid values
    const within = rem < limit.perTxMax ? rem : limit.perTxMax;
    return pick([0n, 1n, limit.perTxMax, limit.perTxMax, limit.perTxMax, within, within, rem + 1n, limit.perTxMax + 1n, BigInt(Math.floor(r() * Number(limit.perTxMax))) + 1n]);
  };

  // start from a LIVE mandate (long expiry, payees, small limits) so the interesting rules are reachable; the random walk then
  // changes everything, including breaking it and repairing it again
  const setup = async (fn: () => Promise<unknown>) => { now += 1; await networkHelpers.time.setNextBlockTimestamp(now); await fn(); };
  await setup(() => router.write.configure([desk, BigInt(now + 400 * DAY)], { account: owner }));
  m.desk = getAddress(desk); m.expiresAt = now;
  m.expiresAt = (await networkHelpers.time.latest()) + 400 * DAY - 0; // exact value re-read below
  { const p = await router.read.policy([owner]); m.expiresAt = Number(p[1]); }
  await setup(() => router.write.setPayees([[p1, p2, other], true], { account: owner }));
  for (const p of [p1, p2, other]) m.payees.add(getAddress(p));
  await setup(() => router.write.setPayLimit([ngn.address, 500n, 1500n], { account: owner }));
  m.payLimit.set(getAddress(ngn.address), { perTxMax: 500n, dailyMax: 1500n });
  await setup(() => router.write.setReleaseLimit([usdt.address, 400n, 1000n], { account: owner }));
  m.releaseLimit.set(getAddress(usdt.address), { perTxMax: 400n, dailyMax: 1000n });
  const tokenFor = (pref: typeof ngn) => (r() < 0.75 ? pref : pick(tokens));

  for (let step = 0; step < steps; step++) {
    // mostly seconds, sometimes an hour, sometimes across midnight (UTC day rollover), rarely a month (expiry)
    now += r() < 0.75 ? 1 + Math.floor(r() * 30) : r() < 0.7 ? 3600 : r() < 0.97 ? DAY + 7 : 30 * DAY;
    const label = `#${step}`;
    // land exactly on the expiry boundary now and then (one second before, or exactly at it): off-by-one territory
    if (r() < 0.03 && m.expiresAt > now + 2) now = m.expiresAt - pick([1, 0, 0]);
    // a real owner notices a paused or expired mandate and fixes it; without this one state would mask every other rule
    if (m.paused && r() < 0.3) { await tx(() => router.write.setPaused([false], { account: owner }), null, `${label} auto-unpause`); m.paused = false; now += 1; }
    if (m.expiresAt <= now && r() < 0.35) {
      const exp = now + 400 * DAY;
      await tx(() => router.write.configure([desk, BigInt(exp)], { account: owner }), null, `${label} auto-renew`);
      m.desk = getAddress(desk); m.expiresAt = exp; now += 1;
    }
    const roll = r();
    if (roll < 0.40) { // pay
      const t = tokenFor(ngn), payee = pickLivePayee(), tl = getAddress(t.address);
      const spent = m.paySpent.get(`${tl}|${dayOf(now)}`) ?? 0n;
      const amount = amountFor(m.payLimit.get(tl), spent), ref = someRef();
      const exp = applyPay(m, now, tl, payee, amount, ref);
      await tx(() => router.write.pay([t.address, payee, amount, ref], { account: owner }), exp?.code ?? null, `${label} pay`);
      if (!exp) { credit(tl, payee, amount); consumed.push(ref); }
    } else if (roll < 0.52) { // batch
      const t = tokenFor(ngn), tl = getAddress(t.address);
      const n = 1 + Math.floor(r() * 4);
      const spent = m.paySpent.get(`${tl}|${dayOf(now)}`) ?? 0n;
      const items = Array.from({ length: n }, () => ({ payee: pickLivePayee(), amount: amountFor(m.payLimit.get(tl), spent) / BigInt(n), ref: someRef() }));
      const res = applyPayBatch(m, now, tl, items);
      await tx(() => router.write.payBatch([t.address, items.map((i) => i.payee), items.map((i) => i.amount), items.map((i) => i.ref)], { account: owner }), res?.refusal.code ?? null, `${label} batch`);
      if (!res) for (const i of items) { credit(tl, i.payee, i.amount); consumed.push(i.ref); }
    } else if (roll < 0.68) { // release
      const t = tokenFor(usdt), tl = getAddress(t.address);
      const spent = m.releaseSpent.get(`${tl}|${dayOf(now)}`) ?? 0n;
      const amount = amountFor(m.releaseLimit.get(tl), spent), ref = someRef();
      const exp = applyRelease(m, now, tl, amount, ref);
      await tx(() => router.write.release([t.address, amount, ref], { account: owner }), exp?.code ?? null, `${label} release`);
      if (!exp) { credit(tl, m.desk!, amount); consumed.push(ref); }
    } else if (roll < 0.75) { // toggle payee (sometimes the zero address)
      const p = r() < 0.15 ? zeroAddress : pick(payees), allowed = r() < 0.6;
      await tx(() => router.write.setPayee([p, allowed], { account: owner }), p === zeroAddress ? "ZeroAddress" : null, `${label} setPayee`);
      if (p !== zeroAddress) { if (allowed) m.payees.add(getAddress(p)); else m.payees.delete(getAddress(p)); }
    } else if (roll < 0.81) { // set pay / release limits (valid and invalid)
      const isPay = r() < 0.5, t = tokenFor(isPay ? ngn : usdt), tl = getAddress(t.address);
      const daily = r() < 0.12 ? 0n : pick([1_000n, 1_500n, 1_500n, 2_000n]);
      const per = r() < 0.3 ? pick([0n, daily + 1n, 7n]) : pick([1n, 500n, daily, daily / 2n, daily / 3n + 1n]);
      const inv = checkValidLimit(per, daily);
      await tx(() => (isPay ? router.write.setPayLimit([t.address, per, daily], { account: owner }) : router.write.setReleaseLimit([t.address, per, daily], { account: owner })), inv, `${label} setLimit`);
      if (!inv) (isPay ? m.payLimit : m.releaseLimit).set(tl, { perTxMax: per, dailyMax: daily });
    } else if (roll < 0.86) { // (re)configure: mostly a long expiry, sometimes a short or already-past one
      const d = pick([desk, p2, other]), exp = now + pick([-5, 0, 20, 3 * DAY, 40 * DAY, 400 * DAY, 400 * DAY, 400 * DAY]);
      const err: Refusal["code"] | null = exp <= now ? ("Expired" as const) : null;
      await tx(() => router.write.configure([d, BigInt(exp)], { account: owner }), err, `${label} configure`);
      if (!err) { m.desk = getAddress(d); m.expiresAt = exp; }
    } else if (roll < 0.90) { // pause toggle (mostly resumes, so the mandate is usually live)
      const p = r() < 0.35;
      await tx(() => router.write.setPaused([p], { account: owner }), null, `${label} pause`);
      m.paused = p;
    } else { // read-only agreement: the public getters equal the model
      const t = pick(tokens), tl = getAddress(t.address);
      const day = BigInt(dayOf(now));
      assert.equal(await router.read.paySpent([owner, t.address, day]), m.paySpent.get(`${tl}|${Number(day)}`) ?? 0n, `${label} paySpent`);
      assert.equal(await router.read.releaseSpent([owner, t.address, day]), m.releaseSpent.get(`${tl}|${Number(day)}`) ?? 0n, `${label} releaseSpent`);
    }
  }

  // final balance reconciliation: what each account received through the router equals the model
  for (const [k, amt] of expectedPaid) {
    const [token, who] = k.split("|") as [Address, Address];
    const t = tokens.find((x) => getAddress(x.address) === getAddress(token))!;
    assert.equal(await t.read.balanceOf([who]), amt, `seed ${seed}: balance of ${who} in ${token}`);
  }
  // invariant: the router never custodies anything. It pulls from the owner and pays out in the same call, so after any sequence of
  // operations (successful or refused) its balance in every token is exactly zero.
  for (const t of tokens) assert.equal(await t.read.balanceOf([router.address]), 0n, `seed ${seed}: the router holds ${getAddress(t.address)}`);
  return { ok, refused, refusals: Object.fromEntries(refusals) };
}

describe("PayoutRouter differential fuzz (contract vs TypeScript model)", () => {
  for (const seed of [1, 7, 42]) {
    it(`seed ${seed}: 1500 random operations agree exactly`, async () => {
      const res = await runSeed(seed, 1500);
      console.log(`      seed ${seed}: ${res.ok} succeeded, ${res.refused} refused`, JSON.stringify(res.refusals));
      assert.ok(res.ok > 60, "the fuzz must exercise successful paths, not only refusals");
      // a fuzz that never reaches a rule proves nothing about it: every core rule must have been hit several times
      for (const rule of ["NotPayee", "OverPerTxLimit", "OverDailyLimit", "RefAlreadyUsed", "TokenNotAllowed", "ZeroAmount", "PausedByOwner", "InvalidLimit", "ZeroAddress"]) {
        assert.ok((res.refusals[rule] ?? 0) >= 3, `seed ${seed}: rule ${rule} was exercised only ${res.refusals[rule] ?? 0} times`);
      }
    });
  }
});
