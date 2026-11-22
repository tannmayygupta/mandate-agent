// Tiny durable JSON store (single process). Atomic writes, flushed on exit and SIGTERM.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CurrencyCode } from "./config.js";
import { ENV } from "./config.js";

export interface Payee {
  id: string;
  label: string;
  address: string;
  currency: CurrencyCode;
  maxPerPayoutUsd: number;
}

export type MandateStatus = "draft" | "active" | "revoked" | "expired";
export interface Mandate {
  id: string;
  createdAt: number;
  ownerWallet: string; // the owner's Altana wallet (owner keeps custody)
  label: string;
  payees: Payee[];
  dailyCapUsd: number;
  expiresAt: number;
  status: MandateStatus;
  sessionKeyAddress?: string;
  sessionSerialized?: string; // opaque, produced by the Altana SDK serializeSession
  grantTx?: string;
  revokeTx?: string;
}

export type ItemStatus = "planned" | "quoted" | "swapped" | "paid" | "refused" | "failed";
export interface PlanItem {
  payeeId: string;
  currency: CurrencyCode;
  usd: number;
  localAmount?: string;
  rate?: number;
  status: ItemStatus;
  swapTx?: string;
  payoutTx?: string;
  note?: string;
}
export type PlanState = "proposed" | "approved" | "executing" | "done" | "failed";
export interface Plan {
  id: string;
  mandateId: string;
  createdAt: number;
  state: PlanState;
  items: PlanItem[];
  totalUsd: number;
}

export interface Decision { ts: number; kind: string; pair?: string; reason: string; rate?: number; tx?: string }
export interface SwapRec { ts: number; rfqId: string; kind: "payout" | "refill" | "consolidate"; sell: string; buy: string; sellAmount: string; buyAmount: string; tx: string; sellUsd: number; feeUsd: number; rate?: number }
export interface BuyPay { ts: number; service: string; usd: number; settleTx?: string; ok: boolean; note?: string }

export interface DB {
  mandates: Record<string, Mandate>;
  plans: Record<string, Plan>;
  decisions: Decision[];
  swaps: SwapRec[];
  buyPayments: BuyPay[];
  quotesServed: number;
  firmQuotesRequested: number;
  previewQuoteVolumeUsd: number;
  agentId?: string;
}

const file = join(ENV.dataDir, "state.json");
if (!existsSync(ENV.dataDir)) mkdirSync(ENV.dataDir, { recursive: true });

const empty = (): DB => ({
  mandates: {}, plans: {}, decisions: [], swaps: [], buyPayments: [],
  quotesServed: 0, firmQuotesRequested: 0, previewQuoteVolumeUsd: 0,
});

export const db: DB = existsSync(file) ? { ...empty(), ...JSON.parse(readFileSync(file, "utf8")) } : empty();
if (process.env.AGENT_ID) db.agentId = process.env.AGENT_ID;

let timer: NodeJS.Timeout | null = null;
export function save(): void {
  if (timer) return;
  timer = setTimeout(() => { timer = null; saveNow(); }, 150);
}
export function saveNow(): void {
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(db));
  renameSync(tmp, file);
}

// never lose recorded state: flush on exit and on host shutdown
process.on("exit", () => { try { saveNow(); } catch { /* ignore */ } });
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { try { saveNow(); } catch { /* ignore */ } process.exit(0); });

export function decide(d: Omit<Decision, "ts">): void {
  db.decisions.push({ ts: Date.now(), ...d });
  if (db.decisions.length > 2000) db.decisions.splice(0, db.decisions.length - 2000);
  console.log(`[decision] ${d.kind} ${d.pair ?? ""} ${d.reason}`);
  save();
}
