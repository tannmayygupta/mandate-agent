// The live Port: the owner's funds are touched ONLY through the Altana session key (router.release / pay / payBatch);
// the desk EOA converts at the venue and returns funds, with direct transactions that carry the ERC-8021 tag at the tail.
import { concat, createPublicClient, createWalletClient, getAddress, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { fromDataSuffix, toDataSuffix, verifyTx, withAttribution } from "@celo/attribution-tags";
import { NATIVE_TOKEN, type Client } from "@altananetwork/sdk";
import { LOCALS, type CurrencyCode } from "../kit/config.js";
import { readPolicySnapshot } from "../core/chainPolicy.js";
import { PortError, type Call, type Port, type PolicyQuery, type SwapOut, type TokenMap, type TxInfo } from "../core/ports.js";
import type { Session } from "./altana.js";
import type { NetworkCfg } from "./network.js";

export interface DeskWallet {
  address: Address;
  transfer(token: Address, to: Address, amount: bigint, label: string): Promise<{ hash: Hex }>;
  swap(sell: Address, buy: Address, amount: bigint, minBuy: bigint): Promise<{ rfqId: string; hash: Hex; sold: bigint; bought: bigint; fee: bigint }>;
  localPerUsd(code: CurrencyCode): Promise<{ ok: boolean; rate: number; reason?: string }>;
}

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function approve(address,uint256) returns (bool)"]);

/** Desk on Celo mainnet: the kit's tagged wallet client + the Textile RFQ client (taker = desk). */
export async function mainnetDesk(): Promise<DeskWallet> {
  const chain = await import("../kit/chain.js");
  const textile = await import("../kit/textile.js");
  return {
    address: chain.AGENT,
    transfer: async (token, to, amount, label) => ({ hash: (await chain.sendTransfer(token, to, amount, label)).hash }),
    swap: async (sell, buy, amount, minBuy) => {
      const r = await textile.swap(sell, buy, amount, { minBuy });
      return { rfqId: r.rfqId, hash: r.txHash, sold: r.sold, bought: r.bought, fee: r.feeAmount };
    },
    localPerUsd: (code) => textile.localPerUsd(code),
  };
}

/** Fixed test rates of the mock venue on Celo Sepolia. */
export const TESTNET_RATES: Record<CurrencyCode, number> = { NGN: 1500, IDR: 16000, BRL: 5.6, ARS: 1650, COP: 3230, MXN: 17 };
const mockVenueAbi = parseAbi(["function swap(address sell, address buy, uint256 sellAmt, uint256 buyAmt)"]);

/** Desk on Celo Sepolia: plain viem (no tag counts on testnet) + the mock venue contract. */
export function testnetDesk(net: NetworkCfg, privateKey: Hex, tokens: TokenMap): DeskWallet {
  if (net.venue.kind !== "mock") throw new Error("testnetDesk needs a mock venue");
  const venue = net.venue.address;
  const account = privateKeyToAccount(privateKey);
  const pub = createPublicClient({ chain: net.chain, transport: http(net.rpcUrl) });
  const wallet = createWalletClient({ account, chain: net.chain, transport: http(net.rpcUrl) });
  const approved = new Set<string>();
  const decimalsOf = (token: Address) => Object.values(LOCALS).find((l) => tokens.local[l.code] === token)?.decimals ?? 6;
  return {
    address: account.address,
    async transfer(token, to, amount) {
      const hash = await wallet.writeContract({ address: token, abi: erc20, functionName: "transfer", args: [to, amount] });
      await pub.waitForTransactionReceipt({ hash });
      return { hash };
    },
    async swap(sell, buy, amount, minBuy) {
      const code = (Object.entries(tokens.local).find(([, a]) => a === getAddress(buy))?.[0]) as CurrencyCode;
      const bought = BigInt(Math.floor((Number(amount) / 1e6) * TESTNET_RATES[code] * 0.9993 * 10 ** decimalsOf(buy)));
      if (bought < minBuy) throw new PortError(`quote below limit: ${bought} < ${minBuy}`, "below_limit");
      if (!approved.has(sell)) {
        await pub.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: sell, abi: erc20, functionName: "approve", args: [venue, 2n ** 255n] }) });
        approved.add(sell);
      }
      const hash = await wallet.writeContract({ address: venue, abi: mockVenueAbi, functionName: "swap", args: [sell, buy, amount, bought] });
      await pub.waitForTransactionReceipt({ hash });
      return { rfqId: `mock_${hash.slice(2, 10)}`, hash, sold: amount, bought, fee: 0n };
    },
    localPerUsd: async (code) => ({ ok: true, rate: TESTNET_RATES[code] * 0.9993 }),
  };
}

export interface LivePortOpts {
  net: NetworkCfg;
  client: Client;
  session: Session;
  ownerWallet: Address;
  desk: DeskWallet;
  /** ERC-8021 code appended to every call we send (a router call inside the relay, and every direct desk transaction) */
  tag?: string;
  /** relay fee token for session executions (omit = native) */
  feeToken?: Address;
}

export class LivePort implements Port {
  readonly owner: Address;
  readonly desk: Address;
  readonly router: Address;
  readonly usdt: Address;
  readonly tokens: TokenMap;
  readonly pub: PublicClient;
  private clock: { t: number; v: number } | null = null;

  constructor(private o: LivePortOpts) {
    this.owner = getAddress(o.ownerWallet); this.desk = o.desk.address;
    this.router = o.net.router; this.usdt = o.net.tokens.usdt; this.tokens = o.net.tokens;
    this.pub = createPublicClient({ chain: o.net.chain, transport: http(o.net.rpcUrl) }) as PublicClient;
  }

  async nowSec() {
    if (this.clock && Date.now() - this.clock.t < 5_000) return this.clock.v + Math.floor((Date.now() - this.clock.t) / 1000);
    const b = await this.pub.getBlock();
    this.clock = { t: Date.now(), v: Number(b.timestamp) };
    return this.clock.v;
  }
  balanceOf(token: Address, who: Address) { return this.pub.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [who] }) as Promise<bigint>; }
  async readPolicy(q: PolicyQuery) { return readPolicySnapshot(this.pub, this.router, this.owner, q, await this.nowSec()); }
  localPerUsd(code: CurrencyCode) { return this.o.desk.localPerUsd(code); }

  /** Is our tag at the END of the transaction's top-level input (what the hackathon indexer reads)? Measured, never assumed. */
  async tailTagged(hash: Hex): Promise<boolean> {
    if (!this.o.tag || !this.o.net.countsForHackathon) return false;
    try {
      const tx = await this.pub.getTransaction({ hash });
      return fromDataSuffix(tx.input)?.codes?.includes(this.o.tag) ?? false;
    } catch { return false; }
  }

  /**
   * Would the hackathon indexer CREDIT our tag on this transaction? Uses the SDK's own decoder, which also reads
   * ERC-4337 userOps and Altana's signed intents (relayed calls carry the tag inside the intent, not at the outer tail).
   * Measured per transaction; a null result (also returned on RPC errors) is retried once, then reported as not credited.
   */
  async credited(hash: Hex): Promise<boolean> {
    if (!this.o.tag || !this.o.net.countsForHackathon) return false;
    for (let i = 0; i < 2; i++) {
      try {
        const r = await verifyTx({ client: this.pub as never, hash });
        if (r?.codes?.includes(this.o.tag)) return true;
      } catch { /* retry */ }
    }
    return this.tailTagged(hash);
  }

  async ownerExec(calls: Call[], label: string): Promise<TxInfo> {
    const tagged = calls.map((c) => ({ ...c, data: this.o.tag ? (concat([c.data, toDataSuffix(this.o.tag)]) as Hex) : c.data }));
    let res;
    try {
      res = await this.o.client.execute({ session: this.o.session, calls: tagged, chainId: this.o.net.chainId, ...(this.o.feeToken ? { feeToken: this.o.feeToken } : {}) });
    } catch (e) {
      throw new PortError(`${label}: ${(e as Error).message}`, "relay", true);
    }
    if (res.status === "FAILED") throw new PortError(`${label}: relay reported FAILED (callsId ${res.callsId}, code ${res.statusCode ?? "?"})`, "relay", false);
    if (res.status !== "CONFIRMED" || !res.transactionHash) throw new PortError(`${label}: relay still ${res.status} after waiting (callsId ${res.callsId})`, "timeout", true);
    return { hash: res.transactionHash, via: "altana", tagged: await this.credited(res.transactionHash) };
  }

  async deskTransfer(token: Address, to: Address, amount: bigint, label: string): Promise<TxInfo> {
    try {
      const { hash } = await this.o.desk.transfer(token, to, amount, label);
      return { hash, via: "direct", tagged: await this.tailTagged(hash) };
    } catch (e) { throw new PortError(`${label}: ${(e as Error).message}`, "rpc", true); }
  }

  /**
   * Convert at the venue and report what the CHAIN delivered, not what the quote promised: the desk's balance of both tokens is read
   * before and after, and the difference is what the engine accounts with. A lagging RPC is waited out; if the balance never moves
   * the swap is reported as unconfirmed (never guessed from the quote).
   */
  async deskSwap(sell: Address, buy: Address, amount: bigint, opts: { minBuy: bigint }): Promise<SwapOut> {
    let r: Awaited<ReturnType<DeskWallet["swap"]>>;
    let sellBefore: bigint, buyBefore: bigint;
    try {
      [sellBefore, buyBefore] = await Promise.all([this.balanceOf(sell, this.desk), this.balanceOf(buy, this.desk)]);
      r = await this.o.desk.swap(sell, buy, amount, opts.minBuy);
    } catch (e) {
      if (e instanceof PortError) throw e;
      throw new PortError((e as Error).message, "venue", true);
    }
    const poll = Number(process.env.SETTLE_POLL_MS ?? 1000);
    let sold = 0n, bought = 0n;
    for (let i = 0; i < 20; i++) {
      const [sellAfter, buyAfter] = await Promise.all([this.balanceOf(sell, this.desk), this.balanceOf(buy, this.desk)]);
      // a swap can sell at most what it was given: any larger fall in the desk's USDT is gas paid in USDT, not part of the sale
      sold = sellBefore > sellAfter ? (sellBefore - sellAfter > amount ? amount : sellBefore - sellAfter) : 0n;
      bought = buyAfter > buyBefore ? buyAfter - buyBefore : 0n;
      if (sold > 0n && bought > 0n) break;
      await new Promise((res) => setTimeout(res, poll));
    }
    // the swap transaction is mined (the desk waits for its receipt) but the desk's balances did not move: do not account from the quote
    if (sold === 0n || bought === 0n) throw new PortError(`swap ${r.hash} is mined but the desk balances did not change (sold ${sold}, bought ${bought}): check the transaction before retrying`, "unconfirmed", false);
    return { hash: r.hash, via: "direct", tagged: await this.tailTagged(r.hash), rfqId: r.rfqId, sold, bought, fee: r.fee };
  }
}

export { NATIVE_TOKEN, withAttribution };
