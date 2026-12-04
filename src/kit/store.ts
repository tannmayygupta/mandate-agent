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
  /** most USD (USDT) the agent may release from the owner's wallet per UTC day; enforced on chain by PayoutRouter */
  dailyCapUsd: number;
  /** most USD per single release (one currency group of one payroll run) */
  perReleaseMaxUsd: number;
  expiresAt: number;
  status: MandateStatus;
  /** sha256 of the owner's dashboard token (the token itself is shown once and never stored) */
  tokenHash?: string;
  /** the named customer this mandate serves, shown on /proof (only with their permission) */
  customer?: { name: string; role: string; consent: boolean };
  sessionKeyAddress?: string;
  sessionSerialized?: string; // opaque, produced by the Altana SDK serializeSession
  grantTx?: string;
  revokeTx?: string;
}

export type ItemStatus = "planned" | "paid" | "refused" | "failed";
export interface PlanItem {
  payeeId: string;
  payeeAddress: string;
  currency: CurrencyCode;
  /** USD amount in micro-dollars (1 USD = 1_000_000) so every split is exact integer arithmetic */
  usd6: string;
  /** indicative local amount shown in the proposal (base units); the delivered amount is set by the firm quote */
  estLocal?: string;
  /** what was actually delivered (base units) */
  paidLocal?: string;
  status: ItemStatus;
  payoutTx?: string;
  ref: string; // on-chain idempotency reference (bytes32)
  note?: string;
}

/** One conversion run: all payees of one currency in a plan share ONE release, ONE swap, ONE return and ONE payBatch. */
/** "failed" = the release was refused, nothing moved. "refunded" = released funds went back to the owner. Both are final. */
export type GroupState = "pending" | "released" | "swapped" | "returned" | "paid" | "refunded" | "failed";
export interface GroupRun {
  currency: CurrencyCode;
  state: GroupState;
  usd6: string;
  itemIdx: number[];
  releaseRef: string;
  releaseTx?: string;
  swapTx?: string;
  rfqId?: string;
  soldUsd6?: string;
  boughtLocal?: string;
  rate?: number;
  returnTx?: string;
  /** the USDT the venue did not take (a partial fill) going back to the owner; recorded so a retry never returns the local token twice */
  changeTx?: string;
  refundTx?: string;
  payTx?: string;
  taggedSwap?: boolean;
  /** why the group ended without paying (final states) */
  error?: string;
  /** set when a non-final group needs a human or a retry; running the plan again resumes it at its current step */
  attention?: string;
}

export type PlanState = "proposed" | "approved" | "executing" | "done" | "partial" | "failed" | "attention";
export interface Plan {
  id: string;
  mandateId: string;
  createdAt: number;
  state: PlanState;
  items: PlanItem[];
  groups: GroupRun[];
  totalUsd6: string;
  source: "csv" | "json" | "text" | "api";
  approvedAt?: number;
  /** set when another agent proposed this plan through the Gateway (a verified human's agent); the owner still has to approve */
  proposedBy?: { agentId: string; agentAddress: string; nullifier: string; via: "self" | "sim" };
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
  /** Gateway usage per person (Self nullifier), reset each UTC day */
  gatewayUse: Record<string, { day: number; proposals: number; usd6: string }>;
}

const file = join(ENV.dataDir, "state.json");
if (!existsSync(ENV.dataDir)) mkdirSync(ENV.dataDir, { recursive: true });

const empty = (): DB => ({
  mandates: {}, plans: {}, decisions: [], swaps: [], buyPayments: [],
  quotesServed: 0, firmQuotesRequested: 0, previewQuoteVolumeUsd: 0, gatewayUse: {},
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
