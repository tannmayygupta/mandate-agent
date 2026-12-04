// In-memory Port: a ledger plus the PayoutRouter rules (the TypeScript model, proven equal to the contract by the fuzz test).
// Used by the engine tests (with fault injection) and by `SIM=1` demo mode. No network, no keys.
import { decodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { LOCALS, STABLES, type CurrencyCode } from "../kit/config.js";
import { routerAbi, AGENT_SIGNATURES } from "./routerAbi.js";
import { applyPay, applyPayBatch, applyRelease, clonePolicy, newPolicy, type PolicyModel } from "./policy.js";
import { PortError, type Call, type Port, type PolicyQuery, type SwapOut, type TokenMap, type TxInfo } from "./ports.js";
import type { OnchainConfig } from "./setup.js";

export interface SimFaults {
  /** next N swaps fail with a venue error */
  swapFailures?: number;
  /** next N returns (desk -> owner transfers) fail */
  transferFailures?: number;
  /** next N owner executions fail at the relay (before reaching the chain) */
  relayFailures?: number;
  /** quote worse than the preview by this many bps */
  badQuoteBps?: number;
  /** the venue takes only this share (in bps) of the USDT offered and the buy amount scales with it: a partial fill */
  partialFillBps?: number;
  /** next N owner executions LAND ON CHAIN but the caller never learns (receipt timeout): the idempotency stress case */
  dropReceipt?: number;
}

const DEFAULT_RATES: Record<CurrencyCode, number> = { NGN: 1500, IDR: 16000, ARS: 1650, BRL: 5.6, COP: 3230, MXN: 17 };
const PROTOCOL_FEE = 0.0007; // venue fee + spread in the simulation

export class SimPort implements Port {
  readonly owner: Address;
  readonly desk: Address;
  readonly router: Address;
  readonly usdt: Address = STABLES.USDT.address;
  readonly tokens: TokenMap = { usdt: STABLES.USDT.address, local: Object.fromEntries(Object.values(LOCALS).map((l) => [l.code, l.address])) as TokenMap["local"] };
  clock = 1_800_000_000;
  rates = { ...DEFAULT_RATES };
  faults: SimFaults = {};
  policy: PolicyModel = newPolicy();
  private bal = new Map<string, bigint>();
  private n = 0;
  /** every transaction the port "sent", for assertions */
  log: { kind: string; via: TxInfo["via"]; tagged: boolean; label: string; hash: Hex; detail?: unknown }[] = [];

  constructor(addrs: { owner: Address; desk: Address; router: Address }) {
    this.owner = getAddress(addrs.owner); this.desk = getAddress(addrs.desk); this.router = getAddress(addrs.router);
  }

  // ---- ledger helpers (tests) ----
  private k = (t: Address, w: Address) => `${getAddress(t)}|${getAddress(w)}`;
  get(token: Address, who: Address): bigint { return this.bal.get(this.k(token, who)) ?? 0n; }
  credit(token: Address, who: Address, amt: bigint) { this.bal.set(this.k(token, who), this.get(token, who) + amt); }
  private debit(token: Address, who: Address, amt: bigint) {
    const have = this.get(token, who);
    if (have < amt) throw new PortError(`insufficient balance: ${who} has ${have}, needs ${amt}`, "insufficient");
    this.bal.set(this.k(token, who), have - amt);
  }
  private hash(): Hex { return `0x${(++this.n).toString(16).padStart(64, "0")}` as Hex; }
  private rec(kind: string, via: TxInfo["via"], tagged: boolean, label: string, detail?: unknown): TxInfo {
    const hash = this.hash();
    this.log.push({ kind, via, tagged, label, hash, detail });
    return { hash, via, tagged, block: BigInt(this.log.length) };
  }

  /** mimic the owner's one-time on-chain setup */
  applyConfig(cfg: OnchainConfig) {
    const p = newPolicy();
    p.desk = cfg.desk; p.expiresAt = cfg.expiresAt;
    for (const a of cfg.payees) p.payees.add(getAddress(a));
    for (const l of cfg.payLimits) p.payLimit.set(getAddress(l.token), { perTxMax: l.perTxMax, dailyMax: l.dailyMax });
    p.releaseLimit.set(getAddress(cfg.releaseLimit.token), { perTxMax: cfg.releaseLimit.perTxMax, dailyMax: cfg.releaseLimit.dailyMax });
    this.policy = p;
  }

  // ---- Port ----
  async nowSec() { return this.clock; }
  async balanceOf(token: Address, who: Address) { return this.get(token, who); }
  async readPolicy(_q: PolicyQuery): Promise<PolicyModel> { return clonePolicy(this.policy); }

  async ownerExec(calls: Call[], label: string): Promise<TxInfo> {
    if (this.faults.relayFailures && this.faults.relayFailures > 0) { this.faults.relayFailures--; throw new PortError("relay rejected the bundle (simulated)", "relay", true); }
    // the session key can only call the three agent methods on the router: anything else is refused like Altana would
    for (const c of calls) {
      if (getAddress(c.to) !== this.router) throw new PortError(`session key may not call ${c.to}`, "not_allowlisted");
      const d = decodeFunctionData({ abi: routerAbi, data: c.data });
      const sig = AGENT_SIGNATURES.find((s) => s.startsWith(`${d.functionName}(`));
      if (!sig) throw new PortError(`session key may not call ${d.functionName}`, "not_allowlisted");
    }
    const snapshotBal = new Map(this.bal), snapshotPol = clonePolicy(this.policy);
    try {
      for (const c of calls) {
        const d = decodeFunctionData({ abi: routerAbi, data: c.data });
        if (d.functionName === "release") {
          const [token, amount, ref] = d.args as [Address, bigint, Hex];
          const r = applyRelease(this.policy, this.clock, token, amount, ref);
          if (r) throw new PortError(`router reverted: ${r.code}: ${r.detail}`, r.code);
          this.debit(token, this.owner, amount); this.credit(token, this.policy.desk!, amount);
        } else if (d.functionName === "pay") {
          const [token, payee, amount, ref] = d.args as [Address, Address, bigint, Hex];
          const r = applyPay(this.policy, this.clock, token, payee, amount, ref);
          if (r) throw new PortError(`router reverted: ${r.code}: ${r.detail}`, r.code);
          this.debit(token, this.owner, amount); this.credit(token, payee, amount);
        } else if (d.functionName === "payBatch") {
          const [token, payees, amounts, refs] = d.args as [Address, Address[], bigint[], Hex[]];
          if (payees.length !== amounts.length || payees.length !== refs.length) throw new PortError("router reverted: LengthMismatch", "LengthMismatch");
          const res = applyPayBatch(this.policy, this.clock, token, payees.map((p, i) => ({ payee: p, amount: amounts[i], ref: refs[i] })));
          if (res) throw new PortError(`router reverted: ${res.refusal.code}: ${res.refusal.detail} (item ${res.index})`, res.refusal.code);
          payees.forEach((p, i) => { this.debit(token, this.owner, amounts[i]); this.credit(token, p, amounts[i]); });
        }
      }
    } catch (e) {
      this.bal = snapshotBal; this.policy = snapshotPol; // a reverted bundle changes nothing
      throw e;
    }
    const tx = this.rec("owner-exec", "altana", false, label, calls.map((c) => decodeFunctionData({ abi: routerAbi, data: c.data }).functionName));
    if (this.faults.dropReceipt && this.faults.dropReceipt > 0) { this.faults.dropReceipt--; throw new PortError("timed out waiting for the relay receipt (simulated; the transaction DID land)", "timeout", true); }
    return tx;
  }

  async deskTransfer(token: Address, to: Address, amount: bigint, label: string): Promise<TxInfo> {
    if (this.faults.transferFailures && this.faults.transferFailures > 0) { this.faults.transferFailures--; throw new PortError("rpc error (simulated)", "rpc", true); }
    this.debit(token, this.desk, amount); this.credit(token, to, amount);
    return this.rec("desk-transfer", "direct", true, label, { token, to, amount });
  }

  private firmBuy(buy: Address, sellAmount: bigint, extraBps = 0): bigint {
    const code = (Object.values(LOCALS).find((l) => l.address === getAddress(buy))!).code;
    const local = LOCALS[code];
    const usd = Number(sellAmount) / 1e6;
    return BigInt(Math.floor(usd * this.rates[code] * (1 - PROTOCOL_FEE) * (1 - extraBps / 10_000) * 10 ** local.decimals));
  }

  async localPerUsd(code: CurrencyCode) {
    const rate = this.rates[code];
    return rate > 0 ? { ok: true, rate: rate * (1 - PROTOCOL_FEE) } : { ok: false, rate: 0, reason: "no_valid_quote" };
  }

  async deskSwap(sell: Address, buy: Address, sellAmount: bigint, opts: { minBuy: bigint }): Promise<SwapOut> {
    if (this.faults.swapFailures && this.faults.swapFailures > 0) { this.faults.swapFailures--; throw new PortError("venue error 502 (simulated)", "upstream", true); }
    if (sellAmount < 1_000_000n) throw new PortError("below the venue minimum (about $1)", "below_min");
    const taken = this.faults.partialFillBps !== undefined ? (sellAmount * BigInt(this.faults.partialFillBps)) / 10_000n : sellAmount;
    const bought = this.firmBuy(buy, taken, this.faults.badQuoteBps ?? 0);
    // a partial fill is judged on the price, not the size: scale the floor to what was actually taken
    const floor = taken === sellAmount ? opts.minBuy : (opts.minBuy * taken) / sellAmount;
    if (bought < floor) throw new PortError(`quote below limit: ${bought} < ${floor}`, "below_limit");
    this.debit(sell, this.desk, taken); this.credit(buy, this.desk, bought);
    const tx = this.rec("desk-swap", "direct", true, "textile-swap", { sell, buy, sellAmount: taken, bought });
    return { ...tx, rfqId: `sim_rfq_${this.n}`, sold: taken, bought, fee: (taken * 7n) / 10_000n };
  }
}
