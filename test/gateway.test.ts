// The Gateway: who may propose payroll (a verified human's agent), the limit PER PERSON, the paid x402 quote, and what never happens
// (the gateway cannot move money). Every refusal names its layer. The x402 flow runs the REAL middleware and a REAL signing buyer
// against a fake facilitator, so no network is needed.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

process.env.SIM = "1";
process.env.RETRY_BASE_MS = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-gw-"));

const cfg = await import("../src/kit/config.js");
const { db } = await import("../src/kit/store.js");
const { SimPort } = await import("../src/core/simPort.js");
const { deriveConfig } = await import("../src/core/setup.js");
const { createApp, hashToken } = await import("../src/app.js");
const { simIdentityGate, selfIdentityGate } = await import("../src/gateway/identity.js");
const { PersonLimiter } = await import("../src/gateway/limits.js");
const { simPaymentGate, x402Gate, X402_ASSETS } = await import("../src/gateway/x402.js");
type Mandate = import("../src/kit/store.js").Mandate;

const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const OWNER = A(0xa001), DESK = A(0xde5c), ROUTER = A(0x7007);
const rates = async (code: string) => ({ ok: true, rate: ({ NGN: 1500, IDR: 16000 } as Record<string, number>)[code] ?? 1 });
const json = async (r: Response) => r.json() as Promise<any>;

function world(id: string, gw: { maxProposalsPerDay?: number; maxUsd?: number; maxOpen?: number } = {}) {
  const port = new SimPort({ owner: OWNER, desk: DESK, router: ROUTER });
  const mandate: Mandate = {
    id, createdAt: 0, ownerWallet: OWNER, label: "Acme Guild", status: "active", tokenHash: hashToken(`tok-${id}`),
    payees: [
      { id: "ada", label: "Ada", address: A(10), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "chidi", label: "Chidi", address: A(11), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "budi", label: "Budi", address: A(12), currency: "IDR", maxPerPayoutUsd: 300 },
    ],
    dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: port.clock + 30 * 86_400,
  };
  db.mandates[id] = mandate;
  port.applyConfig(deriveConfig(mandate, DESK, port.tokens, { NGN: 1500, IDR: 16000 }));
  port.credit(port.usdt, OWNER, 10_000_000_000n);
  const store: Record<string, { day: number; proposals: number; usd6: string }> = {};
  const limiter = new PersonLimiter(store, { maxProposalsPerDay: gw.maxProposalsPerDay ?? 5, maxUsd6PerDay: BigInt(Math.round((gw.maxUsd ?? 500) * 1e6)) });
  const pending: Promise<unknown>[] = [];
  const app = createApp({ mode: "sim", network: "simulation", portFor: () => port, run: (fn) => { pending.push(fn().catch(() => undefined)); }, gateway: { identity: simIdentityGate(), limiter, payment: simPaymentGate, rates, maxOpenProposals: gw.maxOpen } });
  return { port, mandate, app, limiter, settle: async () => { await Promise.all(pending); pending.length = 0; } };
}
const agent = (name: string, human: string) => ({ "x-sim-agent": name, "x-sim-human": human, "content-type": "application/json" });
const propose = (w: ReturnType<typeof world>, headers: Record<string, string>, text: string) =>
  w.app.request(`/gateway/proposals/${w.mandate.id}`, { method: "POST", headers, body: JSON.stringify({ text }) });
const usdt = (w: ReturnType<typeof world>) => w.port.balanceOf(w.port.usdt, OWNER);

describe("identity: an unverified agent is turned away, a verified one may only PROPOSE", () => {
  test("no identity -> 401 from the gateway:identity layer; nothing is created", async () => {
    const w = world("gw_noid");
    const before = Object.keys(db.plans).length;
    const r = await w.app.request(`/gateway/proposals/${w.mandate.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Ada,50" }) });
    assert.equal(r.status, 401);
    const b = await json(r);
    assert.equal(b.refused.layer, "gateway:identity");
    assert.equal(Object.keys(db.plans).length, before, "no plan was created");
  });

  test("a verified agent creates a proposal: nothing moves until the OWNER approves, and the owner can then run it", async () => {
    const w = world("gw_prop");
    const start = await usdt(w);
    const r = await propose(w, agent("bot1", "alice"), "Ada,100\nBudi,50");
    assert.equal(r.status, 201);
    const b = await json(r);
    assert.match(b.note, /PROPOSAL ONLY/);
    assert.equal(b.plan.state, "proposed");
    assert.equal(b.plan.proposedBy.via, "sim");
    assert.equal(await usdt(w), start, "the gateway moved no money");
    await w.settle();
    assert.equal(db.plans[b.plan.id].state, "proposed", "still waiting for the owner");
    // only the owner's token can approve
    assert.equal((await w.app.request(`/api/plans/${b.plan.id}/approve`, { method: "POST", headers: agent("bot1", "alice") })).status, 401);
    const ok = await w.app.request(`/api/plans/${b.plan.id}/approve`, { method: "POST", headers: { authorization: `Bearer tok-gw_prop` } });
    assert.equal(ok.status, 202);
    await w.settle();
    assert.equal(db.plans[b.plan.id].state, "done");
    assert.equal(await usdt(w), start - 150_000_000n);
  });

  test("there is no gateway route that pays, approves or reconfigures", async () => {
    const w = world("gw_nopay");
    for (const [method, path] of [["POST", "/gateway/pay"], ["POST", "/gateway/approve"], ["POST", `/gateway/proposals/${w.mandate.id}/approve`], ["PUT", `/gateway/mandates/${w.mandate.id}`]] as const) {
      const r = await w.app.request(path, { method, headers: agent("bot1", "alice"), body: "{}" });
      assert.equal(r.status, 404, `${method} ${path}`);
    }
  });
});

describe("one limit per PERSON, not per wallet", () => {
  test("two agents of the same person share the proposal count; another person has their own", async () => {
    const w = world("gw_share", { maxProposalsPerDay: 2 });
    assert.equal((await propose(w, agent("botA", "carol"), "Ada,10")).status, 201);
    assert.equal((await propose(w, agent("botB", "carol"), "Ada,10")).status, 201, "second agent, same person: second proposal");
    const third = await propose(w, agent("botA", "carol"), "Ada,10");
    assert.equal(third.status, 429);
    assert.equal((await json(third)).refused.layer, "gateway:person-limit");
    const fourth = await propose(w, agent("botB", "carol"), "Ada,10");
    assert.equal(fourth.status, 429, "a new agent does not reset the person's allowance");
    assert.equal((await propose(w, agent("botC", "dave"), "Ada,10")).status, 201, "a different person is unaffected");
  });

  test("the USD allowance is also per person and counts everything their agents proposed", async () => {
    const w = world("gw_usd", { maxUsd: 200 });
    assert.equal((await propose(w, agent("b1", "erin"), "Ada,120")).status, 201);
    const over = await propose(w, agent("b2", "erin"), "Chidi,100");
    assert.equal(over.status, 429);
    assert.match((await json(over)).refused.reason, /daily allowance/);
    assert.equal((await propose(w, agent("b2", "erin"), "Chidi,80")).status, 201);
  });

  test("whoami shows the person's remaining allowance across agents", async () => {
    const w = world("gw_who", { maxProposalsPerDay: 3, maxUsd: 300 });
    await propose(w, agent("a", "fay"), "Ada,100");
    const r = await w.app.request("/gateway/whoami", { headers: agent("other-agent", "fay") });
    const b = await json(r);
    assert.equal(r.status, 200);
    assert.equal(b.allowanceToday.proposals, 2);
    assert.equal(b.allowanceToday.usd, 200);
  });

  test("PersonLimiter resets on a new UTC day", () => {
    const l = new PersonLimiter({}, { maxProposalsPerDay: 1, maxUsd6PerDay: 100_000_000n });
    l.record("p", 50_000_000n, 10);
    assert.equal(l.check("p", 1n, 10).ok, false);
    assert.equal(l.check("p", 1n, 11).ok, true);
  });
});

describe("read before acting, and the planner still applies", () => {
  test("a paused (or expired) mandate refuses proposals, naming the router layer", async () => {
    const w = world("gw_pause");
    w.port.policy.paused = true;
    let r = await propose(w, agent("a", "gus"), "Ada,10");
    assert.equal(r.status, 409);
    let b = await json(r); assert.equal(b.refused.layer, "payout-router"); assert.match(b.refused.reason, /PausedByOwner/);
    w.port.policy.paused = false; w.port.policy.expiresAt = w.port.clock - 1;
    r = await propose(w, agent("a", "gus"), "Ada,10");
    b = await json(r); assert.equal(r.status, 409); assert.match(b.refused.reason, /Expired/);
  });

  test("a plan that breaks the mandate (unknown payee, over the per-payout max) is refused with the planner's reasons", async () => {
    const w = world("gw_plan");
    let r = await propose(w, agent("a", "hal"), "Mallory,50");
    assert.equal(r.status, 422); assert.equal((await json(r)).refused.layer, "planner");
    r = await propose(w, agent("a", "hal"), "Ada,5000");
    assert.equal(r.status, 422);
    assert.equal((await json(r)).errors.length > 0, true);
  });

  test("the owner's inbox is bounded", async () => {
    const w = world("gw_inbox", { maxOpen: 1, maxProposalsPerDay: 9 });
    assert.equal((await propose(w, agent("a", "ivy"), "Ada,10")).status, 201);
    const r = await propose(w, agent("a2", "jon"), "Ada,10");
    assert.equal(r.status, 429); assert.equal((await json(r)).refused.layer, "gateway:inbox");
  });

  test("the owner can reject a waiting proposal and that frees the inbox; an agent cannot; an approved plan cannot be rejected", async () => {
    const w = world("gw_reject", { maxOpen: 1, maxProposalsPerDay: 9 });
    const first = await json(await propose(w, agent("a", "ivy"), "Ada,10"));
    assert.equal((await propose(w, agent("a2", "jon"), "Ada,10")).status, 429, "the inbox is full");
    assert.equal((await w.app.request(`/api/plans/${first.plan.id}/reject`, { method: "POST", headers: agent("a", "ivy") })).status, 401, "an agent cannot reject (or approve) anything");
    const ok = await w.app.request(`/api/plans/${first.plan.id}/reject`, { method: "POST", headers: { authorization: "Bearer tok-gw_reject" } });
    assert.equal(ok.status, 200);
    assert.equal(db.plans[first.plan.id], undefined, "the proposal is gone");
    assert.equal((await propose(w, agent("a2", "jon"), "Ada,10")).status, 201, "the freed slot is usable");
    const live = Object.values(db.plans).find((p) => p.mandateId === w.mandate.id)!;
    await w.app.request(`/api/plans/${live.id}/approve`, { method: "POST", headers: { authorization: "Bearer tok-gw_reject" } });
    await w.settle();
    assert.equal((await w.app.request(`/api/plans/${live.id}/reject`, { method: "POST", headers: { authorization: "Bearer tok-gw_reject" } })).status, 409, "an approved or finished plan is not rejectable");
    assert.equal((await w.app.request("/api/plans/nope/reject", { method: "POST", headers: { authorization: "Bearer tok-gw_reject" } })).status, 404);
  });

  test("bad input and unknown mandates", async () => {
    const w = world("gw_in");
    assert.equal((await w.app.request(`/gateway/proposals/${w.mandate.id}`, { method: "POST", headers: agent("a", "kim"), body: "not json" })).status, 400);
    assert.equal((await w.app.request("/gateway/proposals/nope", { method: "POST", headers: agent("a", "kim"), body: JSON.stringify({ text: "Ada,1" }) })).status, 404);
  });
});

describe("the Self identity wrapper (verifier injected: no network)", () => {
  const ok = { valid: true, agentAddress: "0xabc", agentId: 7n, agentCount: 2n, nullifier: 99n };
  const req = (over: Partial<{ headers: Record<string, string>; rawBody: string }> = {}) => ({ method: "POST", url: "/gateway/proposals/m1?x=1", rawBody: over.rawBody ?? '{ "text" : "Ada,1" }', header: (n: string) => ({ "x-self-agent-signature": "0xsig", "x-self-agent-timestamp": "1", ...(over.headers ?? {}) } as Record<string, string>)[n] });

  test("passes the EXACT raw body and the path+query to the verifier (re-serialised JSON would not verify)", async () => {
    let seen: any;
    const gate = selfIdentityGate({ verifier: { verify: async (p) => { seen = p; return p.body === '{ "text" : "Ada,1" }' ? ok : { ...ok, valid: false, error: "Agent not verified on-chain" }; } } });
    const r = await gate.check(req());
    assert.equal(r.ok, true);
    assert.equal(seen.body, '{ "text" : "Ada,1" }');
    assert.equal(seen.url, "/gateway/proposals/m1?x=1");
    assert.equal(seen.method, "POST");
    const re = await gate.check(req({ rawBody: JSON.stringify(JSON.parse('{ "text" : "Ada,1" }')) }));
    assert.equal(re.ok, false, "a re-serialised body must fail");
  });

  test("missing headers, invalid signature, rate limit, unreadable registry, and a zero nullifier all REFUSE", async () => {
    const mk = (res: any) => selfIdentityGate({ verifier: { verify: async () => { if (res instanceof Error) throw res; return res; } } });
    const noHeaders = await mk(ok).check({ ...req(), header: () => undefined });
    assert.deepEqual([noHeaders.ok, (noHeaders as any).status], [false, 401]);
    const bad = await mk({ ...ok, valid: false, error: "Invalid signature" }).check(req());
    assert.deepEqual([bad.ok, (bad as any).status, (bad as any).reason], [false, 401, "Invalid signature"]);
    const limited = await mk({ ...ok, valid: false, error: "rate limited", retryAfterMs: 5000 }).check(req());
    assert.equal((limited as any).status, 429);
    const down = await mk(new Error("RPC timeout")).check(req());
    assert.deepEqual([down.ok, (down as any).status], [false, 503]);
    const zero = await mk({ ...ok, nullifier: 0n }).check(req());
    assert.equal(zero.ok, false);
    assert.match((zero as any).reason, /nullifier/);
    const noId = await mk({ ...ok, agentId: 0n }).check(req());
    assert.equal(noId.ok, false);
  });

  test("the identity carries the person (nullifier) so limits are per person", async () => {
    const r = await selfIdentityGate({ verifier: { verify: async () => ok } }).check(req());
    assert.ok(r.ok);
    assert.deepEqual((r as any).identity, { agentId: "7", agentAddress: "0xabc", nullifier: "99", agentCount: 2 });
  });
});

describe("x402 quote: the real middleware and a real signing buyer, fake facilitator", () => {
  const calls = { supported: 0, verify: 0, settle: 0 };
  const facilitator = {
    async getSupported() { calls.supported++; return { kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:42220" }], extensions: [], signers: { "eip155:*": [] } }; },
    async verify(p: any) { calls.verify++; return { isValid: true, payer: p.payload?.authorization?.from }; },
    async settle(p: any) { calls.settle++; return { success: true, transaction: "0x" + "ab".repeat(32), network: "eip155:42220", payer: p.payload?.authorization?.from }; },
  };
  const PAYTO = A(0x9a1);
  function quoteApp() {
    const payment = x402Gate({ net: "mainnet", payTo: PAYTO, priceBase: "10000", path: "/x402/quote", description: "Indicative USD to local-currency quote", facilitator: facilitator as never });
    const limiter = new PersonLimiter({}, { maxProposalsPerDay: 1, maxUsd6PerDay: 1n });
    return createApp({ mode: "sim", network: "simulation", portFor: () => { throw new Error("unused"); }, gateway: { identity: simIdentityGate(), limiter, payment, rates } });
  }

  test("an unpaid request gets 402 with the exact requirement: USDT, the explicit price object, the PayTo address, mainnet", async () => {
    const app = quoteApp();
    const r = await app.request("/x402/quote?usd=100&currency=NGN");
    assert.equal(r.status, 402);
    const hdr = r.headers.get("payment-required");
    assert.ok(hdr, "payment-required header present");
    const req = JSON.parse(Buffer.from(hdr!, "base64").toString("utf8"));
    const a = req.accepts[0];
    assert.equal(a.scheme, "exact");
    assert.equal(a.network, "eip155:42220");
    assert.equal(getAddress(a.asset), X402_ASSETS.mainnet.asset);
    assert.equal(getAddress(a.payTo), PAYTO);
    assert.equal(String(a.amount ?? a.maxAmountRequired), "10000");
    assert.equal(a.extra.name, "Tether USD");
    assert.equal(a.extra.version, "1");
  });

  test("a paying agent gets the quote and exactly one settlement happens", async () => {
    const app = quoteApp();
    const client = new x402Client();
    client.register("eip155:*", new ExactEvmScheme(privateKeyToAccount(generatePrivateKey())));
    const pay = wrapFetchWithPayment((async (i: any, init?: any) => app.fetch(new Request(i, init))) as typeof fetch, client);
    const before = { ...calls };
    const r = await pay("http://localhost/x402/quote?usd=100&currency=NGN");
    assert.equal(r.status, 200);
    const b = await r.json() as any;
    assert.deepEqual([b.ok, b.currency, b.localPerUsd, b.estimatedLocal], [true, "NGN", 1500, 150000]);
    assert.equal(calls.settle - before.settle, 1);
    assert.equal(calls.verify - before.verify, 1);
    assert.ok(r.headers.get("payment-response") || r.headers.get("x-payment-response"), "settlement receipt header present");
  });

  test("with the sim payment gate: bad currency or amount is refused after payment, and quotes are counted", async () => {
    const w = world("gw_q");
    const q = (qs: string, paid = true) => w.app.request(`/x402/quote?${qs}`, { headers: paid ? { "x-sim-paid": "1" } : {} });
    assert.equal((await q("usd=100&currency=NGN", false)).status, 402);
    assert.equal((await q("usd=100&currency=XXX")).status, 400);
    assert.equal((await q("usd=0.01&currency=NGN")).status, 400);
    const n = db.quotesServed;
    const ok = await q("usd=100&currency=IDR");
    assert.equal(ok.status, 200);
    assert.equal((await json(ok)).estimatedLocal, 1_600_000);
    assert.equal(db.quotesServed, n + 1);
  });
});

describe("/proof shows totals recomputed from chain events next to our own records", () => {
  const mk = (chainProof: () => Promise<any>) => createApp({ mode: "live", network: "celo", portFor: () => { throw new Error("unused"); }, chainProof });
  test("agreement and disagreement are both stated; a failed read is shown, never hidden", async () => {
    // other tests in this file have paid people through the shared in-memory db: read our own totals first
    const base = await json(await createApp({ mode: "sim", network: "simulation", portFor: () => { throw new Error("unused"); } }).request("/api/proof"));
    const own = { payouts: base.totals.payouts, distinctPayees: base.totals.distinctRecipients };
    const agree = mk(async () => ({ releases: 0, ...own, volumeByToken: {}, fromBlock: 5 }));
    let html = await (await agree.request("/proof")).text();
    assert.match(html, /Recomputed from the chain/); assert.match(html, /These agree with the totals above/);
    const differ = mk(async () => ({ releases: 3, payouts: own.payouts + 1, distinctPayees: own.distinctPayees, volumeByToken: {}, fromBlock: 5 }));
    html = await (await differ.request("/proof")).text();
    assert.match(html, /These differ from the totals above: trust the chain/);
    assert.equal((await json(await differ.request("/api/proof"))).chain.payouts, own.payouts + 1);
    const broken = mk(async () => { throw new Error("rpc down"); });
    html = await (await broken.request("/proof")).text();
    assert.match(html, /chain read failed: rpc down/);
    const none = createApp({ mode: "sim", network: "simulation", portFor: () => { throw new Error("unused"); } });
    assert.doesNotMatch(await (await none.request("/proof")).text(), /Recomputed from the chain/);
  });
});

test("sanity: the corridor list the gateway accepts is exactly the configured one", () => {
  assert.deepEqual(Object.keys(cfg.LOCALS).sort(), ["ARS", "BRL", "COP", "IDR", "MXN", "NGN"]);
});
