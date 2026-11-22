// The seam between the payout engine (pure orchestration) and the outside world.
// Implementations: SimPort (in-memory, fast failure injection), HardhatPort (real PayoutRouter on an in-process EVM, tests),
// LivePort (Celo mainnet: Altana session key for the owner's wallet, the desk EOA for tagged direct transactions, Textile).
import type { Address, Hex } from "viem";
import type { CurrencyCode } from "../kit/config.js";
import type { PolicyModel } from "./policy.js";

export interface Call { to: Address; data: Hex; value?: bigint }

export interface TxInfo {
  hash: Hex;
  /** how the transaction reached the chain: through the owner's Altana relay, sent directly by the desk key, or simulated */
  via: "altana" | "direct" | "sim";
  /** true when the ERC-8021 tag sits at the END of the top-level calldata (the form the indexer reads) */
  tagged: boolean;
  block?: bigint;
}

export interface SwapOut extends TxInfo {
  rfqId: string;
  sold: bigint;
  bought: bigint;
  fee: bigint;
}

export class PortError extends Error {
  constructor(msg: string, public code: string, public retryable = false) { super(msg); }
}

export interface TokenMap { usdt: Address; local: Partial<Record<CurrencyCode, Address>> }

export interface PolicyQuery { payees: Address[]; tokens: Address[]; refs: Hex[] }

export interface Port {
  /** the owner's wallet: holds the funds, is the router's `msg.sender` */
  readonly owner: Address;
  /** the settlement wallet (agent EOA): converts at Textile with direct, tagged transactions; only ever holds funds in flight */
  readonly desk: Address;
  readonly router: Address;
  readonly usdt: Address;
  /** token addresses on THIS network (the mainnet constants, or mock tokens on a testnet) */
  readonly tokens: TokenMap;

  nowSec(): Promise<number>;
  balanceOf(token: Address, who: Address): Promise<bigint>;
  /** a snapshot of the live on-chain policy, for pre-checks; refused items are explained BEFORE any money moves */
  readPolicy(q: PolicyQuery): Promise<PolicyModel>;

  /** execute router calls from the owner's wallet under the agent's session key. Only release/pay/payBatch may be sent. */
  ownerExec(calls: Call[], label: string): Promise<TxInfo>;
  /** desk -> anywhere: a direct, tagged ERC-20 transfer (used to return funds to the owner) */
  deskTransfer(token: Address, to: Address, amount: bigint, label: string): Promise<TxInfo>;
  /** desk converts `sell` into `buy` at the venue (Textile firm quote, taker = desk); must not execute below `minBuy` */
  deskSwap(sell: Address, buy: Address, sellAmount: bigint, opts: { minBuy: bigint }): Promise<SwapOut>;

  /** indicative (preview) local units per 1 USD, includes the venue's fee and spread */
  localPerUsd(code: CurrencyCode): Promise<{ ok: boolean; rate: number; reason?: string }>;
}
