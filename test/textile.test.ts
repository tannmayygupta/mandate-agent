// The REAL Textile FX client code path (not the simulation) with a stubbed network: the firm-quote request body (our tag is the only
// tag: includeAttribution is never sent), the proof-of-control retry, error classification, preview caching. No network.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, recoverTypedDataAddress, parseUnits } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

delete process.env.SIM; // the real client path
const key = generatePrivateKey();
process.env.AGENT_PRIVATE_KEY = key;
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-textile-"));
process.env.TEXTILE_BASE = "https://textile.test/v2";
process.env.ATTRIBUTION_CODE = "celo_test00000001"; // a valid format; the suite must not depend on a developer's .env (a clean clone has none)
delete process.env.TEXTILE_API_KEY;

const cfg = await import("../src/kit/config.js");
const textile = await import("../src/kit/textile.js");
const agent = privateKeyToAccount(key).address;
const USDT = cfg.STABLES.USDT.address, NGN = cfg.LOCALS.NGN.address;

type Req = { url: string; method: string; body: any; headers: Record<string, string> };
const seen: Req[] = [];
function stubFetch(handler: (r: Req) => { status: number; json?: unknown; text?: string }) {
  (globalThis as any).fetch = async (url: string, init: any) => {
    const r: Req = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : undefined, headers: init?.headers ?? {} };
    seen.push(r);
    const o = handler(r);
    const text = o.text ?? JSON.stringify(o.json ?? {});
    return { status: o.status, text: async () => text } as any;
  };
}
const quoted = { status: 200, json: { data: { status: "quoted", rfqId: "rfq_1", claimToken: "claim_1", quote: { takerPays: "5000000", buyAmount: "7500000000", feeAmount: "3500", expiresAt: new Date(Date.now() + 60_000).toISOString() }, transactions: { swap: { to: cfg.TEXTILE_REACTOR, data: "0xdeadbeef", value: "0" } } } } };

describe("preview", () => {
  test("a preview posts the pair and size and returns the buy amount; repeated calls are cached", async () => {
    seen.length = 0;
    stubFetch(() => ({ status: 200, json: { data: { status: "preview", buyAmount: "7500000000", feeAmount: "3500" } } }));
    const p = await textile.preview(USDT, NGN, parseUnits("5", 6));
    assert.deepEqual([p.ok, p.buyAmount, p.feeAmount], [true, 7_500_000_000n, 3500n]);
    assert.equal(seen[0].url, "https://textile.test/v2/rfq/preview");
    assert.deepEqual(seen[0].body, { chainId: 42220, sellToken: USDT, buyToken: NGN, sellAmount: "5000000" });
    await textile.preview(USDT, NGN, parseUnits("5", 6));
    assert.equal(seen.length, 1, "the second call came from the 15 s cache");
  });

  test("localPerUsd converts the preview into local units per dollar (6-decimal cNGN)", async () => {
    stubFetch(() => ({ status: 200, json: { data: { status: "preview", buyAmount: "7480000000", feeAmount: "0" } } }));
    const r = await textile.localPerUsd("NGN", 5.5);
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.rate - 7480 / 5.5) < 1e-9, `rate ${r.rate}`);
  });

  test("a no-quote answer is a clean refusal with the reason; HTTP 429 and 500 are retryable errors; 4xx is not", async () => {
    stubFetch(() => ({ status: 200, json: { data: { status: "no_quote", reason: "pair_unavailable" } } }));
    const p = await textile.preview(USDT, cfg.LOCALS.BRL.address, parseUnits("7", 6));
    assert.deepEqual([p.ok, p.reason], [false, "pair_unavailable"]);
    stubFetch(() => ({ status: 429, text: "slow down" }));
    await assert.rejects(textile.preview(USDT, cfg.LOCALS.ARS.address, parseUnits("8", 6)), (e: any) => e.status === 429 && e.retryable === true);
    stubFetch(() => ({ status: 400, json: { error: { details: { reason: "bad_request" } } } }));
    await assert.rejects(textile.preview(USDT, cfg.LOCALS.COP.address, parseUnits("9", 6)), (e: any) => e.status === 400 && e.retryable === false && e.reason === "bad_request");
  });
});

describe("firm quote", () => {
  test("the request never asks Textile to add a tag; the taker is our desk; no proof on the first try", async () => {
    seen.length = 0;
    stubFetch(() => quoted);
    const q = await textile.requestFirm(USDT, NGN, parseUnits("5", 6));
    assert.equal(seen[0].url, "https://textile.test/v2/rfq/request");
    assert.equal(seen[0].body.taker, agent);
    assert.ok(!("includeAttribution" in seen[0].body), "includeAttribution must never be sent: ours is the only tag");
    assert.ok(!("takerProof" in seen[0].body));
    assert.deepEqual([q.rfqId, q.takerPays, q.buyAmount, q.feeAmount, q.reactor], ["rfq_1", 5_000_000n, 7_500_000_000n, 3500n, cfg.TEXTILE_REACTOR]);
    assert.equal(q.swap.data, "0xdeadbeef");
  });

  test("proof of control: a 401 proof_of_control answer is retried with a real EIP-712 signature by the desk wallet", async () => {
    seen.length = 0;
    let n = 0;
    stubFetch((r) => (n++ === 0 ? { status: 401, json: { error: { details: { reason: "proof_of_control_required" } } } } : (void r, quoted)));
    await textile.requestFirm(USDT, NGN, parseUnits("5", 6));
    assert.equal(seen.length, 2);
    const proof = seen[1].body.takerProof;
    assert.ok(proof.signature && proof.nonce && proof.issuedAt);
    const signer = await recoverTypedDataAddress({
      domain: { name: "Textile Taker Control", version: "1", chainId: 42220 },
      types: { TakerControl: [{ name: "taker", type: "address" }, { name: "chainId", type: "uint256" }, { name: "nonce", type: "bytes32" }, { name: "issuedAt", type: "uint256" }] },
      primaryType: "TakerControl", message: { taker: agent, chainId: 42220n, nonce: proof.nonce, issuedAt: BigInt(proof.issuedAt) }, signature: proof.signature,
    });
    assert.equal(getAddress(signer), agent, "the proof is signed by the taker wallet");
  });

  test("a firm quote is validated before anything is approved or signed: only the pinned reactor, no native value, never more than offered", async () => {
    const attacker = getAddress("0x00000000000000000000000000000000000bad01");
    const good = async () => { stubFetch(() => quoted); return textile.requestFirm(USDT, NGN, parseUnits("5", 6)); };
    textile.validateFirm(await good(), parseUnits("5", 6)); // the honest quote passes
    const refuses = async (mut: (q: any) => void, reason: string) => {
      const q: any = await good(); mut(q);
      assert.throws(() => textile.validateFirm(q, parseUnits("5", 6)), (e: any) => { assert.equal(e.reason, reason); assert.equal(e.retryable, false, "a refusal here must not be retried blindly"); return true; });
    };
    await refuses((q) => { q.reactor = attacker; }, "reactor_not_pinned");
    await refuses((q) => { q.swap.to = attacker; }, "swap_target_not_pinned");
    await refuses((q) => { q.swap.to = USDT; }, "swap_target_not_pinned"); // a call straight at the token (a transfer) is not a swap
    await refuses((q) => { q.swap.value = 1n; }, "unexpected_value");
    await refuses((q) => { q.takerPays = parseUnits("5", 6) + 1n; }, "takes_more_than_offered");
    await refuses((q) => { q.buyAmount = 0n; }, "empty_quote");
  });

  test("an operator can add a verified reactor with TEXTILE_ALLOWED_TARGETS; nothing else changes", async () => {
    const moved = getAddress("0x00000000000000000000000000000000000cafe1");
    stubFetch(() => quoted);
    const q: any = await textile.requestFirm(USDT, NGN, parseUnits("5", 6));
    q.reactor = moved; q.swap.to = moved;
    assert.throws(() => textile.validateFirm(q, parseUnits("5", 6)), /not pinned/);
    process.env.TEXTILE_ALLOWED_TARGETS = moved;
    try { textile.validateFirm(q, parseUnits("5", 6)); } finally { delete process.env.TEXTILE_ALLOWED_TARGETS; }
    assert.throws(() => textile.validateFirm(q, parseUnits("5", 6)), /not pinned/, "the override is gone again");
  });

  test("venue failures are classified: 429 and 5xx retryable; a 'no valid quote' is retryable, other no-quote reasons are not", async () => {
    stubFetch(() => ({ status: 429, json: { error: { message: "slot limited" } } }));
    await assert.rejects(textile.requestFirm(USDT, NGN, 5_000_000n), (e: any) => e.reason === "rate_limited" && e.retryable);
    stubFetch(() => ({ status: 503, json: { error: { code: "upstream" } } }));
    await assert.rejects(textile.requestFirm(USDT, NGN, 5_000_000n), (e: any) => e.status === 503 && e.retryable);
    stubFetch(() => ({ status: 200, json: { data: { status: "no_quote", reason: "no_valid_quote" } } }));
    await assert.rejects(textile.requestFirm(USDT, NGN, 5_000_000n), (e: any) => e.retryable === true);
    stubFetch(() => ({ status: 200, json: { data: { status: "no_quote", reason: "below_minimum" } } }));
    await assert.rejects(textile.requestFirm(USDT, NGN, 5_000_000n), (e: any) => e.retryable === false && e.reason === "below_minimum");
  });

  test("a response with missing quote fields is refused, not guessed", async () => {
    stubFetch(() => ({ status: 200, json: { data: { status: "quoted", rfqId: "x", claimToken: "y" } } }));
    await assert.rejects(textile.requestFirm(USDT, NGN, 5_000_000n), /quote missing fields/);
  });
});
