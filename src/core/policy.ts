// Pure TypeScript model of the PayoutRouter rules (contracts/PayoutRouter.sol).
//
// Used in two places:
//   1. the engine pre-checks every plan item with it, so a refusal is explained BEFORE any money moves;
//   2. test/contracts/router.fuzz.test.ts runs thousands of random operations against the compiled contract and
//      this model side by side and fails on the first disagreement (so the off-chain check cannot drift from the chain).
//
// The ORDER of the checks below is the same as in the contract on purpose: the first failing rule is the one reported.
import { getAddress, type Address } from "viem";

export type RefusalCode =
  | "NotConfigured"
  | "Expired"
  | "PausedByOwner"
  | "ZeroAmount"
  | "NotPayee"
  | "RefAlreadyUsed"
  | "TokenNotAllowed"
  | "OverPerTxLimit"
  | "OverDailyLimit";

export interface Refusal { code: RefusalCode; detail: string }
export interface LimitCfg { perTxMax: bigint; dailyMax: bigint }

export interface PolicyModel {
  desk: Address | null;
  expiresAt: number; // unix seconds, 0 = never configured
  paused: boolean;
  payees: Set<Address>;
  payLimit: Map<Address, LimitCfg>;
  releaseLimit: Map<Address, LimitCfg>;
  paySpent: Map<string, bigint>; // `${token}|${day}`
  releaseSpent: Map<string, bigint>;
  refs: Set<string>;
}

export const DAY = 86_400;
export const dayOf = (nowSec: number) => Math.floor(nowSec / DAY);

export function newPolicy(): PolicyModel {
  return { desk: null, expiresAt: 0, paused: false, payees: new Set(), payLimit: new Map(), releaseLimit: new Map(), paySpent: new Map(), releaseSpent: new Map(), refs: new Set() };
}

export function clonePolicy(p: PolicyModel): PolicyModel {
  return {
    desk: p.desk, expiresAt: p.expiresAt, paused: p.paused,
    payees: new Set(p.payees), payLimit: new Map(p.payLimit), releaseLimit: new Map(p.releaseLimit),
    paySpent: new Map(p.paySpent), releaseSpent: new Map(p.releaseSpent), refs: new Set(p.refs),
  };
}

const norm = (a: string): Address => getAddress(a);
const key = (token: Address, day: number) => `${token}|${day}`;

function active(p: PolicyModel, now: number): Refusal | null {
  if (p.expiresAt === 0) return { code: "NotConfigured", detail: "no mandate configured for this owner" };
  if (p.expiresAt <= now) return { code: "Expired", detail: `mandate expired at ${p.expiresAt}` };
  if (p.paused) return { code: "PausedByOwner", detail: "the owner paused the mandate" };
  return null;
}

function spendCheck(limit: LimitCfg | undefined, spent: bigint, token: Address, amount: bigint): Refusal | null {
  if (!limit || limit.dailyMax === 0n) return { code: "TokenNotAllowed", detail: `token ${token} has no limit set` };
  if (amount > limit.perTxMax) return { code: "OverPerTxLimit", detail: `${amount} > per-payout max ${limit.perTxMax}` };
  if (spent + amount > limit.dailyMax) return { code: "OverDailyLimit", detail: `${spent + amount} > daily max ${limit.dailyMax}` };
  return null;
}

export function checkPay(p: PolicyModel, now: number, token: Address, payee: Address, amount: bigint, ref: string): Refusal | null {
  const a = active(p, now); if (a) return a;
  if (amount === 0n) return { code: "ZeroAmount", detail: "amount is zero" };
  if (!p.payees.has(norm(payee))) return { code: "NotPayee", detail: `${payee} is not on the payee allowlist` };
  if (p.refs.has(ref)) return { code: "RefAlreadyUsed", detail: `reference ${ref} was already used` };
  return spendCheck(p.payLimit.get(norm(token)), p.paySpent.get(key(norm(token), dayOf(now))) ?? 0n, norm(token), amount);
}

export function applyPay(p: PolicyModel, now: number, token: Address, payee: Address, amount: bigint, ref: string): Refusal | null {
  const r = checkPay(p, now, token, payee, amount, ref);
  if (r) return r;
  p.refs.add(ref);
  const k = key(norm(token), dayOf(now));
  p.paySpent.set(k, (p.paySpent.get(k) ?? 0n) + amount);
  return null;
}

export function checkRelease(p: PolicyModel, now: number, token: Address, amount: bigint, ref: string): Refusal | null {
  const a = active(p, now); if (a) return a;
  if (amount === 0n) return { code: "ZeroAmount", detail: "amount is zero" };
  if (p.refs.has(ref)) return { code: "RefAlreadyUsed", detail: `reference ${ref} was already used` };
  return spendCheck(p.releaseLimit.get(norm(token)), p.releaseSpent.get(key(norm(token), dayOf(now))) ?? 0n, norm(token), amount);
}

export function applyRelease(p: PolicyModel, now: number, token: Address, amount: bigint, ref: string): Refusal | null {
  const r = checkRelease(p, now, token, amount, ref);
  if (r) return r;
  p.refs.add(ref);
  const k = key(norm(token), dayOf(now));
  p.releaseSpent.set(k, (p.releaseSpent.get(k) ?? 0n) + amount);
  return null;
}

/** Atomic batch (the contract reverts the whole batch if any item is refused). Returns the first refusal, or null. */
export function applyPayBatch(p: PolicyModel, now: number, token: Address, items: { payee: Address; amount: bigint; ref: string }[]): { index: number; refusal: Refusal } | null {
  const snapshot = { refs: new Set(p.refs), spent: new Map(p.paySpent) };
  for (let i = 0; i < items.length; i++) {
    const r = applyPay(p, now, token, items[i].payee, items[i].amount, items[i].ref);
    if (r) { p.refs = snapshot.refs; p.paySpent = snapshot.spent; return { index: i, refusal: r }; }
  }
  return null;
}

export function remainingToday(p: PolicyModel, now: number, token: Address): { pay: bigint; release: bigint } {
  const t = norm(token), d = dayOf(now);
  const pl = p.payLimit.get(t), rl = p.releaseLimit.get(t);
  const ps = p.paySpent.get(key(t, d)) ?? 0n, rs = p.releaseSpent.get(key(t, d)) ?? 0n;
  return { pay: pl && pl.dailyMax > ps ? pl.dailyMax - ps : 0n, release: rl && rl.dailyMax > rs ? rl.dailyMax - rs : 0n };
}
