// Owner dashboard: one static page, no build step. All dynamic text is inserted with textContent / escaped (payee labels and
// payroll notes are user input).
export function dashboardHtml(o: { mode: "sim" | "live"; network: string }): string {
  const sim = o.mode === "sim";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mandate</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#14181f;--mute:#5b6573;--line:#e3e7ee;--acc:#0b6b4f;--acc2:#e8f4ef;--warn:#9a5b00;--warn2:#fff4dc;--bad:#a4262c;--bad2:#fdeaea;--onacc:#fff;--mono:ui-monospace,SFMono-Regular,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#0f1318;--card:#171c23;--ink:#e8ecf2;--mute:#9aa5b4;--line:#27303b;--acc:#4cc9a0;--acc2:#12251f;--warn:#f0b455;--warn2:#2a2113;--bad:#ff8a8f;--bad2:#2c1517;--onacc:#06231a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid var(--line);background:var(--card)}
header b{font-size:18px;letter-spacing:.2px}.badge{font-size:12px;padding:3px 9px;border-radius:99px;border:1px solid var(--line)}
.badge.sim{background:var(--warn2);color:var(--warn);border-color:var(--warn)}.badge.live{background:var(--acc2);color:var(--acc);border-color:var(--acc)}
main{max-width:980px;margin:0 auto;padding:16px;display:grid;gap:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
h2{margin:0 0 10px;font-size:16px}p{margin:6px 0;color:var(--mute)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--mute);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.4px}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}.mono{font-family:var(--mono);font-size:12.5px;word-break:break-all}
input,textarea,button{font:inherit;color:inherit}input,textarea{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
textarea{min-height:120px;font-family:var(--mono);font-size:13px}
button{padding:9px 14px;border:1px solid var(--acc);background:var(--acc);color:var(--onacc);border-radius:8px;cursor:pointer;font-weight:600}
button.ghost{background:transparent;color:var(--acc)}button:disabled{opacity:.5;cursor:not-allowed}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.grow{flex:1}
.chip{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;background:var(--acc2);color:var(--acc)}
.chip.warn{background:var(--warn2);color:var(--warn)}.chip.bad{background:var(--bad2);color:var(--bad)}.chip.neutral{background:var(--bg);color:var(--mute);border:1px solid var(--line)}
.err{background:var(--bad2);color:var(--bad);border-radius:8px;padding:8px 10px;margin:6px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}.kv small{display:block;color:var(--mute);font-size:12px}
a{color:var(--acc)}ul{margin:6px 0;padding-left:20px;color:var(--mute)}
.hide{display:none}
</style></head><body>
<header><div class="row"><b>Mandate</b><span class="badge ${sim ? "sim" : "live"}">${sim ? "SIMULATION · no real money" : `LIVE · ${o.network}`}</span></div><a href="/proof">Public proof</a></header>
<main>
<section class="card" id="login"><h2>Owner access</h2>
<p>Paste the owner token you were given. It is checked on the server and never stored in a cookie.</p>
<div class="row"><input id="tok" type="password" placeholder="owner token" autocomplete="off" class="grow"><button id="go">Open my mandate</button></div>
<div id="loginerr" class="err hide"></div>${sim ? `<p>This is a simulation: the demo token is <span class="mono">demo-owner-token</span>.</p>` : ""}</section>

<div id="app" class="hide">
<section class="card"><h2>Your mandate</h2><div id="mand"></div></section>
<section class="card"><h2>Payees the chain allows</h2><div id="payees"></div></section>
<section class="card"><h2>New payroll</h2>
<p>One line per person: <span class="mono">Ada, 120</span> (USD). Or write it in words: <span class="mono">pay Ada $120 and Budi 80</span>. Only people already on your list can be paid.</p>
<textarea id="text" placeholder="Ada, 120&#10;Budi, 80"></textarea>
<div class="row" style="margin-top:8px"><button id="prev">Preview plan</button><span id="preverr"></span></div>
<div id="plan"></div></section>
<section class="card"><h2>History</h2><div id="hist"></div></section>
<section class="card"><h2>What this agent cannot do</h2><ul>
<li>It cannot pay anyone who is not on the payee list recorded <b>on chain</b> by your own wallet.</li>
<li>It cannot move more than your daily and per-payout limits, enforced by the PayoutRouter contract (not by this server).</li>
<li>It cannot change those rules: the session key is not allowed to call the configuration functions.</li>
<li>You can pause or revoke it at any time with your own key. This server cannot do that for you, by design.</li></ul></section>
</div>
</main>
<script>
const $=s=>document.querySelector(s);let TOKEN=sessionStorage.getItem('mandate_token')||'';let timer=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(n,d=2)=>n==null?'—':Number(n).toLocaleString(undefined,{maximumFractionDigits:d});
async function api(path,opt={}){const r=await fetch(path,{...opt,headers:{'content-type':'application/json','authorization':'Bearer '+TOKEN,...(opt.headers||{})}});let j=null;try{j=await r.json()}catch{}return{status:r.status,body:j}}
let EXPLORER='';const isSim=h=>/^0x0{40,}/i.test(h);
const txl=(h)=>!h?'':isSim(h)?'<span class="mono" title="simulated transaction: nothing was sent to a chain">sim #'+esc(parseInt(h.slice(-8),16))+'</span>':(EXPLORER?'<a class="mono" target="_blank" rel="noopener" href="'+esc(EXPLORER)+'/tx/'+esc(h)+'">'+esc(h.slice(0,10))+'…</a>':'<span class="mono">'+esc(h.slice(0,10))+'…</span>');
const chip=(s)=>{const bad=['failed','refused','revoked','expired'].includes(s),warn=['attention','executing','approved','proposed','pending','paused'].includes(s),neutral=['planned'].includes(s);return '<span class="chip '+(bad?'bad':warn?'warn':neutral?'neutral':'')+'">'+esc(s)+'</span>'};
async function load(){const m=await api('/api/mandate');if(m.status!==200){return false}const d=m.body;EXPLORER=d.explorer||'';
 const o=d.onchain;$('#mand').innerHTML='<div class="grid"><div class="kv"><small>Name</small>'+esc(d.label)+'</div><div class="kv"><small>Status</small>'+chip(o.paused?'paused':d.expired?'expired':d.status)+'</div><div class="kv"><small>Expires</small>'+esc(new Date(d.expiresAt*1000).toLocaleString())+'</div><div class="kv"><small>You can still release today</small>$'+fmt(o.releaseRemainingTodayUsd)+' of $'+fmt(o.dailyCapUsd)+'</div><div class="kv"><small>Per release</small>$'+fmt(o.perReleaseMaxUsd)+'</div><div class="kv"><small>Allowlisted on chain</small>'+o.payeesAllowlisted+' of '+d.payees.length+'</div></div><p>Your wallet <span class="mono">'+esc(d.ownerWallet)+'</span><br>Desk (settlement) <span class="mono">'+esc(d.desk)+'</span><br>Router <span class="mono">'+esc(d.router)+'</span></p>'+(d.grantTx?'<p>Session grant: '+txl(d.grantTx)+'</p>':'')+(d.revokeTx?'<p>Revoked: '+txl(d.revokeTx)+'</p>':'');
 $('#payees').innerHTML='<table><tr><th>Name</th><th>Wallet</th><th>Gets</th><th class="n">Limit/payout</th><th>On chain</th></tr>'+d.payees.map(p=>'<tr><td>'+esc(p.label)+'</td><td class="mono">'+esc(p.address)+'</td><td>'+esc(p.token)+'</td><td class="n">$'+fmt(p.maxPerPayoutUsd)+'</td><td>'+(p.onchain?'<span class="chip">allowed</span>':'<span class="chip bad">not allowed</span>')+'</td></tr>').join('')+'</table>';
 await hist();return true}
function planHtml(p,withApprove){const rows=p.items.map(i=>'<tr><td>'+esc(i.payee)+'</td><td class="n">$'+fmt(i.usd)+'</td><td class="n">'+(i.paidLocal!=null?fmt(i.paidLocal,2):'≈ '+fmt(i.estLocal,2))+' '+esc(i.token)+'</td><td>'+chip(i.status)+(i.note?'<div style="color:var(--mute);font-size:12px">'+esc(i.note)+'</div>':'')+'</td><td>'+txl(i.payoutTx)+'</td></tr>').join('');
 const gr=p.groups.map(g=>'<tr><td>'+esc(g.currency)+'</td><td class="n">$'+fmt(g.usd)+'</td><td class="n">'+(g.rate?fmt(g.rate,4)+' '+esc(g.token)+'/USD':'—')+'</td><td>'+chip(g.state)+(g.attention?'<div style="color:var(--warn);font-size:12px">'+esc(g.attention)+'</div>':'')+(g.error?'<div style="color:var(--mute);font-size:12px">'+esc(g.error)+'</div>':'')+'</td><td>'+txl(g.releaseTx)+' '+txl(g.swapTx)+' '+txl(g.returnTx)+' '+txl(g.payTx)+'</td></tr>').join('');
 return '<p>'+chip(p.state)+' total $'+fmt(p.totalUsd)+' · <span class="mono">'+esc(p.id)+'</span></p><table><tr><th>Payee</th><th class="n">USD</th><th class="n">Local amount</th><th>Status</th><th>Payout tx</th></tr>'+rows+'</table><table style="margin-top:8px"><tr><th>Corridor</th><th class="n">USD</th><th class="n">Rate</th><th>Status</th><th>release · swap · return · pay</th></tr>'+gr+'</table>'+(withApprove?'<div class="row" style="margin-top:10px"><button id="appr">Approve and run</button><span style="color:var(--mute)">Local amounts are estimates; the firm quote at execution sets the final amount (the swap is refused if it is more than 1% worse).</span></div>':'')}
async function hist(){const h=await api('/api/plans');if(h.status!==200)return;const ps=h.body.plans;$('#hist').innerHTML=ps.length?ps.map(p=>'<div style="margin-bottom:14px">'+planHtml(p,false)+(p.state==='attention'?'<button class="ghost" data-retry="'+esc(p.id)+'">Retry</button>':'')+'</div>').join(''):'<p>No payrolls yet.</p>';
 document.querySelectorAll('[data-retry]').forEach(b=>b.onclick=async()=>{b.disabled=true;await api('/api/plans/'+b.dataset.retry+'/retry',{method:'POST'});poll()});
 clearTimeout(timer);if(ps.some(p=>['executing','approved'].includes(p.state)))timer=setTimeout(()=>{load()},2500)}
function poll(){clearTimeout(timer);timer=setTimeout(load,800)}
$('#go').onclick=async()=>{TOKEN=$('#tok').value.trim();if(!TOKEN)return;if(await load()){sessionStorage.setItem('mandate_token',TOKEN);$('#login').classList.add('hide');$('#app').classList.remove('hide')}else{const e=$('#loginerr');e.textContent='That token was not recognised.';e.classList.remove('hide')}};
$('#prev').onclick=async()=>{$('#preverr').textContent='';$('#plan').innerHTML='';const r=await api('/api/payroll/preview',{method:'POST',body:JSON.stringify({text:$('#text').value})});
 if(r.body&&r.body.ok){$('#plan').innerHTML=planHtml(r.body.plan,true);$('#appr').onclick=async()=>{$('#appr').disabled=true;const a=await api('/api/plans/'+r.body.plan.id+'/approve',{method:'POST'});if(a.status===202){$('#plan').innerHTML='';$('#text').value='';poll()}else{$('#preverr').textContent=(a.body&&a.body.error)||'could not approve'}}}
 else{const errs=(r.body&&r.body.errors)||[{reason:(r.body&&r.body.error)||'something went wrong'}];$('#plan').innerHTML=errs.map(e=>'<div class="err">'+(e.line?'Line '+esc(e.line)+(e.who?' ('+esc(e.who)+')':'')+': ':'')+esc(e.reason)+'</div>').join('')}};
if(TOKEN){load().then(ok=>{if(ok){$('#login').classList.add('hide');$('#app').classList.remove('hide')}})}
</script></body></html>`;
}
