// One design system for every page: warm paper, ink, ONE accent (deep green), a serif display face with a highlighted phrase, pill controls.
// System fonts only (no external requests, no tracking, works offline). Light and dark. Server-rendered; every dynamic value goes through esc().
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export const CSS = `
:root{--paper:#f7f3ea;--surface:#fffdf8;--ink:#15130f;--muted:#5e584c;--line:rgba(21,19,15,.14);--accent:#0e6b4f;--on-accent:#fffdf8;--mark:#cdefd9;--ok:#0e6b4f;--okbg:#dff3e8;--warn:#8a5200;--warnbg:#fbeccd;--bad:#a4262c;--badbg:#fbe1df;--chain:#1553d6;--shadow:0 1px 2px rgba(21,19,15,.06),0 14px 32px -16px rgba(21,19,15,.22);
--display:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,"Times New Roman",serif;--body:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--paper:#0e110f;--surface:#151a17;--ink:#edebe4;--muted:#a6a396;--line:rgba(237,235,228,.16);--accent:#5ed3a0;--on-accent:#06231a;--mark:#17402f;--ok:#5ed3a0;--okbg:#12281f;--warn:#f0b455;--warnbg:#2a2113;--bad:#ff8a80;--badbg:#2c1517;--chain:#7fb3ff;--shadow:0 1px 2px rgba(0,0,0,.4),0 14px 32px -16px rgba(0,0,0,.7)}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 var(--body);-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-underline-offset:3px}a:hover{text-decoration-thickness:2px}
.skip{position:absolute;left:12px;top:-60px;background:var(--ink);color:var(--paper);padding:10px 16px;border-radius:99px;z-index:50}.skip:focus{top:12px}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:6px}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.nav{position:sticky;top:10px;z-index:20;margin:10px auto 0;max-width:1120px;padding:0 20px}
.nav .bar{display:flex;align-items:center;gap:14px;background:color-mix(in srgb,var(--surface) 92%,transparent);backdrop-filter:blur(14px);border:1px solid var(--line);border-radius:99px;padding:8px 10px 8px 16px;box-shadow:var(--shadow)}
.brand{display:inline-flex;align-items:center;gap:9px;font:700 20px/1 var(--display);color:var(--ink);text-decoration:none;margin-right:auto;letter-spacing:-.01em}
.nav a.l{color:var(--muted);text-decoration:none;font-size:14px;padding:6px 10px;border-radius:99px}.nav a.l:hover,.nav a.l[aria-current]{background:var(--mark);color:var(--ink)}
.chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;padding:3px 10px;border-radius:99px;background:var(--okbg);color:var(--ok);white-space:nowrap}
.chip.sim,.chip.warn{background:var(--warnbg);color:var(--warn)}.chip.bad{background:var(--badbg);color:var(--bad)}.chip.neutral{background:transparent;color:var(--muted);border:1px solid var(--line)}.chip.chain{background:transparent;color:var(--chain);border:1px solid var(--chain)}
.btn{display:inline-flex;align-items:center;gap:8px;padding:12px 22px;border-radius:99px;background:var(--accent);color:var(--on-accent);font-weight:650;text-decoration:none;border:1px solid var(--accent);cursor:pointer;font:inherit;font-weight:650}
.btn.ghost{background:transparent;color:var(--accent)}.btn:hover{filter:brightness(1.08)}.btn:disabled{opacity:.5;cursor:not-allowed}
h1,h2,h3{font-family:var(--display);font-weight:600;letter-spacing:-.02em;line-height:1.08;margin:0}
h1{font-size:clamp(40px,6.2vw,76px)}h2{font-size:clamp(28px,3.6vw,42px);margin-bottom:14px}h3{font-size:21px}
.mark{background:linear-gradient(transparent 8%,var(--mark) 8%,var(--mark) 94%,transparent 94%);padding:0 .12em;border-radius:.12em;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.lede{font-size:clamp(17px,1.6vw,20px);color:var(--muted);max-width:34em}
.hero{display:grid;grid-template-columns:1.1fr .9fr;gap:40px;align-items:center;padding:56px 0 36px}
@media(max-width:860px){.hero{grid-template-columns:1fr;padding-top:36px}}
.row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
section.block{padding:44px 0}
.card{background:var(--surface);border:1px solid var(--line);border-radius:24px;padding:22px;box-shadow:var(--shadow)}
.card.flat{box-shadow:none}
.kv small{display:block;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.06em}.kv b{font:600 26px/1.2 var(--display)}
.grid{display:grid;gap:14px}.g2{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}.g3{grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.bento{display:grid;grid-template-columns:repeat(6,1fr);gap:14px}.bento .card{grid-column:span 2}.bento .card.wide{grid-column:span 3}
@media(max-width:860px){.bento{grid-template-columns:1fr}.bento .card,.bento .card.wide{grid-column:auto}}
.num{font:600 15px var(--mono);color:var(--accent)}
.mono{font-family:var(--mono);font-size:13px;word-break:break-all}
table{width:100%;border-collapse:collapse;font-size:15px}th,td{padding:10px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.06em}.n{text-align:right;font-variant-numeric:tabular-nums}
.muted{color:var(--muted)}.small{font-size:13px}
.notice{border:1px dashed var(--line);border-radius:16px;padding:14px 16px;background:var(--surface)}
footer.site{border-top:1px solid var(--line);margin-top:40px;padding:28px 0 48px;color:var(--muted);font-size:14px}
input,textarea{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:11px 14px;width:100%}textarea{min-height:120px;font-family:var(--mono);font-size:13px}
.err{background:var(--badbg);color:var(--bad);border-radius:12px;padding:9px 12px;margin:8px 0}.hide{display:none}
.nav .bar{flex-wrap:wrap;row-gap:4px}.nav a.l{white-space:nowrap}.card{overflow-x:auto}
@media(max-width:720px){.long{display:none}.nav .bar{border-radius:26px;padding:8px 12px}.nav a.l{padding:6px 8px}}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
`;

const LOGO = `<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="10" fill="none" stroke="var(--accent)" stroke-width="3.2" stroke-dasharray="52 12" stroke-linecap="round" transform="rotate(-60 13 13)"/><circle cx="13" cy="13" r="3" fill="var(--accent)"/></svg>`;

export interface ShellOpts { title: string; mode: "sim" | "live"; network: string; path: string; body: string; script?: string; description?: string; chip?: string }
export function shell(o: ShellOpts): string {
  const link = (href: string, label: string) => `<a class="l" href="${href}"${o.path === href ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description ?? "Mandate: payroll an AI can run but cannot misdirect.")}"><meta name="color-scheme" content="light dark"><style>${CSS}</style></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="nav"><div class="bar"><a class="brand" href="/">${LOGO}Mandate</a>${link("/mandate", "Mandate card")}${link("/refusals", "Refusals")}${link("/proof", "Proof")}${link("/testnet", "Testnet evidence")}${link("/app", "Owner")}<span class="chip ${o.mode === "sim" && !o.chip ? "sim" : ""}">${o.chip ? esc(o.chip) : o.mode === "sim" ? 'Simulation<span class="long"> · no real money</span>' : `Live<span class="long"> · ${esc(o.network)}</span>`}</span></div></header>
<main id="main" class="wrap">${o.body}</main>
<footer class="site"><div class="wrap"><p><b>Honest status.</b> ${o.mode === "sim" ? "This page is running in simulation: nothing here is a real transaction." : "Every transaction shown links to the explorer."} What is proven and what is not is listed in <a href="https://github.com/tannmayygupta/mandate-agent/blob/main/docs/CLAIMS.md">docs/CLAIMS.md</a>. Built for the Agents Open for Business hackathon on Celo.</p></div></footer>
${o.script ? `<script>${o.script}</script>` : ""}</body></html>`;
}
