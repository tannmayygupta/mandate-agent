// Public /proof page: everything here is recomputable from the chain (`npm run verify`). Server-rendered; all values escaped.
// Uses the shared design system (theme.ts). Real numbers only: an empty state says "none yet", never a placeholder figure.
import type { AppDeps } from "../app.js";
import { esc, shell } from "./theme.js";

const shortHash = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;
const looksSimulated = (h: string) => /^0x0{40,}/.test(h);

export function proofHtml(d: Awaited<ReturnType<typeof import("../app.js").proofData>>, deps: AppDeps): string {
  const ex = deps.explorer;
  const tx = (h: string | null | undefined) => {
    if (!h) return "";
    if (looksSimulated(h)) return `<span class="mono" title="simulated: nothing was sent to a chain">sim #${parseInt(h.slice(-8), 16)}</span>`;
    return ex ? `<a class="mono" href="${esc(ex)}/tx/${esc(h)}" target="_blank" rel="noopener">${esc(shortHash(h))}</a>` : `<span class="mono">${esc(shortHash(h))}</span>`;
  };
  const sim = d.mode === "sim";
  const big = (v: string | number, label: string) => `<div class="kv"><small>${label}</small><b>${esc(v)}</b></div>`;
  const body = `
<section class="block"><h1 style="font-size:clamp(34px,5vw,56px)">Public <span class="mark">proof.</span></h1>
<p class="lede" style="margin:14px 0 20px">${sim ? "Simulation" : `${esc(d.network)} · live`}${d.attributionTag ? ` · attribution tag <span class="mono">${esc(d.attributionTag)}</span>` : ""}</p>
<div class="notice" style="margin-bottom:18px"><b>${esc(d.honesty)}</b></div>
<div class="grid" style="gap:18px">
<section class="card"><h3>Totals</h3><div class="grid g3" style="margin-top:14px">
${big(d.totals.payouts, "payouts delivered")}${big(d.totals.distinctRecipients, "distinct recipients")}${big(`$${d.totals.volumeUsd.toFixed(2)}`, "converted and paid")}
${big(d.totals.swaps, `conversions${sim ? " (simulated)" : ` (${d.totals.swapsTagged} carry our tag at the end of the calldata)`}`)}${big(`${d.totals.plansDone}/${d.totals.plans}`, "payroll runs completed")}</div></section>
<section class="card"><h3>Mandates</h3><table><thead><tr><th>Name</th><th>Status</th><th>Customer</th><th>Owner wallet</th><th>Grant</th><th>Revoke</th></tr></thead><tbody>
${d.mandates.map((m) => `<tr><td>${esc(m.label)}</td><td>${esc(m.status)}</td><td>${m.customer ? `${esc(m.customer.name)} (${esc(m.customer.role)})` : '<span class="muted small">not named</span>'}</td><td class="mono">${esc(m.ownerWallet)}</td><td>${tx(m.grantTx)}</td><td>${tx(m.revokeTx)}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">none yet</td></tr>'}</tbody></table></section>
${d.chain ? ("error" in d.chain
  ? `<section class="card"><h3>Recomputed from the chain</h3><div class="err">The chain read failed: ${esc(d.chain.error)}. The totals above come from our own records and are not independently checked right now.</div></section>`
  : `<section class="card"><h3>Recomputed from the chain</h3><p class="small muted">Read from the PayoutRouter's own events (from block ${esc(d.chain.fromBlock)}), not from our database. ${d.chain.payouts === d.totals.payouts && d.chain.distinctPayees === d.totals.distinctRecipients ? "These agree with the totals above." : "<b>These differ from the totals above: trust the chain.</b>"}</p><div class="grid g3" style="margin-top:12px">${big(d.chain.payouts, "Paid events")}${big(d.chain.distinctPayees, "distinct payees")}${big(d.chain.releases, "Released events")}</div></section>`) : ""}
<section class="card"><h3>Recent payouts</h3><table><thead><tr><th>To</th><th>Token</th><th class="n">USD</th><th class="n">Local amount</th><th>Tx</th></tr></thead><tbody>
${d.recentPayouts.map((p) => `<tr><td class="mono">${esc(p.to)}</td><td>${esc(p.token)}</td><td class="n">$${p.usd.toFixed(2)}</td><td class="n">${p.local == null ? "" : p.local.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td><td>${tx(p.tx)}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">none yet</td></tr>'}</tbody></table></section>
<section class="card"><h3>Conversions</h3><table><thead><tr><th>Pair</th><th class="n">Sold (USD)</th><th class="n">Rate</th><th>Tx</th></tr></thead><tbody>
${d.swaps.map((s) => `<tr><td>${esc(s.sell.slice(0, 8))}… → ${esc(s.buy.slice(0, 8))}…</td><td class="n">$${s.sellUsd.toFixed(2)}</td><td class="n">${s.rate?.toFixed(4) ?? ""}</td><td>${tx(s.tx)}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">none yet</td></tr>'}</tbody></table></section>
<section class="card"><h3>How to check this yourself</h3><p class="muted">Every row links to the explorer. <span class="mono">npm run verify:router</span> proves the deployed contract is exactly this repository's source. <span class="mono">npm run verify</span> re-checks every recorded run in <span class="mono">evidence/</span> against the chain, and the section above rebuilds the totals from the router's events. The agent's decisions are logged below.</p>
<table><thead><tr><th>When</th><th>What</th><th>Why</th></tr></thead><tbody>${d.decisions.map((x) => `<tr><td class="small">${esc(new Date(x.ts).toISOString().slice(0, 19))}Z</td><td>${esc(x.kind)} ${esc(x.pair ?? "")}</td><td>${esc(x.reason)} ${tx(x.tx)}</td></tr>`).join("")}</tbody></table></section>
</div></section>`;
  return shell({ title: "Proof · Mandate", mode: d.mode, network: d.network, path: "/proof", body });
}
