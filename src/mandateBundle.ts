// Strict validation of a mandate bundle (produced by `npm run owner -- init`, imported by the operator). Never trust it:
// every field is checked, addresses are checksummed, numbers are bounded.
import { getAddress, isAddress } from "viem";
import { ACTIVE_CURRENCIES, type CurrencyCode } from "./kit/config.js";
import type { Mandate, Payee } from "./kit/store.js";

const slug = /^[a-z0-9][a-z0-9_-]{1,63}$/i;
const hex = (s: unknown, n?: number): s is string => typeof s === "string" && /^0x[0-9a-fA-F]+$/.test(s) && (n === undefined || s.length === n);

export type BundleResult = { ok: true; mandate: Mandate } | { ok: false; errors: string[] };

export function validateBundle(raw: unknown, nowSec = Math.floor(Date.now() / 1000)): BundleResult {
  const errors: string[] = [];
  const o = (raw ?? {}) as Record<string, unknown>;
  const num = (k: string, min: number, max: number) => { const v = o[k]; if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) { errors.push(`${k} must be a number between ${min} and ${max}`); return 0; } return v; };
  const str = (k: string, max: number) => { const v = o[k]; if (typeof v !== "string" || !v.trim() || v.length > max) { errors.push(`${k} must be a non-empty string (max ${max} chars)`); return ""; } return v.trim(); };

  const id = str("id", 64); if (id && !slug.test(id)) errors.push("id must be letters, digits, - or _ (2 to 64 chars)");
  const label = str("label", 80);
  const ownerWallet = typeof o.ownerWallet === "string" && isAddress(o.ownerWallet, { strict: false }) ? getAddress(o.ownerWallet) : (errors.push("ownerWallet must be an address"), "");
  const dailyCapUsd = num("dailyCapUsd", 1, 100_000);
  const perReleaseMaxUsd = num("perReleaseMaxUsd", 1, 100_000);
  if (perReleaseMaxUsd > dailyCapUsd) errors.push("perReleaseMaxUsd cannot exceed dailyCapUsd");
  const expiresAt = num("expiresAt", nowSec, nowSec + 400 * 86_400);
  const status = o.status === "active" || o.status === "revoked" ? o.status : (errors.push('status must be "active" or "revoked"'), "active" as const);
  const tokenHash = typeof o.tokenHash === "string" && /^[0-9a-f]{64}$/.test(o.tokenHash) ? o.tokenHash : (errors.push("tokenHash must be a sha256 hex string"), "");

  const payees: Payee[] = [];
  if (!Array.isArray(o.payees) || o.payees.length === 0 || o.payees.length > 50) errors.push("payees must be a list of 1 to 50");
  else {
    const seenId = new Set<string>(), seenAddr = new Set<string>();
    o.payees.forEach((p: Record<string, unknown>, i: number) => {
      const pid = typeof p?.id === "string" && slug.test(p.id) ? p.id : (errors.push(`payees[${i}].id invalid`), "");
      const plabel = typeof p?.label === "string" && p.label.trim() && p.label.length <= 60 ? p.label.trim() : (errors.push(`payees[${i}].label invalid`), "");
      const addr = typeof p?.address === "string" && isAddress(p.address, { strict: false }) ? getAddress(p.address) : (errors.push(`payees[${i}].address invalid`), "");
      const cur = ACTIVE_CURRENCIES.includes(p?.currency as CurrencyCode) ? (p.currency as CurrencyCode) : (errors.push(`payees[${i}].currency must be one of ${ACTIVE_CURRENCIES.join(", ")}`), "NGN" as CurrencyCode);
      const max = typeof p?.maxPerPayoutUsd === "number" && p.maxPerPayoutUsd >= 1 && p.maxPerPayoutUsd <= 10_000 ? p.maxPerPayoutUsd : (errors.push(`payees[${i}].maxPerPayoutUsd must be 1 to 10000`), 0);
      if (pid && seenId.has(pid.toLowerCase())) errors.push(`payees[${i}].id duplicated`);
      if (addr && seenAddr.has(addr)) errors.push(`payees[${i}].address duplicated`);
      seenId.add(pid.toLowerCase()); seenAddr.add(addr);
      payees.push({ id: pid, label: plabel, address: addr, currency: cur, maxPerPayoutUsd: max });
    });
    // a payroll line names a payee by label OR id: any name that could mean two people is refused up front
    const names = new Map<string, number>();
    payees.forEach((p, i) => { for (const n of new Set([p.label.toLowerCase(), p.id.toLowerCase()])) { if (!n) continue; const prev = names.get(n); if (prev !== undefined && prev !== i) errors.push(`payees[${i}] and payees[${prev}] share the name "${n}" (a label or id): a payroll line could mean either`); else names.set(n, i); } });
  }

  let sessionSerialized: string | undefined;
  if (o.sessionSerialized !== undefined) {
    try { const s = JSON.parse(String(o.sessionSerialized)); if (!s?.walletAddress || !s?.publicKey || typeof s?.expiry !== "number") throw new Error(); if ("privateKey" in s || "signer" in s) errors.push("sessionSerialized must contain no key material");
      // the engine returns funds to `ownerWallet`: a session granted by a DIFFERENT wallet would split custody between two owners
      if (ownerWallet && getAddress(s.walletAddress) !== ownerWallet) errors.push(`sessionSerialized was granted by wallet ${getAddress(s.walletAddress)}, not the mandate's ownerWallet ${ownerWallet}`);
      sessionSerialized = String(o.sessionSerialized); }
    catch { errors.push("sessionSerialized must be the JSON of a serialized session"); }
  }
  for (const k of ["grantTx", "revokeTx"] as const) if (o[k] !== undefined && !hex(o[k], 66)) errors.push(`${k} must be a 32-byte hex hash`);
  let customer: Mandate["customer"];
  if (o.customer !== undefined) {
    const c = o.customer as Record<string, unknown>;
    if (typeof c?.name === "string" && typeof c?.role === "string" && typeof c?.consent === "boolean" && c.name.length <= 80 && c.role.length <= 80) customer = { name: c.name, role: c.role, consent: c.consent };
    else errors.push("customer must be {name, role, consent:boolean}");
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, mandate: { id, createdAt: typeof o.createdAt === "number" ? o.createdAt : Date.now(), ownerWallet, label, payees, dailyCapUsd, perReleaseMaxUsd, expiresAt, status, tokenHash, sessionSerialized, grantTx: o.grantTx as string | undefined, revokeTx: o.revokeTx as string | undefined, customer } };
}
