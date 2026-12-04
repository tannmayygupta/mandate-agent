// PayoutRouter unit tests: every rule, owner isolation, odd tokens, time rollovers. Runs on Hardhat's in-process EVM.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { keccak256, toHex, getAddress, zeroAddress, type Address } from "viem";
import { network } from "hardhat";

const { viem, networkHelpers } = await network.create();
const wallets = await viem.getWalletClients();
const [ownerW, deskW, p1W, p2W, otherW, owner2W] = wallets;
const owner = ownerW.account.address, desk = deskW.account.address, p1 = p1W.account.address, p2 = p2W.account.address, other = otherW.account.address, owner2 = owner2W.account.address;
const ref = (s: string) => keccak256(toHex(s));
const U = (n: number | string) => BigInt(Math.round(Number(n) * 1e6)); // 6-decimals helper
const DAY = 86_400;

async function expectRevert(p: Promise<unknown>, name: string) {
  await assert.rejects(p, (e: unknown) => {
    const m = `${(e as Error)?.message ?? e} ${(e as { shortMessage?: string })?.shortMessage ?? ""} ${(e as { details?: string })?.details ?? ""}`;
    assert.ok(m.includes(name), `expected revert ${name}, got: ${m.slice(0, 400)}`);
    return true;
  });
}

async function setup() {
  const router = await viem.deployContract("PayoutRouter");
  const usdt = await viem.deployContract("MockERC20", ["USDT", 6]);
  const ngn = await viem.deployContract("MockERC20", ["cNGN", 6]);
  const now = await networkHelpers.time.latest();
  await router.write.configure([desk, BigInt(now + 30 * DAY)], { account: owner });
  await router.write.setPayees([[p1, p2], true], { account: owner });
  await router.write.setPayLimit([ngn.address, U(500_000), U(1_000_000)], { account: owner });
  await router.write.setReleaseLimit([usdt.address, U(300), U(500)], { account: owner });
  await usdt.write.mint([owner, U(10_000)]);
  await ngn.write.mint([owner, U(10_000_000)]);
  await usdt.write.approve([router.address, U(10_000)], { account: owner });
  await ngn.write.approve([router.address, U(10_000_000)], { account: owner });
  return { router, usdt, ngn };
}

describe("PayoutRouter: configuration", () => {
  it("is unusable until the owner configures it", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const t = await viem.deployContract("MockERC20", ["T", 6]);
    await expectRevert(router.write.pay([t.address, p1, 1n, ref("a")], { account: owner }), "NotConfigured");
    await expectRevert(router.write.release([t.address, 1n, ref("a")], { account: owner }), "NotConfigured");
    assert.equal(await router.read.isActive([owner]), false);
  });

  it("configure validates desk and expiry and stores them", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const now = await networkHelpers.time.latest();
    await expectRevert(router.write.configure([zeroAddress, BigInt(now + 1000)], { account: owner }), "ZeroAddress");
    await expectRevert(router.write.configure([desk, BigInt(now - 1)], { account: owner }), "Expired");
    await router.write.configure([desk, BigInt(now + 1000)], { account: owner });
    const p = await router.read.policy([owner]);
    assert.equal(getAddress(p[0]), getAddress(desk));
    assert.equal(p[1], BigInt(now + 1000));
    assert.equal(p[2], false);
    assert.equal(await router.read.isActive([owner]), true);
  });

  it("limit validation: zero removes, otherwise 0 < perTx <= daily", async () => {
    const { router, ngn } = await setup();
    await expectRevert(router.write.setPayLimit([ngn.address, 0n, 5n], { account: owner }), "InvalidLimit");
    await expectRevert(router.write.setPayLimit([ngn.address, 6n, 5n], { account: owner }), "InvalidLimit");
    await expectRevert(router.write.setPayLimit([ngn.address, 5n, 0n], { account: owner }), "InvalidLimit");
    await router.write.setPayLimit([ngn.address, 0n, 0n], { account: owner }); // remove
    await expectRevert(router.write.pay([ngn.address, p1, 1n, ref("x")], { account: owner }), "TokenNotAllowed");
    await expectRevert(router.write.setPayees([[zeroAddress], true], { account: owner }), "ZeroAddress");
  });
});

describe("PayoutRouter: payouts", () => {
  let c: Awaited<ReturnType<typeof setup>>;
  before(async () => { c = await setup(); });

  it("pays an allowlisted payee from the owner's balance and emits Paid", async () => {
    const { router, ngn } = c;
    const before = await ngn.read.balanceOf([owner]);
    const r = ref("pay-1");
    const hash = await router.write.pay([ngn.address, p1, U(1000), r], { account: owner });
    const pub = await viem.getPublicClient();
    const rc = await pub.waitForTransactionReceipt({ hash });
    assert.equal(rc.status, "success");
    assert.equal(await ngn.read.balanceOf([p1]), U(1000));
    assert.equal(await ngn.read.balanceOf([owner]), before - U(1000));
    assert.equal(await router.read.refUsed([owner, r]), true);
    const events = await router.getEvents.Paid({}, { fromBlock: rc.blockNumber, toBlock: rc.blockNumber });
    assert.equal(events.length, 1);
    assert.equal(events[0].args.amount, U(1000));
    assert.equal(getAddress(events[0].args.payee!), getAddress(p1));
  });

  it("refuses a payee that is not on the allowlist, and one that was removed", async () => {
    const { router, ngn } = c;
    await expectRevert(router.write.pay([ngn.address, other, U(10), ref("np")], { account: owner }), "NotPayee");
    await router.write.setPayee([p2, false], { account: owner });
    await expectRevert(router.write.pay([ngn.address, p2, U(10), ref("np2")], { account: owner }), "NotPayee");
    await router.write.setPayee([p2, true], { account: owner });
    await router.write.pay([ngn.address, p2, U(10), ref("np3")], { account: owner });
  });

  it("refuses zero amounts, unknown tokens and repeated references (a refused tx does not burn its reference)", async () => {
    const { router, ngn, usdt } = c;
    await expectRevert(router.write.pay([ngn.address, p1, 0n, ref("z")], { account: owner }), "ZeroAmount");
    await expectRevert(router.write.pay([usdt.address, p1, 1n, ref("tk")], { account: owner }), "TokenNotAllowed"); // usdt only has a RELEASE limit
    await expectRevert(router.write.pay([ngn.address, p1, U(500_001), ref("big")], { account: owner }), "OverPerTxLimit");
    assert.equal(await router.read.refUsed([owner, ref("big")]), false, "a refused payment must not consume its reference");
    await router.write.pay([ngn.address, p1, U(5), ref("dupe")], { account: owner });
    await expectRevert(router.write.pay([ngn.address, p1, U(5), ref("dupe")], { account: owner }), "RefAlreadyUsed");
  });

  it("enforces the per-UTC-day cap and resets on the next day; a cap boundary payment is allowed", async () => {
    const { router, ngn } = await setup();
    const t0 = await networkHelpers.time.latest();
    const nextMidnight = (Math.floor(t0 / DAY) + 1) * DAY;
    await networkHelpers.time.setNextBlockTimestamp(nextMidnight + 100); // early in a fresh UTC day
    await router.write.pay([ngn.address, p1, U(500_000), ref("d1")], { account: owner });
    await router.write.pay([ngn.address, p1, U(500_000), ref("d2")], { account: owner }); // exactly at the 1,000,000 cap
    await expectRevert(router.write.pay([ngn.address, p1, 1n, ref("d3")], { account: owner }), "OverDailyLimit");
    const [left] = await router.read.remainingToday([owner, ngn.address]);
    assert.equal(left, 0n);
    await networkHelpers.time.setNextBlockTimestamp(nextMidnight + DAY + 5); // next UTC day
    await router.write.pay([ngn.address, p1, U(500_000), ref("d4")], { account: owner });
  });

  it("stops at expiry and resumes when the owner extends it", async () => {
    const { router, ngn } = await setup();
    const p = await router.read.policy([owner]);
    await networkHelpers.time.setNextBlockTimestamp(Number(p[1]) - 5);
    await router.write.pay([ngn.address, p1, U(1), ref("e1")], { account: owner });
    await networkHelpers.time.setNextBlockTimestamp(Number(p[1]) + 1);
    await expectRevert(router.write.pay([ngn.address, p1, U(1), ref("e2")], { account: owner }), "Expired");
    await router.write.configure([desk, BigInt(Number(p[1]) + 10 * DAY)], { account: owner });
    await router.write.pay([ngn.address, p1, U(1), ref("e3")], { account: owner });
  });

  it("expiry is exclusive: usable one second before expiresAt, refused at exactly expiresAt", async () => {
    const { router, ngn } = await setup();
    const exp = Number((await router.read.policy([owner]))[1]);
    await networkHelpers.time.setNextBlockTimestamp(exp - 1);
    await router.write.pay([ngn.address, p1, U(1), ref("x1")], { account: owner });
    await networkHelpers.time.setNextBlockTimestamp(exp);
    await expectRevert(router.write.pay([ngn.address, p1, U(1), ref("x2")], { account: owner }), "Expired");
    await networkHelpers.time.setNextBlockTimestamp(exp);
    await expectRevert(router.write.release([ngn.address, U(1), ref("x3")], { account: owner }), "Expired");
  });

  it("the owner can pause and unpause instantly", async () => {
    const { router, ngn } = await setup();
    await router.write.setPaused([true], { account: owner });
    assert.equal(await router.read.isActive([owner]), false);
    await expectRevert(router.write.pay([ngn.address, p1, U(1), ref("p1")], { account: owner }), "PausedByOwner");
    await expectRevert(router.write.release([ngn.address, U(1), ref("p2")], { account: owner }), "PausedByOwner");
    await router.write.setPaused([false], { account: owner });
    await router.write.pay([ngn.address, p1, U(1), ref("p3")], { account: owner });
  });

  it("payBatch pays everyone or no one, and checks the daily cap across the whole batch", async () => {
    const { router, ngn } = await setup();
    const b1 = p1Balance(ngn);
    await router.write.payBatch([ngn.address, [p1, p2], [U(100), U(200)], [ref("b1"), ref("b2")]], { account: owner });
    assert.equal(await ngn.read.balanceOf([p2]), U(200));
    // second item is not a payee: nothing is paid, nothing is burnt
    await expectRevert(router.write.payBatch([ngn.address, [p1, other], [U(100), U(100)], [ref("b3"), ref("b4")]], { account: owner }), "NotPayee");
    assert.equal(await router.read.refUsed([owner, ref("b3")]), false);
    assert.equal(await ngn.read.balanceOf([p1]), (await b1) + U(100));
    // cap across the batch: 3 x 400k > 1M
    await expectRevert(router.write.payBatch([ngn.address, [p1, p1, p1], [U(400_000), U(400_000), U(400_000)], [ref("c1"), ref("c2"), ref("c3")]], { account: owner }), "OverDailyLimit");
    await expectRevert(router.write.payBatch([ngn.address, [p1], [1n, 2n], [ref("m1")]], { account: owner }), "LengthMismatch");
  });
});

async function p1Balance(t: { read: { balanceOf: (a: [Address]) => Promise<bigint> } }) { return t.read.balanceOf([p1]); }

describe("PayoutRouter: release to the desk", () => {
  it("releases only to the configured desk, within release limits (separate from payout limits)", async () => {
    const { router, usdt } = await setup();
    await router.write.release([usdt.address, U(300), ref("r1")], { account: owner });
    assert.equal(await usdt.read.balanceOf([desk]), U(300));
    await expectRevert(router.write.release([usdt.address, U(301), ref("r2")], { account: owner }), "OverPerTxLimit");
    await expectRevert(router.write.release([usdt.address, U(201), ref("r3")], { account: owner }), "OverDailyLimit"); // 300 + 201 > 500
    await router.write.release([usdt.address, U(200), ref("r4")], { account: owner });
    await expectRevert(router.write.release([usdt.address, 1n, ref("r5")], { account: owner }), "OverDailyLimit");
    await expectRevert(router.write.release([usdt.address, 0n, ref("r6")], { account: owner }), "ZeroAmount");
    const [, rel] = await router.read.remainingToday([owner, usdt.address]);
    assert.equal(rel, 0n);
  });

  it("a release with no allowance fails safely and burns nothing", async () => {
    const { router, usdt } = await setup();
    await usdt.write.approve([router.address, 0n], { account: owner });
    await expectRevert(router.write.release([usdt.address, U(10), ref("na")], { account: owner }), "TransferFailed");
    assert.equal(await router.read.refUsed([owner, ref("na")]), false);
  });
});

describe("PayoutRouter: owners are isolated", () => {
  it("another owner's config and allowances grant nothing", async () => {
    const { router, ngn } = await setup();
    // owner2 never configured: cannot use owner's payees even though they exist for `owner`
    await ngn.write.mint([owner2, U(1000)]);
    await ngn.write.approve([router.address, U(1000)], { account: owner2 });
    await expectRevert(router.write.pay([ngn.address, p1, U(1), ref("i1")], { account: owner2 }), "NotConfigured");
    // configure owner2 with their own payee only
    const now = await networkHelpers.time.latest();
    await router.write.configure([desk, BigInt(now + DAY)], { account: owner2 });
    await router.write.setPayLimit([ngn.address, U(1000), U(1000)], { account: owner2 });
    await expectRevert(router.write.pay([ngn.address, p1, U(1), ref("i2")], { account: owner2 }), "NotPayee");
    await router.write.setPayee([other, true], { account: owner2 });
    await router.write.pay([ngn.address, other, U(1), ref("i3")], { account: owner2 });
    // the same ref is independent per owner
    await router.write.pay([ngn.address, p1, U(1), ref("i3")], { account: owner });
    // a stranger cannot spend owner's funds: msg.sender is the owner namespace and the allowance is the stranger's own (zero)
    await router.write.configure([desk, BigInt(now + DAY)], { account: other });
    await router.write.setPayLimit([ngn.address, U(1000), U(1000)], { account: other });
    await router.write.setPayee([p1, true], { account: other });
    await expectRevert(router.write.pay([ngn.address, p1, U(1), ref("i4")], { account: other }), "TransferFailed");
  });
});

describe("PayoutRouter: token quirks", () => {
  it("works with a token whose transferFrom returns nothing (USDT-style)", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const tok = await viem.deployContract("NoReturnToken");
    const now = await networkHelpers.time.latest();
    await router.write.configure([desk, BigInt(now + DAY)], { account: owner });
    await router.write.setPayee([p1, true], { account: owner });
    await router.write.setPayLimit([tok.address, 100n, 100n], { account: owner });
    await tok.write.mint([owner, 100n]);
    await tok.write.approve([router.address, 100n], { account: owner });
    await router.write.pay([tok.address, p1, 60n, ref("nr")], { account: owner });
    assert.equal(await tok.read.balanceOf([p1]), 60n);
  });

  it("rejects a token that returns false, and an address with no code", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const f = await viem.deployContract("FalseToken");
    const now = await networkHelpers.time.latest();
    await router.write.configure([desk, BigInt(now + DAY)], { account: owner });
    await router.write.setPayee([p1, true], { account: owner });
    await router.write.setPayLimit([f.address, 100n, 100n], { account: owner });
    await router.write.setPayLimit([other, 100n, 100n], { account: owner }); // an EOA "token"
    await expectRevert(router.write.pay([f.address, p1, 1n, ref("f1")], { account: owner }), "TransferFailed");
    await expectRevert(router.write.pay([other, p1, 1n, ref("f2")], { account: owner }), "TransferFailed");
  });
});

describe("PayoutRouter: a hostile token cannot re-enter or double-spend", () => {
  it("state is written BEFORE the token is called, and a call back into the router gets nothing", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const tok = await viem.deployContract("ReentrantToken");
    const now = await networkHelpers.time.latest();
    await router.write.configure([desk, BigInt(now + DAY)], { account: owner });
    await router.write.setPayee([p1, true], { account: owner });
    await router.write.setPayLimit([tok.address, 100n, 100n], { account: owner });
    await tok.write.mint([owner, 1_000n]);
    await tok.write.approve([router.address, 1_000n], { account: owner });
    const r = ref("reenter");
    await tok.write.arm([router.address, owner, p1, r]);

    await router.write.pay([tok.address, p1, 60n, r], { account: owner });

    assert.equal(await tok.read.attempted(), true, "the hostile hook ran in the middle of the payout");
    assert.equal(await tok.read.refBurnedDuringTransfer(), true, "the reference was already burned when the token was called");
    assert.equal(await tok.read.spentDuringTransfer(), 60n, "the daily counter was already updated when the token was called");
    assert.equal(await tok.read.reentryReverted(), true, "the token calling the router back as itself is refused");
    assert.equal(await tok.read.balanceOf([p1]), 60n, "the payee received exactly one payment");
    assert.equal(await tok.read.balanceOf([owner]), 940n);
    assert.equal(await tok.read.balanceOf([tok.address]), 0n, "the token contract itself gained nothing");
    await expectRevert(router.write.pay([tok.address, p1, 60n, r], { account: owner }), "RefAlreadyUsed");
  });
});

describe("PayoutRouter: numeric extremes", () => {
  it("an absurd amount is refused by the limits, and limits at the uint128 ceiling neither overflow nor wrap", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const tok = await viem.deployContract("MockERC20", ["BIG", 18]);
    const now = await networkHelpers.time.latest();
    const MAX128 = 2n ** 128n - 1n;
    await router.write.configure([desk, BigInt(now + DAY)], { account: owner });
    await router.write.setPayee([p1, true], { account: owner });
    await router.write.setPayLimit([tok.address, MAX128, MAX128], { account: owner });
    await tok.write.mint([owner, MAX128 + 10n]);
    await tok.write.approve([router.address, 2n ** 256n - 1n], { account: owner });
    await expectRevert(router.write.pay([tok.address, p1, 2n ** 256n - 1n, ref("huge")], { account: owner }), "OverPerTxLimit");
    await expectRevert(router.write.pay([tok.address, p1, MAX128 + 1n, ref("huge2")], { account: owner }), "OverPerTxLimit");
    await router.write.pay([tok.address, p1, MAX128, ref("ceiling")], { account: owner });
    assert.equal(await tok.read.balanceOf([p1]), MAX128);
    await expectRevert(router.write.pay([tok.address, p1, 1n, ref("one-more")], { account: owner }), "OverDailyLimit");
    assert.equal((await router.read.remainingToday([owner, tok.address]))[0], 0n);
  });

  it("an 18-decimal token and a 2-decimal token are limited in their own base units, with no hidden 6-decimal assumption", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const wei18 = await viem.deployContract("MockERC20", ["W18", 18]);
    const cent2 = await viem.deployContract("MockERC20", ["C2", 2]);
    const now = await networkHelpers.time.latest();
    await router.write.configure([desk, BigInt(now + DAY)], { account: owner });
    await router.write.setPayee([p1, true], { account: owner });
    const E18 = 10n ** 18n;
    await router.write.setPayLimit([wei18.address, 5n * E18, 10n * E18], { account: owner });
    await router.write.setPayLimit([cent2.address, 500n, 1_000n], { account: owner }); // $5 per payout, $10 per day at 2 decimals
    await wei18.write.mint([owner, 100n * E18]); await cent2.write.mint([owner, 100_000n]);
    await wei18.write.approve([router.address, 100n * E18], { account: owner }); await cent2.write.approve([router.address, 100_000n], { account: owner });
    await router.write.pay([wei18.address, p1, 5n * E18, ref("w1")], { account: owner });
    await expectRevert(router.write.pay([wei18.address, p1, 5n * E18 + 1n, ref("w2")], { account: owner }), "OverPerTxLimit");
    await router.write.pay([cent2.address, p1, 500n, ref("c1")], { account: owner });
    await router.write.pay([cent2.address, p1, 500n, ref("c2")], { account: owner });
    await expectRevert(router.write.pay([cent2.address, p1, 1n, ref("c3")], { account: owner }), "OverDailyLimit");
  });
});

describe("PayoutRouter: an ERC-8021 attribution suffix on the calldata is harmless", () => {
  it("release, pay and payBatch work with the suffix appended, and the suffix decodes back", async () => {
    const { toDataSuffix, fromDataSuffix } = await import("@celo/attribution-tags");
    const { encodeFunctionData, concat } = await import("viem");
    const { routerAbi } = await import("../../src/core/routerAbi.js");
    const { router, usdt, ngn } = await setup();
    const suffix = toDataSuffix("celo_testtag00001");
    const send = async (functionName: "release" | "pay" | "payBatch", args: unknown[]) => {
      const data = concat([encodeFunctionData({ abi: routerAbi, functionName, args } as never), suffix]);
      assert.deepEqual(fromDataSuffix(data)?.codes, ["celo_testtag00001"]);
      const pub = await viem.getPublicClient();
      const hash = await ownerW.sendTransaction({ to: router.address, data });
      assert.equal((await pub.waitForTransactionReceipt({ hash })).status, "success", functionName);
    };
    await send("release", [usdt.address, U(10), ref("t1")]);
    await send("pay", [ngn.address, p1, U(5), ref("t2")]);
    await send("payBatch", [ngn.address, [p1, p2], [U(1), U(2)], [ref("t3"), ref("t4")]]);
    assert.equal(await usdt.read.balanceOf([desk]), U(10));
    assert.equal(await ngn.read.balanceOf([p2]), U(2));
  });
});

describe("PayoutRouter: ABI used by the app matches the compiled contract", () => {
  it("every function and event in src/core/routerAbi.ts exists in the artifact with identical signatures", async () => {
    const { routerAbi } = await import("../../src/core/routerAbi.js");
    const artifact = await (await import("hardhat")).artifacts.readArtifact("PayoutRouter");
    const sig = (i: { type: string; name?: string; inputs?: readonly { type: string }[] }) => `${i.type}:${i.name}(${(i.inputs ?? []).map((x) => x.type).join(",")})`;
    const have = new Set((artifact.abi as { type: string; name?: string; inputs?: { type: string }[] }[]).map(sig));
    for (const item of routerAbi as readonly { type: string; name?: string; inputs?: readonly { type: string }[] }[]) {
      assert.ok(have.has(sig(item)), `app ABI has ${sig(item)} which the contract does not`);
    }
  });
});
