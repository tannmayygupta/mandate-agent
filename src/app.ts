// The HTTP surface (Hono). Built as a factory so tests drive it with app.request() and no network.
//
//   owner routes (Bearer <owner token>): see the mandate, preview a payroll, approve it, watch it, retry it
//   public routes: /api/health, /api/stats, /api/proof, /proof (human page), / (dashboard shell)
//
// The server can NOT pause, revoke or reconfigure a mandate: those are the owner's own on-chain actions with the owner's key.
// It only executes within what the owner already authorised (session key + PayoutRouter).
import { Hono } from "hono";
import { createHash, timingSafeEqual } from "node:crypto";
import { getAddress, type Address } from "viem";
import { LOCALS, PARAMS } from "./kit/config.js";
import { db, decide, saveNow, type Mandate, type Plan } from "./kit/store.js";
import type { Port } from "./core/ports.js";
import { buildPlan, parsePayroll } from "./core/planner.js";
import { executePlan } from "./core/engine.js";
import { validateBundle } from "./mandateBundle.js";
import { dashboardHtml } from "./web/dashboard.js";
import { cardPageHtml, landingHtml, refusalsHtml } from "./web/site.js";
import { buildCard } from "./core/card.js";
import { runRefusals } from "./core/refusals.js";
import { proofHtml } from "./web/proof.js";
import { loadTestnetEvidence, testnetHtml } from "./web/testnet.js";
import { mountGateway, type GatewayDeps } from "./gateway/routes.js";
import type { RouterSummary } from "./core/chainProof.js";
import type { IntakePort, IntakeSource } from "./intake/agentVault.js";

export interface AppDeps {
  /** other agents' entry point (x402 quotes, Self-verified proposals). Absent = the routes do not exist. */
  gateway?: GatewayDeps;
  /** optional: read the owner's approved hours by signing in through Agent Vault. Absent = the route does not exist. */
  intake?: { sources: IntakeSource[]; port: IntakePort };
  mode: "sim" | "live";
  network: string;
  /** the Port for a mandate (sim: one in-memory port; live: owner wallet + session key + desk) */
  portFor(m: Mandate): Port;
  /** block explorer base url for tx links */
  explorer?: string;
  /** hackathon attribution code, shown on /proof so anyone can search for it */
  tag?: string;
  /** background runner (tests inject one that can be awaited) */
  run?: (fn: () => Promise<unknown>) => void;
  /** ERC-8004 registration file for the desk agent (served at /agent.json); absent in simulation */
  registration?: () => unknown;
  /** operator token for POST /admin/mandates (import a mandate bundle). Unset = the route does not exist. */
  adminToken?: string;
  /** totals rebuilt from the router's events (live mode); /proof shows them next to our own records and flags any difference */
  chainProof?: () => Promise<RouterSummary>;
}

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function mandateForToken(token: string | undefined): Mandate | undefined {
  if (!token) return undefined;
  const h = hashToken(token);
  return Object.values(db.mandates).find((m) => m.tokenHash && same(m.tokenHash, h));
}

const usd = (v: string | bigint) => Number(v) / 1e6;
/** a plan in a shape the UI can show: amounts as numbers/strings, never BigInt */
export function view(plan: Plan, m: Mandate, explorer?: string) {
  return {
    id: plan.id, state: plan.state, proposedBy: plan.proposedBy ? { agentId: plan.proposedBy.agentId, via: plan.proposedBy.via } : null, createdAt: plan.createdAt, totalUsd: usd(plan.totalUsd6),
    groups: plan.groups.map((g) => ({
      currency: g.currency, token: LOCALS[g.currency].symbol, state: g.state, usd: usd(g.usd6), rate: g.rate ?? null,
      releaseTx: g.releaseTx, swapTx: g.swapTx, returnTx: g.returnTx, payTx: g.payTx, taggedSwap: g.taggedSwap ?? null,
      error: g.error ?? null, attention: g.attention ?? null,
    })),
    items: plan.items.map((i) => {
      const p = m.payees.find((x) => x.id === i.payeeId);
      const dec = LOCALS[i.currency].decimals;
      return {
        payee: p?.label ?? i.payeeId, address: i.payeeAddress, currency: i.currency, token: LOCALS[i.currency].symbol, usd: usd(i.usd6),
        estLocal: i.estLocal ? Number(i.estLocal) / 10 ** dec : null, paidLocal: i.paidLocal ? Number(i.paidLocal) / 10 ** dec : null,
        status: i.status, payoutTx: i.payoutTx, note: i.note ?? null,
      };
    }),
    explorer,
  };
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const run = deps.run ?? ((fn: () => Promise<unknown>) => { void fn().catch((e) => console.error("[background]", e)); });

  // --- tiny per-IP rate limit on writes ---
  const hits = new Map<string, number[]>();
  app.use("/api/*", async (c, next) => {
    if (c.req.method !== "GET") {
      const ip = c.req.header("x-forwarded-for")?.split(",")[0].trim() ?? "local";
      const now = Date.now(), arr = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
      if (arr.length >= 60) return c.json({ error: "rate limited" }, 429);
      arr.push(now); hits.set(ip, arr);
    }
    await next();
  });

  const owner = async (c: { req: { header(n: string): string | undefined } }) => mandateForToken(c.req.header("authorization")?.replace(/^Bearer\s+/i, "").trim());

  // ---------------- public ----------------
  app.get("/api/health", (c) => c.json({ ok: true, mode: deps.mode, network: deps.network }));

  app.get("/api/stats", (c) => {
    const plans = Object.values(db.plans);
    const paid = plans.flatMap((p) => p.items.filter((i) => i.status === "paid"));
    return c.json({
      mode: deps.mode, network: deps.network,
      mandates: Object.keys(db.mandates).length, plans: plans.length, plansDone: plans.filter((p) => p.state === "done").length,
      payoutsPaid: paid.length, distinctRecipients: new Set(paid.map((i) => i.payeeAddress.toLowerCase())).size,
      volumeUsd: paid.reduce((s, i) => s + usd(i.usd6), 0), swaps: db.swaps.length, params: { minConversionUsd: PARAMS.perPayoutMinUsd, slippageBps: PARAMS.payrollSlippageBps },
    });
  });

  app.get("/api/proof", async (c) => c.json(await proofData(deps)));
  app.get("/proof", async (c) => c.html(proofHtml(await proofData(deps), deps)));
  // the recorded Celo Sepolia evidence, rendered from the committed files only (see src/web/testnet.ts); works in any mode and is always labelled testnet
  app.get("/testnet", (c) => c.html(testnetHtml(loadTestnetEvidence())));
  app.get("/api/testnet", (c) => c.json(loadTestnetEvidence()));
  // ---- public site: only mandates whose owner agreed to show them (always the demo mandate in simulation) ----
  const ctx = { mode: deps.mode, network: deps.network, explorer: deps.explorer };
  const showable = (m: Mandate) => m.status === "active" && (deps.mode === "sim" || m.customer?.consent === true);
  const publicMandate = () => Object.values(db.mandates).find(showable);
  const cardOf = async (m: Mandate | undefined) => { if (!m) return null; try { return await buildCard(deps.portFor(m), m); } catch { return null; } };
  app.get("/", async (c) => {
    const plans = Object.values(db.plans), paid = plans.flatMap((p) => p.items.filter((i) => i.status === "paid"));
    return c.html(landingHtml(ctx, { card: await cardOf(publicMandate()), stats: { payouts: paid.length, recipients: new Set(paid.map((i) => i.payeeAddress.toLowerCase())).size, swaps: db.swaps.length } }));
  });
  app.get("/app", (c) => c.html(dashboardHtml({ mode: deps.mode, network: deps.network })));
  app.get("/mandate", async (c) => c.html(cardPageHtml(ctx, await cardOf(publicMandate()))));
  app.get("/mandate/:id", async (c) => { const m = db.mandates[c.req.param("id")]; const ok = !!m && showable(m); return c.html(cardPageHtml(ctx, ok ? await cardOf(m) : null), ok ? 200 : 404); });
  app.get("/api/card/:id", async (c) => { const m = db.mandates[c.req.param("id")]; if (!m || !showable(m)) return c.json({ error: "not found" }, 404); return c.json(await buildCard(deps.portFor(m), m)); });
  const drillsOf = async () => { const m = publicMandate(); if (!m) return null; try { return { m, drills: await runRefusals({ port: deps.portFor(m), mandate: m, identity: deps.gateway?.identity }) }; } catch { return null; } };
  app.get("/refusals", async (c) => { const r = await drillsOf(); return c.html(refusalsHtml(ctx, r?.drills ?? null, r?.m.label)); });
  app.get("/api/refusals", async (c) => { const r = await drillsOf(); return r ? c.json({ mandate: r.m.label, drills: r.drills }) : c.json({ error: "no public mandate" }, 404); });
  app.get("/agent.json", (c) => (deps.registration ? c.json(deps.registration() as object) : c.json({ error: "no agent identity in simulation mode" }, 404)));

  if (deps.gateway) mountGateway(app, deps, deps.gateway, view as never);

  // ---------------- operator: import a mandate bundle (made by `npm run owner -- init`; contains no secrets) ----------------
  app.post("/admin/mandates", async (c) => {
    if (!deps.adminToken) return c.json({ error: "not found" }, 404);
    if (!same(hashToken(c.req.header("x-admin-token") ?? ""), hashToken(deps.adminToken))) return c.json({ error: "unauthorized" }, 401);
    const raw = await c.req.json().catch(() => null);
    const res = validateBundle(raw);
    if (!res.ok) return c.json({ ok: false, errors: res.errors }, 422);
    const prev = db.mandates[res.mandate.id];
    db.mandates[res.mandate.id] = { ...res.mandate, createdAt: prev?.createdAt ?? res.mandate.createdAt };
    saveNow();
    return c.json({ ok: true, id: res.mandate.id, replaced: !!prev });
  });

  // ---------------- owner ----------------
  app.get("/api/mandate", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    const port = deps.portFor(m);
    const tokens = [port.usdt, ...[...new Set(m.payees.map((p) => p.currency))].map((k) => port.tokens.local[k]!)];
    const pol = await port.readPolicy({ payees: m.payees.map((p) => getAddress(p.address)), tokens, refs: [] });
    const now = await port.nowSec();
    const day = Math.floor(now / 86_400);
    const rem = (t: Address) => { const k = getAddress(t); const l = pol.releaseLimit.get(k); return l ? Number(l.dailyMax - (pol.releaseSpent.get(`${k}|${day}`) ?? 0n)) / 1e6 : 0; };
    return c.json({
      id: m.id, label: m.label, status: m.status, mode: deps.mode, network: deps.network, ownerWallet: m.ownerWallet, desk: port.desk, router: port.router,
      expiresAt: m.expiresAt, expired: m.expiresAt <= now,
      onchain: { configured: pol.expiresAt > 0, paused: pol.paused, expiresAt: pol.expiresAt, desk: pol.desk, releaseRemainingTodayUsd: rem(port.usdt), dailyCapUsd: m.dailyCapUsd, perReleaseMaxUsd: m.perReleaseMaxUsd, payeesAllowlisted: m.payees.filter((p) => pol.payees.has(getAddress(p.address))).length },
      payees: m.payees.map((p) => ({ id: p.id, label: p.label, address: p.address, currency: p.currency, token: LOCALS[p.currency].symbol, maxPerPayoutUsd: p.maxPerPayoutUsd, onchain: pol.payees.has(getAddress(p.address)) })),
      grantTx: m.grantTx, revokeTx: m.revokeTx, explorer: deps.explorer,
      intake: (deps.intake?.sources ?? []).map((s) => ({ id: s.id, label: s.label })),
      limits: { minConversionUsd: PARAMS.perPayoutMinUsd, maxItems: PARAMS.planMaxItems, slippageBps: PARAMS.payrollSlippageBps },
    });
  });

  app.post("/api/payroll/preview", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    const body = await c.req.json().catch(() => null) as { text?: string } | null;
    if (!body?.text || typeof body.text !== "string" || body.text.length > 20_000) return c.json({ error: "send {\"text\": \"payroll\"} (CSV, JSON or plain sentences)" }, 400);
    const parsed = parsePayroll(body.text);
    if (!parsed.ok) return c.json({ ok: false, errors: parsed.errors }, 422);
    const res = await buildPlan(deps.portFor(m), m, parsed.lines, "text");
    if (!res.ok) return c.json({ ok: false, errors: res.errors }, 422);
    db.plans[res.plan.id] = res.plan; saveNow();
    return c.json({ ok: true, plan: view(res.plan, m, deps.explorer), warnings: res.warnings });
  });

  // read the owner's approved hours from their tracker THROUGH Agent Vault (the agent never sees the password); the result is a PREVIEW like any typed payroll
  app.post("/api/payroll/intake", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    if (!deps.intake) return c.json({ error: "no intake source is configured" }, 404);
    const body = await c.req.json().catch(() => null) as { sourceId?: string } | null;
    const src = deps.intake.sources.find((s) => s.id === body?.sourceId);
    if (!src) return c.json({ error: "unknown source", sources: deps.intake.sources.map((s) => ({ id: s.id, label: s.label })) }, 404);
    let got: { text: string; lines: number };
    try { got = await deps.intake.port.fetchApproved(src); }
    catch (e) { const code = (e as { code?: string }).code ?? "unavailable"; return c.json({ ok: false, error: (e as Error).message, code }, code === "no_login" || code === "login_blocked" ? 409 : 502); }
    const parsed = parsePayroll(got.text);
    if (!parsed.ok) return c.json({ ok: false, errors: parsed.errors, note: "the page text could not be read as payroll lines" }, 422);
    const res = await buildPlan(deps.portFor(m), m, parsed.lines, "api");
    if (!res.ok) return c.json({ ok: false, errors: res.errors }, 422);
    db.plans[res.plan.id] = res.plan; saveNow();
    return c.json({ ok: true, plan: view(res.plan, m, deps.explorer), warnings: res.warnings, intake: { source: src.label, via: deps.intake.port.kind, lines: got.lines } });
  });

  app.post("/api/plans/:id/approve", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    const plan = db.plans[c.req.param("id")];
    if (!plan || plan.mandateId !== m.id) return c.json({ error: "not found" }, 404);
    if (plan.state !== "proposed") return c.json({ error: `plan is ${plan.state}` }, 409);
    plan.state = "approved"; plan.approvedAt = Date.now(); saveNow();
    run(() => executePlan(deps.portFor(m), m, plan.id));
    return c.json({ ok: true, plan: view(plan, m, deps.explorer) }, 202);
  });

  // the owner declines a waiting proposal (typed, imported or from another agent). Nothing has moved, so it is simply removed: this is
  // also how a flooded inbox is cleared. Anything already approved or running cannot be rejected, only stopped on chain by the owner.
  app.post("/api/plans/:id/reject", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    const plan = db.plans[c.req.param("id")];
    if (!plan || plan.mandateId !== m.id) return c.json({ error: "not found" }, 404);
    if (plan.state !== "proposed") return c.json({ error: `plan is ${plan.state}; only a proposal that has not been approved can be rejected` }, 409);
    delete db.plans[plan.id];
    decide({ kind: "rejected", reason: `the owner rejected proposal ${plan.id}${plan.proposedBy ? ` from agent ${plan.proposedBy.agentId}` : ""}` });
    saveNow();
    return c.json({ ok: true, rejected: plan.id });
  });

  app.post("/api/plans/:id/retry", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    const plan = db.plans[c.req.param("id")];
    if (!plan || plan.mandateId !== m.id) return c.json({ error: "not found" }, 404);
    if (plan.state !== "attention") return c.json({ error: `plan is ${plan.state}; only plans needing attention can be retried` }, 409);
    run(() => executePlan(deps.portFor(m), m, plan.id));
    return c.json({ ok: true, plan: view(plan, m, deps.explorer) }, 202);
  });

  app.get("/api/plans", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    return c.json({ plans: Object.values(db.plans).filter((p) => p.mandateId === m.id).sort((a, b) => b.createdAt - a.createdAt).map((p) => view(p, m, deps.explorer)) });
  });

  app.get("/api/plans/:id", async (c) => {
    const m = await owner(c); if (!m) return c.json({ error: "unauthorized" }, 401);
    const plan = db.plans[c.req.param("id")];
    if (!plan || plan.mandateId !== m.id) return c.json({ error: "not found" }, 404);
    return c.json(view(plan, m, deps.explorer));
  });

  return app;
}

/** Everything /proof shows. Public: no tokens, no private data; the customer is named only with their consent. */
export async function proofData(deps: AppDeps) {
  const plans = Object.values(db.plans);
  const mandates = Object.values(db.mandates);
  const groups = plans.flatMap((p) => p.groups.map((g) => ({ plan: p.id, ...g })));
  const paidItems = plans.flatMap((p) => p.items.filter((i) => i.status === "paid").map((i) => ({ plan: p.id, ...i })));
  return {
    mode: deps.mode, network: deps.network, explorer: deps.explorer ?? null, attributionTag: deps.tag ?? null,
    chain: deps.chainProof ? await deps.chainProof().catch((e: Error) => ({ error: e.message.split("\n")[0].slice(0, 160) })) : null,
    honesty: deps.mode === "sim" ? "SIMULATION: no real money and no on-chain transactions. Hashes below are simulated." : "LIVE on Celo. Every hash links to the explorer.",
    mandates: mandates.map((m) => ({ id: m.id, label: m.label, status: m.status, ownerWallet: m.ownerWallet, grantTx: m.grantTx ?? null, revokeTx: m.revokeTx ?? null, expiresAt: m.expiresAt, customer: m.customer?.consent ? { name: m.customer.name, role: m.customer.role } : null, payees: m.payees.length })),
    totals: { plans: plans.length, plansDone: plans.filter((p) => p.state === "done").length, payouts: paidItems.length, distinctRecipients: new Set(paidItems.map((i) => i.payeeAddress.toLowerCase())).size, volumeUsd: paidItems.reduce((s, i) => s + usd(i.usd6), 0), swaps: groups.filter((g) => g.swapTx).length, swapsTagged: groups.filter((g) => g.taggedSwap).length },
    swaps: db.swaps.slice(-50).reverse(),
    recentPayouts: paidItems.slice(-50).reverse().map((i) => ({ plan: i.plan, to: i.payeeAddress, currency: i.currency, token: LOCALS[i.currency].symbol, usd: usd(i.usd6), local: i.paidLocal ? Number(i.paidLocal) / 10 ** LOCALS[i.currency].decimals : null, tx: i.payoutTx ?? null })),
    decisions: db.decisions.slice(-40).reverse(),
  };
}
