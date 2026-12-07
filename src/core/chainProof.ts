// Recompute what happened from the CHAIN (router events and receipts), not from our own database.
// Used by `npm run verify` (checks recorded run evidence) and by /proof (totals rebuilt from events).
// A verifier that cannot fail is worthless: every check below has a tamper test in test/contracts/engine.chain.test.ts.
import { getAddress, parseAbi, parseEventLogs, type Address, type Hex } from "viem";
import { routerAbi } from "./routerAbi.js";

/** the few viem client methods we need (structural, so any viem public client or a test double fits) */
export interface ProofClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getTransactionReceipt(a: { hash: Hex }): Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getContractEvents(a: any): Promise<any[]>;
  /** the chain the client is really connected to: evidence for another chain must not pass */
  getChainId(): Promise<number>;
  getBlock(a: { blockNumber: bigint }): Promise<{ timestamp: bigint }>;
}

export type RunStep = "release" | "swap" | "return" | "pay";
/**
 * "In this transaction, the ERC-20 Transfer events of `token` (from `from`, to `to`, when given) add up to `amount`."
 * This is what makes a swap or a return checkable: without it any successful transaction could stand in for them.
 */
export type MoveRole = "sell" | "buy" | "return" | "change" | "pay";
export interface Move { role: MoveRole; token: Address; amount: string; from?: Address; to?: Address }
export interface RunTx {
  label: string;
  step: RunStep;
  hash: Hex;
  /** direct = sent by the desk key (tag at the tail, must be credited); altana = relayed (tag inside the signed intent: measured and reported, not enforced) */
  via: "direct" | "altana";
  /** release only: token and amount that must appear in the Released event */
  token?: Address;
  amount?: string;
  /** the currency group (one release, one swap, one return and one payBatch per currency) */
  group?: string;
  /** the token movements this transaction must contain (swap, return, change, pay) */
  moves?: Move[];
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
  /** currencies of the plan that were not paid when the evidence was written (state and the engine's reason): a partial run says so */
  unpaid?: { currency: string; state: string; note: string }[];
}

export interface Check { name: string; ok: boolean; detail: string; severity: "fail" | "info" }
export interface RunVerdict { ok: boolean; runId: string; checks: Check[] }

export type TagOf = (hash: Hex) => Promise<string[]>;

const lc = (a?: string) => (a ?? "").toLowerCase(); // evidence is untrusted JSON: a missing field must fail a check, never crash the verifier

/** What the evidence must be tied to, from files and constants the verifier trusts rather than from the evidence itself. */
export interface Pins { router?: Address; desk?: Address; tokens?: Address[] }

/** The chain id each network label must have. `npm run verify` enforces it; a local test chain is checked against the client only. */
export const EXPECTED_CHAIN_ID: Record<RunEvidence["network"], number> = { celo: 42220, "celo-sepolia": 11142220 };

const transferAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const sumOf = (xs: bigint[]) => xs.reduce((s, v) => s + v, 0n);

export interface VerifyOpts {
  tagOf?: TagOf;
  strictNetwork?: boolean;
  pins?: Pins;
  /** the highest block the chain treats as final (viem: getBlock({ blockTag: "finalized" })) */
  finalizedBlock?: () => Promise<bigint>;
  /** second source for a block's unix timestamp, used only when the RPC cannot serve the block (public RPCs drop old blocks) */
  blockTime?: (blockNumber: bigint) => Promise<number>;
  /** the router's runtime code must equal the compiled artifact (PayoutRouter has no immutables, so equality is exact) */
  routerCode?: { expected: Hex; get: (a: Address) => Promise<Hex | undefined> };
}

export async function verifyRun(client: ProofClient, run: RunEvidence, opts: VerifyOpts = {}): Promise<RunVerdict> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string, severity: "fail" | "info" = "fail") => checks.push({ name, ok, detail, severity });
  const router = getAddress(run.router), owner = getAddress(run.owner), desk = getAddress(run.desk);
  const big = (s: string | undefined) => { try { return BigInt(s ?? "0"); } catch { return -1n; } }; // malformed amounts become -1: they match nothing and fail the check

  // Evidence that describes nothing proves nothing; and a self-consistent story told with a lookalike router or token proves nothing either.
  add("the evidence records at least one transaction and one payout", run.txs.length > 0 && run.payouts.length > 0, `${run.txs.length} transactions, ${run.payouts.length} payouts`);
  const refs = run.payouts.map((p) => lc(p.ref));
  add("declared payment references are unique", new Set(refs).size === refs.length, `${refs.length} payouts, ${new Set(refs).size} distinct references`);
  if (opts.pins) {
    const { router: pr, desk: pd, tokens: pt } = opts.pins;
    if (pr) add("router is the published PayoutRouter", lc(pr) === lc(router), `evidence ${router}, published ${pr}`);
    if (pd) add("desk is the published agent wallet", lc(pd) === lc(desk), `evidence ${desk}, published ${pd}`);
    if (pt) {
      const known = new Set(pt.map(lc));
      const used = [...run.payouts.map((p) => p.token), ...run.txs.flatMap((t) => [t.token, ...(t.moves ?? []).map((m) => m.token)])].filter((x): x is Address => !!x);
      const unknown = [...new Set(used.filter((t) => !known.has(lc(t))))];
      add("every token in the evidence is a published stablecoin", unknown.length === 0, unknown.length ? `not a known token: ${unknown.join(", ")}` : `${new Set(used.map(lc)).size} token(s), all published`);
    }
  }

  // which chain: the evidence must describe the chain the verifier is actually reading, and (strict) the chain its label names
  try {
    const id = await client.getChainId();
    add("chain id equals the evidence's", id === run.chainId, `client reads chain ${id}, evidence says ${run.chainId}`);
  } catch (e) { add("chain id equals the evidence's", false, `cannot read the chain id: ${(e as Error).message.split("\n")[0]}`); }
  if (opts.strictNetwork) add(`network label "${run.network}" matches its chain id`, EXPECTED_CHAIN_ID[run.network] === run.chainId, `expected ${EXPECTED_CHAIN_ID[run.network]}, evidence says ${run.chainId}`);
  if (run.unpaid?.length) add("currencies declared unpaid in this run", true, run.unpaid.map((u) => `${u.currency} (${u.state}): ${u.note.slice(0, 160)}`).join("; "), "info");
  if (run.network === "celo") add("a mainnet run declares the attribution tag", !!run.tag, run.tag ? `tag ${run.tag}` : "no tag in the evidence: nothing says this activity is meant to be counted");

  // receipts, once per tx; one transaction serves exactly one step (a hash reused under two labels is a substitution)
  const receipts = new Map<string, { status: string; logs: unknown[]; blockNumber: bigint }>();
  const seen = new Map<string, string>();
  for (const t of run.txs) {
    const first = seen.get(lc(t.hash));
    add(`${t.label}: transaction used once`, !first, first ? `${t.hash} is already used by "${first}"` : "unique");
    seen.set(lc(t.hash), t.label);
    try {
      const r = await client.getTransactionReceipt({ hash: t.hash });
      receipts.set(lc(t.hash), r);
      add(`${t.label}: receipt`, r.status === "success", `${t.hash} status ${r.status}`);
    } catch (e) { add(`${t.label}: receipt`, false, `${t.hash} not found: ${(e as Error).message.split("\n")[0]}`); }
  }

  // the evidence cannot be dated before the chain made it
  {
    const blocks = [...receipts.values()].map((r) => r.blockNumber);
    if (blocks.length) {
      const last = blocks.reduce((m, b) => (b > m ? b : m));
      const stamped = Date.parse(run.date);
      const name = "evidence date is not before its last transaction";
      let ts: number | undefined, source = "the RPC", rpcErr = "";
      try { ts = Number((await client.getBlock({ blockNumber: last })).timestamp); } catch (e) { rpcErr = (e as Error).message.split("\n")[0]; }
      // Public RPCs stop serving blocks far behind head ("block is more than 10064 blocks behind head"). Receipts and logs still work, so the
      // timestamp may come from a second source the caller names (the explorer). If that fails too the check FAILS: it is never skipped.
      if (ts === undefined && opts.blockTime) {
        try { ts = await opts.blockTime(last); source = "the explorer (the RPC no longer serves a block this old)"; } catch (e) { rpcErr += `; the explorer also failed: ${(e as Error).message.split("\n")[0]}`; }
      }
      if (ts === undefined || !Number.isFinite(ts)) add(name, false, `cannot read block ${last}: ${rpcErr || "no timestamp"}`);
      else add(name, Number.isFinite(stamped) && stamped / 1000 >= ts, `evidence ${run.date}; last transaction mined at ${new Date(ts * 1000).toISOString()} (from ${source})`);
      // a transaction in a block that can still be reorganised away is not evidence yet
      if (opts.finalizedBlock) {
        try {
          const fin = await opts.finalizedBlock();
          add("every transaction is in a finalized block", last <= fin, `last transaction in block ${last}, finalized block ${fin}`);
        } catch (e) { add("every transaction is in a finalized block", false, `cannot read the finalized block: ${(e as Error).message.split("\n")[0]}`); }
      }
    }
  }

  // the address pin says which contract; the code check says it is OUR contract (a lookalike router at a published-looking address fails here)
  if (opts.routerCode) {
    try {
      const code = await opts.routerCode.get(router);
      add("router code is the compiled PayoutRouter", !!code && code !== "0x" && lc(code) === lc(opts.routerCode.expected), code && code !== "0x" ? `${(code.length - 2) / 2} bytes on chain, ${(opts.routerCode.expected.length - 2) / 2} compiled` : `no code at ${router}`);
    } catch (e) { add("router code is the compiled PayoutRouter", false, `cannot read the code at ${router}: ${(e as Error).message.split("\n")[0]}`); }
  }

  const routerLogs = (hash: string) => {
    const r = receipts.get(lc(hash));
    if (!r) return [];
    return parseEventLogs({ abi: routerAbi, logs: (r.logs as { address: Address }[]).filter((l) => getAddress(l.address) === router) as never, strict: false });
  };

  // releases: a Released event for the owner, to the DESK and nowhere else, with the recorded token and amount
  for (const t of run.txs.filter((x) => x.step === "release")) {
    const ev = routerLogs(t.hash).find((l) => l.eventName === "Released") as { args: { owner: Address; desk: Address; token: Address; amount: bigint } } | undefined;
    const ok = !!ev && getAddress(ev.args.owner) === owner && getAddress(ev.args.desk) === desk && (!t.token || getAddress(ev.args.token) === getAddress(t.token)) && (t.amount === undefined || ev.args.amount === big(t.amount));
    add(`${t.label}: Released event to the desk`, ok, ev ? `owner ${ev.args.owner} desk ${ev.args.desk} amount ${ev.args.amount}` : "no Released event from the router in this transaction");
  }

  // payouts: every declared payout appears as a Paid event, and the pay transactions contain NOTHING undeclared
  const payTxs = run.txs.filter((x) => x.step === "pay");
  for (const t of payTxs) {
    const paid = routerLogs(t.hash).filter((l) => l.eventName === "Paid") as unknown as { args: { owner: Address; payee: Address; token: Address; amount: bigint; ref: Hex } }[];
    const declared = run.payouts.filter((p) => lc(p.tx) === lc(t.hash));
    add(`${t.label}: Paid events equal the declared payouts`, paid.length === declared.length, `${paid.length} on chain, ${declared.length} declared`);
    const taken = new Set<number>(); // one chain event backs one declared payout: two declarations cannot hide behind one payment
    for (const d of declared) {
      const at = paid.findIndex((p, i) => !taken.has(i) && getAddress(p.args.payee) === getAddress(d.payee) && getAddress(p.args.token) === getAddress(d.token) && p.args.amount === big(d.amount) && lc(p.args.ref) === lc(d.ref) && getAddress(p.args.owner) === owner);
      if (at >= 0) taken.add(at);
      add(`payout ${d.currency} to ${d.payee}`, at >= 0, at >= 0 ? `amount ${d.amount} ref ${d.ref}` : "no matching Paid event (payee, token, amount, ref and owner must all match, one event per payout)");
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

  // token movements: every declared Move equals the ERC-20 Transfer events of that token in that very transaction.
  // A swap or a return with nothing declared fails: otherwise any successful transaction could be passed off as one.
  const transferSum = (hash: string, m: Move): bigint => {
    const r = receipts.get(lc(hash));
    if (!r) return -1n;
    const logs = parseEventLogs({ abi: transferAbi, logs: (r.logs as { address: Address }[]).filter((l) => getAddress(l.address) === getAddress(m.token)) as never, strict: false }) as unknown as { args: { from: Address; to: Address; value: bigint } }[];
    return sumOf(logs.filter((l) => (!m.from || getAddress(l.args.from) === getAddress(m.from)) && (!m.to || getAddress(l.args.to) === getAddress(m.to))).map((l) => l.args.value));
  };
  for (const t of run.txs) {
    if ((t.step === "swap" || t.step === "return") && !(t.moves && t.moves.length)) add(`${t.label}: token movements declared`, false, "no ERC-20 movement is declared, so this transaction cannot be told apart from any other successful transaction");
    for (const m of t.moves ?? []) {
      const got = transferSum(t.hash, m), want = big(m.amount);
      add(`${t.label}: ${m.role} ${m.amount} of ${m.token}`, got >= 0n && got === want, got < 0n ? "no receipt to read" : `Transfer events add up to ${got}, evidence says ${m.amount}`);
    }
  }

  // each paid currency is a complete, consistent chain of custody: release -> swap -> return -> pay, with the same money in every hop
  for (const G of [...new Set(run.payouts.map((p) => p.currency))]) {
    const inG = (step: RunStep) => run.txs.filter((t) => t.group === G && t.step === step);
    for (const step of ["release", "swap", "return", "pay"] as RunStep[]) add(`${G}: ${step} step recorded`, inG(step).length > 0, inG(step).length ? `${inG(step).length} transaction(s)` : "missing from the evidence: the run cannot be followed end to end");
    const mv = (role: MoveRole) => run.txs.filter((t) => t.group === G).flatMap((t) => (t.moves ?? []).filter((m) => m.role === role));
    const released = sumOf(inG("release").map((t) => big(t.amount))), sold = sumOf(mv("sell").map((m) => big(m.amount))), bought = sumOf(mv("buy").map((m) => big(m.amount)));
    const returned = sumOf(mv("return").map((m) => big(m.amount))), change = sumOf(mv("change").map((m) => big(m.amount)));
    add(`${G}: released USDT = sold + change returned`, released === sold + change, `released ${released}, sold ${sold}, change ${change}`);
    add(`${G}: everything the swap bought went back to the owner`, bought > 0n && returned === bought, `bought ${bought}, returned ${returned}`);
    const buyToken = mv("buy")[0]?.token, gp = run.payouts.filter((p) => p.currency === G);
    add(`${G}: payouts are in the token the swap bought`, !!buyToken && gp.every((p) => getAddress(p.token) === getAddress(buyToken)), buyToken ? `swap bought ${buyToken}` : "no swap purchase declared");
    const paidTotal = sumOf(gp.map((p) => big(p.amount)));
    add(`${G}: payouts do not exceed what was bought`, paidTotal <= bought, `paid ${paidTotal}, bought ${bought}`);
  }

  // totals recomputed from chain events equal the declared totals
  const declaredTotal = run.payouts.reduce((s, p) => s + big(p.amount), 0n);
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

/**
 * Checks across several evidence files: the same transaction or payment reference must not back two different runs
 * (that is how one real run gets presented as two). Pure, so it is tested without a chain.
 */
export function crossRunChecks(runs: RunEvidence[]): Check[] {
  const checks: Check[] = [];
  const txOwner = new Map<string, string>(), refOwner = new Map<string, string>();
  for (const run of runs) {
    for (const t of run.txs) {
      const k = `${run.chainId}|${lc(t.hash)}`, prev = txOwner.get(k);
      if (prev && prev !== run.runId) checks.push({ name: `transaction ${t.hash} belongs to one run`, ok: false, detail: `used by runs "${prev}" and "${run.runId}"`, severity: "fail" });
      txOwner.set(k, run.runId);
    }
    for (const p of run.payouts) {
      const k = `${run.chainId}|${lc(run.router)}|${lc(run.owner)}|${lc(p.ref)}`, prev = refOwner.get(k);
      if (prev && prev !== run.runId) checks.push({ name: `payment reference ${p.ref} belongs to one run`, ok: false, detail: `used by runs "${prev}" and "${run.runId}"`, severity: "fail" });
      refOwner.set(k, run.runId);
    }
  }
  if (!checks.length) checks.push({ name: "no transaction or payment reference backs two runs", ok: true, detail: `${runs.length} run(s) compared`, severity: "fail" });
  return checks;
}

/** Totals for /proof, rebuilt from router events (every owner), independent of our database. */
export interface RouterSummary { releases: number; payouts: number; distinctPayees: number; volumeByToken: Record<string, string>; fromBlock: number }
export async function summarizeRouter(client: ProofClient, router: Address, fromBlock: number, step = 10_000n, toBlock?: bigint, owners?: Address[]): Promise<RouterSummary> {
  // The router is permissionless: anyone can use it for their own money. With `owners` given, only those owners' activity is counted,
  // so strangers cannot inflate (or muddy) the totals shown as ours.
  const mine = owners ? new Set(owners.map((o) => lc(o))) : undefined;
  const events = async (eventName: "Paid" | "Released") => {
    const out: { args: Record<string, unknown> }[] = [];
    const end = toBlock ?? BigInt(-1);
    // a single "latest" query is fine on small ranges; chunk only when an explicit end is given
    if (end < 0n) return (await client.getContractEvents({ address: getAddress(router), abi: routerAbi, eventName, fromBlock: BigInt(fromBlock), toBlock: "latest", strict: true })) as { args: Record<string, unknown> }[];
    for (let b = BigInt(fromBlock); b <= end; b += step) out.push(...((await client.getContractEvents({ address: getAddress(router), abi: routerAbi, eventName, fromBlock: b, toBlock: b + step - 1n > end ? end : b + step - 1n, strict: true })) as { args: Record<string, unknown> }[]));
    return out;
  };
  const own = <T extends { args: Record<string, unknown> }>(xs: T[]) => (mine ? xs.filter((e) => mine.has(lc(e.args.owner as string))) : xs);
  const paid = own(await events("Paid")), released = own(await events("Released"));
  const vol: Record<string, bigint> = {};
  for (const p of paid) { const k = getAddress(p.args.token as Address); vol[k] = (vol[k] ?? 0n) + (p.args.amount as bigint); }
  return {
    releases: released.length, payouts: paid.length, distinctPayees: new Set(paid.map((p) => lc(p.args.payee as string))).size,
    volumeByToken: Object.fromEntries(Object.entries(vol).map(([k, v]) => [k, v.toString()])), fromBlock,
  };
}
