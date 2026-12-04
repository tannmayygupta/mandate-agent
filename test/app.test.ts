// HTTP layer tests (Hono app.request, simulated port): auth, the preview -> approve -> run -> history flow, isolation between
// owners, output escaping, and what the public pages reveal.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address } from "viem";

process.env.SIM = "1";
process.env.RETRY_BASE_MS = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-app-"));

const cfg = await import("../src/kit/config.js");
const { db } = await import("../src/kit/store.js");
const { SimPort } = await import("../src/core/simPort.js");
const { deriveConfig } = await import("../src/core/setup.js");
const { createApp, hashToken } = await import("../src/app.js");
type Mandate = import("../src/kit/store.js").Mandate;

const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const OWNER = A(0xa001), DESK = A(0xde5c), ROUTER = A(0x7007);

function world(token: string, id: string, label = "Acme Guild") {
  const port = new SimPort({ owner: OWNER, desk: DESK, router: ROUTER });
  const mandate: Mandate = {
    id, createdAt: 0, ownerWallet: OWNER, label, status: "active", tokenHash: hashToken(token),
    payees: [
      { id: "ada", label: "Ada", address: A(10), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "xss", label: "<img src=x onerror=alert(1)>", address: A(11), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "budi", label: "Budi", address: A(12), currency: "IDR", maxPerPayoutUsd: 300 },
    ],
    dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: port.clock + 30 * 86_400,
  };
  db.mandates[id] = mandate;
  port.applyConfig(deriveConfig(mandate, DESK, port.tokens, { NGN: 1500, IDR: 16000 }));
  port.credit(port.usdt, OWNER, 10_000_000_000n);
  return { port, mandate };
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
function appFor(ports: Record<string, InstanceType<typeof SimPort>>) {
  const pending: Promise<unknown>[] = [];
  const app = createApp({ mode: "sim", network: "simulation", portFor: (m) => ports[m.id], tag: undefined, run: (fn) => { pending.push(fn().catch(() => undefined)); } });
  return { app, settle: async () => { await Promise.all(pending); pending.length = 0; } };
}
const json = async (r: Response) => r.json() as Promise<any>;

describe("auth", () => {
  test("owner routes reject missing and wrong tokens; public routes need none", async () => {
    const w = world("tok-auth-1", "m_auth1");
    const { app } = appFor({ m_auth1: w.port });
    for (const path of ["/api/mandate", "/api/plans"]) {
      assert.equal((await app.request(path)).status, 401);
      assert.equal((await app.request(path, { headers: bearer("wrong") })).status, 401);
    }
    assert.equal((await app.request("/api/payroll/preview", { method: "POST", body: "{}" })).status, 401);
    assert.equal((await app.request("/api/health")).status, 200);
    assert.equal((await app.request("/api/stats")).status, 200);
    assert.equal((await app.request("/proof")).status, 200);
    assert.equal((await app.request("/")).status, 200);
    assert.equal((await app.request("/api/mandate", { headers: bearer("tok-auth-1") })).status, 200);
  });
});

describe("payroll flow", () => {
  test("preview -> approve -> background run -> done; the mandate view shows the spent daily cap", async () => {
    const w = world("tok-flow-1", "m_flow1");
    const { app, settle } = appFor({ m_flow1: w.port });
    const h = bearer("tok-flow-1");
    const before = await json(await app.request("/api/mandate", { headers: h }));
    assert.equal(before.onchain.releaseRemainingTodayUsd, 600);

    const prev = await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: "Ada,100\nBudi,80" }) });
    assert.equal(prev.status, 200);
    const p = await json(prev);
    assert.equal(p.plan.state, "proposed");
    assert.equal(p.plan.totalUsd, 180);
    assert.ok(p.plan.items[0].estLocal > 100 * 1400, "an indicative local amount is shown");

    const appr = await app.request(`/api/plans/${p.plan.id}/approve`, { method: "POST", headers: h });
    assert.equal(appr.status, 202);
    await settle();
    const done = await json(await app.request(`/api/plans/${p.plan.id}`, { headers: h }));
    assert.equal(done.state, "done");
    assert.ok(done.items.every((i: any) => i.status === "paid" && i.paidLocal > 0));
    assert.ok(done.groups.every((g: any) => g.taggedSwap === true && g.releaseTx && g.payTx));
    const after = await json(await app.request("/api/mandate", { headers: h }));
    assert.equal(after.onchain.releaseRemainingTodayUsd, 420);
    const list = await json(await app.request("/api/plans", { headers: h }));
    assert.equal(list.plans.length >= 1, true);
  });

  test("approving twice, approving an unknown plan, or retrying a healthy plan is refused", async () => {
    const w = world("tok-flow-2", "m_flow2");
    const { app, settle } = appFor({ m_flow2: w.port });
    const h = bearer("tok-flow-2");
    const p = await json(await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: "Ada,100" }) }));
    assert.equal((await app.request(`/api/plans/${p.plan.id}/retry`, { method: "POST", headers: h })).status, 409);
    assert.equal((await app.request(`/api/plans/${p.plan.id}/approve`, { method: "POST", headers: h })).status, 202);
    await settle();
    assert.equal((await app.request(`/api/plans/${p.plan.id}/approve`, { method: "POST", headers: h })).status, 409);
    assert.equal((await app.request(`/api/plans/nope/approve`, { method: "POST", headers: h })).status, 404);
  });

  test("a failed conversion shows as attention, and /retry resumes it", async () => {
    const w = world("tok-flow-3", "m_flow3");
    const { app, settle } = appFor({ m_flow3: w.port });
    const h = bearer("tok-flow-3");
    const p = await json(await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: "Ada,100" }) }));
    w.port.faults.transferFailures = 50; // the return step fails
    await app.request(`/api/plans/${p.plan.id}/approve`, { method: "POST", headers: h }); await settle();
    let s = await json(await app.request(`/api/plans/${p.plan.id}`, { headers: h }));
    assert.equal(s.state, "attention");
    assert.match(s.groups[0].attention, /returning the funds/);
    w.port.faults.transferFailures = 0;
    assert.equal((await app.request(`/api/plans/${p.plan.id}/retry`, { method: "POST", headers: h })).status, 202); await settle();
    s = await json(await app.request(`/api/plans/${p.plan.id}`, { headers: h }));
    assert.equal(s.state, "done");
  });

  test("bad input: unknown payee, malformed text, oversized body, wrong content", async () => {
    const w = world("tok-flow-4", "m_flow4");
    const { app } = appFor({ m_flow4: w.port });
    const h = bearer("tok-flow-4");
    const r1 = await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: "Mallory,100" }) });
    assert.equal(r1.status, 422);
    assert.match((await json(r1)).errors[0].reason, /not on this mandate's payee list/);
    assert.equal((await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: "Ada,abc" }) })).status, 422);
    assert.equal((await app.request("/api/payroll/preview", { method: "POST", headers: h, body: "not json" })).status, 400);
    assert.equal((await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: "x".repeat(25_000) }) })).status, 400);
    assert.equal((await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: 5 }) })).status, 400);
  });
});

describe("isolation between owners", () => {
  test("one owner cannot see or approve another owner's plan", async () => {
    const a = world("tok-iso-a", "m_isoA", "Guild A"), b = world("tok-iso-b", "m_isoB", "Guild B");
    const { app } = appFor({ m_isoA: a.port, m_isoB: b.port });
    const p = await json(await app.request("/api/payroll/preview", { method: "POST", headers: bearer("tok-iso-a"), body: JSON.stringify({ text: "Ada,100" }) }));
    assert.equal((await app.request(`/api/plans/${p.plan.id}`, { headers: bearer("tok-iso-b") })).status, 404);
    assert.equal((await app.request(`/api/plans/${p.plan.id}/approve`, { method: "POST", headers: bearer("tok-iso-b") })).status, 404);
    const listB = await json(await app.request("/api/plans", { headers: bearer("tok-iso-b") }));
    assert.ok(!listB.plans.some((x: any) => x.id === p.plan.id));
  });
});

describe("operator import of a mandate bundle", () => {
  const good = () => ({
    id: "pilot-guild", label: "Pilot Guild", ownerWallet: A(0xb0b), status: "active", tokenHash: hashToken("pilot-token"),
    payees: [{ id: "ada", label: "Ada", address: A(10), currency: "NGN", maxPerPayoutUsd: 200 }, { id: "budi", label: "Budi", address: A(12), currency: "IDR", maxPerPayoutUsd: 200 }],
    dailyCapUsd: 300, perReleaseMaxUsd: 150, expiresAt: Math.floor(Date.now() / 1000) + 86_400 * 20,
    sessionSerialized: JSON.stringify({ walletAddress: A(0xb0b), publicKey: "0x04ab", permissions: {}, expiry: 123 }), grantTx: `0x${"ab".repeat(32)}`,
  });
  const post = (app: ReturnType<typeof createApp>, body: unknown, token?: string) => app.request("/admin/mandates", { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-admin-token": token } : {}) }, body: JSON.stringify(body) });
  const mk = (adminToken?: string) => createApp({ mode: "sim", network: "simulation", portFor: () => { throw new Error("unused"); }, adminToken });

  test("the route does not exist without an operator token, and rejects a wrong one", async () => {
    assert.equal((await post(mk(), good(), "x")).status, 404);
    assert.equal((await post(mk("secret-admin"), good())).status, 401);
    assert.equal((await post(mk("secret-admin"), good(), "wrong")).status, 401);
  });
  test("a valid bundle is stored (checksummed) and the owner token then works; re-import replaces it", async () => {
    const app = mk("secret-admin");
    const r = await post(app, { ...good(), ownerWallet: String(A(0xb0b)).toLowerCase() }, "secret-admin");
    assert.equal(r.status, 200);
    assert.equal(db.mandates["pilot-guild"].ownerWallet, A(0xb0b));
    assert.equal((await json(await post(app, good(), "secret-admin"))).replaced, true);
  });
  test("every unsafe field is rejected with a reason", async () => {
    const app = mk("secret-admin");
    const cases: [string, (b: any) => void, RegExp][] = [
      ["bad address", (b) => { b.payees[0].address = "0x123"; }, /address invalid/],
      ["unknown currency", (b) => { b.payees[0].currency = "XXX"; }, /currency must be one of/],
      ["duplicate payee address", (b) => { b.payees[1].address = b.payees[0].address; }, /duplicated/],
      ["release above daily cap", (b) => { b.perReleaseMaxUsd = 999; }, /cannot exceed/],
      ["already expired", (b) => { b.expiresAt = 5; }, /expiresAt/],
      ["key material smuggled into the session", (b) => { b.sessionSerialized = JSON.stringify({ walletAddress: A(1), publicKey: "0x04", expiry: 1, privateKey: "0xdead" }); }, /no key material/],
      ["a session granted by another wallet than the owner's", (b) => { b.sessionSerialized = JSON.stringify({ walletAddress: A(0xdead), publicKey: "0x04ab", permissions: {}, expiry: 123 }); }, /not the mandate's ownerWallet/],
      ["two payees a payroll line could confuse", (b) => { b.payees[1].label = "ada"; }, /share the name/],
      ["not a token hash", (b) => { b.tokenHash = "plain-token"; }, /tokenHash/],
      ["no payees", (b) => { b.payees = []; }, /payees/],
      ["bad id", (b) => { b.id = "../etc/passwd"; }, /id must be/],
    ];
    for (const [name, mutate, re] of cases) {
      const b = good(); mutate(b);
      const r = await post(app, b, "secret-admin");
      assert.equal(r.status, 422, name);
      assert.match(JSON.stringify((await json(r)).errors), re, name);
    }
    assert.equal((await post(app, "not an object", "secret-admin")).status, 422);
  });
  test("/agent.json is only served when an identity is configured, and describes only real services", async () => {
    assert.equal((await mk().request("/agent.json")).status, 404);
    const reg = createApp({ mode: "live", network: "celo", portFor: () => { throw new Error("x"); }, registration: () => ({ name: "Mandate", services: [{ name: "web" }] }) });
    assert.equal((await reg.request("/agent.json")).status, 200);
  });
});

describe("public pages", () => {
  test("/proof escapes user-controlled text, shows the honesty banner and never leaks tokens", async () => {
    const w = world("tok-pub-1", "m_pub1", "Guild <script>alert(1)</script>");
    w.mandate.customer = { name: "Secret Customer", role: "treasurer", consent: false };
    const { app, settle } = appFor({ m_pub1: w.port });
    const h = bearer("tok-pub-1");
    const p = await json(await app.request("/api/payroll/preview", { method: "POST", headers: h, body: JSON.stringify({ text: "Ada,100" }) }));
    await app.request(`/api/plans/${p.plan.id}/approve`, { method: "POST", headers: h }); await settle();
    const html = await (await app.request("/proof")).text();
    assert.match(html, /SIMULATION/);
    assert.ok(!html.includes("<script>alert(1)</script>"), "mandate label must be escaped");
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(!html.includes("tok-pub-1") && !html.includes(hashToken("tok-pub-1")), "no token material on a public page");
    assert.ok(!html.includes("Secret Customer"), "a customer is named only with consent");
    w.mandate.customer = { name: "Named Customer", role: "treasurer", consent: true };
    assert.ok((await (await app.request("/proof")).text()).includes("Named Customer"));
    const data = await json(await app.request("/api/proof"));
    assert.ok(data.totals.payouts >= 1 && data.totals.swapsTagged >= 1);
    assert.ok(!JSON.stringify(data).includes("tokenHash"));
  });
  test("the dashboard escapes via textContent/escape helpers and the XSS payee label comes back raw in JSON (the client escapes)", async () => {
    const w = world("tok-pub-2", "m_pub2");
    const { app } = appFor({ m_pub2: w.port });
    const m = await json(await app.request("/api/mandate", { headers: bearer("tok-pub-2") }));
    assert.ok(m.payees.some((p: any) => p.label.includes("<img")), "API returns data as data");
    const page = await (await app.request("/app")).text();
    assert.ok(page.includes("const esc=") && page.includes("esc(p.label)"), "client renders labels through esc()");
    assert.ok(!/innerHTML\s*=\s*[^;]*\bp\.label\b(?![^;]*esc)/.test(page));
  });
  test("stats count distinct recipients", async () => {
    const stats = await json(await (createApp({ mode: "sim", network: "simulation", portFor: () => { throw new Error("unused"); } })).request("/api/stats"));
    assert.equal(typeof stats.distinctRecipients, "number");
    assert.equal(cfg.PARAMS.payrollSlippageBps, stats.params.slippageBps);
  });
});
