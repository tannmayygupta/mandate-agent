// Turn a finished plan into a run-evidence file that `npm run verify` can check against the chain.
// Only recorded facts (hashes, addresses, amounts) go in; nothing is typed by hand.
import { getAddress, type Address, type Hex } from "viem";
import type { Mandate, Plan } from "../kit/store.js";
import type { TokenMap } from "./ports.js";
import type { RunEvidence, RunPayout, RunTx } from "./chainProof.js";

export interface EvidenceInput {
  plan: Plan;
  mandate: Mandate;
  network: "celo" | "celo-sepolia";
  chainId: number;
  router: Address;
  desk: Address;
  tokens: TokenMap;
  tag?: string;
  fromBlock: number;
  /** ISO date; defaults to now */
  date?: string;
}

export function buildRunEvidence(a: EvidenceInput): RunEvidence {
  const txs: RunTx[] = [];
  const payouts: RunPayout[] = [];
  for (const g of a.plan.groups) {
    const local = a.tokens.local[g.currency];
    if (g.releaseTx) txs.push({ label: `release ${g.currency}`, step: "release", hash: g.releaseTx as Hex, via: "altana", token: a.tokens.usdt, amount: g.usd6 });
    if (g.swapTx) txs.push({ label: `swap USDT>${g.currency}`, step: "swap", hash: g.swapTx as Hex, via: "direct" });
    if (g.returnTx) txs.push({ label: `return ${g.currency}`, step: "return", hash: g.returnTx as Hex, via: "direct" });
    if (g.payTx) txs.push({ label: `pay ${g.currency}`, step: "pay", hash: g.payTx as Hex, via: "altana" });
    for (const i of g.itemIdx.map((ix) => a.plan.items[ix])) {
      if (i.status !== "paid" || !local || !i.paidLocal) continue;
      payouts.push({ payee: getAddress(i.payeeAddress), token: getAddress(local), amount: i.paidLocal, ref: i.ref as Hex, tx: (i.payoutTx ?? g.payTx) as Hex, currency: g.currency });
    }
  }
  return {
    version: 1, runId: a.plan.id, date: a.date ?? new Date().toISOString(), network: a.network, chainId: a.chainId,
    router: getAddress(a.router), owner: getAddress(a.mandate.ownerWallet), desk: getAddress(a.desk), ...(a.tag ? { tag: a.tag } : {}),
    fromBlock: a.fromBlock, txs, payouts,
  };
}
