// Recompute what happened from the CHAIN (router events and receipts), not from our own database.
// Used by `npm run verify` (checks recorded run evidence) and by /proof (totals rebuilt from events).
// A verifier that cannot fail is worthless: every check below has a tamper test in test/contracts/engine.chain.test.ts.
import { getAddress, parseEventLogs, type Address, type Hex } from "viem";
import { routerAbi } from "./routerAbi.js";

/** the few viem client methods we need (structural, so any viem public client or a test double fits) */
export interface ProofClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getTransactionReceipt(a: { hash: Hex }): Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getContractEvents(a: any): Promise<any[]>;
}

export type RunStep = "release" | "swap" | "return" | "pay";
export interface RunTx {
  label: string;
  step: RunStep;
  hash: Hex;
  /** direct = sent by the desk key (tag at the tail, must be credited); altana = relayed (tag inside the signed intent: measured and reported, not enforced) */
  via: "direct" | "altana";
  /** release only: token and amount that must appear in the Released event */
  token?: Address;
  amount?: string;
}
export interface RunPayout { payee: Address; token: Address; amount: string; ref: Hex; tx: Hex; currency: string }
export interface RunEvidence {
  version: 1;
  runId: string;
  date: string;
  network: "celo" | "celo-sepolia";
  chainId: number;
  router: Address;
  owner: Address;
  desk: Address;
  /** the hackathon tag used for this run (mainnet) */
  tag?: string;
  /** first block to scan for allowlist history (the router's deployment block) */
  fromBlock: number;
  txs: RunTx[];
  payouts: RunPayout[];
}

export interface Check { name: string; ok: boolean; detail: string; severity: "fail" | "info" }
export interface RunVerdict { ok: boolean; runId: string; checks: Check[] }

export type TagOf = (hash: Hex) => Promise<string[]>;

const lc = (a: string) => a.toLowerCase();

export async function verifyRun(client: ProofClient, run: RunEvidence, opts: { tagOf?: TagOf } = {}): Promise<RunVerdict> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string, severity: "fail" | "info" = "fail") => checks.push({ name, ok, detail, severity });
  const router = getAddress(run.router), owner = getAddress(run.owner), desk = getAddress(run.desk);

  // receipts, once per tx
  const receipts = new Map<string, { status: string; logs: unknown[]; blockNumber: bigint }>();
  for (const t of run.txs) {
    try {
      const r = await client.getTransactionReceipt({ hash: t.hash });
      receipts.set(lc(t.hash), r);
      add(`${t.label}: receipt`, r.status === "success", `${t.hash} status ${r.status}`);
    } catch (e) { add(`${t.label}: receipt`, false, `${t.hash} not found: ${(e as Error).message.split("\n")[0]}`); }
  }

  const routerLogs = (hash: string) => {
    const r = receipts.get(lc(hash));
    if (!r) return [];
    return parseEventLogs({ abi: routerAbi, logs: (r.logs as { address: Address }[]).filter((l) => getAddress(l.address) === router) as never, strict: false });
  };

  // releases: a Released event for the owner, to the DESK and nowhere else, with the recorded token and amount
  for (const t of run.txs.filter((x) => x.step === "release")) {
    const ev = routerLogs(t.hash).find((l) => l.eventName === "Released") as { args: { owner: Address; desk: Address; token: Address; amount: bigint } } | undefined;
    const ok = !!ev && getAddress(ev.args.owner) === owner && getAddress(ev.args.desk) === desk && (!t.token || getAddress(ev.args.token) === getAddress(t.token)) && (t.amount === undefined || ev.args.amount === BigInt(t.amount));
    add(`${t.label}: Released event to the desk`, ok, ev ? `owner ${ev.args.owner} desk ${ev.args.desk} amount ${ev.args.amount}` : "no Released event from the router in this transaction");
  }

  // payouts: every declared payout appears as a Paid event, and the pay transactions contain NOTHING undeclared
  const payTxs = run.txs.filter((x) => x.step === "pay");
  for (const t of payTxs) {
    const paid = routerLogs(t.hash).filter((l) => l.eventName === "Paid") as unknown as { args: { owner: Address; payee: Address; token: Address; amount: bigint; ref: Hex } }[];
    const declared = run.payouts.filter((p) => lc(p.tx) === lc(t.hash));
    add(`${t.label}: Paid events equal the declared payouts`, paid.length === declared.length, `${paid.length} on chain, ${declared.length} declared`);
    for (const d of declared) {
      const m = paid.find((p) => getAddress(p.args.payee) === getAddress(d.payee) && getAddress(p.args.token) === getAddress(d.token) && p.args.amount === BigInt(d.amount) && lc(p.args.ref) === lc(d.ref) && getAddress(p.args.owner) === owner);
      add(`payout ${d.currency} to ${d.payee}`, !!m, m ? `amount ${d.amount} ref ${d.ref}` : "no matching Paid event (payee, token, amount, ref and owner must all match)");
    }
  }
  const orphan = run.payouts.filter((p) => !payTxs.some((t) => lc(t.hash) === lc(p.tx)));
  add("every payout belongs to a recorded pay transaction", orphan.length === 0, orphan.length ? `${orphan.length} payouts point at transactions not in the run` : "yes");

  // allowlist history: each payee was allowed (by the owner) at the block it was paid
  if (run.payouts.length) {
    const events = (await client.getContractEvents({ address: router, abi: routerAbi, eventName: "PayeeSet", args: { owner }, fromBlock: BigInt(run.fromBlock), toBlock: "latest", strict: true })) as { args: { payee: Address; allowed: boolean }; blockNumber: bigint; logIndex: number }[];
    for (const p of run.payouts) {
      const r = receipts.get(lc(p.tx));
      if (!r) continue;
      const upTo = events.filter((e) => e.blockNumber <= r.blockNumber && getAddress(e.args.payee) === getAddress(p.payee)).sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
      const last = upTo[upTo.length - 1];
      add(`payee ${p.payee} was on the owner's allowlist when paid`, !!last && last.args.allowed, last ? `last PayeeSet before block ${r.blockNumber}: allowed=${last.args.allowed}` : `no PayeeSet event found from block ${run.fromBlock}`);
    }
  }

  // totals recomputed from chain events equal the declared totals
  const declaredTotal = run.payouts.reduce((s, p) => s + BigInt(p.amount), 0n);
  let chainTotal = 0n;
  for (const t of payTxs) for (const l of routerLogs(t.hash)) if (l.eventName === "Paid") chainTotal += (l as unknown as { args: { amount: bigint } }).args.amount;
  add("sum of Paid events equals the declared sum", chainTotal === declaredTotal, `chain ${chainTotal}, declared ${declaredTotal} (base units, all tokens)`);

  // tag: direct desk transactions MUST be credited; relayed ones are measured and reported (not yet confirmed to be credited)
  if (run.tag && opts.tagOf) {
    for (const t of run.txs) {
      const codes = await opts.tagOf(t.hash).catch(() => [] as string[]);
      const has = codes.includes(run.tag);
      if (t.via === "direct") add(`${t.label}: tag ${run.tag} credited`, has, has ? "tag found" : `codes found: [${codes.join(", ")}]`);
      else add(`${t.label}: tag inside the relayed intent (informational)`, true, has ? "tag found" : "tag NOT found by the SDK decoder", "info");
    }
  }

  return { ok: checks.every((c) => c.ok || c.severity === "info"), runId: run.runId, checks };
}

/** Totals for /proof, rebuilt from router events (every owner), independent of our database. */
export interface RouterSummary { releases: number; payouts: number; distinctPayees: number; volumeByToken: Record<string, string>; fromBlock: number }
export async function summarizeRouter(client: ProofClient, router: Address, fromBlock: number, step = 10_000n, toBlock?: bigint): Promise<RouterSummary> {
  const events = async (eventName: "Paid" | "Released") => {
    const out: { args: Record<string, unknown> }[] = [];
    const end = toBlock ?? BigInt(-1);
    // a single "latest" query is fine on small ranges; chunk only when an explicit end is given
    if (end < 0n) return (await client.getContractEvents({ address: getAddress(router), abi: routerAbi, eventName, fromBlock: BigInt(fromBlock), toBlock: "latest", strict: true })) as { args: Record<string, unknown> }[];
    for (let b = BigInt(fromBlock); b <= end; b += step) out.push(...((await client.getContractEvents({ address: getAddress(router), abi: routerAbi, eventName, fromBlock: b, toBlock: b + step - 1n > end ? end : b + step - 1n, strict: true })) as { args: Record<string, unknown> }[]));
    return out;
  };
  const paid = await events("Paid"), released = await events("Released");
  const vol: Record<string, bigint> = {};
  for (const p of paid) { const k = getAddress(p.args.token as Address); vol[k] = (vol[k] ?? 0n) + (p.args.amount as bigint); }
  return {
    releases: released.length, payouts: paid.length, distinctPayees: new Set(paid.map((p) => lc(p.args.payee as string))).size,
    volumeByToken: Object.fromEntries(Object.entries(vol).map(([k, v]) => [k, v.toString()])), fromBlock,
  };
}
