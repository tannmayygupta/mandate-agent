// Public /proof page: everything here is recomputable from the chain (`npm run verify` is planned and not built yet). Server-rendered; all values escaped.
import type { AppDeps } from "../app.js";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;
const looksSimulated = (h: string) => /^0x0{40,}/.test(h);

export function proofHtml(d: Awaited<ReturnType<typeof import("../app.js").proofData>>, deps: AppDeps): string {
  const ex = deps.explorer;
  const tx = (h: string | null | undefined) => {
    if (!h) return "";
    if (looksSimulated(h)) return `<span class="mono" title="simulated: nothing was sent to a chain">sim #${parseInt(h.slice(-8), 16)}</span>`;
    return ex ? `<a class="mono" href="${esc(ex)}/tx/${esc(h)}" target="_blank" rel="noopener">${esc(short(h))}</a>` : `<span class="mono">${esc(short(h))}</span>`;
  };
  const sim = d.mode === "sim";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mandate · proof</title>
<style>:root{--bg:#f6f7f9;--card:#fff;--ink:#14181f;--mute:#5b6573;--line:#e3e7ee;--acc:#0b6b4f;--warn:#9a5b00;--warn2:#fff4dc;--mono:ui-monospace,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#0f1318;--card:#171c23;--ink:#e8ecf2;--mute:#9aa5b4;--line:#27303b;--acc:#4cc9a0;--warn:#f0b455;--warn2:#2a2113}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}main{max-width:980px;margin:0 auto;padding:16px;display:grid;gap:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}h1{margin:0}h2{margin:0 0 8px;font-size:16px}p{color:var(--mute);margin:6px 0}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:6px;border-bottom:1px solid var(--line);text-align:left}th{color:var(--mute);font-size:12px;text-transform:uppercase}.n{text-align:right}
.mono{font-family:var(--mono);font-size:12.5px;word-break:break-all}.banner{background:var(--warn2);color:var(--warn);border:1px solid var(--warn);padding:10px 12px;border-radius:10px}a{color:var(--acc)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.big{font-size:26px;font-weight:700}small{color:var(--mute)}</style></head><body><main>
<div class="row"><h1>Mandate: public proof</h1><p>${sim ? "simulation" : `${esc(d.network)} · live`}${d.attributionTag ? ` · attribution tag <span class="mono">${esc(d.attributionTag)}</span>` : ""}</p></div>
<div class="banner">${esc(d.honesty)}</div>
<section class="card"><h2>Totals</h2><div class="grid">
<div><div class="big">${d.totals.payouts}</div><small>payouts delivered</small></div><div><div class="big">${d.totals.distinctRecipients}</div><small>distinct recipients</small></div>
<div><div class="big">$${d.totals.volumeUsd.toFixed(2)}</div><small>converted and paid</small></div><div><div class="big">${d.totals.swaps}</div><small>conversions${sim ? " (simulated)" : ` (${d.totals.swapsTagged} carry our tag at the end of the calldata)`}</small></div>
<div><div class="big">${d.totals.plansDone}/${d.totals.plans}</div><small>payroll runs completed</small></div></div></section>
<section class="card"><h2>Mandates</h2><table><tr><th>Name</th><th>Status</th><th>Customer</th><th>Owner wallet</th><th>Grant</th><th>Revoke</th></tr>
${d.mandates.map((m) => `<tr><td>${esc(m.label)}</td><td>${esc(m.status)}</td><td>${m.customer ? `${esc(m.customer.name)} (${esc(m.customer.role)})` : "<small>not named</small>"}</td><td class="mono">${esc(m.ownerWallet)}</td><td>${tx(m.grantTx)}</td><td>${tx(m.revokeTx)}</td></tr>`).join("") || "<tr><td colspan=6><small>none yet</small></td></tr>"}</table></section>
<section class="card"><h2>Recent payouts</h2><table><tr><th>To</th><th>Token</th><th class="n">USD</th><th class="n">Local amount</th><th>Tx</th></tr>
${d.recentPayouts.map((p) => `<tr><td class="mono">${esc(p.to)}</td><td>${esc(p.token)}</td><td class="n">$${p.usd.toFixed(2)}</td><td class="n">${p.local == null ? "" : p.local.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td><td>${tx(p.tx)}</td></tr>`).join("") || "<tr><td colspan=5><small>none yet</small></td></tr>"}</table></section>
<section class="card"><h2>Conversions</h2><table><tr><th>Pair</th><th class="n">Sold (USD)</th><th class="n">Rate</th><th>Tx</th></tr>
${d.swaps.map((s) => `<tr><td>${esc(s.sell.slice(0, 8))}… → ${esc(s.buy.slice(0, 8))}…</td><td class="n">$${s.sellUsd.toFixed(2)}</td><td class="n">${s.rate?.toFixed(4) ?? ""}</td><td>${tx(s.tx)}</td></tr>`).join("") || "<tr><td colspan=4><small>none yet</small></td></tr>"}</table></section>
<section class="card"><h2>How to check this yourself</h2><p>Every row links to the explorer. <span class="mono">npm run verify:router</span> proves the deployed contract is exactly this repository's source. A command that recomputes the totals above from chain events is planned and not built yet. The agent's decisions are logged below.</p>
<table><tr><th>When</th><th>What</th><th>Why</th></tr>${d.decisions.map((x) => `<tr><td><small>${esc(new Date(x.ts).toISOString().slice(0, 19))}Z</small></td><td>${esc(x.kind)} ${esc(x.pair ?? "")}</td><td>${esc(x.reason)} ${tx(x.tx)}</td></tr>`).join("")}</table></section>
</main></body></html>`;
}
