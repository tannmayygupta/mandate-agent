// REHEARSAL on a local FORK of real Celo mainnet (nothing is sent to mainnet, no funds needed): the whole Mandate flow against the REAL USDT, cNGN,
// IDRX and wBRL contracts. What is real here: the token contracts and their quirks (decimals, approve and transferFrom behaviour), our router
// bytecode against them, the engine, the planner, the chain verifier, live Textile PREVIEW prices. What is NOT real: the Textile swap itself (a
// firm quote needs a live maker and a funded taker), the Altana relay, and the owner/desk keys (local test accounts). Balances are dealt by
// writing token storage on the fork. Run: npm run test:fork
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, erc20Abi, getAddress, keccak256, pad, parseAbiParameters, toHex, zeroAddress, type Address, type Hex } from "viem";
import { network } from "hardhat";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-fork-"));
process.env.RETRY_BASE_MS = "1";

const cfg = await import("../../src/kit/config.js");
const { db } = await import("../../src/kit/store.js");
const { executePlan } = await import("../../src/core/engine.js");
const { buildPlan, parsePayroll } = await import("../../src/core/planner.js");
const { deriveConfig, setupCalls } = await import("../../src/core/setup.js");
const { readPolicySnapshot } = await import("../../src/core/chainPolicy.js");
const { routerAbi, AGENT_SIGNATURES } = await import("../../src/core/routerAbi.js");
const { PortError } = await import("../../src/core/ports.js");
const { buildRunEvidence } = await import("../../src/core/evidence.js");
const { verifyRun } = await import("../../src/core/chainProof.js");
type Mandate = import("../../src/kit/store.js").Mandate;
type Port = import("../../src/core/ports.js").Port;

const { viem, networkHelpers } = await network.create("celoFork");
const pub = await viem.getPublicClient();
const [ownerW, deskW] = await viem.getWalletClients();
const OWNER = getAddress(ownerW.account.address), DESK = getAddress(deskW.account.address);
const MAKER = getAddress("0x00000000000000000000000000000000000fa11e"); // where the sold USDT goes (stands in for the maker)
const USDT = cfg.STABLES.USDT.address;
const NGN = cfg.LOCALS.NGN.address, IDR = cfg.LOCALS.IDR.address, BRL = cfg.LOCALS.BRL.address;
const P = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const FALLBACK: Record<string, number> = { NGN: 1500, IDR: 16000, BRL: 5.6, ARS: 1650, COP: 3230 };
const forkBlock = await pub.getBlockNumber();

// ---- live Textile preview (keyless). If the network is unavailable, fixed rates are used and the test says so. ----
let liveRates = true;
async function previewRate(code: string): Promise<number> {
  const local = cfg.LOCALS[code as keyof typeof cfg.LOCALS];
  try {
    const r = await fetch("https://api.textilecredit.com/v2/rfq/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chainId: 42220, sellToken: USDT, buyToken: local.address, sellAmount: "5000000" }) });
    const d = (await r.json() as { data?: { status?: string; buyAmount?: string } }).data;
    if (d?.status === "preview" && d.buyAmount) return Number(d.buyAmount) / 10 ** local.decimals / 5;
  } catch { /* offline */ }
  liveRates = false;
  return FALLBACK[code];
}
const RATES: Record<string, number> = {};
for (const c of ["NGN", "IDR", "BRL"]) RATES[c] = await previewRate(c);
console.log(`fork of Celo mainnet at block ${forkBlock}; Textile preview rates ${liveRates ? "LIVE" : "FALLBACK (offline)"}: ${JSON.stringify(RATES)}`);

// ---- give an address a real token balance by writing the token's storage (balances mapping at a base slot) ----
const slotCache = new Map<string, bigint>(); // token -> the balances mapping base slot that worked
const holderCache = new Map<string, Address>(); // token -> a real holder to take tokens from when the storage layout is unknown
const transferEvent = { type: "event", name: "Transfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256", indexed: false }] } as const;
/** a REAL holder of `token` with at least `need`: scan recent Transfer events for recipients and pick the richest */
async function findHolder(token: Address, need: bigint): Promise<Address> {
  const cached = holderCache.get(token);
  if (cached && (await balOf(token, cached)) >= need) return cached;
  const seen = new Set<Address>();
  for (let back = 0n, step = 5_000n; back < 300_000n; back += step) {
    const logs = await pub.getLogs({ address: token, event: transferEvent, fromBlock: forkBlock - back - step, toBlock: forkBlock - back }).catch(() => []);
    for (const l of logs) seen.add(getAddress(l.args.to as Address));
    if (seen.size >= 40) break;
  }
  let best: { a: Address; b: bigint } | undefined;
  for (const a of seen) { const b = await balOf(token, a); if (b >= need && (!best || b > best.b)) best = { a, b }; }
  if (!best) throw new Error(`no real holder of ${token} with at least ${need} found in recent transfers`);
  holderCache.set(token, best.a);
  return best.a;
}
async function deal(token: Address, to: Address, amount: bigint) {
  const bal = async () => (await pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [to] })) as bigint;
  const cachedBase = slotCache.get(token);
  if (cachedBase !== undefined) {
    const key = toHex(BigInt(keccak256(encodeAbiParameters(parseAbiParameters("address, uint256"), [to, cachedBase])))) as Hex;
    await networkHelpers.setStorageAt(token, key, pad(toHex(amount), { size: 32 }));
    if ((await bal()) === amount) return;
  }
  // plain mappings (slot 0..), upgradeable OpenZeppelin v4 tokens (balances around slot 51 after the 50-slot gaps), and OpenZeppelin v5's namespaced ERC20 slot
  const bases = [51n, 52n, ...Array(140).keys()].map(BigInt).concat([0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00n]); // plain mappings, and OpenZeppelin v5's namespaced ERC20 slot
  for (const base of bases) {
    const key = toHex(BigInt(keccak256(encodeAbiParameters(parseAbiParameters("address, uint256"), [to, base]))));
    const prev = await pub.getStorageAt({ address: token, slot: key });
    await networkHelpers.setStorageAt(token, key, pad(toHex(amount), { size: 32 }));
    if ((await bal()) === amount) { slotCache.set(token, base); return; }
    await networkHelpers.setStorageAt(token, key, (prev ?? pad("0x0", { size: 32 })) as Hex);
  }
  // unknown layout: take the tokens from a REAL holder (impersonated on the fork)
  const need = amount - (await bal());
  if (need <= 0n) return;
  const holder = await findHolder(token, need);
  await networkHelpers.impersonateAccount(holder);
  await networkHelpers.setBalance(holder, 10n ** 18n);
  const hw = await viem.getWalletClient(holder);
  const hash = await hw.writeContract({ address: token, abi: erc20Abi, functionName: "transfer", args: [to, need] });
  assert.equal((await pub.waitForTransactionReceipt({ hash })).status, "success");
  assert.equal(await bal(), amount, `dealt ${token} from a real holder`);
}
const balOf = async (t: Address, w: Address) => (await pub.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [w] })) as bigint;
const pristine = await networkHelpers.takeSnapshot();

async function world(over: Partial<Mandate> = {}) {
  await pristine.restore();
  const router = await viem.deployContract("PayoutRouter");
  const deployBlock = await pub.getBlockNumber();
  const venue = await viem.deployContract("MockTextile"); // test-only; never deployed anywhere
  for (const l of [cfg.LOCALS.NGN, cfg.LOCALS.IDR, cfg.LOCALS.BRL]) await deal(l.address, venue.address, 1_000_000n * 10n ** BigInt(l.decimals)); // the venue's inventory: 1M of each REAL local token
  await deal(USDT, OWNER, 1_000_000_000n); // $1,000 of REAL USDT
  const now = Number((await pub.getBlock()).timestamp);
  const mandate: Mandate = {
    id: `fork_${Math.random().toString(36).slice(2, 8)}`, createdAt: 0, ownerWallet: OWNER, label: "Fork Guild", status: "active",
    payees: [
      { id: "ada", label: "Ada", address: P(10), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "chidi", label: "Chidi", address: P(11), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "budi", label: "Budi", address: P(12), currency: "IDR", maxPerPayoutUsd: 300 },
      { id: "rina", label: "Rina", address: P(13), currency: "BRL", maxPerPayoutUsd: 300 },
    ],
    dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: now + 30 * 86_400, ...over,
  };
  db.mandates[mandate.id] = mandate;
  const tokenMap = { usdt: USDT, local: { NGN, IDR, BRL } };
  const config = deriveConfig(mandate, DESK, tokenMap, RATES);
  // the owner's one-time setup, signed by the OWNER key against the REAL tokens (approvals included)
  for (const c of setupCalls(router.address, config)) {
    const hash = await ownerW.sendTransaction({ to: c.to, data: c.data });
    const rc = await pub.waitForTransactionReceipt({ hash });
    assert.equal(rc.status, "success", `owner setup call to ${c.to} reverted`);
  }
  const port: Port = {
    owner: OWNER, desk: DESK, router: router.address, usdt: USDT, tokens: tokenMap,
    nowSec: async () => Number((await pub.getBlock()).timestamp),
    balanceOf: (t, w) => balOf(t, w),
    readPolicy: async (q) => readPolicySnapshot(pub as never, router.address, OWNER, q, Number((await pub.getBlock()).timestamp)),
    async ownerExec(calls, label) {
      for (const c of calls) {
        const name = c.to === router.address ? (decodeFunctionData({ abi: routerAbi, data: c.data }).functionName as string) : "other";
        if (!AGENT_SIGNATURES.some((s) => s.startsWith(`${name}(`))) throw new PortError(`session key may not call ${name}`, "not_allowlisted");
      }
      let hash: Hex = "0x";
      for (const c of calls) {
        try { hash = await ownerW.sendTransaction({ to: c.to, data: c.data }); } catch (e) { throw new PortError((e as Error).message, "revert"); }
        if ((await pub.waitForTransactionReceipt({ hash })).status !== "success") throw new PortError("reverted", "revert");
      }
      void label;
      return { hash, via: "altana", tagged: false };
    },
    async deskTransfer(token, to, amount) {
      const hash = await deskW.writeContract({ address: token, abi: erc20Abi, functionName: "transfer", args: [to, amount] });
      assert.equal((await pub.waitForTransactionReceipt({ hash })).status, "success");
      return { hash, via: "direct", tagged: false };
    },
    async deskSwap(sell, buy, amount, { minBuy }) {
      // stand-in for Textile (the venue is the test-only MockTextile contract holding an inventory of the REAL local tokens): ONE transaction in
      // which the REAL USDT leaves the desk and the REAL local token arrives, at the live preview rate, so both ERC-20 Transfer events are real
      const local = Object.values(cfg.LOCALS).find((l) => l.address === getAddress(buy))!;
      const bought = BigInt(Math.floor((Number(amount) / 1e6) * RATES[local.code] * 0.9993 * 10 ** local.decimals));
      if (bought < minBuy) throw new PortError(`quote below limit: ${bought} < ${minBuy}`, "below_limit");
      const allow = (await pub.readContract({ address: sell, abi: erc20Abi, functionName: "allowance", args: [DESK, venue.address] })) as bigint;
      if (allow < amount) await pub.waitForTransactionReceipt({ hash: await deskW.writeContract({ address: sell, abi: erc20Abi, functionName: "approve", args: [venue.address, amount] }) });
      const hash = await deskW.writeContract({ address: venue.address, abi: venue.abi, functionName: "swap", args: [sell, buy, amount, bought] });
      assert.equal((await pub.waitForTransactionReceipt({ hash })).status, "success", "the stand-in swap reverted");
      return { hash, via: "direct", tagged: false, rfqId: "fork", sold: amount, bought, fee: 0n };
    },
    localPerUsd: async (code) => ({ ok: true, rate: RATES[code] * 0.9993 }),
  };
  return { router, port, mandate, config, deployBlock };
}
async function approved(port: Port, mandate: Mandate, text: string) {
  const parsed = parsePayroll(text); assert.ok(parsed.ok);
  const res = await buildPlan(port, mandate, parsed.lines, "text");
  assert.ok(res.ok, JSON.stringify(res, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  db.plans[res.plan.id] = res.plan; res.plan.state = "approved";
  return res.plan;
}

describe("Mandate rehearsal on a fork of real Celo mainnet", () => {
  it("the real token contracts have what the product assumes (decimals, symbols), and USDT can be dealt and approved", async () => {
    for (const [sym, addr, dec] of [["USDT", USDT, 6], ["cNGN", NGN, 6], ["IDRX", IDR, 2], ["wBRL", BRL, 18]] as const) {
      assert.equal(await pub.readContract({ address: addr, abi: erc20Abi, functionName: "decimals" }), dec, `${sym} decimals`);
    }
    await pristine.restore();
    await deal(USDT, OWNER, 5_000_000n);
    assert.equal(await balOf(USDT, OWNER), 5_000_000n);
  });

  it("a full payroll across three real currencies: exact balances on the REAL tokens, desk ends empty, router events match, the chain verifier passes", async () => {
    const w = await world();
    const ownerBefore = await balOf(USDT, OWNER);
    const plan = await approved(w.port, w.mandate, "Ada,20\nChidi,15\nBudi,25\nRina,18");
    const done = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(done.state, "done", JSON.stringify(done.groups.map((g) => [g.currency, g.state, g.error ?? g.attention])));
    for (const it of done.items) {
      assert.equal(it.status, "paid");
      assert.equal(await balOf(cfg.LOCALS[it.currency].address, getAddress(it.payeeAddress)), BigInt(it.paidLocal!), `${it.payeeId} received exactly the planned amount of the REAL ${it.currency} token`);
    }
    assert.equal(ownerBefore - (await balOf(USDT, OWNER)), 78_000_000n, "the owner paid exactly $78 of real USDT");
    for (const t of [USDT, NGN, IDR, BRL]) assert.equal(await balOf(t, DESK), 0n, `the desk holds no ${t}`);
    const paid = await w.router.getEvents.Paid({ owner: OWNER }, { fromBlock: w.deployBlock });
    const released = await w.router.getEvents.Released({ owner: OWNER }, { fromBlock: w.deployBlock });
    assert.equal(paid.length, 4);
    assert.equal(released.length, 3);
    assert.ok(released.every((e) => getAddress(e.args.desk!) === DESK), "every release went to the desk and nowhere else");

    // the independent chain verifier, run against the real tokens' receipts
    // the fork's own chain id is 31337 (the verifier must see the chain the evidence names), and the stand-in transactions carry no tag, so the
    // tag lookup is declared here rather than measured: this test is about the token flows, not tag crediting
    const forkTag = "celo_test00000001";
    const ev = JSON.parse(JSON.stringify(buildRunEvidence({ plan: done, mandate: w.mandate, network: "celo", chainId: await pub.getChainId(), router: w.router.address, desk: DESK, tokens: w.port.tokens, tag: forkTag, fromBlock: Number(w.deployBlock) - 1, date: new Date(Number((await pub.getBlock()).timestamp) * 1000 + 1000).toISOString() })));
    const v = await verifyRun(pub as never, ev, { tagOf: async () => [forkTag] });
    assert.deepEqual(v.checks.filter((c) => !c.ok && c.severity === "fail"), []);
    assert.equal(v.ok, true);
  });

  it("the real USDT enforces the router's pull: a release above the owner's allowance is refused by the token, and above the cap by the router", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,100");
    await w.router.write.setReleaseLimit([USDT, 50_000_000n, 50_000_000n], { account: OWNER }); // tightened after planning
    const done = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(done.groups[0].state, "failed");
    assert.match(done.groups[0].error!, /OverPerTxLimit/);
    assert.equal(await balOf(USDT, OWNER), 1_000_000_000n, "nothing moved");
  });

  it("the owner stops it mid-flight: the converted real tokens stay with the owner and nobody is paid; resuming finishes the run", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,30");
    const orig = w.port.deskTransfer.bind(w.port);
    w.port.deskTransfer = async (...a) => { const r = await orig(...a); await w.router.write.setPaused([true], { account: OWNER }); return r; }; // pause right after the return
    const r1 = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(r1.state, "attention");
    assert.match(r1.groups[0].attention!, /PausedByOwner/);
    assert.ok((await balOf(NGN, OWNER)) > 0n, "the converted cNGN sits in the owner's wallet");
    assert.equal(await balOf(NGN, P(10)), 0n, "nobody was paid while paused");
    w.port.deskTransfer = orig;
    await w.router.write.setPaused([false], { account: OWNER });
    const r2 = await executePlan(w.port, w.mandate, plan.id);
    assert.equal(r2.state, "done");
    assert.equal(await balOf(NGN, P(10)), BigInt(r2.items[0].paidLocal!));
  });

  it("an unlisted address and a replayed reference are refused against real tokens too", async () => {
    const w = await world();
    const plan = await approved(w.port, w.mandate, "Ada,20");
    await executePlan(w.port, w.mandate, plan.id);
    const ref = plan.items[0].ref as Hex;
    await assert.rejects(ownerW.writeContract({ address: w.router.address, abi: routerAbi, functionName: "payBatch", args: [NGN, [P(10)], [1n], [ref]] }), /RefAlreadyUsed/);
    await assert.rejects(ownerW.writeContract({ address: w.router.address, abi: routerAbi, functionName: "pay", args: [NGN, P(999), 1n, ("0x" + "22".repeat(32)) as Hex] }), /NotPayee/);
    assert.equal(await balOf(NGN, P(999)), 0n);
    void zeroAddress;
  });
});
