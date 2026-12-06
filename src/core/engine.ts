// Payout engine: executes an approved plan, one currency group at a time.
//
//   per group:  1. release   owner wallet --(session key, router.release)--> desk        [capped, on chain]
//               2. swap      desk converts USDT -> local stablecoin at Textile           [direct tx, ERC-8021 tag at the tail]
//               3. return    desk --> owner wallet (local stablecoin, plus any USDT change)
//               4. pay       owner wallet --(session key, router.payBatch)--> payees     [allowlist + caps, on chain]
//
// Invariants (each has a test):
//   - the desk only ever holds funds between steps 1 and 3; any failure after a release sends the funds back to the owner;
//   - state is persisted after EVERY step, so a crash resumes at the right step and never repeats a payment (on-chain refs);
//   - every payout amount is exact integer arithmetic; rounding dust stays in the owner's wallet;
//   - the final hop to a payee is always an on-chain-checked router call, never a plain transfer by the desk.
import { decodeErrorResult, encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { LOCALS, PARAMS, type CurrencyCode } from "../kit/config.js";
import { db, decide, save, saveNow, type GroupRun, type Mandate, type Plan } from "../kit/store.js";
import { routerAbi } from "./routerAbi.js";
import type { Call, Port, SwapOut, TxInfo } from "./ports.js";
import { PortError } from "./ports.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** one plan executes at a time: the desk wallet is shared */
let chain: Promise<unknown> = Promise.resolve();
const exclusive = <T>(fn: () => Promise<T>): Promise<T> => { const run = chain.then(fn, fn); chain = run.catch(() => undefined); return run; };

const releaseCall = (port: Port, amount: bigint, ref: Hex): Call => ({ to: port.router, data: encodeFunctionData({ abi: routerAbi, functionName: "release", args: [port.usdt, amount, ref] }) });
const payBatchCall = (port: Port, token: Address, payees: Address[], amounts: bigint[], refs: Hex[]): Call => ({ to: port.router, data: encodeFunctionData({ abi: routerAbi, functionName: "payBatch", args: [token, payees, amounts, refs] }) });

const ROUTER_ERRORS = ["NotConfigured", "Expired", "PausedByOwner", "NotPayee", "TokenNotAllowed", "OverPerTxLimit", "OverDailyLimit", "RefAlreadyUsed", "ZeroAmount", "TransferFailed", "LengthMismatch"];
/**
 * Say what went wrong in plain words: the router's custom error name if the message names it, or if it carries the raw
 * revert data (relays often only pass the 4-byte selector along), decoded against the router ABI.
 */
export function explain(e: unknown): string {
  const msg = (e as Error)?.message ?? String(e);
  const named = ROUTER_ERRORS.find((n) => msg.includes(n));
  if (named) return `${named} (${msg.split("\n")[0].slice(0, 160)})`;
  for (const m of msg.matchAll(/0x[0-9a-fA-F]{8,}/g)) {
    try { const d = decodeErrorResult({ abi: routerAbi, data: m[0] as Hex }); return `${d.errorName}${d.args?.length ? ` (${d.args.map(String).join(", ")})` : ""}`; } catch { /* not router revert data */ }
  }
  return msg.split("\n")[0].slice(0, 240);
}

/** Split `bought` local units across payees in proportion to their USD, rounded DOWN to the currency's payout precision. */
export function splitLocal(bought: bigint, usd6s: bigint[], code: CurrencyCode): bigint[] {
  const local = LOCALS[code];
  const total = usd6s.reduce((s, v) => s + v, 0n);
  const unit = 10n ** BigInt(local.decimals - local.payoutDp);
  return usd6s.map((v) => (((bought * v) / total) / unit) * unit);
}

async function landed(port: Port, ref: Hex): Promise<boolean> {
  try { return (await port.readPolicy({ payees: [], tokens: [], refs: [ref] })).refs.has(ref); } catch { return false; }
}

async function withRetry<T>(label: string, n: number, fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < n; i++) {
    try { return await fn(); } catch (e) { last = e; if (e instanceof PortError && !e.retryable) break; await sleep(Math.min(4000, Number(process.env.RETRY_BASE_MS ?? 500) * 2 ** i)); }
  }
  throw last;
}

function failItems(plan: Plan, g: GroupRun, note: string) {
  for (const i of g.itemIdx) { const it = plan.items[i]; if (it.status === "planned" || it.status === "refused") { it.status = "failed"; it.note = note; } }
}

const TERMINAL = new Set<GroupRun["state"]>(["paid", "refunded", "failed"]);

async function refund(port: Port, plan: Plan, g: GroupRun, why: string): Promise<void> {
  const usd6 = BigInt(g.usd6);
  try {
    const tx = await withRetry("refund", 3, () => port.deskTransfer(port.usdt, port.owner, usd6, `refund ${g.currency}`));
    g.refundTx = tx.hash; g.state = "refunded"; g.error = why;
    failItems(plan, g, `not paid: ${why}. The released USDT was returned to the owner's wallet`);
    decide({ kind: "refund", pair: `USDT>${g.currency}`, reason: why, tx: tx.hash });
  } catch (e) {
    // the funds are still on the desk and the group is still at "released": running the plan again retries the conversion
    g.attention = `${why}; and returning the released USDT failed: ${explain(e)}`;
    decide({ kind: "attention", pair: `USDT>${g.currency}`, reason: g.attention });
  }
}

/** The price floor: the least local currency a swap may deliver, given what the preview promised. Below it the swap is not executed. */
export const minBuyFor = (expected: bigint, slippageBps: number): bigint => (expected * BigInt(10_000 - slippageBps)) / 10_000n;
/** Would a firm quote delivering `offered` be accepted? */
export const quoteAcceptable = (expected: bigint, offered: bigint, slippageBps: number): boolean => offered >= minBuyFor(expected, slippageBps);

async function runGroup(port: Port, plan: Plan, g: GroupRun, slippageBps: number): Promise<void> {
  const local = LOCALS[g.currency];
  const localToken = port.tokens.local[g.currency];
  if (!localToken) throw new Error(`no ${g.currency} token configured on this network`);
  const usd6 = BigInt(g.usd6);
  const items = g.itemIdx.map((i) => plan.items[i]);

  // ---- 1. release ----
  if (g.state === "pending") {
    // Only the ROUTER's own refusal is final. A relay timeout or a "FAILED" status does not prove the intent did not run (it can still
    // confirm later), so any other error parks the group: the chain is read first on the next run, and the router's one-time reference
    // makes sending again safe (a second release with the same reference reverts).
    const landedAlready = { hash: "0x" as Hex, via: "altana", tagged: false } as TxInfo;
    let tx: TxInfo | undefined, refusal: string | undefined, unknown: string | undefined;
    if (await landed(port, g.releaseRef as Hex)) tx = landedAlready; // a previous attempt confirmed late
    else {
      try { tx = await withRetry("release", 2, () => port.ownerExec([releaseCall(port, usd6, g.releaseRef as Hex)], `release ${g.currency}`)); }
      catch (e) {
        if (await landed(port, g.releaseRef as Hex)) tx = landedAlready;
        else { const why = explain(e); if (ROUTER_ERRORS.some((n) => why.startsWith(n))) refusal = why; else unknown = why; }
      }
    }
    if (tx) {
      g.releaseTx = tx.hash === "0x" ? undefined : tx.hash; g.state = "released"; saveNow(); // persisting happens outside the try: a disk error must not turn a landed release into "failed"
      decide({ kind: "release", pair: `USDT>${g.currency}`, reason: `released $${Number(usd6) / 1e6} to the desk under the mandate`, tx: tx.hash });
    } else if (refusal) {
      g.state = "failed"; g.error = `release refused: ${refusal}`; failItems(plan, g, g.error);
      decide({ kind: "refused", pair: `USDT>${g.currency}`, reason: g.error }); saveNow(); return;
    } else {
      g.attention = `release outcome unknown (${unknown}). Nothing is assumed: running the plan again reads the chain first, and the router's one-time reference makes a retry safe`;
      decide({ kind: "attention", pair: `USDT>${g.currency}`, reason: g.attention }); saveNow(); return;
    }
  }

  // ---- 2. swap (desk, direct, tagged) ----
  if (g.state === "released") {
    const expected = items.reduce((s, it) => s + BigInt(it.estLocal ?? "0"), 0n);
    const minBuy = minBuyFor(expected, slippageBps);
    // A conversion that happened without our records (a crash, a timeout, a venue that answered late) is recognised from the desk's own
    // balances: USDT gone and the local token present. The funds are then accounted from what is there, never refunded blindly.
    const unrecorded = (sold: bigint, bought: bigint): SwapOut => ({ hash: "0x" as Hex, via: "direct", tagged: false, rfqId: "recovered-from-desk-balances", sold, bought, fee: 0n });
    let out: SwapOut | undefined;
    const [usdBefore, localBefore] = await Promise.all([port.balanceOf(port.usdt, port.desk), port.balanceOf(localToken, port.desk)]);
    if (usdBefore < usd6 && localBefore > 0n) {
      out = unrecorded(usd6, localBefore);
      decide({ kind: "recovery", pair: `USDT>${g.currency}`, reason: `the desk already holds ${localBefore} ${local.symbol} and less than the released USDT: an earlier conversion was never recorded; continuing from the desk's balances` });
    } else {
      // the release is mined, but a lagging RPC may not show the balance yet
      for (let i = 0; i < 12 && (await port.balanceOf(port.usdt, port.desk)) < usd6; i++) await sleep(1000);
      try { out = await port.deskSwap(port.usdt, localToken, usd6, { minBuy }); }
      catch (e) {
        // an error does not prove the swap did not happen (a late answer, a receipt timeout): look at the desk before refunding anything
        let usdAfter: bigint, localAfter: bigint;
        try { [usdAfter, localAfter] = await Promise.all([port.balanceOf(port.usdt, port.desk), port.balanceOf(localToken, port.desk)]); }
        catch { g.attention = `the swap failed (${explain(e)}) and the desk balances could not be read to tell whether it happened: nothing is assumed`; decide({ kind: "attention", pair: `USDT>${g.currency}`, reason: g.attention }); saveNow(); return; }
        if (localAfter > localBefore) {
          out = unrecorded(usdBefore > usdAfter && usdBefore - usdAfter < usd6 ? usdBefore - usdAfter : usd6, localAfter - localBefore);
          decide({ kind: "recovery", pair: `USDT>${g.currency}`, reason: `the swap reported an error (${explain(e)}) but ${localAfter - localBefore} ${local.symbol} arrived on the desk: treating it as converted` });
        } else { await refund(port, plan, g, `conversion did not happen (${explain(e)})`); saveNow(); return; }
      }
    }
    if (out.sold > usd6) throw new Error(`venue took more than was released: ${out.sold} > ${usd6}`); // never trust a counterparty's accounting
    // the port reports what the chain delivered. Below the floor the funds are already converted and safe, so the run continues on the
    // measured amount, but it is recorded loudly: a venue that under-delivers must be visible to the owner.
    const floorForSold = (minBuy * out.sold) / usd6; // a partial fill is judged on the price: the floor scales with what the venue took
    if (out.bought < floorForSold) decide({ kind: "anomaly", pair: `USDT>${g.currency}`, reason: `the swap delivered ${out.bought}, below the floor ${floorForSold}: payouts use the measured amount`, tx: out.hash });
    const known = out.hash !== "0x"; // a recovered conversion has no transaction hash on record (the evidence will say so)
    g.swapTx = known ? out.hash : undefined; g.rfqId = out.rfqId; g.soldUsd6 = out.sold.toString(); g.boughtLocal = out.bought.toString();
    g.taggedSwap = out.tagged; g.rate = (Number(out.bought) / 10 ** local.decimals) / (Number(out.sold) / 1e6); g.state = "swapped"; saveNow();
    if (known) db.swaps.push({ ts: Date.now(), rfqId: out.rfqId, kind: "payout", sell: port.usdt, buy: localToken, sellAmount: out.sold.toString(), buyAmount: out.bought.toString(), tx: out.hash, sellUsd: Number(out.sold) / 1e6, feeUsd: Number(out.fee) / 1e6, rate: g.rate });
    decide({ kind: "swap", pair: `USDT>${local.symbol}`, reason: `converted $${Number(out.sold) / 1e6} at ${g.rate?.toFixed(4)} ${local.symbol}/USD${known ? "" : " (recovered from the desk's balances)"}`, rate: g.rate, tx: known ? out.hash : undefined });
  }

  // ---- 3. return to the owner (never leave funds on the desk) ----
  if (g.state === "swapped") {
    try {
      const bought = BigInt(g.boughtLocal!), change = usd6 - BigInt(g.soldUsd6!);
      // each transfer is recorded the moment it lands, so a retry after a half-finished return repeats only what is missing
      if (!g.returnTx) {
        const t1 = await withRetry("return", 4, () => port.deskTransfer(localToken, port.owner, bought, `return ${local.symbol}`));
        g.returnTx = t1.hash; saveNow();
      }
      if (change > 0n && !g.changeTx) {
        const t2 = await withRetry("return-change", 4, () => port.deskTransfer(port.usdt, port.owner, change, "return USDT change"));
        g.changeTx = t2.hash; saveNow();
      }
      g.state = "returned"; saveNow();
    } catch (e) {
      // funds are on the desk, the group stays at "swapped": running the plan again retries the return
      g.attention = `converted, but returning the funds to the owner failed: ${explain(e)}`;
      decide({ kind: "attention", pair: `USDT>${g.currency}`, reason: g.attention }); saveNow(); return;
    }
  }

  // ---- 4. pay: one router.payBatch from the owner's wallet (payee allowlist + caps checked on chain) ----
  if (g.state === "returned") {
    const bought = BigInt(g.boughtLocal!);
    const amounts = splitLocal(bought, items.map((i) => BigInt(i.usd6)), g.currency);
    for (const it of items) if (it.status === "refused") it.status = "planned"; // a re-run tries the batch again
    const payable = items.map((it, k) => ({ it, amount: amounts[k] })).filter((x) => x.it.status === "planned");
    for (const x of payable) if (x.amount === 0n) { x.it.status = "failed"; x.it.note = "amount rounds to zero"; }
    const live = payable.filter((x) => x.amount > 0n);
    try {
      const tx = await withRetry("pay", 2, async () => {
        try { return await port.ownerExec([payBatchCall(port, localToken, live.map((x) => getAddress(x.it.payeeAddress)), live.map((x) => x.amount), live.map((x) => x.it.ref as Hex))], `pay ${g.currency}`); }
        catch (e) { if (live.length && (await landed(port, live[0].it.ref as Hex))) return { hash: "0x" as Hex, via: "altana", tagged: false } as TxInfo; throw e; }
      });
      g.payTx = tx.hash === "0x" ? undefined : tx.hash;
      for (const x of live) { x.it.status = "paid"; x.it.paidLocal = x.amount.toString(); x.it.payoutTx = g.payTx; }
      g.state = "paid"; saveNow();
      decide({ kind: "payout", pair: `${local.symbol}`, reason: `paid ${live.length} payee(s) in ${local.symbol} through the router`, tx: g.payTx });
    } catch (e) {
      // the converted funds are safe in the owner's wallet; nothing was paid (the batch is atomic). Only a router revert is a refusal:
      // anything else (relay fees, a rejected quote, an RPC error) is reported as such, and a re-run retries the batch under the same references
      const why = explain(e);
      const byRouter = ROUTER_ERRORS.some((n) => why.startsWith(n));
      g.attention = byRouter
        ? `payout refused by the router: ${why}. The converted ${local.symbol} is safe in the owner's wallet`
        : `payout not sent, the router was never reached (${why}). The converted ${local.symbol} is safe in the owner's wallet; running the plan again retries the batch under the same one-time references`;
      for (const x of live) { x.it.status = byRouter ? "refused" : "planned"; x.it.note = g.attention; }
      decide({ kind: byRouter ? "refused" : "attention", pair: `${local.symbol}`, reason: g.attention }); saveNow();
    }
  }
}

export interface RunOpts { slippageBps?: number }

/** Execute an approved plan. Safe to call again after a crash: finished steps are never repeated. */
export function executePlan(port: Port, mandate: Mandate, planId: string, opts: RunOpts = {}): Promise<Plan> {
  return exclusive(async () => {
    const plan = db.plans[planId];
    if (!plan) throw new Error(`unknown plan ${planId}`);
    if (plan.mandateId !== mandate.id) throw new Error("plan does not belong to this mandate");
    if (plan.state !== "approved" && plan.state !== "executing" && plan.state !== "attention") throw new Error(`plan is ${plan.state}; it must be approved first`);
    if (mandate.status !== "active") throw new Error(`mandate is ${mandate.status}`);
    plan.state = "executing"; saveNow();
    const slippageBps = opts.slippageBps ?? PARAMS.payrollSlippageBps;
    for (const g of plan.groups) {
      if (TERMINAL.has(g.state)) continue;
      g.attention = undefined; // a re-run starts clean from the group's current step
      try { await runGroup(port, plan, g, slippageBps); }
      catch (e) {
        // an unexpected error never changes the step: the group stays where it last succeeded and a re-run resumes it
        g.attention = `unexpected: ${explain(e)}`; decide({ kind: "error", reason: g.attention });
      }
      save();
    }
    const paid = plan.groups.filter((g) => g.state === "paid").length;
    const open = plan.groups.some((g) => !TERMINAL.has(g.state));
    plan.state = open ? "attention" : paid === plan.groups.length ? "done" : paid > 0 ? "partial" : "failed";
    saveNow();
    return plan;
  });
}

/** Return anything the desk holds outside a running plan to the owner. Normally a no-op: proof that the desk keeps no float. */
export function sweepDesk(port: Port, tokens: Address[], floors: Record<string, bigint> = {}): Promise<{ token: Address; amount: bigint; tx: string }[]> {
  return exclusive(async () => {
    const out: { token: Address; amount: bigint; tx: string }[] = [];
    for (const token of tokens) {
      const bal = await port.balanceOf(token, port.desk);
      const keep = floors[getAddress(token)] ?? 0n;
      if (bal > keep) {
        const tx = await port.deskTransfer(token, port.owner, bal - keep, "sweep");
        out.push({ token, amount: bal - keep, tx: tx.hash });
        decide({ kind: "sweep", reason: `returned ${bal - keep} of ${token} from the desk to the owner`, tx: tx.hash });
      }
    }
    return out;
  });
}
