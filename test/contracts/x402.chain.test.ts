// x402 settled ON A (LOCAL) CHAIN with the REAL pieces: our paywall middleware with the exact mainnet parameters (USDT address, EIP-712 name,
// chain 42220, explicit price object, PayTo), the SDK's real buyer (signs an EIP-3009 authorization) and the SDK's real facilitator code
// (verifies and submits transferWithAuthorization to a token with the USDT domain). Only the facilitator's HTTP hop is bypassed.
// This proves money actually moves and replays/underfunded payers fail; it does NOT prove api.x402.celo.org (needs the seller key).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { network } from "hardhat";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme as ClientScheme } from "@x402/evm/exact/client";
import { ExactEvmScheme as FacilitatorScheme } from "@x402/evm/exact/facilitator";
import { toFacilitatorEvmSigner } from "@x402/evm";
import { x402Facilitator } from "@x402/core/facilitator";

process.env.SIM = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-x402-"));

const cfg = await import("../../src/kit/config.js");
const { createApp } = await import("../../src/app.js");
const { x402Gate, X402_ASSETS } = await import("../../src/gateway/x402.js");
const { simIdentityGate } = await import("../../src/gateway/identity.js");
const { PersonLimiter } = await import("../../src/gateway/limits.js");

const { viem, networkHelpers } = await network.create();
const pub = await viem.getPublicClient();
const [, , facilitatorWallet] = await viem.getWalletClients();
const USDT = cfg.STABLES.USDT.address;
const PAYTO = getAddress("0x00000000000000000000000000000000000009a1");
const PRICE = 10_000n; // $0.01

// the token at the REAL USDT address, with the real x402 domain
const template = await viem.deployContract("MockEip3009Token");
await networkHelpers.setCode(USDT, (await pub.getCode({ address: template.address }))! as Hex);
const token = await viem.getContractAt("MockEip3009Token", USDT);
const pristine = await networkHelpers.takeSnapshot();

// the facilitator: the SDK's real scheme on top of a viem signer
const signer = toFacilitatorEvmSigner({
  address: facilitatorWallet.account.address,
  readContract: (a: any) => pub.readContract(a),
  verifyTypedData: (a: any) => pub.verifyTypedData(a),
  writeContract: (a: any) => facilitatorWallet.writeContract(a),
  sendTransaction: (a: any) => facilitatorWallet.sendTransaction(a),
  waitForTransactionReceipt: (a: any) => pub.waitForTransactionReceipt(a),
  getCode: (a: any) => pub.getCode(a),
} as never);
const core = new x402Facilitator().register("eip155:42220", new FacilitatorScheme(signer));
const calls = { verify: 0, settle: 0 };
const facilitator = {
  getSupported: async () => core.getSupported(),
  verify: async (p: any, r: any) => { calls.verify++; return core.verify(p, r); },
  settle: async (p: any, r: any) => { calls.settle++; return core.settle(p, r); },
};

function appWithPaywall() {
  const payment = x402Gate({ net: "mainnet", payTo: PAYTO, priceBase: PRICE.toString(), path: "/x402/quote", description: "Indicative USD to local-currency quote", facilitator: facilitator as never });
  return createApp({ mode: "sim", network: "simulation", portFor: () => { throw new Error("unused"); }, gateway: { identity: simIdentityGate(), limiter: new PersonLimiter({}, { maxProposalsPerDay: 1, maxUsd6PerDay: 1n }), payment, rates: async () => ({ ok: true, rate: 1500 }) } });
}
function buyer(app: ReturnType<typeof appWithPaywall>) {
  const key = generatePrivateKey(), acct = privateKeyToAccount(key);
  const client = new x402Client();
  client.register("eip155:*", new ClientScheme(acct));
  const sent: { url: string; paymentHeader?: string }[] = [];
  const f = (async (i: any, init?: any) => {
    const req = new Request(i, init);
    sent.push({ url: req.url, paymentHeader: req.headers.get("x-payment") ?? req.headers.get("payment-signature") ?? undefined });
    return app.fetch(req);
  }) as typeof fetch;
  return { acct, pay: wrapFetchWithPayment(f, client), raw: f, sent };
}
const bal = async (a: Address) => (await token.read.balanceOf([a])) as bigint;
const URL_ = "http://gateway.test/x402/quote?usd=100&currency=NGN";

describe("x402 on a local chain with the exact mainnet parameters", () => {
  it("a funded buyer pays $0.01 in USDT and the money really moves to the PayTo address", async () => {
    await pristine.restore();
    const app = appWithPaywall(), b = buyer(app);
    await token.write.mint([b.acct.address, 1_000_000n]); // $1.00
    const before = { buyer: await bal(b.acct.address), payTo: await bal(PAYTO) };
    const r = await b.pay(URL_);
    assert.equal(r.status, 200, await r.clone().text());
    const quote = await r.json() as any;
    assert.deepEqual([quote.ok, quote.currency, quote.estimatedLocal], [true, "NGN", 150000]);
    assert.equal(before.buyer - (await bal(b.acct.address)), PRICE, "the buyer paid exactly the price");
    assert.equal((await bal(PAYTO)) - before.payTo, PRICE, "the PayTo address received exactly the price");
    // the settlement receipt names a real transaction that contains the Transfer
    const hdr = r.headers.get("payment-response") ?? r.headers.get("x-payment-response");
    assert.ok(hdr, "settlement receipt header present");
    const receipt = JSON.parse(Buffer.from(hdr!, "base64").toString("utf8"));
    assert.equal(receipt.success, true);
    assert.match(receipt.transaction, /^0x[0-9a-f]{64}$/);
    const rc = await pub.getTransactionReceipt({ hash: receipt.transaction });
    assert.equal(rc.status, "success");
    assert.ok(rc.logs.some((l) => getAddress(l.address) === USDT), "the settlement transaction touched the USDT token");
    assert.equal(getAddress(rc.from), getAddress(facilitatorWallet.account.address), "the facilitator, not the buyer, sent the transaction (the buyer needs no gas)");
  });

  it("the unpaid request is a 402 naming the asset, price and PayTo; an unfunded buyer gets no quote and nothing moves", async () => {
    await pristine.restore();
    const app = appWithPaywall(), b = buyer(app);
    const raw = await b.raw(URL_);
    assert.equal(raw.status, 402);
    const req = JSON.parse(Buffer.from(raw.headers.get("payment-required")!, "base64").toString("utf8")).accepts[0];
    assert.equal(getAddress(req.asset), X402_ASSETS.mainnet.asset);
    assert.equal(getAddress(req.payTo), PAYTO);
    assert.equal(String(req.amount ?? req.maxAmountRequired), PRICE.toString());
    const settleBefore = calls.settle;
    const r = await b.pay(URL_); // the buyer holds 0 USDT
    assert.equal(r.status, 402);
    assert.equal(await bal(PAYTO), 0n);
    assert.equal(calls.settle, settleBefore, "no settlement was attempted for a payer that cannot pay");
  });

  it("a captured payment cannot be replayed: the same signed authorization is rejected the second time", async () => {
    await pristine.restore();
    const app = appWithPaywall(), b = buyer(app);
    await token.write.mint([b.acct.address, 1_000_000n]);
    const ok = await b.pay(URL_);
    assert.equal(ok.status, 200);
    const captured = b.sent.find((s) => s.paymentHeader)!.paymentHeader!;
    assert.ok(captured, "the payment header was captured");
    const replay = await app.fetch(new Request(URL_, { headers: { "x-payment": captured, "payment-signature": captured } }));
    assert.equal(replay.status, 402, "a replayed authorization is refused");
    assert.equal(await bal(PAYTO), PRICE, "PayTo was paid once, not twice");
  });

  it("the payment is not identity: any funded agent that pays gets the quote (this is what lets other teams' agents be independent payers)", async () => {
    await pristine.restore();
    const app = appWithPaywall();
    const a = buyer(app), c = buyer(app);
    await token.write.mint([a.acct.address, 100_000n]);
    await token.write.mint([c.acct.address, 100_000n]);
    assert.equal((await a.pay(URL_)).status, 200);
    assert.equal((await c.pay(URL_)).status, 200);
    assert.equal(await bal(PAYTO), PRICE * 2n);
  });
});
