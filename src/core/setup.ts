// Turns a Mandate (dollar caps, payees, expiry) into the exact on-chain configuration and the owner's setup calls.
// The owner signs these ONCE (admin key); afterwards the agent's session key can only call release/pay/payBatch.
import { encodeFunctionData, getAddress, type Address } from "viem";
import { LOCALS, type CurrencyCode } from "../kit/config.js";
import type { Mandate } from "../kit/store.js";
import { routerAbi } from "./routerAbi.js";
import type { Call, TokenMap } from "./ports.js";

export interface TokenLimit { token: Address; perTxMax: bigint; dailyMax: bigint }
export interface OnchainConfig {
  desk: Address;
  expiresAt: number;
  payees: Address[];
  /** payout limits, in LOCAL token units: a second line of defence behind the USD release cap */
  payLimits: TokenLimit[];
  /** release limit, in USDT units: this is the real money-out cap */
  releaseLimit: TokenLimit;
  /** allowances the owner grants the router (finite: about a month of daily caps) */
  approvals: { token: Address; amount: bigint }[];
}

/** headroom above the preview price so normal rate moves never trip the local-unit limits */
export const LOCAL_LIMIT_HEADROOM = 1.3;
const APPROVAL_DAYS = 31n;

export function deriveConfig(m: Mandate, desk: Address, tokens: TokenMap, ratePerUsd: Partial<Record<CurrencyCode, number>>): OnchainConfig {
  const usdt = tokens.usdt;
  const usd6 = (usd: number) => BigInt(Math.round(usd * 1e6));
  const currencies = [...new Set(m.payees.map((p) => p.currency))];
  const payLimits: TokenLimit[] = currencies.map((c) => {
    const rate = ratePerUsd[c];
    if (!rate || rate <= 0) throw new Error(`no indicative rate for ${c}: cannot size its on-chain limit`);
    const local = LOCALS[c];
    const scale = (usd: number) => BigInt(Math.ceil(usd * rate * LOCAL_LIMIT_HEADROOM * 10 ** local.decimals));
    const token = tokens.local[c];
    if (!token) throw new Error(`no ${c} token configured on this network`);
    return { token, perTxMax: scale(m.perReleaseMaxUsd), dailyMax: scale(m.dailyCapUsd) };
  });
  const releaseLimit: TokenLimit = { token: usdt, perTxMax: usd6(m.perReleaseMaxUsd), dailyMax: usd6(m.dailyCapUsd) };
  return {
    desk, expiresAt: m.expiresAt,
    payees: m.payees.map((p) => getAddress(p.address)),
    payLimits, releaseLimit,
    approvals: [{ token: usdt, amount: releaseLimit.dailyMax * APPROVAL_DAYS }, ...payLimits.map((l) => ({ token: l.token, amount: l.dailyMax * APPROVAL_DAYS }))],
  };
}

const erc20ApproveAbi = [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] }] as const;

/** The owner's one-time setup transactions, in order. Sign them with the OWNER's admin key (never the session key). */
export function setupCalls(router: Address, cfg: OnchainConfig): Call[] {
  const r = (functionName: string, args: unknown[]): Call => ({ to: router, data: encodeFunctionData({ abi: routerAbi, functionName, args } as never) });
  return [
    r("configure", [cfg.desk, BigInt(cfg.expiresAt)]),
    r("setPayees", [cfg.payees, true]),
    ...cfg.payLimits.map((l) => r("setPayLimit", [l.token, l.perTxMax, l.dailyMax])),
    r("setReleaseLimit", [cfg.releaseLimit.token, cfg.releaseLimit.perTxMax, cfg.releaseLimit.dailyMax]),
    ...cfg.approvals.map((a) => ({ to: a.token, data: encodeFunctionData({ abi: erc20ApproveAbi, functionName: "approve", args: [router, a.amount] }) })),
  ];
}

export interface FeeBudget {
  /** token the Altana relay charges its fee in; omit for the native token (CELO). The fee is paid from the session's cap. */
  token?: Address;
  /** per UTC day, in the fee token's base units */
  limit: bigint;
}

/**
 * What the agent's session key is allowed to do, in Altana's permission format. Config methods are deliberately absent
 * (and tested to be). Spend caps: the token the router pulls from the owner's wallet is capped at the session level too
 * (defence in depth; exact semantics are measured on testnet by scripts/sepolia-e2e.ts), plus the relay-fee budget.
 */
export function sessionPermissions(router: Address, cfg: OnchainConfig, signatures: readonly string[], fee: FeeBudget) {
  const spend: { limit: bigint; period: "day"; token?: Address }[] = [
    { limit: cfg.releaseLimit.dailyMax, period: "day", token: cfg.releaseLimit.token },
    ...cfg.payLimits.map((l) => ({ limit: l.dailyMax, period: "day" as const, token: l.token })),
  ];
  const sameToken = (a?: Address, b?: Address) => (a ? a.toLowerCase() : "") === (b ? b.toLowerCase() : "");
  const existing = spend.find((s) => sameToken(s.token, fee.token));
  if (existing) existing.limit += fee.limit; // the fee comes out of the same cap, so add room for it
  else spend.push({ limit: fee.limit, period: "day", ...(fee.token ? { token: fee.token } : {}) });
  return { calls: signatures.map((signature) => ({ to: router, signature })), spend };
}
