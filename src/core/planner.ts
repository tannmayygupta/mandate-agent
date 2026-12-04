// Payroll text -> a validated, all-or-nothing plan. Nothing here moves money.
//
// Safety rules (each is tested):
//   - only payees already on the mandate can appear (by label or address); anything else is an error, never a guess;
//   - one bad line rejects the WHOLE submission with every reason listed (a payroll must be exact, never half-applied);
//   - currency comes from the mandate's payee record, never from the request;
//   - amounts are exact integers (micro-dollars), parsed from decimal text with no floating point;
//   - the plan is pre-checked against the LIVE on-chain policy, so a refusal is explained before any money moves.
import { getAddress, isAddress, keccak256, parseUnits, toHex, type Hex } from "viem";
import { ACTIVE_CURRENCIES, LOCALS, PARAMS } from "../kit/config.js";
import type { GroupRun, Mandate, Payee, Plan, PlanItem } from "../kit/store.js";
import type { Port } from "./ports.js";
import { applyPay, applyRelease, clonePolicy, type Refusal } from "./policy.js";

export interface PayrollLine { who: string; usd6: bigint; note?: string }
export interface LineError { line: number; who?: string; reason: string }
export type ParseResult = { ok: true; lines: PayrollLine[] } | { ok: false; errors: LineError[] };

export const makeRef = (...parts: string[]): Hex => keccak256(toHex(parts.join("|")));

/** Decimal text ("120", "$1,200.50", "49.99 USD") -> micro-dollars. Rejects <= 0, more than 6 decimals and anything odd. */
export function parseUsd(raw: string): bigint | null {
  const t = raw.trim().replace(/^\$/, "").replace(/\s*(usd[t]?|dollars?)$/i, "").trim();
  // a comma is accepted only as a thousands separator ("1,200.50"); "49,99" (a decimal comma) is ambiguous money and is refused, never guessed
  if (t.includes(",") && !/^\d{1,3}(,\d{3})+(\.\d{1,6})?$/.test(t)) return null;
  const s = t.replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(s)) return null;
  const v = parseUnits(s, 6);
  return v > 0n ? v : null;
}

/** Accepts a JSON array, CSV/TSV lines ("Ada,120"), or plain sentences ("pay Ada $120 and Chidi 80 usd"). */
export function parsePayroll(text: string): ParseResult {
  const t = text.trim();
  const errors: LineError[] = [];
  const lines: PayrollLine[] = [];
  if (!t) return { ok: false, errors: [{ line: 0, reason: "empty payroll" }] };

  if (t.startsWith("[") || t.startsWith("{")) {
    let data: unknown;
    try { data = JSON.parse(t); } catch { return { ok: false, errors: [{ line: 0, reason: "not valid JSON" }] }; }
    const arr = Array.isArray(data) ? data : (data as { payments?: unknown })?.payments;
    if (!Array.isArray(arr)) return { ok: false, errors: [{ line: 0, reason: "expected a JSON array of {payee, usd}" }] };
    arr.forEach((row, i) => {
      const o = row as Record<string, unknown>;
      const who = String(o?.payee ?? o?.who ?? o?.name ?? o?.address ?? "").trim();
      const amt = o?.usd ?? o?.amount;
      const usd6 = typeof amt === "number" ? parseUsd(String(amt)) : typeof amt === "string" ? parseUsd(amt) : null;
      if (!who) errors.push({ line: i + 1, reason: "missing payee" });
      else if (usd6 === null) errors.push({ line: i + 1, who, reason: `invalid amount ${JSON.stringify(amt)}` });
      else lines.push({ who, usd6, note: typeof o?.note === "string" ? o.note : undefined });
    });
    return errors.length ? { ok: false, errors } : { ok: true, lines };
  }

  const rows = t.split(/\r?\n|;/).map((r) => r.trim()).filter(Boolean);
  const looksTabular = rows.every((r) => /[,\t]/.test(r)) && rows.some((r) => /^[^,\t]+[,\t]\s*\$?\s*\d/.test(r));
  if (looksTabular) {
    rows.forEach((r, i) => {
      const cells = r.split(/[,\t]/).map((c) => c.trim());
      if (i === 0 && cells.length >= 2 && parseUsd(cells[1]) === null && /payee|name|label|who|address/i.test(cells[0])) return; // header row
      if (cells.length < 2) { errors.push({ line: i + 1, reason: "expected 'payee,amount'" }); return; }
      const usd6 = parseUsd(cells[1]);
      if (!cells[0]) errors.push({ line: i + 1, reason: "missing payee" });
      else if (usd6 === null) errors.push({ line: i + 1, who: cells[0], reason: `invalid amount "${cells[1]}" (use plain numbers, no thousands separators)` });
      else lines.push({ who: cells[0], usd6, note: cells[2] || undefined });
    });
    return errors.length ? { ok: false, errors } : { ok: true, lines };
  }

  // free text: split into clauses; each clause's LAST number is the amount, the words before it are the payee
  const clauses = t.split(/\r?\n|;|,|\band\b/i).map((c) => c.trim()).filter(Boolean);
  clauses.forEach((c, i) => {
    const m = c.match(/^(?:please\s+)?(?:pay\s+)?(.*?)[\s:=-]*\$?\s*(\d+(?:\.\d{1,6})?)\s*(?:usd[t]?|dollars?|\$)?\s*$/i);
    if (!m) { errors.push({ line: i + 1, reason: `could not read "${c}" (expected a name and an amount)` }); return; }
    const who = m[1].replace(/\b(to|for|gets?|:|-)\s*$/i, "").replace(/^\s*(to)\s+/i, "").trim();
    const usd6 = parseUsd(m[2]);
    if (!who) errors.push({ line: i + 1, reason: `no payee in "${c}"` });
    else if (usd6 === null) errors.push({ line: i + 1, who, reason: `invalid amount "${m[2]}"` });
    else lines.push({ who, usd6 });
  });
  return errors.length ? { ok: false, errors } : { ok: true, lines };
}

export function findPayee(m: Mandate, who: string): Payee | undefined {
  const w = who.trim().toLowerCase();
  if (isAddress(who.trim(), { strict: false })) {
    const a = getAddress(who.trim());
    return m.payees.find((p) => getAddress(p.address) === a);
  }
  return m.payees.find((p) => p.label.trim().toLowerCase() === w || p.id.toLowerCase() === w);
}

const fmtRefusal = (r: Refusal) => `${r.code}: ${r.detail}`;
const usdText = (v: bigint) => (Number(v) / 1e6).toFixed(2);

export type PlanResult = { ok: true; plan: Plan; warnings: string[] } | { ok: false; errors: LineError[] };

export async function buildPlan(port: Port, mandate: Mandate, lines: PayrollLine[], source: Plan["source"], nowMs = Date.now()): Promise<PlanResult> {
  const errors: LineError[] = [];
  const warnings: string[] = [];
  const nowSec = await port.nowSec();

  if (mandate.status !== "active") return { ok: false, errors: [{ line: 0, reason: `mandate is ${mandate.status}, not active` }] };
  if (mandate.expiresAt <= nowSec) return { ok: false, errors: [{ line: 0, reason: "mandate has expired" }] };
  if (lines.length === 0) return { ok: false, errors: [{ line: 0, reason: "no payments" }] };
  if (lines.length > PARAMS.planMaxItems) return { ok: false, errors: [{ line: 0, reason: `too many payments (max ${PARAMS.planMaxItems} per run)` }] };

  const planId = `plan_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const seen = new Set<string>();
  const items: PlanItem[] = [];

  lines.forEach((ln, i) => {
    const payee = findPayee(mandate, ln.who);
    if (!payee) { errors.push({ line: i + 1, who: ln.who, reason: "not on this mandate's payee list (the owner must add them first)" }); return; }
    if (seen.has(payee.id)) { errors.push({ line: i + 1, who: ln.who, reason: `${payee.label} appears twice: combine into one line` }); return; }
    seen.add(payee.id);
    if (!ACTIVE_CURRENCIES.includes(payee.currency)) { errors.push({ line: i + 1, who: ln.who, reason: `${payee.currency} corridor is not enabled` }); return; }
    const maxUsd6 = BigInt(Math.round(payee.maxPerPayoutUsd * 1e6));
    if (ln.usd6 > maxUsd6) { errors.push({ line: i + 1, who: ln.who, reason: `$${usdText(ln.usd6)} is above ${payee.label}'s limit of $${payee.maxPerPayoutUsd} per payout` }); return; }
    if (ln.usd6 < 500_000n) { errors.push({ line: i + 1, who: ln.who, reason: "below the $0.50 minimum per payment" }); return; }
    items.push({ payeeId: payee.id, payeeAddress: getAddress(payee.address), currency: payee.currency, usd6: ln.usd6.toString(), status: "planned", ref: makeRef(planId, payee.currency, payee.id, "pay"), note: ln.note });
  });
  if (errors.length) return { ok: false, errors };

  // group by currency: ONE release, swap, return and payBatch per currency
  const groups: GroupRun[] = [];
  items.forEach((it, idx) => {
    let g = groups.find((x) => x.currency === it.currency);
    if (!g) { g = { currency: it.currency, state: "pending", usd6: "0", itemIdx: [], releaseRef: makeRef(planId, it.currency, "release") }; groups.push(g); }
    g.itemIdx.push(idx);
    g.usd6 = (BigInt(g.usd6) + BigInt(it.usd6)).toString();
  });
  const minSwap = BigInt(Math.round(PARAMS.perPayoutMinUsd * 1e6));
  const maxRelease = BigInt(Math.round(mandate.perReleaseMaxUsd * 1e6));
  for (const g of groups) {
    if (BigInt(g.usd6) < minSwap) errors.push({ line: 0, reason: `${g.currency} total $${usdText(BigInt(g.usd6))} is below the $${PARAMS.perPayoutMinUsd} minimum conversion size` });
    if (BigInt(g.usd6) > maxRelease) errors.push({ line: 0, reason: `${g.currency} total $${usdText(BigInt(g.usd6))} is above the per-release limit of $${mandate.perReleaseMaxUsd}` });
  }
  if (errors.length) return { ok: false, errors };

  // indicative local amounts (preview prices): shown to the owner; the delivered amount is set by the firm quote
  for (const g of groups) {
    const local = LOCALS[g.currency];
    const q = await port.localPerUsd(g.currency);
    if (!q.ok) { errors.push({ line: 0, reason: `${g.currency} corridor has no quote right now (${q.reason ?? "unavailable"})` }); continue; }
    g.rate = q.rate;
    for (const idx of g.itemIdx) {
      const it = items[idx];
      it.estLocal = BigInt(Math.floor((Number(it.usd6) / 1e6) * q.rate * 10 ** local.decimals)).toString();
    }
  }
  if (errors.length) return { ok: false, errors };

  // pre-check against the LIVE on-chain policy (same rules as the contract, proven equal by the differential fuzz test)
  const pol = clonePolicy(await port.readPolicy({
    payees: items.map((i) => getAddress(i.payeeAddress)),
    tokens: [port.usdt, ...groups.map((g) => port.tokens.local[g.currency]!)],
    refs: [...groups.map((g) => g.releaseRef as Hex), ...items.map((i) => i.ref as Hex)],
  }));
  for (const g of groups) {
    const r = applyRelease(pol, nowSec, port.usdt, BigInt(g.usd6), g.releaseRef);
    if (r) errors.push({ line: 0, reason: `the chain would refuse the ${g.currency} release: ${fmtRefusal(r)}` });
  }
  // payouts are applied one after another on the cloned policy, so the plan's OWN earlier payments count toward the daily limit:
  // a plan that would exceed it is refused here, before the conversion, not by the chain after the money was already converted
  items.forEach((it, i) => {
    const est = BigInt(it.estLocal ?? "0");
    const withBuffer = est + est / 50n; // +2%: the firm quote can land a little above the preview
    const r = applyPay(pol, nowSec, port.tokens.local[it.currency]!, getAddress(it.payeeAddress), withBuffer, it.ref);
    if (r) errors.push({ line: i + 1, who: it.payeeId, reason: `the chain would refuse this payout: ${fmtRefusal(r)}` });
  });
  if (errors.length) return { ok: false, errors };

  const totalUsd6 = items.reduce((s, i) => s + BigInt(i.usd6), 0n);
  const plan: Plan = { id: planId, mandateId: mandate.id, createdAt: nowMs, state: "proposed", items, groups, totalUsd6: totalUsd6.toString(), source };
  if (groups.some((g) => g.rate === undefined)) warnings.push("some corridors have no indicative rate");
  return { ok: true, plan, warnings };
}
