// The Gateway: how OTHER agents use Mandate. It can never move money.
//   GET  /x402/quote?usd=100&currency=NGN        paid per call over x402; open to any agent (payment is not identity)
//   POST /gateway/proposals/:mandateId           needs a Self-verified agent (a real, unique person behind it); creates a PROPOSAL only:
//                                                the owner still has to approve it, and the router still enforces every limit
//   GET  /gateway/whoami                         the identity the gateway recognised and the person's remaining allowance
// Every refusal names the layer that refused.
import type { Hono, MiddlewareHandler } from "hono";
import { LOCALS, PARAMS, type CurrencyCode } from "../kit/config.js";
import { db, saveNow, type Plan } from "../kit/store.js";
import type { AppDeps } from "../app.js";
import { buildPlan, parsePayroll } from "../core/planner.js";
import type { IdentityGate } from "./identity.js";
import type { PersonLimiter } from "./limits.js";

export interface GatewayDeps {
  identity: IdentityGate;
  limiter: PersonLimiter;
  /** x402 payment middleware for the quote route; absent = the quote route does not exist */
  payment?: MiddlewareHandler;
  /** indicative local units per USD (Textile preview); injected so tests need no network */
  rates?: (code: CurrencyCode, usd: number) => Promise<{ ok: boolean; rate: number; reason?: string; source?: string }>;
  /** most proposals a mandate's inbox may hold at once */
  maxOpenProposals?: number;
}

const refuse = (layer: string, reason: string) => ({ ok: false as const, refused: { layer, reason } });
const utcDay = () => Math.floor(Date.now() / 86_400_000);
const urlPathQuery =(u: string) => { const x = new URL(u); return x.pathname + x.search; };

export function mountGateway(app: Hono, deps: AppDeps, g: GatewayDeps, view: (p: Plan, m: never, explorer?: string) => unknown): void {
  const maxOpen = g.maxOpenProposals ?? 20;
  const who = async (c: { req: { method: string; url: string; header(n: string): string | undefined; text(): Promise<string> } }) => {
    const rawBody = await c.req.text();
    const r = await g.identity.check({ method: c.req.method, url: urlPathQuery(c.req.url), rawBody, header: (n) => c.req.header(n) });
    return { r, rawBody };
  };

  if (g.payment && g.rates) {
    const rates = g.rates;
    app.use("/x402/quote", g.payment);
    app.get("/x402/quote", async (c) => {
      const usd = Number(c.req.query("usd")), code = String(c.req.query("currency") ?? "").toUpperCase() as CurrencyCode;
      if (!LOCALS[code]) return c.json(refuse("input", `currency must be one of ${Object.keys(LOCALS).join(", ")}`), 400);
      if (!Number.isFinite(usd) || usd < PARAMS.perPayoutMinUsd || usd > 100_000) return c.json(refuse("input", `usd must be between ${PARAMS.perPayoutMinUsd} and 100000`), 400);
      const r = await rates(code, usd);
      if (!r.ok) return c.json(refuse("textile", r.reason ?? "no quote available"), 503);
      db.quotesServed++; saveNow();
      return c.json({ ok: true, usd, currency: code, token: LOCALS[code].symbol, localPerUsd: r.rate, estimatedLocal: Number((usd * r.rate).toFixed(LOCALS[code].decimals > 6 ? 4 : 2)), source: r.source ?? "Textile FX indicative preview (includes the venue's fee and spread); a firm quote is requested at execution time", asOf: new Date().toISOString() });
    });
  }

  app.get("/gateway/whoami", async (c) => {
    const { r } = await who(c);
    if (!r.ok) return c.json(refuse("gateway:identity", r.reason), r.status);
    const rem = g.limiter.remaining(r.identity.nullifier, utcDay());
    return c.json({ ok: true, identity: r.identity, allowanceToday: { proposals: rem.proposals, usd: Number(rem.usd6) / 1e6 } });
  });

  app.post("/gateway/proposals/:mandateId", async (c) => {
    const { r, rawBody } = await who(c);
    if (!r.ok) return c.json(refuse("gateway:identity", r.reason), r.status);

    const m = db.mandates[c.req.param("mandateId")];
    if (!m || m.status !== "active") return c.json(refuse("gateway:mandate", "no active mandate with that id"), 404);
    let text: unknown;
    try { text = (JSON.parse(rawBody) as { text?: unknown }).text; } catch { text = undefined; }
    if (typeof text !== "string" || !text || text.length > 20_000) return c.json(refuse("input", 'send {"text": "<payroll as CSV, JSON or plain sentences>"}'), 400);

    // read before acting: refuse if the owner's mandate is not live on chain right now (paused, expired, revoked, never configured)
    const port = deps.portFor(m);
    const [pol, now] = await Promise.all([port.readPolicy({ payees: [], tokens: [], refs: [] }), port.nowSec()]);
    if (!(pol.expiresAt > 0)) return c.json(refuse("payout-router", "NotConfigured: the owner has no mandate on chain"), 409);
    if (pol.paused) return c.json(refuse("payout-router", "PausedByOwner: the owner stopped this mandate"), 409);
    if (pol.expiresAt <= now) return c.json(refuse("payout-router", "Expired: the mandate has expired"), 409);

    const parsed = parsePayroll(text);
    if (!parsed.ok) return c.json({ ...refuse("planner", "payroll could not be read"), errors: parsed.errors }, 422);
    const built = await buildPlan(port, m, parsed.lines, "api");
    if (!built.ok) return c.json({ ...refuse("planner", "the plan breaks the mandate"), errors: built.errors }, 422);

    const open = Object.values(db.plans).filter((p) => p.mandateId === m.id && p.state === "proposed").length;
    if (open >= maxOpen) return c.json(refuse("gateway:inbox", `the owner already has ${open} proposals waiting`), 429);
    const day = utcDay(); // the per-person limit is an app-level allowance on the wall-clock UTC day (the router's own limits use chain time)
    const usd6 = BigInt(built.plan.totalUsd6);
    const lim = g.limiter.check(r.identity.nullifier, usd6, day);
    if (!lim.ok) return c.json(refuse("gateway:person-limit", lim.reason), 429);

    built.plan.proposedBy = { agentId: r.identity.agentId, agentAddress: r.identity.agentAddress, nullifier: r.identity.nullifier, via: g.identity.kind };
    db.plans[built.plan.id] = built.plan;
    g.limiter.record(r.identity.nullifier, usd6, day);
    saveNow();
    return c.json({ ok: true, note: "PROPOSAL ONLY. Nothing has moved: the owner must approve it, and the router still enforces every limit.", plan: view(built.plan, m as never, deps.explorer), warnings: built.warnings }, 201);
  });
}
