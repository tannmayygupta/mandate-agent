// LivePort.deskSwap must account with what the CHAIN delivered (the desk's balance change), never with the quote.
// The desk wallet and the balance reads are fakes; the network is never touched (the RPC URL below is unroutable on purpose).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { getAddress, type Address, type Hex } from "viem";
import { celo } from "viem/chains";

process.env.SETTLE_POLL_MS = "1";
const cfg = await import("../src/kit/config.js");
const { LivePort } = await import("../src/live/livePort.js");
const { PortError } = await import("../src/core/ports.js");
type DeskWallet = import("../src/live/livePort.js").DeskWallet;

const USDT = cfg.STABLES.USDT.address, NGN = cfg.LOCALS.NGN.address;
const DESK = getAddress("0x00000000000000000000000000000000000de5c0"), OWNER = getAddress("0x000000000000000000000000000000000000a001");
const ROUTER = getAddress("0x0000000000000000000000000000000000007007");
const H = ("0x" + "ab".repeat(32)) as Hex;

class TestPort extends LivePort {
  bal = new Map<string, bigint>();
  /** balance reads that return the OLD value this many times before the new one shows (a lagging RPC) */
  stale = 0;
  private snapshot = new Map<string, bigint>();
  override async balanceOf(token: Address, who: Address) {
    const k = `${token}|${who}`;
    if (this.stale > 0) { this.stale--; return this.snapshot.get(k) ?? 0n; }
    return this.bal.get(k) ?? 0n;
  }
  freeze() { this.snapshot = new Map(this.bal); }
}

function make(swap: DeskWallet["swap"]) {
  const desk: DeskWallet = { address: DESK, transfer: async () => ({ hash: H }), swap, localPerUsd: async () => ({ ok: true, rate: 1500 }) };
  const net = { chain: celo, chainId: 42220, rpcUrl: "http://127.0.0.1:9", router: ROUTER, tokens: { usdt: USDT, local: { NGN } }, countsForHackathon: false } as never;
  const port = new TestPort({ net, client: {} as never, session: {} as never, ownerWallet: OWNER, desk });
  port.bal.set(`${USDT}|${DESK}`, 100_000_000n);
  return port;
}

describe("LivePort.deskSwap accounts with the chain, not the quote", () => {
  test("the quote says one thing, the chain delivers another: the engine gets the chain's numbers", async () => {
    let port!: TestPort;
    port = make(async () => {
      // the venue's quote claims 100 USDT sold for 150,000 NGN, but the chain moved 99.9 USDT and delivered 149,800 NGN
      port.bal.set(`${USDT}|${DESK}`, 100_000_000n - 99_900_000n);
      port.bal.set(`${NGN}|${DESK}`, 149_800_000_000n);
      return { rfqId: "rfq1", hash: H, sold: 100_000_000n, bought: 150_000_000_000n, fee: 70_000n };
    });
    const out = await port.deskSwap(USDT, NGN, 100_000_000n, { minBuy: 1n });
    assert.equal(out.sold, 99_900_000n, "sold = the desk's USDT balance change");
    assert.equal(out.bought, 149_800_000_000n, "bought = the desk's NGN balance change, not the quote's 150,000");
    assert.equal(out.hash, H);
    assert.equal(out.rfqId, "rfq1");
  });

  test("a lagging RPC is waited out: stale reads do not become zeros or quote numbers", async () => {
    let port!: TestPort;
    port = make(async () => {
      port.freeze(); // reads keep returning the pre-swap balances for a few calls
      port.bal.set(`${USDT}|${DESK}`, 0n); port.bal.set(`${NGN}|${DESK}`, 149_800_000_000n);
      port.stale = 6;
      return { rfqId: "rfq2", hash: H, sold: 1n, bought: 1n, fee: 0n }; // deliberately absurd quote numbers
    });
    const out = await port.deskSwap(USDT, NGN, 100_000_000n, { minBuy: 1n });
    assert.equal(out.sold, 100_000_000n);
    assert.equal(out.bought, 149_800_000_000n);
  });

  test("gas paid in USDT is not part of the sale: sold never exceeds what the swap was given", async () => {
    let port!: TestPort;
    port = make(async () => {
      // the desk held 100.00 USDT, sold 99.90 and paid 0.02 USDT of gas (the fee-currency adapter): the balance fell by 99.92
      port.bal.set(`${USDT}|${DESK}`, 100_000_000n - 99_920_000n);
      port.bal.set(`${NGN}|${DESK}`, 149_800_000_000n);
      return { rfqId: "rfq5", hash: H, sold: 99_900_000n, bought: 149_800_000_000n, fee: 0n };
    });
    const out = await port.deskSwap(USDT, NGN, 99_910_000n, { minBuy: 1n }); // offered 99.91: a fall of 99.92 would be larger than the offer
    assert.equal(out.sold, 99_910_000n, "clamped to the amount offered, so the engine's 'venue took more than released' guard cannot fire after the swap ran");
  });

  test("the swap is mined but the desk balances never move: reported as unconfirmed, never guessed from the quote", async () => {
    const port = make(async () => ({ rfqId: "rfq3", hash: H, sold: 100_000_000n, bought: 150_000_000_000n, fee: 0n }));
    await assert.rejects(port.deskSwap(USDT, NGN, 100_000_000n, { minBuy: 1n }), (e: unknown) => {
      assert.ok(e instanceof PortError);
      assert.equal(e.code, "unconfirmed");
      assert.equal(e.retryable, false, "an unconfirmed swap must not be blindly retried");
      return true;
    });
  });

  test("a venue error before anything is mined surfaces as a retryable venue error", async () => {
    const port = make(async () => { throw new Error("venue error 502"); });
    await assert.rejects(port.deskSwap(USDT, NGN, 100_000_000n, { minBuy: 1n }), (e: unknown) => { assert.ok(e instanceof PortError); assert.equal(e.code, "venue"); assert.equal(e.retryable, true); return true; });
  });
});
