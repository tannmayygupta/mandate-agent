// Owner-only router operations as pure call builders. They are signed with the OWNER's admin key (never the session key):
// the session's call allowlist contains only AGENT_SIGNATURES, and a test asserts none of these selectors is in it.
import { encodeFunctionData, type Address } from "viem";
import { routerAbi } from "./routerAbi.js";
import type { Call } from "./ports.js";

const r = (router: Address, functionName: string, args: unknown[]): Call => ({ to: router, data: encodeFunctionData({ abi: routerAbi, functionName, args } as never) });
const erc20ApproveAbi = [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] }] as const;

export const ownerOps = {
  /** stop every release and payout immediately */
  pause: (router: Address): Call[] => [r(router, "setPaused", [true])],
  resume: (router: Address): Call[] => [r(router, "setPaused", [false])],
  addPayees: (router: Address, payees: Address[]): Call[] => [r(router, "setPayees", [payees, true])],
  removePayees: (router: Address, payees: Address[]): Call[] => [r(router, "setPayees", [payees, false])],
  setPayLimit: (router: Address, token: Address, perTxMax: bigint, dailyMax: bigint): Call[] => [r(router, "setPayLimit", [token, perTxMax, dailyMax])],
  setReleaseLimit: (router: Address, token: Address, perTxMax: bigint, dailyMax: bigint): Call[] => [r(router, "setReleaseLimit", [token, perTxMax, dailyMax])],
  /** change the desk or the expiry (extend or shorten) */
  configure: (router: Address, desk: Address, expiresAt: number): Call[] => [r(router, "configure", [desk, BigInt(expiresAt)])],
  /** refill the router's allowance on a token (allowances are finite: about a month of daily caps) */
  approve: (router: Address, token: Address, amount: bigint): Call[] => [{ to: token, data: encodeFunctionData({ abi: erc20ApproveAbi, functionName: "approve", args: [router, amount] }) }],
};
