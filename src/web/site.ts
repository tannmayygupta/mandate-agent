// Public pages: landing, mandate card, refusals. Real data only; every empty state says what is missing instead of inventing numbers.
import type { MandateCard } from "../core/card.js";
import type { RefusalDrill } from "../core/refusals.js";
import { esc, short, shell } from "./theme.js";

type Ctx = { mode: "sim" | "live"; network: string; explorer?: string };
const fmt = (n: number, d = 2) => Number(n).toLocaleString("en-US", { maximumFractionDigits: d });
const when = (s: number) => (s > 0 ? new Date(s * 1000).toISOString().slice(0, 10) : "—");
const stateChip = (s: MandateCard["state"]) => `<span class="chip ${s === "active" ? "" : s === "paused" ? "warn" : "bad"}">${s === "active" ? "Locked by the owner · active" : esc(s)}</span>`;

export function cardBlock(c: MandateCard, ctx: Ctx): string {
  const ex = ctx.explorer;
  const addr = (a: string) => (ex ? `<a class="mono" href="${esc(ex)}/address/${esc(a)}" target="_blank" rel="noopener">${esc(short(a))}</a>` : `<span class="mono" title="${esc(a)}">${esc(short(a))}</span>`);
  return `<article class="card" aria-label="Mandate card">
<div class="row" style="justify-content:space-between"><h3>${esc(c.label)}</h3>${stateChip(c.state)}</div>
<div class="grid g3" style="margin:18px 0"><div class="kv"><small>Daily release cap</small><b>$${fmt(c.dailyReleaseCapUsd)}</b></div><div class="kv"><small>Left today</small><b>$${fmt(c.releaseRemainingTodayUsd)}</b></div><div class="kv"><small>Per release</small><b>$${fmt(c.perReleaseMaxUsd)}</b></div></div>
<table><thead><tr><th>May be paid</th><th>In</th><th class="n">Max per payout</th><th>On chain</th></tr></thead><tbody>${c.payees.map((p) => `<tr><td>${addr(p.address)}</td><td>${esc(p.token)}</td><td class="n">$${fmt(p.maxPerPayoutUsd)}</td><td>${p.allowedOnChain ? '<span class="chip">allowed</span>' : '<span class="chip bad">not allowed</span>'}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">No payees yet.</td></tr>'}</tbody></table>
<p class="small muted" style="margin:14px 0 0">Until ${esc(when(c.expiresAt))}. Owner ${addr(c.ownerWallet)} · router ${addr(c.router)} · read from the chain just now.</p></article>`;
}

const REFUSAL_CARDS = [
  ["1", "Pay someone not on the list", "The contract refuses any address the owner did not list, even if the agent is fooled.", "PayoutRouter"],
  ["2", "Move more than the cap", "Per-payout and daily limits live in the contract, not in our server.", "PayoutRouter + Altana"],
  ["3", "Let an unverified agent in", "Only an agent with a verified person behind it may propose a payroll.", "Self Agent ID"],
  ["4", "Take a bad price", "A swap that delivers too little is never sent; the funds come back.", "Textile floor"],
  ["5", "Keep going after a stop", "After the owner's pause or revoke, every payment is refused.", "PayoutRouter + Altana"],
];

export function landingHtml(ctx: Ctx, o: { card: MandateCard | null; stats: { payouts: number; recipients: number; swaps: number } }): string {
  const hero = o.card ? cardBlock(o.card, ctx) : `<div class="card"><h3>No public mandate yet</h3><p class="muted">A mandate card appears here when an owner has set one up and agreed to show it. Nothing is invented: until then this box stays empty.</p></div>`;
  const body = `
<section class="hero"><div>
<span class="chip neutral" style="margin-bottom:18px">Celo · payroll in local stablecoins</span>
<h1>Payroll an AI can run <span class="mark">but cannot misdirect.</span></h1>
<p class="lede" style="margin:22px 0 26px">Your team is paid in their own currency. You keep the keys. A contract, not a promise, decides who can be paid, how much, and until when. You can stop it with one transaction.</p>
<div class="row"><a class="btn" href="/refusals">See what it refuses →</a><a class="btn ghost" href="/mandate">Read a mandate card</a></div>
<p class="small muted" style="margin-top:16px">${ctx.mode === "sim" ? "You are looking at a simulation with a demo team." : `Live on ${esc(ctx.network)}.`} ${o.stats.payouts ? `${o.stats.payouts} payouts to ${o.stats.recipients} people so far.` : "No payouts yet."}</p>
</div><div>${hero}</div></section>

<section class="block"><h2>Five things it says no to</h2><p class="lede" style="margin-bottom:22px">Each one is checked by a different part of the system, and each says which.</p>
<div class="bento">${REFUSAL_CARDS.map((r, i) => `<a class="card${i > 2 ? " wide" : ""}" href="/refusals" style="text-decoration:none;color:inherit"><span class="num">${r[0]}</span><h3 style="margin:6px 0 8px">${esc(r[1])}</h3><p class="muted" style="margin:0 0 12px">${esc(r[2])}</p><span class="chip neutral">${esc(r[3])}</span></a>`).join("")}</div></section>

<section class="block"><h2>How a run works</h2><div class="grid g2">
${[["1 · Release", "From the owner's wallet to a desk wallet, only through the router and only up to the cap."], ["2 · Convert", "The desk swaps dollars into the person's own currency at Textile FX, with a price floor."], ["3 · Return", "The converted money goes straight back to the owner's wallet."], ["4 · Pay", "The router pays the people on the list from the owner's wallet. Nobody else can be paid."]].map((s) => `<div class="card flat"><h3>${s[0]}</h3><p class="muted" style="margin:8px 0 0">${s[1]}</p></div>`).join("")}</div></section>

<section class="block"><h2>What breaks without each part</h2><table><thead><tr><th>Part</th><th>What it does here</th><th>Without it</th></tr></thead><tbody>
<tr><td>Altana wallet</td><td>The owner keeps custody; the agent holds a limited session key.</td><td>The owner has to hand over keys.</td></tr>
<tr><td>PayoutRouter</td><td>Pins who can be paid and how much.</td><td>A cap and an allowlist can still pay <i>any</i> address.</td></tr>
<tr><td>Textile FX</td><td>Converts into the person's own currency.</td><td>People receive dollars, not their money.</td></tr>
<tr><td>Self Agent ID</td><td>A real, unique person stands behind an agent that proposes a run.</td><td>One person could use many agents to dodge limits.</td></tr>
<tr><td>x402</td><td>Any agent can pay for a quote.</td><td>No machine-payable service for other teams' agents.</td></tr>
<tr><td>ERC-8004</td><td>The agent has a public identity.</td><td>Nobody can look the agent up.</td></tr></tbody></table>
<p class="small muted">Agent Vault is not part of the product today. We do not claim it.</p></section>`;
  return shell({ title: "Mandate: payroll an AI can run but cannot misdirect", mode: ctx.mode, network: ctx.network, path: "/", body });
}

export function cardPageHtml(ctx: Ctx, card: MandateCard | null): string {
  const body = `<section class="block"><h1 style="font-size:clamp(34px,5vw,56px)">What this agent <span class="mark">may do.</span></h1>
<p class="lede" style="margin:16px 0 26px">Read straight from the chain. Any app can build the same card from the router's public views, with no key and no sign-in.</p>
${card ? cardBlock(card, ctx) : `<div class="notice">No mandate is public yet. An owner has to set one up and agree to show it.</div>`}
${card ? `<div class="notice" style="margin-top:16px"><b>How the owner stops it.</b> ${esc(card.stopHow)}</div>` : ""}</section>`;
  return shell({ title: "Mandate card · Mandate", mode: ctx.mode, network: ctx.network, path: "/mandate", body });
}

/** long addresses read badly in a sentence: shorten every 0x… address in free text */
const tidy = (s: string) => s.replace(/0x[0-9a-fA-F]{40}/g, (a) => short(a));

export function refusalsHtml(ctx: Ctx, drills: RefusalDrill[] | null, label?: string): string {
  const chip = (d: RefusalDrill) => (!d.available ? '<span class="chip neutral">not run</span>' : d.refused ? '<span class="chip">Refused</span>' : '<span class="chip bad">NOT REFUSED</span>');
  const body = `<section class="block"><h1 style="font-size:clamp(34px,5vw,56px)">Five things it <span class="mark">refuses.</span></h1>
<p class="lede" style="margin:16px 0 26px">${drills ? `Checked just now against ${esc(label ?? "the demo mandate")}, without moving any money. Policy is read from the chain and checked with the model that a differential fuzz keeps equal to the contract.` : "No mandate is public yet, so there is nothing to check."}</p>
<div class="grid g2">${(drills ?? []).map((d, i) => `<article class="card"><div class="row" style="justify-content:space-between"><span class="num">${i + 1}</span>${chip(d)}</div><h3 style="margin:8px 0">${esc(d.title)}</h3><p class="mono muted" style="margin:0 0 10px">${esc(tidy(d.attempt))}</p><p style="margin:0 0 10px"><span class="chip neutral">refused by: ${esc(d.layer)}</span></p><p style="margin:0 0 10px">${esc(tidy(d.reason))}</p><p class="small muted" style="margin:0"><b>Proof.</b> ${esc(d.proof)}</p></article>`).join("")}</div>
<p class="small muted" style="margin-top:22px">A refusal marked "not run" is shown as not run, never as a pass.</p></section>`;
  return shell({ title: "Refusals · Mandate", mode: ctx.mode, network: ctx.network, path: "/refusals", body });
}
