// Owner dashboard (/app): the owner's own view. One server-rendered shell, a small script. All dynamic text goes through esc() (payee
// labels, payroll notes and agent ids are user input). Proposals from other agents (through the Gateway) wait here for the owner's approval.
import { shell } from "./theme.js";

export function dashboardHtml(o: { mode: "sim" | "live"; network: string }): string {
  const sim = o.mode === "sim";
  const body = `
<section class="block"><h1 style="font-size:clamp(34px,5vw,56px)">Your <span class="mark">mandate.</span></h1>
<p class="lede" style="margin:14px 0 22px">Everything the agent may do, in numbers, and the plans waiting for you.</p>

<div class="card" id="login"><h3>Owner access</h3>
<p class="muted">Paste the owner token you were given. It is checked on the server and never stored in a cookie.</p>
<div class="row"><input id="tok" type="password" placeholder="owner token" autocomplete="off" style="flex:1;min-width:220px"><button class="btn" id="go">Open my mandate</button></div>
<div id="loginerr" class="err hide"></div>${sim ? `<p class="small muted">This is a simulation: the demo token is <span class="mono">demo-owner-token</span>.</p>` : ""}</div>

<div id="app" class="hide grid" style="gap:18px">
<div class="card"><h3>Status</h3><div id="mand"></div></div>
<div class="card" id="inboxcard"><h3>Proposals from other agents</h3><p class="muted small">Another agent proposed these. Nothing has moved: only you can approve, and the router still enforces every limit.</p><div id="inbox"></div></div>
<div class="card"><h3>Payees the chain allows</h3><div id="payees"></div></div>
<div class="card"><h3>New payroll</h3>
<p class="muted">One line per person: <span class="mono">Ada, 120</span> (USD). Or in words: <span class="mono">pay Ada $120 and Budi 80</span>. Only people already on your list can be paid.</p>
<textarea id="text" placeholder="Ada, 120&#10;Budi, 80"></textarea>
<div class="row" style="margin-top:10px"><button class="btn" id="prev">Preview plan</button><span id="intake"></span><span id="preverr"></span></div><div id="plan"></div></div>
<div class="card"><h3>History</h3><div id="hist"></div></div>
<div class="card"><h3>What this agent cannot do</h3><ul class="muted">
<li>It cannot pay anyone who is not on the payee list recorded <b>on chain</b> by your own wallet.</li>
<li>It cannot move more than your daily and per-payout limits, enforced by the PayoutRouter contract (not by this server).</li>
<li>It cannot change those rules: the session key is not allowed to call the configuration functions.</li>
<li>It cannot stop <i>you</i>: pause with <span class="mono">npm run owner -- pause</span> or revoke with <span class="mono">npm run owner -- revoke</span>, using your own key. This server cannot do that for you, by design.</li></ul>
<p class="small"><a href="/refusals">See the refusals</a> · <a href="/mandate">Public mandate card</a></p></div>
</div></section>`;
  const script = `
const $=s=>document.querySelector(s);let TOKEN=sessionStorage.getItem('mandate_token')||'';let timer=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(n,d=2)=>n==null?'—':Number(n).toLocaleString(undefined,{maximumFractionDigits:d});
async function api(path,opt={}){const r=await fetch(path,{...opt,headers:{'content-type':'application/json','authorization':'Bearer '+TOKEN,...(opt.headers||{})}});let j=null;try{j=await r.json()}catch{}return{status:r.status,body:j}}
let EXPLORER='';const isSim=h=>/^0x0{40,}/i.test(h);
const txl=(h)=>!h?'':isSim(h)?'<span class="mono" title="simulated transaction: nothing was sent to a chain">sim #'+esc(parseInt(h.slice(-8),16))+'</span>':(EXPLORER?'<a class="mono" target="_blank" rel="noopener" href="'+esc(EXPLORER)+'/tx/'+esc(h)+'">'+esc(h.slice(0,10))+'…</a>':'<span class="mono">'+esc(h.slice(0,10))+'…</span>');
const chip=(s)=>{const bad=['failed','refused','revoked','expired'].includes(s),warn=['attention','executing','approved','proposed','pending','paused'].includes(s),neutral=['planned'].includes(s);return '<span class="chip '+(bad?'bad':warn?'warn':neutral?'neutral':'')+'">'+esc(s)+'</span>'};
async function load(){const m=await api('/api/mandate');if(m.status!==200){return false}const d=m.body;EXPLORER=d.explorer||'';
 const o=d.onchain;$('#mand').innerHTML='<div class="grid g3" style="margin:12px 0"><div class="kv"><small>Status</small>'+chip(o.paused?'paused':d.expired?'expired':d.status)+'</div><div class="kv"><small>Can still release today</small><b>$'+fmt(o.releaseRemainingTodayUsd)+'</b></div><div class="kv"><small>Daily cap</small><b>$'+fmt(o.dailyCapUsd)+'</b></div><div class="kv"><small>Per release</small><b>$'+fmt(o.perReleaseMaxUsd)+'</b></div><div class="kv"><small>Expires</small>'+esc(new Date(d.expiresAt*1000).toLocaleDateString())+'</div><div class="kv"><small>Allowed on chain</small>'+o.payeesAllowlisted+' of '+d.payees.length+'</div></div><p class="small muted">Your wallet <span class="mono">'+esc(d.ownerWallet)+'</span><br>Desk (settlement) <span class="mono">'+esc(d.desk)+'</span><br>Router <span class="mono">'+esc(d.router)+'</span></p>'+(d.grantTx?'<p class="small">Session grant: '+txl(d.grantTx)+'</p>':'')+(d.revokeTx?'<p class="small">Revoked: '+txl(d.revokeTx)+'</p>':'');
 $('#payees').innerHTML='<table><thead><tr><th>Name</th><th>Wallet</th><th>Gets</th><th class="n">Limit/payout</th><th>On chain</th></tr></thead><tbody>'+d.payees.map(p=>'<tr><td>'+esc(p.label)+'</td><td class="mono">'+esc(p.address)+'</td><td>'+esc(p.token)+'</td><td class="n">$'+fmt(p.maxPerPayoutUsd)+'</td><td>'+(p.onchain?'<span class="chip">allowed</span>':'<span class="chip bad">not allowed</span>')+'</td></tr>').join('')+'</tbody></table>';
 $('#intake').innerHTML=(d.intake||[]).map(s=>'<button class="btn ghost" data-intake="'+esc(s.id)+'">Read approved hours from '+esc(s.label)+'</button>').join(' ');
 document.querySelectorAll('[data-intake]').forEach(b=>b.onclick=async()=>{b.disabled=true;$('#preverr').textContent='';$('#plan').innerHTML='';const r=await api('/api/payroll/intake',{method:'POST',body:JSON.stringify({sourceId:b.dataset.intake})});b.disabled=false;
  if(r.body&&r.body.ok){$('#plan').innerHTML='<p class="small muted">Read through '+esc(r.body.intake.via==='agentvault'?'Agent Vault (the agent never saw the password)':'a simulated tracker')+': '+esc(r.body.intake.lines)+' lines from '+esc(r.body.intake.source)+'. Check them before approving.</p>'+planHtml(r.body.plan,true);wireApprove($('#plan'),()=>{$('#plan').innerHTML=''})}
  else{const errs=(r.body&&r.body.errors)||[{reason:(r.body&&r.body.error)||'could not read the tracker'}];$('#plan').innerHTML=errs.map(e=>'<div class="err">'+(e.line?'Line '+esc(e.line)+': ':'')+esc(e.reason)+'</div>').join('')}});
 await hist();return true}
function planHtml(p,approve){const rows=p.items.map(i=>'<tr><td>'+esc(i.payee)+'</td><td class="n">$'+fmt(i.usd)+'</td><td class="n">'+(i.paidLocal!=null?fmt(i.paidLocal,2):'≈ '+fmt(i.estLocal,2))+' '+esc(i.token)+'</td><td>'+chip(i.status)+(i.note?'<div class="small muted">'+esc(i.note)+'</div>':'')+'</td><td>'+txl(i.payoutTx)+'</td></tr>').join('');
 const gr=p.groups.map(g=>'<tr><td>'+esc(g.currency)+'</td><td class="n">$'+fmt(g.usd)+'</td><td class="n">'+(g.rate?fmt(g.rate,4)+' '+esc(g.token)+'/USD':'—')+'</td><td>'+chip(g.state)+(g.attention?'<div class="small" style="color:var(--warn)">'+esc(g.attention)+'</div>':'')+(g.error?'<div class="small muted">'+esc(g.error)+'</div>':'')+'</td><td>'+txl(g.releaseTx)+' '+txl(g.swapTx)+' '+txl(g.returnTx)+' '+txl(g.payTx)+'</td></tr>').join('');
 const by=p.proposedBy?'<p class="small muted">Proposed by agent <span class="mono">'+esc(p.proposedBy.agentId)+'</span> ('+(p.proposedBy.via==='self'?'a verified person is behind it':'simulation identity')+')</p>':'';
 return '<p>'+chip(p.state)+' total $'+fmt(p.totalUsd)+' · <span class="mono">'+esc(p.id)+'</span></p>'+by+'<table><thead><tr><th>Payee</th><th class="n">USD</th><th class="n">Local amount</th><th>Status</th><th>Payout tx</th></tr></thead><tbody>'+rows+'</tbody></table><table style="margin-top:8px"><thead><tr><th>Corridor</th><th class="n">USD</th><th class="n">Rate</th><th>Status</th><th>release · swap · return · pay</th></tr></thead><tbody>'+gr+'</tbody></table>'+(approve?'<div class="row" style="margin-top:12px"><button class="btn" data-approve="'+esc(p.id)+'">Approve and run</button><button class="btn ghost" data-reject="'+esc(p.id)+'">Reject</button><span class="small muted">Local amounts are estimates; the firm quote at execution sets the final amount (the swap is refused if it is more than 1% worse).</span></div>':'')}
function wireApprove(root,after){root.querySelectorAll('[data-reject]').forEach(b=>b.onclick=async()=>{b.disabled=true;const a=await api('/api/plans/'+b.dataset.reject+'/reject',{method:'POST'});if(a.status===200){after();load()}else{b.disabled=false;const e=document.createElement('div');e.className='err';e.textContent=(a.body&&a.body.error)||'could not reject';b.parentNode.appendChild(e)}});
 root.querySelectorAll('[data-approve]').forEach(b=>b.onclick=async()=>{b.disabled=true;const a=await api('/api/plans/'+b.dataset.approve+'/approve',{method:'POST'});if(a.status===202){after();poll()}else{b.disabled=false;const e=document.createElement('div');e.className='err';e.textContent=(a.body&&a.body.error)||'could not approve';b.parentNode.appendChild(e)}})}
async function hist(){const h=await api('/api/plans');if(h.status!==200)return;const ps=h.body.plans;
 const inbox=ps.filter(p=>p.proposedBy&&p.state==='proposed'),rest=ps.filter(p=>!(p.proposedBy&&p.state==='proposed'));
 $('#inboxcard').classList.toggle('hide',!inbox.length);$('#inbox').innerHTML=inbox.map(p=>'<div style="margin-bottom:16px">'+planHtml(p,true)+'</div>').join('');wireApprove($('#inbox'),()=>{});
 $('#hist').innerHTML=rest.length?rest.map(p=>'<div style="margin-bottom:16px">'+planHtml(p,false)+(p.state==='attention'?'<button class="btn ghost" data-retry="'+esc(p.id)+'">Retry</button>':'')+'</div>').join(''):'<p class="muted">No payrolls yet.</p>';
 document.querySelectorAll('[data-retry]').forEach(b=>b.onclick=async()=>{b.disabled=true;await api('/api/plans/'+b.dataset.retry+'/retry',{method:'POST'});poll()});
 clearTimeout(timer);if(ps.some(p=>['executing','approved'].includes(p.state)))timer=setTimeout(()=>{load()},2500)}
function poll(){clearTimeout(timer);timer=setTimeout(load,800)}
$('#go').onclick=async()=>{TOKEN=$('#tok').value.trim();if(!TOKEN)return;if(await load()){sessionStorage.setItem('mandate_token',TOKEN);$('#login').classList.add('hide');$('#app').classList.remove('hide')}else{const e=$('#loginerr');e.textContent='That token was not recognised.';e.classList.remove('hide')}};
$('#prev').onclick=async()=>{$('#preverr').textContent='';$('#plan').innerHTML='';const r=await api('/api/payroll/preview',{method:'POST',body:JSON.stringify({text:$('#text').value})});
 if(r.body&&r.body.ok){$('#plan').innerHTML=planHtml(r.body.plan,true);wireApprove($('#plan'),()=>{$('#plan').innerHTML='';$('#text').value=''})}
 else{const errs=(r.body&&r.body.errors)||[{reason:(r.body&&r.body.error)||'something went wrong'}];$('#plan').innerHTML=errs.map(e=>'<div class="err">'+(e.line?'Line '+esc(e.line)+(e.who?' ('+esc(e.who)+')':'')+': ':'')+esc(e.reason)+'</div>').join('')}};
if(TOKEN){load().then(ok=>{if(ok){$('#login').classList.add('hide');$('#app').classList.remove('hide')}})}`;
  return shell({ title: "Owner · Mandate", mode: o.mode, network: o.network, path: "/app", body, script });
}
