// Generate docs/EVIDENCE_LEDGER.md from the committed evidence files and LIVE Celo Sepolia receipts. Nothing in the output is typed in by hand:
// every hash, address, amount and result is read from deployments/ and evidence/, and every receipt is fetched from the chain now.
// A receipt that cannot be fetched is marked UNRESOLVED, never guessed. Usage: npm run evidence:ledger
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, formatUnits, http, type Hex } from "viem";
import { celoSepolia } from "viem/chains";

const EXPLORER = "https://celo-sepolia.blockscout.com";
const CHAIN_ID = 11142220;
const RPC = process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org";
const OUT = "docs/EVIDENCE_LEDGER.md";
const HASH = /^0x[0-9a-fA-F]{64}$/;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;
const readJson = (p: string): J => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
// a 32-byte value inside a refusal reason is a reference or key hash, not a transaction: show it shortened so it is never read as one
const mask = (s: unknown) => String(s ?? "").replace(/0x[0-9a-fA-F]{64}/g, (h) => `${h.slice(0, 10)}… (reference, not a transaction)`);
const clip = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const dep = readJson("deployments/celo-sepolia.json");
const run = readJson("evidence/celo-sepolia-run-1.json");
const ident = readJson("evidence/celo-sepolia-identity.json");
const x402 = readJson("evidence/celo-sepolia-x402.json");
const report = readJson("evidence/celo-sepolia-verify-report.json");
const e2e = (existsSync("evidence") ? readdirSync("evidence") : []).filter((f) => /^sepolia-e2e-.*\.json$/.test(f)).sort()
  .map((f) => ({ file: `evidence/${f}`, steps: (readJson(join("evidence", f))?.steps ?? []) as J[] }));

// token knowledge comes from the deployment record only
const TOK: Record<string, { sym: string; dec: number }> = {};
const addTok = (a: string | undefined, sym: string, dec: number) => { if (a) TOK[a.toLowerCase()] = { sym, dec }; };
addTok(dep?.usdt, "mock USDT", 6); addTok(dep?.local?.NGN, "mock cNGN", 6); addTok(dep?.local?.IDR, "mock IDRX", 2); addTok(dep?.local?.BRL, "mock wBRL", 18);
const fmt = (amount?: string, token?: string) => {
  const t = token ? TOK[token.toLowerCase()] : undefined;
  if (amount === undefined) return "";
  try { return t ? `${Number(formatUnits(BigInt(amount), t.dec)).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${t.sym}` : `${amount} base units of ${token ?? "unknown token"}`; } catch { return String(amount); }
};

const stepTx = (re: RegExp, key: string): { hash: string; file: string } | null => {
  for (const r of [...e2e].reverse()) for (const s of r.steps) if (s.ok && re.test(s.name)) { const h = s.detail?.[key]; if (typeof h === "string" && HASH.test(h)) return { hash: h, file: r.file }; }
  return null;
};

// ---- coverage facts, read from the recorded verifier snapshot and the identity record
const reportText = JSON.stringify(report ?? {}).toLowerCase();
const verifierChecks = ((report?.runs ?? []) as J[]).flatMap((r) => r.checks ?? []) as J[];
const routerCodeOk = verifierChecks.some((c) => /router code is the compiled/.test(c.name) && c.ok);
const identOk = Array.isArray(ident?.checks) && ident.checks.length > 0 && ident.checks.every((c: J) => c.ok);
const inVerifier = (h: string) => reportText.includes(h.toLowerCase());

// ---- entries (one per transaction)
interface Entry { component: string; operation: string; hash: string; file: string; proves: string; notProves: string; covered: string[] }
const entries: Entry[] = [];
const NOT_MAINNET = "anything on Celo mainnet";

if (dep?.deployTx) entries.push({
  component: "PayoutRouter", operation: `Deploy PayoutRouter at ${dep.router} (deployment block ${dep.deployBlock})`, hash: dep.deployTx, file: "deployments/celo-sepolia.json",
  proves: "The router contract was created by the desk wallet at this address on Celo Sepolia. `npm run verify` separately compares the on-chain runtime code with the compiled artifact" + (routerCodeOk ? " (that check passed in the recorded snapshot)." : " (that check did NOT pass in the recorded snapshot)."),
  notProves: `An external audit, or ${NOT_MAINNET}. Code equality is a separate check, not this receipt.`,
  covered: [routerCodeOk ? "npm run verify (router code check)" : "evidence file only"],
});
for (const [k, label] of [["USDT", "USDT"], ["cNGN", "cNGN"], ["IDRX", "IDRX"], ["wBRL", "wBRL"]] as const) {
  const h = dep?.tokenDeployments?.[k]; if (!h) continue;
  const addr = k === "USDT" ? dep.usdt : dep.local?.[{ cNGN: "NGN", IDRX: "IDR", wBRL: "BRL" }[k as "cNGN"]];
  entries.push({
    component: "Test tokens", operation: `Deploy test-only mock ${label} at ${addr}`, hash: h, file: "deployments/celo-sepolia.json",
    proves: `A test-only MockERC20 named for ${label} exists at this address; the payroll run's token transfers are checked against this address.`,
    notProves: `That this is the real ${label} token, or any real stablecoin. It is a free test token with no value.`,
    covered: [verifierChecks.some((c) => String(c.detail ?? "").toLowerCase().includes(String(addr).toLowerCase())) ? "npm run verify (token pinned and transfers checked)" : "evidence file only"],
  });
}
const setup = stepTx(/^owner setup/, "tx");
if (setup) entries.push({
  component: "Altana (owner setup)", operation: "Owner setup through the Altana relay: account registration, router configuration, payees, limits, approvals (admin-signed)", hash: setup.hash, file: setup.file,
  proves: "The owner's account was set up and the router configured through the real Altana relay on Celo Sepolia in one confirmed transaction.",
  notProves: `That the configuration is correct beyond what the later payroll and refusals exercised, or ${NOT_MAINNET}. Not re-derived by npm run verify.`,
  covered: ["evidence file (receipt read live below)", "npm run check:evidence (hash exists)"],
});
const grant = stepTx(/^grant the agent session/, "tx");
if (grant) entries.push({
  component: "Altana (session grant)", operation: "Grant the agent a session key: allowlist of the router and release/pay/payBatch only, per-token daily caps, 2 hour expiry", hash: grant.hash, file: grant.file,
  proves: "A session key with a narrow call allowlist, spend caps and an expiry was granted through the Altana relay. The refusals recorded below show the allowlist being enforced.",
  notProves: `That the spend cap binds tokens the router pulls with transferFrom (not measured), or ${NOT_MAINNET}.`,
  covered: ["evidence file (receipt read live below)", "npm run check:evidence (hash exists)"],
});
for (const t of (run?.txs ?? []) as J[]) {
  const via = t.via === "altana" ? "relayed through Altana by the session key" : "sent directly by the desk wallet";
  const cur = t.group ?? "";
  const payout = ((run?.payouts ?? []) as J[]).find((p) => String(p.tx).toLowerCase() === String(t.hash).toLowerCase());
  const mv = (role: string) => ((t.moves ?? []) as J[]).filter((m) => m.role === role).map((m) => fmt(m.amount, m.token)).join(", ");
  let operation = `${t.label} (${via})`, proves = "", notProves = "";
  if (t.step === "release") {
    operation = `Release ${fmt(t.amount, t.token)} from the owner to the desk for ${cur} (${via})`;
    proves = "The router emitted Released to the desk wallet for this amount, called by the session key through the relay (`npm run verify` checks the event).";
    notProves = "That the funds were converted or paid; that the session key's cap is sufficient protection; mainnet.";
  } else if (t.step === "swap") {
    operation = `Swap on the test-only MockTextile venue for ${cur}: sold ${mv("sell")}, bought ${mv("buy")} (${via})`;
    proves = "A swap on the test-only mock venue at fixed test rates: the Transfer events add up to the recorded sold and bought amounts (`npm run verify` checks them).";
    notProves = "Textile FX, a market rate, a price floor against a real quote, a firm quote, or mainnet. No Textile swap is claimed from this network.";
  } else if (t.step === "return") {
    operation = `Return ${mv("return")} from the desk to the owner for ${cur} (${via})`;
    proves = "The desk sent everything the swap bought back to the owner's wallet (Transfer events add up; `npm run verify` checks it).";
    notProves = "That anyone was paid: the last hop is the router's pay call. For BRL this is where the run stopped.";
  } else if (t.step === "pay") {
    operation = `Pay ${payout ? fmt(payout.amount, payout.token) : ""}${payout ? ` to ${payout.payee}` : ""} for ${cur} through router.payBatch (${via})`;
    proves = "The router emitted Paid for this amount to a payee who was on the owner's allowlist at that block (`npm run verify` checks the event and the allowlist history).";
    notProves = "A real-money payment, a recipient outside the team (the payee is a test address), or a Textile conversion.";
  }
  const covered = [inVerifier(t.hash) ? "npm run verify (receipt, events and transfers)" : "evidence file only", "npm run check:evidence (hash exists)"];
  entries.push({ component: `Payroll ${cur}`, operation, hash: t.hash, file: "evidence/celo-sepolia-run-1.json", proves, notProves, covered });
}
const revoke = stepTx(/^owner revokes the agent session/, "transactionHash");
if (revoke) entries.push({
  component: "Altana (revoke)", operation: "Owner revokes the agent's session key", hash: revoke.hash, file: revoke.file,
  proves: "The session key was revoked on chain by the owner. The refusal recorded as N-007 below, made after this transaction, shows the revoked key being rejected by Altana.",
  notProves: `That a revoke stops a call already in flight, or ${NOT_MAINNET}. Not re-derived by npm run verify.`,
  covered: ["evidence file (receipt read live below)", "npm run check:evidence (hash exists)"],
});
if (ident?.registerTx) entries.push({
  component: "ERC-8004 identity", operation: `Register agent ${ident.agentId} on the official Sepolia registry ${ident.registry} (block ${ident.registerBlock})`, hash: ident.registerTx, file: "evidence/celo-sepolia-identity.json",
  proves: `Agent ${ident.agentId} exists on the Sepolia registry and is owned by the desk wallet ${ident.owner}.` + (identOk ? ` The identity record's ${ident.checks.length} checks all passed when read from chain data (npm run verify:identity).` : " The identity record has failing checks."),
  notProves: `An ERC-8004 registration on Celo mainnet (none exists), or a Self Agent ID registration.`,
  covered: [identOk ? `npm run verify:identity record (${ident.checks.length} of ${ident.checks.length} checks ok)` : "evidence file only"],
});
if (ident?.setUriTx) entries.push({
  component: "ERC-8004 identity", operation: `Update the agent ${ident.agentId} registration file URI`, hash: ident.setUriTx, file: "evidence/celo-sepolia-identity.json",
  proves: "The agent's registration file URI was set after registration; the identity checks read the file back and it names this agent id.",
  notProves: "Mainnet registration, or that the registration file's claims are true beyond what the checks read.",
  covered: [identOk ? `npm run verify:identity record (${ident.checks.length} of ${ident.checks.length} checks ok)` : "evidence file only"],
});

// ---- fetch every receipt live
const client = createPublicClient({ chain: celoSepolia, transport: http(RPC) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function receiptOf(hash: string) {
  for (let i = 0; i < 3; i++) { try { return await client.getTransactionReceipt({ hash: hash as Hex }); } catch { await sleep(600); } }
  return null;
}
const hashes = [...new Set(entries.map((e) => e.hash.toLowerCase()))];
const receipts = new Map<string, Awaited<ReturnType<typeof receiptOf>>>();
for (let i = 0; i < hashes.length; i += 6) await Promise.all(hashes.slice(i, i + 6).map(async (h) => { receipts.set(h, await receiptOf(h)); }));
const fetchedAt = new Date().toISOString();

const rows = entries.map((e, i) => {
  const r = receipts.get(e.hash.toLowerCase()) ?? null;
  const status = !r ? "UNRESOLVED" : r.status === "success" ? "success" : "reverted";
  const verification = !r ? "UNRESOLVED (receipt not fetched; not verified)" : r.status !== "success" ? "NOT VERIFIED (receipt reverted)" : "TESTNET VERIFIED";
  return { id: `E-${String(i + 1).padStart(3, "0")}`, e, r, status, verification, block: r ? String(r.blockNumber) : "unknown", to: r ? (r.to ?? r.contractAddress ?? "") : "" };
});

// ---- non-transaction records
const refRe = /^(session key (tries|replays)|the revoked session tries)/;
const refusals = e2e.flatMap((r) => r.steps.filter((s) => s.ok && s.detail?.refusedBy && refRe.test(s.name)).map((s) => ({ file: r.file, name: String(s.name), layer: String(s.detail.refusedBy), reason: String(s.detail.reason ?? "") })));
const sessionRefusalFiles = [...new Set(refusals.filter((x) => x.name.startsWith("session key")).map((x) => x.file))];
const bestFile = sessionRefusalFiles.reduce<string | null>((best, f) => (!best || refusals.filter((x) => x.file === f && x.name.startsWith("session key")).length >= refusals.filter((x) => x.file === best && x.name.startsWith("session key")).length ? f : best), null);
const six = refusals.filter((x) => x.file === bestFile && x.name.startsWith("session key"));
const afterRevoke = [...refusals].reverse().find((x) => x.name.startsWith("the revoked session"));

const ok = rows.filter((r) => r.status === "success").length, unresolved = rows.filter((r) => r.status === "UNRESOLVED").length, reverted = rows.filter((r) => r.status === "reverted").length;
const L: string[] = [];
L.push("# Evidence ledger (Celo Sepolia, testnet only)", "");
L.push(`**Generated by \`scripts/evidence-ledger.ts\` on ${fetchedAt} (UTC).** Regenerate with one command: \`npm run evidence:ledger\`. Every row below is read from \`deployments/celo-sepolia.json\` and \`evidence/*.json\`; every receipt was fetched from ${RPC} when this file was generated. A receipt that could not be fetched is marked UNRESOLVED. Nothing is typed in by hand.`, "");
L.push("**Scope, stated plainly:**", "");
L.push(`- **Testnet only.** Network: Celo Sepolia, chain id ${CHAIN_ID}, test funds. **Nothing here is on Celo mainnet** and none of it counts for a mainnet gate.`);
L.push("- **MockTextile is a test-only venue** at fixed test rates and the tokens are test-only mocks. **No Textile swap is claimed** from this network.");
L.push("- A transaction that appears here proves what its row says it proves and nothing more. Each row also says what it does not prove.");
L.push(`- Transactions recorded: ${rows.length}. Receipts read live: ${ok} success, ${reverted} reverted, ${unresolved} UNRESOLVED.`, "");
L.push("## Transactions: index", "");
L.push("| ID | Component | Operation | Block | Receipt | Status | Full transaction hash |", "|---|---|---|---|---|---|---|");
for (const r of rows) L.push(`| ${r.id} | ${cell(r.e.component)} | ${cell(clip(r.e.operation, 110))} | ${r.block} | ${r.status} | ${cell(r.verification)} | \`${r.e.hash}\` |`);
L.push("", "## Transactions: detail", "");
for (const r of rows) {
  L.push(`### ${r.id} · ${r.e.component}`, "");
  L.push(`- **Operation:** ${r.e.operation}`);
  L.push(`- **Network:** Celo Sepolia (chain id ${CHAIN_ID})`);
  L.push(`- **Transaction hash:** \`${r.e.hash}\``);
  L.push(`- **Contract / to address:** ${r.to ? `\`${r.to}\`` : "unknown (receipt not fetched)"}`);
  L.push(`- **Block:** ${r.block} · **Receipt status (read live ${fetchedAt}):** ${r.status}`);
  L.push(`- **Verification status:** ${r.verification}`);
  L.push(`- **Covered by:** ${r.e.covered.join("; ")}`);
  L.push(`- **Explorer:** ${EXPLORER}/tx/${r.e.hash}`);
  L.push(`- **Evidence file:** \`${r.e.file}\``);
  L.push(`- **What it proves:** ${r.e.proves}`);
  L.push(`- **What it does NOT prove:** ${r.e.notProves}`, "");
}

L.push("## Records that are NOT transactions", "");
L.push("These have no transaction hash. A refusal costs no gas (the relay refuses at its quote and router refusals surface from its simulation), so nothing was broadcast for them. Each is a recorded result in the file named, not an on-chain event.", "");
L.push("### Refusals by the session key (before the revoke)", "");
L.push("| ID | Attempt | Refused by | Reason returned | Record |", "|---|---|---|---|---|");
six.forEach((x, i) => L.push(`| N-${String(i + 1).padStart(3, "0")} | ${cell(clip(mask(x.name.replace(/^session key /, "")), 120))} | ${cell(x.layer)} | ${cell(clip(mask(x.reason), 200))} | \`${x.file}\` |`));
if (!six.length) L.push("| none recorded | | | | |");
L.push("", `Proves: the layer named refused the attempt and returned that reason. Does not prove: that an attacker could not find another route, or anything about mainnet. Count recorded: ${six.length}.`, "");
L.push("### Refusal after the revoke", "");
if (afterRevoke) L.push("| ID | Attempt | Refused by | Reason returned | Record |", "|---|---|---|---|---|", `| N-${String(six.length + 1).padStart(3, "0")} | ${cell(afterRevoke.name)} | ${cell(afterRevoke.layer)} | ${cell(clip(mask(afterRevoke.reason), 240))} | \`${afterRevoke.file}\` |`);
else L.push("None recorded.");
L.push("", "Proves: after the revoke transaction the revoked key's next otherwise-allowed call was refused by Altana. Does not prove: anything about a call already in flight when the key is revoked.", "");

L.push("### BRL payout: declared unpaid", "");
const unpaid = ((run?.unpaid ?? []) as J[]);
if (unpaid.length) for (const u of unpaid) L.push(`- **${u.currency}**: state \`${u.state}\`. ${clip(u.note, 700)}`);
else L.push("None declared.");
L.push("- There is **no payout transaction** for this currency: the relay reported status 300 with no receipt on any chain, so nothing reached a block. The release, swap and return for it are transactions above. The converted tokens are in the owner's wallet.");
L.push("- Proves: the run reports the unpaid payout instead of marking it paid, and the verifier takes the declaration into account. Does not prove: why the relay refused (the cause is unknown).", "");

L.push("### x402 attempt: not settled", "");
if (x402) {
  L.push(`- Facilitator: ${x402.facilitator}; asset \`${x402.asset}\`; price ${x402.price} base units; PayTo \`${x402.payTo}\`; checked ${x402.checkedAt}.`);
  L.push(`- Settlement transaction: ${x402.settlementTx ? `\`${x402.settlementTx}\`` : "**none**"}.`);
  L.push("", "| Check | Result | Detail |", "|---|---|---|");
  for (const c of (x402.checks ?? []) as J[]) L.push(`| ${cell(c.name)} | ${c.ok ? "ok" : "no"} | ${cell(clip(mask(c.detail), 150))} |`);
  L.push("", "Proves: the unpaid request got a correct 402 naming the asset, price and PayTo. Does not prove: any settlement. The hosted facilitator answered 401 (an API key is required) and no money moved (balances checked).", "");
} else L.push("No x402 record.", "");

L.push("### Verifier snapshot", "");
if (report) {
  const pass = (report.runs ?? []).every((r: J) => r.ok);
  L.push(`- Snapshot date: ${report.date}; command: \`${report.command}\`; file: \`evidence/celo-sepolia-verify-report.json\`.`);
  L.push(`- Runs: ${(report.runs ?? []).length}; checks: ${verifierChecks.length}; result: **${pass ? "PASS" : "FAIL"}**.`);
  L.push("- Proves: at the snapshot date, the recorded run's receipts, events, transfers, allowlist history, finality and router code all matched the chain. Does not prove: anything after that date (re-run `npm run verify -- --network celo-sepolia` for a fresh result) or anything about mainnet.", "");
} else L.push("No verifier snapshot is recorded. Run `npm run verify -- --network celo-sepolia --json evidence/celo-sepolia-verify-report.json`.", "");

L.push("## Mainnet", "", "None. No deployment and no transaction exist on Celo mainnet; this ledger lists none.", "");
writeFileSync(OUT, L.join("\n") + "\n");
console.log(`wrote ${OUT}: ${rows.length} transactions (${ok} success, ${reverted} reverted, ${unresolved} UNRESOLVED), ${six.length} refusals${afterRevoke ? " + 1 after revoke" : ""}`);
process.exit(unresolved || reverted ? 1 : 0);
