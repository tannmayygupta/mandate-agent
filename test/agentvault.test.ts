// Agent Vault: the optional intake (sign in through Agent Vault, never see the password) and the guarded x402 payer, against fakes
// that follow the documented SDK/HTTP surface. NOT run against the real service (needs the owner's Agent Vault account and package).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address } from "viem";

process.env.SIM = "1";
process.env.RETRY_BASE_MS = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-av-"));

const { db } = await import("../src/kit/store.js");
const { SimPort } = await import("../src/core/simPort.js");
const { deriveConfig } = await import("../src/core/setup.js");
const { createApp, hashToken } = await import("../src/app.js");
const { agentVaultIntake, simIntake, IntakeError } = await import("../src/intake/agentVault.js");
const { agentVaultPayer, AgentVaultPayError } = await import("../src/intake/payer.js");
type Mandate = import("../src/kit/store.js").Mandate;
type AvPage = import("../src/intake/agentVault.js").AvPage;

const SECRET = "REAL-PASSWORD-never-seen-by-the-agent";
const SRC = { id: "tracker", label: "Acme tracker", url: "https://tracker.acme.example/login", selector: "#approved" };

/** a fake Agent Vault: the SDK hands out TOKENS; the "browser" swaps tokens for the real values internally (as the proxy does) */
function fakeAv(opts: { logins?: boolean; text?: string; failFill?: string } = {}) {
  const log: string[] = [];
  const filled: string[] = [];
  let closed = 0, launched = 0;
  const page: AvPage = {
    goto: async (u) => { log.push(`goto ${u}`); },
    fill: async (sel, value) => { if (opts.failFill) throw new Error(opts.failFill); filled.push(value); log.push(`fill ${sel}`); },
    press: async (sel, key) => { log.push(`press ${key}`); void sel; },
    waitForSelector: async (sel) => { log.push(`wait ${sel}`); },
    innerText: async () => opts.text ?? "Ada,120\nBudi,80",
  };
  return {
    log, filled, get closed() { return closed; }, get launched() { return launched; },
    deps: {
      sdk: { tokensForUrl: async () => ({ logins: opts.logins === false ? [] : [{ tokens: { email: "tok_email_1", password: "tok_pass_1" } }] }) },
      launch: async () => { launched++; return { newPage: async () => page, close: async () => { closed++; } }; },
    },
  };
}

describe("intake through Agent Vault", () => {
  test("signs in with TOKENS only, reads the approved lines, and always closes the browser", async () => {
    const av = fakeAv();
    const r = await agentVaultIntake(av.deps).fetchApproved(SRC);
    assert.deepEqual(r, { text: "Ada,120\nBudi,80", lines: 2 });
    assert.deepEqual(av.filled, ["tok_email_1", "tok_pass_1"], "only tokens were typed");
    assert.ok(!JSON.stringify(av.log).includes(SECRET) && !av.filled.some((v) => v.includes("REAL")), "the agent never handled a real secret");
    assert.deepEqual(av.log.filter((l) => /^(goto|wait|press)/.test(l)).slice(0, 2), ["goto https://tracker.acme.example/login", "press Enter"]);
    assert.equal(av.closed, 1);
  });

  test("no stored login: a clear error and no browser is launched", async () => {
    const av = fakeAv({ logins: false });
    await assert.rejects(agentVaultIntake(av.deps).fetchApproved(SRC), (e: any) => e instanceof IntakeError && e.code === "no_login" && /dashboard/.test(e.message));
    assert.equal(av.launched, 0);
  });

  test("a plain http tracker is refused before anything runs", async () => {
    const av = fakeAv();
    await assert.rejects(agentVaultIntake(av.deps).fetchApproved({ ...SRC, url: "http://tracker.acme.example" }), (e: any) => e.code === "unavailable" && /https/.test(e.message));
    assert.equal(av.launched, 0);
  });

  test("login_blocked from the proxy is mapped; other failures are 'unavailable'; the browser is closed either way", async () => {
    const blocked = fakeAv({ failFill: "login_blocked: wrong site" });
    await assert.rejects(agentVaultIntake(blocked.deps).fetchApproved(SRC), (e: any) => e.code === "login_blocked");
    assert.equal(blocked.closed, 1);
    const broken = fakeAv({ failFill: "net::ERR_TIMED_OUT\n  at long stack" });
    await assert.rejects(agentVaultIntake(broken.deps).fetchApproved(SRC), (e: any) => e.code === "unavailable" && !/stack/.test(e.message));
    assert.equal(broken.closed, 1);
  });

  test("an empty or oversized page is refused", async () => {
    await assert.rejects(agentVaultIntake(fakeAv({ text: "   " }).deps).fetchApproved(SRC), (e: any) => e.code === "empty");
    await assert.rejects(agentVaultIntake(fakeAv({ text: "x".repeat(20_001) }).deps).fetchApproved(SRC), (e: any) => e.code === "too_large");
  });
});

describe("the owner route: intake becomes a PREVIEW, never a payment", () => {
  const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
  function world(id: string, port2?: import("../src/intake/agentVault.js").IntakePort) {
    const port = new SimPort({ owner: A(0xa001), desk: A(0xde5c), router: A(0x7007) });
    const mandate: Mandate = {
      id, createdAt: 0, ownerWallet: A(0xa001), label: "Acme", status: "active", tokenHash: hashToken(`t-${id}`),
      payees: [{ id: "ada", label: "Ada", address: A(10), currency: "NGN", maxPerPayoutUsd: 300 }, { id: "budi", label: "Budi", address: A(12), currency: "IDR", maxPerPayoutUsd: 300 }],
      dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: port.clock + 30 * 86_400,
    };
    db.mandates[id] = mandate;
    port.applyConfig(deriveConfig(mandate, A(0xde5c), port.tokens, { NGN: 1500, IDR: 16000 }));
    port.credit(port.usdt, A(0xa001), 10_000_000_000n);
    const app = createApp({ mode: "sim", network: "simulation", portFor: () => port, intake: port2 ? { sources: [SRC], port: port2 } : undefined });
    return { app, port, h: { authorization: `Bearer t-${id}`, "content-type": "application/json" } };
  }
  const post = (w: ReturnType<typeof world>, body: unknown, h = w.h) => w.app.request("/api/payroll/intake", { method: "POST", headers: h, body: JSON.stringify(body) });

  test("approved hours read through the intake become a proposed plan with the source named; no money moves", async () => {
    const w = world("av_ok", agentVaultIntake(fakeAv().deps));
    const before = await w.port.balanceOf(w.port.usdt, A(0xa001));
    const r = await post(w, { sourceId: "tracker" });
    assert.equal(r.status, 200);
    const b = await r.json() as any;
    assert.deepEqual([b.ok, b.plan.state, b.intake], [true, "proposed", { source: "Acme tracker", via: "agentvault", lines: 2 }]);
    assert.equal(await w.port.balanceOf(w.port.usdt, A(0xa001)), before);
    assert.equal(db.plans[b.plan.id].state, "proposed");
  });

  test("the planner still judges the page text: an unlisted person or a bad line is refused", async () => {
    const w = world("av_bad", agentVaultIntake(fakeAv({ text: "Mallory,50" }).deps));
    const r = await post(w, { sourceId: "tracker" });
    assert.equal(r.status, 422);
    const w2 = world("av_bad2", agentVaultIntake(fakeAv({ text: "<script>alert(1)</script>" }).deps));
    assert.equal((await post(w2, { sourceId: "tracker" })).status, 422);
  });

  test("auth, unknown source, missing login and no intake configured are all clean refusals", async () => {
    const w = world("av_auth", agentVaultIntake(fakeAv({ logins: false }).deps));
    assert.equal((await post(w, { sourceId: "tracker" }, { "content-type": "application/json" } as never)).status, 401);
    assert.equal((await post(w, { sourceId: "nope" })).status, 404);
    const r = await post(w, { sourceId: "tracker" });
    assert.equal(r.status, 409);
    assert.equal(((await r.json()) as any).code, "no_login");
    const off = world("av_off");
    assert.equal((await post(off, { sourceId: "tracker" })).status, 404);
  });

  test("the simulated intake is labelled as such", async () => {
    const w = world("av_sim", simIntake());
    const b = await (await post(w, { sourceId: "tracker" })).json() as any;
    assert.equal(b.intake.via, "sim");
  });
});

describe("the guarded payer (buy over x402 from the Agent Vault wallet)", () => {
  function fetcher(res: { status?: number; json?: unknown } | Error) {
    const calls: { url: string; init: any }[] = [];
    const f = (async (url: string, init: any) => { calls.push({ url, init }); if (res instanceof Error) throw res; return { status: res.status ?? 200, ok: (res.status ?? 200) < 300, json: async () => res.json ?? {} } as any; }) as typeof fetch;
    return { f, calls };
  }
  const mk = (res: any) => { const t = fetcher(res); return { ...t, payer: agentVaultPayer({ apiKey: "av_secret_key", card: "av_wallet_u1", fetch: t.f }) }; };
  const req = { url: "https://gateway.usebuy.ai/v1/chainstack/celo", maxAmountUsd: 0.01, idempotencyKey: "pay-0001-abcd" };

  test("sends the documented request: bearer key, card, url, a trimmed maxAmount string, an idempotency key", async () => {
    const t = mk({ status: 200, json: { ok: true, outcome: "paid", txHash: "0xabc", amount: "0.01", token: "USDC", network: "celo" } });
    const r = await t.payer.pay(req);
    assert.deepEqual(r, { outcome: "paid", txHash: "0xabc", amount: "0.01", token: "USDC", network: "celo" });
    assert.equal(t.calls[0].url, "https://proxy.agentvault.io/v1/wallet/pay");
    assert.equal(t.calls[0].init.headers.authorization, "Bearer av_secret_key");
    assert.deepEqual(JSON.parse(t.calls[0].init.body), { card: "av_wallet_u1", url: req.url, maxAmount: "0.01", idempotencyKey: req.idempotencyKey });
  });

  test("least authority: another host, plain http, a big amount, a bad key or a bad url never reach Agent Vault", async () => {
    const t = mk({ json: { outcome: "paid" } });
    for (const bad of [{ ...req, url: "https://evil.example/x" }, { ...req, url: "http://gateway.usebuy.ai/x" }, { ...req, url: "https://gateway.usebuy.ai.evil.example/x" }, { ...req, maxAmountUsd: 5 }, { ...req, maxAmountUsd: 0 }, { ...req, idempotencyKey: "short" }, { ...req, url: "not a url" }]) {
      await assert.rejects(t.payer.pay(bad), (e: any) => e instanceof AgentVaultPayError && ["host_not_allowed", "bad_input"].includes(e.code), JSON.stringify(bad));
    }
    assert.equal(t.calls.length, 0, "nothing was sent");
  });

  test("Agent Vault's refusals become typed errors: limit reached, pending approval, bad key, quota, outage, not paid", async () => {
    const code = async (res: any) => mk(res).payer.pay(req).then(() => "PAID", (e: any) => `${e.code}${e.approvalId ? `:${e.approvalId}` : ""}`);
    assert.equal(await code({ status: 200, json: { outcome: "blocked", reason: "limit_reached" } }), "limit_reached");
    assert.equal(await code({ status: 200, json: { code: "limit_reached" } }), "limit_reached");
    assert.equal(await code({ status: 202, json: { outcome: "pending", approvalId: "ap_1" } }), "pending_approval:ap_1");
    assert.equal(await code({ status: 401, json: { error: "invalid_api_key" } }), "unauthorized");
    assert.equal(await code({ status: 200, json: { code: "plan_quota_reached" } }), "plan_quota_reached");
    assert.equal(await code({ status: 503, json: {} }), "unavailable");
    assert.equal(await code(new Error("ECONNRESET")), "unavailable");
    assert.equal(await code({ status: 200, json: { ok: true, outcome: "unpaid" } }), "unpaid");
  });
});
