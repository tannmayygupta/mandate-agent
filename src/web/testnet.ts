// Public /testnet page: the recorded Celo Sepolia evidence, rendered from the committed files (deployments/, evidence/) and nothing else.
// No value on this page is typed in here: every hash, address and result is read from a file that `npm run check:evidence` and
// `npm run verify -- --network celo-sepolia` check against the chain. Missing files produce an empty state, never a placeholder.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatUnits } from "viem";
import { esc, shell } from "./theme.js";

export const SEPOLIA_EXPLORER = "https://celo-sepolia.blockscout.com";

interface Tx { label?: string; step?: string; hash: string; via?: string; group?: string; amount?: string; token?: string }
interface Run { runId: string; date: string; network: string; chainId: number; router: string; owner: string; desk: string; txs: Tx[]; payouts: { payee: string; token: string; amount: string; tx: string; currency: string }[]; unpaid?: { currency: string; state: string; note: string }[] }
interface Check { name: string; ok: boolean; detail: string; severity?: string }
interface Step { name: string; ok: boolean; detail?: unknown }
export interface TestnetEvidence {
  deployment: Record<string, any> | null;
  run: Run | null;
  identity: Record<string, any> | null;
  x402: Record<string, any> | null;
  verify: { date: string; command: string; runs: { file: string; ok: boolean; checks: Check[] }[] } | null;
  milestones: { name: string; hash: string | null; ok: boolean }[];
  refusals: { attempt: string; layer: string; reason: string }[];
  revokedRefusal: { layer: string; reason: string } | null;
}

const root = fileURLToPath(new URL("../../", import.meta.url));
const readJson = <T,>(p: string): T | null => { try { return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : null; } catch { return null; } };
const asObj = (v: unknown): Record<string, any> => (v && typeof v === "object" ? (v as Record<string, any>) : {});

/** Read everything from disk. `dir` is the repository root (tests pass a fixture directory). */
export function loadTestnetEvidence(dir: string = root): TestnetEvidence {
  const ev = join(dir, "evidence");
  const e2e: { file: string; steps: Step[] }[] = existsSync(ev)
    ? readdirSync(ev).filter((f) => /^sepolia-e2e-.*\.json$/.test(f)).sort().map((f) => ({ file: f, steps: readJson<{ steps?: Step[] }>(join(ev, f))?.steps ?? [] }))
    : [];
  const refusalsOf = (steps: Step[]) => steps.filter((s) => s.ok && /^(session key (tries|replays)|the revoked session tries)/.test(s.name) && asObj(s.detail).refusedBy);
  // the refusals come from the one record that holds the most of them (a resumed record holds only what it re-ran)
  const best = [...e2e].reverse().reduce<{ file: string; steps: Step[] } | null>((acc, r) => (!acc || refusalsOf(r.steps).filter((s) => s.name.startsWith("session key")).length > refusalsOf(acc.steps).filter((s) => s.name.startsWith("session key")).length ? r : acc), null);
  const refusals = (best ? refusalsOf(best.steps).filter((s) => s.name.startsWith("session key")) : []).map((s) => ({ attempt: s.name.replace(/^session key /, ""), layer: String(asObj(s.detail).refusedBy), reason: String(asObj(s.detail).reason) }));
  const revoked = e2e.flatMap((r) => refusalsOf(r.steps)).filter((s) => s.name.startsWith("the revoked session")).pop();
  const stepHash = (re: RegExp, key: string): string | null => {
    for (const r of [...e2e].reverse()) for (const s of r.steps) if (s.ok && re.test(s.name)) { const h = asObj(s.detail)[key]; if (typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h)) return h; }
    return null;
  };
  return {
    deployment: readJson(join(dir, "deployments", "celo-sepolia.json")),
    run: readJson<Run>(join(ev, "celo-sepolia-run-1.json")),
    identity: readJson(join(ev, "celo-sepolia-identity.json")),
    x402: readJson(join(ev, "celo-sepolia-x402.json")),
    verify: readJson(join(ev, "celo-sepolia-verify-report.json")),
    milestones: [
      { name: "Owner setup through the Altana relay (account registration, router configuration, payees, limits, approvals)", hash: stepHash(/^owner setup/, "tx"), ok: !!stepHash(/^owner setup/, "tx") },
      { name: "Session grant (allowlist: the router and release, pay, payBatch only; per-token daily caps; 2 hour expiry)", hash: stepHash(/^grant the agent session/, "tx"), ok: !!stepHash(/^grant the agent session/, "tx") },
      { name: "Owner revokes the session", hash: stepHash(/^owner revokes the agent session/, "transactionHash"), ok: !!stepHash(/^owner revokes the agent session/, "transactionHash") },
    ],
    refusals,
    revokedRefusal: revoked ? { layer: String(asObj(revoked.detail).refusedBy), reason: String(asObj(revoked.detail).reason) } : null,
  };
}

const DECIMALS: Record<string, number> = { USDT: 6, NGN: 6, IDR: 2, BRL: 18 };
const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;
const txLink = (h: string | null | undefined) => (h && /^0x[0-9a-fA-F]{64}$/.test(h) ? `<a class="mono" href="${SEPOLIA_EXPLORER}/tx/${esc(h)}" target="_blank" rel="noopener">${esc(short(h))}</a>` : '<span class="muted small">none</span>');
const addrLink = (a: string | null | undefined) => (a && /^0x[0-9a-fA-F]{40}$/.test(a) ? `<a class="mono" href="${SEPOLIA_EXPLORER}/address/${esc(a)}" target="_blank" rel="noopener">${esc(a.slice(0, 8))}…${esc(a.slice(-4))}</a>` : "");
const amt = (v: string | undefined, sym: string) => { try { return v === undefined ? "" : `${Number(formatUnits(BigInt(v), DECIMALS[sym] ?? 6)).toLocaleString(undefined, { maximumFractionDigits: 2 })}`; } catch { return ""; } };

export function testnetHtml(d: TestnetEvidence): string {
  const run = d.run;
  const vOk = d.verify?.runs.every((r) => r.ok);
  const steps = (g: string) => run?.txs.filter((t) => t.group === g) ?? [];
  const one = (g: string, step: string) => steps(g).find((t) => t.step === step)?.hash ?? null;
  const groups = [...new Set((run?.txs ?? []).map((t) => t.group).filter((g): g is string => !!g))];
  const releasedUsd = (run?.txs ?? []).filter((t) => t.step === "release" && t.amount).reduce((n, t) => n + Number(formatUnits(BigInt(t.amount!), DECIMALS.USDT)), 0); // computed from the recorded releases, never typed in
  const body = `
<section class="block"><h1 style="font-size:clamp(34px,5vw,56px)">Testnet <span class="mark">evidence.</span></h1>
<p class="lede" style="margin:14px 0 20px">Celo Sepolia (chain 11142220) · recorded run · free test funds</p>
<div class="notice" style="margin-bottom:18px"><b>This is testnet, not mainnet, and it does not count for the hackathon.</b> Nothing has run on Celo mainnet. Textile FX does not run on Celo Sepolia: the conversion step below is the test-only <span class="mono">MockTextile</span> contract at fixed rates, and the tokens are test-only mocks. <b>No Textile swap is claimed.</b> Every value on this page is read from files in the repository that are checked against the chain; the commands to re-check are at the bottom.</div>
<div class="grid" style="gap:18px">
<section class="card"><h3>Independent verifier</h3>${d.verify ? `<p>${vOk ? '<span class="chip">PASS</span>' : '<span class="chip bad">FAIL</span>'} <span class="small muted">snapshot taken ${esc(d.verify.date)}; ${d.verify.runs.reduce((n, r) => n + r.checks.length, 0)} checks over ${d.verify.runs.length} recorded run(s). It reads the chain, not our database. Re-run it yourself: <span class="mono">${esc(d.verify.command)}</span></span></p>
<details><summary class="small">Every check</summary><table><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>${d.verify.runs.flatMap((r) => r.checks).map((c) => `<tr><td class="small">${esc(c.name)}</td><td>${c.ok ? "ok" : c.severity === "info" ? "info" : "<b>FAIL</b>"}</td><td class="small mono">${esc(c.detail)}</td></tr>`).join("")}</tbody></table></details>` : '<p class="muted">No verifier snapshot is recorded. Run <span class="mono">npm run verify -- --network celo-sepolia</span>.</p>'}</section>
<section class="card"><h3>Deployments</h3>${d.deployment ? `<table><thead><tr><th>Contract</th><th>Address</th><th>Deployment tx</th></tr></thead><tbody>
<tr><td>PayoutRouter</td><td>${addrLink(d.deployment.router)}</td><td>${txLink(d.deployment.deployTx)}</td></tr>
${(["USDT", "cNGN", "IDRX", "wBRL"] as const).map((k) => { const addr = k === "USDT" ? d.deployment!.usdt : d.deployment!.local?.[{ cNGN: "NGN", IDRX: "IDR", wBRL: "BRL" }[k as "cNGN"]]; return `<tr><td>Mock ${k}</td><td>${addrLink(addr)}</td><td>${txLink(d.deployment!.tokenDeployments?.[k])}</td></tr>`; }).join("")}
<tr><td>Mock venue (stands in for Textile)</td><td>${addrLink(d.deployment.venue)}</td><td class="small muted">in the deployment record</td></tr></tbody></table><p class="small muted">The verifier compares the router's on-chain code with this repository's compiled contract.</p>` : '<p class="muted">none recorded</p>'}</section>
<section class="card"><h3>Authorization lifecycle</h3><table><thead><tr><th>Step</th><th>Tx</th></tr></thead><tbody>${d.milestones.map((m) => `<tr><td class="small">${esc(m.name)}</td><td>${m.ok ? txLink(m.hash) : '<span class="muted small">not recorded</span>'}</td></tr>`).join("")}</tbody></table>
${d.revokedRefusal ? `<p class="small" style="margin-top:12px">After the revoke, the revoked key tried an otherwise-allowed call and was refused by <b>${esc(d.revokedRefusal.layer)}</b>: <span class="mono">${esc(d.revokedRefusal.reason)}</span></p>` : '<p class="small muted" style="margin-top:12px">No post-revoke refusal is recorded.</p>'}</section>
<section class="card"><h3>Payroll run${run ? ` <span class="small muted">· ${esc(run.date)} · $${releasedUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })} of mock USDT released across ${groups.length} currencies</span>` : ""}</h3>${run ? `<table><thead><tr><th>Currency</th><th>Release (relayed, session key)</th><th>Swap (<b>mock</b> venue)</th><th>Return to owner</th><th>Payout</th><th class="n">Paid</th></tr></thead><tbody>${groups.map((g) => { const p = run.payouts.find((x) => x.currency === g); return `<tr><td>${esc(g)}</td><td>${txLink(one(g, "release"))}</td><td>${txLink(one(g, "swap"))}</td><td>${txLink(one(g, "return"))}</td><td>${p ? txLink(p.tx) : '<b>not sent</b>'}</td><td class="n">${p ? esc(amt(p.amount, g)) + " mock " + esc(g) : ""}</td></tr>`; }).join("")}</tbody></table>
${(run.unpaid ?? []).map((u) => `<p class="small" style="margin-top:10px"><b>${esc(u.currency)} was not paid</b> (${esc(u.state)}): ${esc(u.note)}</p>`).join("")}` : '<p class="muted">none recorded</p>'}</section>
<section class="card"><h3>Refusals by the session key</h3><table><thead><tr><th>Attempt</th><th>Refused by</th><th>Reason returned</th></tr></thead><tbody>${d.refusals.map((r) => `<tr><td class="small">${esc(r.attempt)}</td><td>${esc(r.layer)}</td><td class="small mono">${esc(r.reason)}</td></tr>`).join("") || '<tr><td colspan="3" class="muted">none recorded</td></tr>'}</tbody></table><p class="small muted">A refusal costs no gas: the relay refuses at its quote and router refusals surface from its simulation.</p></section>
<section class="card"><h3>ERC-8004 identity</h3>${d.identity ? `<p>Agent <b>${esc(d.identity.agentId)}</b> on the official Sepolia registry ${addrLink(d.identity.registry)}, owned by the desk wallet ${addrLink(d.identity.owner)}. Registered in ${txLink(d.identity.registerTx)}.</p><table><tbody>${(d.identity.checks as Check[] ?? []).map((c) => `<tr><td class="small">${esc(c.name)}</td><td>${c.ok ? "ok" : "<b>FAIL</b>"}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">none recorded</p>'}</section>
<section class="card"><h3>x402 settlement: <span class="chip warn">blocked by an external dependency</span></h3>${d.x402 ? `<p class="small">The unpaid request was refused with 402 naming the right asset, price and PayTo. Settlement did <b>not</b> happen: the hosted facilitator answered 401 (an API key is required). No money moved. Checks recorded ${esc(d.x402.checkedAt)}:</p><table><tbody>${(d.x402.checks as Check[] ?? []).map((c) => `<tr><td class="small">${esc(c.name)}</td><td>${c.ok ? "ok" : "<b>no</b>"}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">not run</p>'}</section>
<section class="card"><h3>What is not proven</h3><ul class="small"><li>Anything on Celo mainnet: no deployment, no transaction, no Textile quote or swap, no outside recipient.</li><li>The Altana spend cap on tokens the router pulls, and the naive-session control: not measured (the test wallet ran out of CELO).</li><li>The ${esc((run?.unpaid ?? []).map((u) => u.currency).join(", ") || "unpaid")} payout in this run (see above).</li><li>Whether the relay credits the attribution tag inside a relayed call: the tag bytes are present, the SDK did not credit them.</li><li>Self Agent ID registration (needs a person's passport scan).</li></ul></section>
<section class="card"><h3>Check it yourself</h3><p class="small">Open any transaction above on Blockscout. <span class="mono">npm run verify -- --network celo-sepolia</span> re-checks the run from the chain with no key. <span class="mono">npm run check:evidence</span> checks every cited hash exists. Raw records: <span class="mono">evidence/</span> and <span class="mono">deployments/celo-sepolia.json</span> in the repository, and <span class="mono">TESTNET_EVIDENCE.md</span>.</p></section>
</div></section>`;
  return shell({ title: "Testnet evidence · Mandate", mode: "live", network: "celo-sepolia", chip: "Testnet evidence · recorded", path: "/testnet", body, description: "Recorded Celo Sepolia evidence for Mandate: transactions, verifier result, refusals, revoke." });
}
