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
  const desk = getAddress(a.desk), owner = getAddress(a.mandate.ownerWallet), usdt = getAddress(a.tokens.usdt);
  for (const g of a.plan.groups) {
    const local = a.tokens.local[g.currency];
    const group = g.currency;
    if (g.releaseTx) txs.push({ label: `release ${g.currency}`, step: "release", hash: g.releaseTx as Hex, via: "altana", token: a.tokens.usdt, amount: g.usd6, group });
    // a swap or a return is evidence only with the token movements that prove it; without them the verifier fails the run (never silently passes it)
    if (g.swapTx) {
      const moves = local && g.soldUsd6 && g.boughtLocal
        ? [{ role: "sell" as const, token: usdt, from: desk, amount: g.soldUsd6 }, { role: "buy" as const, token: getAddress(local), to: desk, amount: g.boughtLocal }]
        : undefined;
      txs.push({ label: `swap USDT>${g.currency}`, step: "swap", hash: g.swapTx as Hex, via: "direct", group, ...(moves ? { moves } : {}) });
    }
    if (g.returnTx) {
      const moves = local && g.boughtLocal ? [{ role: "return" as const, token: getAddress(local), from: desk, to: owner, amount: g.boughtLocal }] : undefined;
      txs.push({ label: `return ${g.currency}`, step: "return", hash: g.returnTx as Hex, via: "direct", group, ...(moves ? { moves } : {}) });
    }
    if (g.changeTx && g.soldUsd6) {
      const change = BigInt(g.usd6) - BigInt(g.soldUsd6);
      txs.push({ label: `return USDT change ${g.currency}`, step: "return", hash: g.changeTx as Hex, via: "direct", group, moves: [{ role: "change", token: usdt, from: desk, to: owner, amount: change.toString() }] });
    }
    const paidHere: bigint[] = [];
    for (const i of g.itemIdx.map((ix) => a.plan.items[ix])) {
      if (i.status !== "paid" || !local || !i.paidLocal) continue;
      paidHere.push(BigInt(i.paidLocal));
      payouts.push({ payee: getAddress(i.payeeAddress), token: getAddress(local), amount: i.paidLocal, ref: i.ref as Hex, tx: (i.payoutTx ?? g.payTx) as Hex, currency: g.currency });
    }
    if (g.payTx) {
      const total = paidHere.reduce((s, v) => s + v, 0n);
      txs.push({ label: `pay ${g.currency}`, step: "pay", hash: g.payTx as Hex, via: "altana", group, ...(local && total > 0n ? { moves: [{ role: "pay" as const, token: getAddress(local), from: owner, amount: total.toString() }] } : {}) });
    }
  }
  const unpaid = a.plan.groups.filter((g) => g.state !== "paid").map((g) => ({ currency: g.currency, state: g.state, note: (g.attention ?? g.error ?? "").slice(0, 400) }));
  return {
    version: 1, runId: a.plan.id, date: a.date ?? new Date().toISOString(), network: a.network, chainId: a.chainId,
    router: getAddress(a.router), owner: getAddress(a.mandate.ownerWallet), desk: getAddress(a.desk), ...(a.tag ? { tag: a.tag } : {}),
    fromBlock: a.fromBlock, txs, payouts, ...(unpaid.length ? { unpaid } : {}),
  };
}
