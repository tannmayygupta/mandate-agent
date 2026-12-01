// The public site: the refusals (run live against a mandate, no money moved), the mandate card (read from the chain), privacy, escaping,
// and honest empty states. Plus the price-floor boundary.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address } from "viem";

process.env.SIM = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-site-"));

const cfg = await import("../src/kit/config.js");
const { db } = await import("../src/kit/store.js");
const { SimPort } = await import("../src/core/simPort.js");
const { deriveConfig } = await import("../src/core/setup.js");
const { createApp, hashToken } = await import("../src/app.js");
const { runRefusals } = await import("../src/core/refusals.js");
const { buildCard } = await import("../src/core/card.js");
const { minBuyFor, quoteAcceptable } = await import("../src/core/engine.js");
const { simIdentityGate } = await import("../src/gateway/identity.js");
const { PersonLimiter } = await import("../src/gateway/limits.js");
type Mandate = import("../src/kit/store.js").Mandate;

const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const OWNER = A(0xa001), DESK = A(0xde5c), ROUTER = A(0x7007);

function world(id: string, over: Partial<Mandate> = {}) {
  const port = new SimPort({ owner: OWNER, desk: DESK, router: ROUTER });
  const mandate: Mandate = {
    id, createdAt: 0, ownerWallet: OWNER, label: "Acme Guild", status: "active", tokenHash: hashToken(`t-${id}`),
    payees: [{ id: "ada", label: "Ada Secret Name", address: A(10), currency: "NGN", maxPerPayoutUsd: 300 }, { id: "budi", label: "Budi", address: A(12), currency: "IDR", maxPerPayoutUsd: 300 }],
    dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: port.clock + 30 * 86_400, ...over,
  };
  db.mandates[id] = mandate;
  port.applyConfig(deriveConfig(mandate, DESK, port.tokens, { NGN: 1500, IDR: 16000 }));
  port.credit(port.usdt, OWNER, 10_000_000_000n);
  return { port, mandate };
}
const json = async (r: Response) => r.json() as Promise<any>;
const gw = { identity: simIdentityGate(), limiter: new PersonLimiter({}, { maxProposalsPerDay: 1, maxUsd6PerDay: 1n }) };

describe("the five refusals run against a real mandate without moving money", () => {
  test("every drill is refused by the layer it names; USDT balances do not change", async () => {
    const w = world("site_r1");
    const before = await w.port.balanceOf(w.port.usdt, OWNER);
    const d = await runRefusals({ port: w.port, mandate: w.mandate, identity: gw.identity });
    assert.deepEqual(d.map((x) => x.id), ["unlisted-payee", "over-cap", "unverified-agent", "bad-quote", "owner-stopped"]);
    for (const x of d) { assert.equal(x.available, true, x.id); assert.equal(x.refused, true, `${x.id}: ${x.reason}`); assert.ok(x.layer && x.proof, x.id); }
    assert.match(d[0].reason, /NotPayee/);
    assert.match(d[1].reason, /OverPerTxLimit/);
    assert.match(d[2].reason, /HTTP 401/);
    assert.match(d[3].reason, /below the floor/);
    assert.match(d[4].reason, /PausedByOwner/);
    assert.equal(await w.port.balanceOf(w.port.usdt, OWNER), before, "no money moved");
  });

  test("with the Gateway off the identity drill is shown as NOT RUN, never as a pass; every proof line says what is not run", async () => {
    const w = world("site_r2");
    const d = await runRefusals({ port: w.port, mandate: w.mandate });
    const id = d.find((x) => x.id === "unverified-agent")!;
    assert.deepEqual([id.available, id.refused], [false, false]);
    assert.ok(d.filter((x) => /NOT RUN|NOT DONE/.test(x.proof)).length >= 4, "the proof lines are honest about what has not run on a real network");
  });

  test("a mandate the chain does not know (never configured) cannot fake a refusal", async () => {
    const w = world("site_r3");
    w.port.applyConfig({ ...deriveConfig(w.mandate, DESK, w.port.tokens, { NGN: 1500, IDR: 16000 }), payees: [] });
    const d = await runRefusals({ port: w.port, mandate: w.mandate, identity: gw.identity });
    assert.equal(d[0].refused, true, "an empty allowlist still refuses the burn address");
  });

  test("the price floor: exactly at the floor is accepted, one unit below is refused", () => {
    const expected = 1_000_000n, bps = 100;
    const floor = minBuyFor(expected, bps);
    assert.equal(floor, 990_000n);
    assert.equal(quoteAcceptable(expected, floor, bps), true);
    assert.equal(quoteAcceptable(expected, floor - 1n, bps), false);
    assert.equal(quoteAcceptable(expected, expected * 2n, bps), true, "a better price is accepted");
    assert.equal(minBuyFor(0n, bps), 0n);
  });
});

describe("the mandate card", () => {
  test("reads the live policy: caps, remaining, payees allowed on chain, state; and never includes payee names", async () => {
    const w = world("site_c1");
    const c = await buildCard(w.port, w.mandate);
    assert.equal(c.state, "active");
    assert.equal(c.dailyReleaseCapUsd, 600);
    assert.equal(c.perReleaseMaxUsd, 400);
    assert.equal(c.releaseRemainingTodayUsd, 600);
    assert.deepEqual(c.payees.map((p) => [p.token, p.allowedOnChain]), [["cNGN", true], ["IDRX", true]]);
    assert.ok(!JSON.stringify(c).includes("Ada Secret Name"), "payee names stay private");
    w.port.policy.paused = true;
    assert.equal((await buildCard(w.port, w.mandate)).state, "paused");
    w.port.policy.paused = false; w.port.policy.expiresAt = w.port.clock - 5;
    assert.equal((await buildCard(w.port, w.mandate)).state, "expired");
  });
});

describe("public pages: privacy, escaping, honest empty states", () => {
  function appFor(mode: "sim" | "live", w: ReturnType<typeof world>) {
    return createApp({ mode, network: mode === "sim" ? "simulation" : "celo", portFor: () => w.port, gateway: gw });
  }

  test("in simulation the landing, card and refusals pages render with the demo mandate; payee names never appear", async () => {
    const w = world("site_p1", { label: "Guild <script>alert(1)</script>" });
    const app = appFor("sim", w);
    for (const path of ["/", "/mandate", "/refusals", "/app", "/proof"]) {
      const r = await app.request(path);
      assert.equal(r.status, 200, path);
      const html = await r.text();
      assert.ok(!html.includes("Ada Secret Name"), `${path}: no payee names`);
      assert.ok(!html.includes("<script>alert(1)</script>"), `${path}: the label is escaped`);
      assert.match(html, /Simulation/, `${path}: labelled as simulation`);
    }
    const landing = await (await app.request("/")).text();
    assert.match(landing, /Payroll an AI can run/);
    assert.match(landing, /Locked by the owner/);
    const refusals = await (await app.request("/refusals")).text();
    assert.equal((refusals.match(/<span class="chip">Refused<\/span>/g) ?? []).length, 5);
    assert.ok(!/NOT REFUSED/.test(refusals));
  });

  test("live without the owner's consent: nothing is shown, the pages say so, and the card API is 404", async () => {
    const w = world("site_p2");
    for (const m of Object.values(db.mandates)) m.customer = undefined;
    const app = appFor("live", w);
    const landing = await (await app.request("/")).text();
    assert.match(landing, /No public mandate yet/);
    assert.match(landing, /No payouts yet|payouts to/);
    assert.equal((await app.request(`/api/card/${w.mandate.id}`)).status, 404);
    assert.equal((await app.request(`/mandate/${w.mandate.id}`)).status, 404);
    assert.equal((await app.request("/api/refusals")).status, 404);
    const refusals = await (await app.request("/refusals")).text();
    assert.match(refusals, /No mandate is public yet/);
    // with consent the card appears and still hides names
    w.mandate.customer = { name: "N", role: "r", consent: true };
    const card = await json(await app.request(`/api/card/${w.mandate.id}`));
    assert.equal(card.state, "active");
    assert.ok(!JSON.stringify(card).includes("Ada Secret Name"));
  });

  test("no page invents a number: the landing's payout line comes from recorded payouts only", async () => {
    const w = world("site_p3");
    const html = await (await appFor("sim", w).request("/")).text();
    const claimed = /(\d+) payouts to (\d+) people/.exec(html);
    const paid = Object.values(db.plans).flatMap((p) => p.items.filter((i) => i.status === "paid"));
    if (paid.length) assert.deepEqual([claimed?.[1], claimed?.[2]], [String(paid.length), String(new Set(paid.map((i) => i.payeeAddress.toLowerCase())).size)]);
    else assert.match(html, /No payouts yet/);
    assert.equal(Object.keys(cfg.LOCALS).length, 6);
  });
});
