// Helio: the team's frame around the live views. Overview is the Command Centre's live 3D farm (index.html) and
// Dashboard its live dashboard (dashboard.html); both show the platform's events and the solar-agents agents at work.
// Helio has no agents or story of its own: without the platform behind the gateway it says the agents are offline.
import CSS from './helio.css';
import {mountAgents,askAgent,setAgentContext} from './agents.js';
import {showStory,leaveStory,playAllStories,demoSeconds} from './stories.js';
import {api,items} from '../../command-centre/src/shared/api.js';
import {clock} from '../../command-centre/src/shared/clock.js';
import {agentKey} from '../../command-centre/src/shared/store.js';
import {equipmentInfo,equipmentId,caseSelection,selectionForPick,selectionLabel} from '../../command-centre/src/shared/mapLink.js';
import {STORIES,STORY_ORDER} from './story.js';

const $=id=>document.getElementById(id);
const boot=window.__boot||{step(){},done(){}};
const S={tab:"overview",story:"dust",live:false};
const ORIGIN=location.origin==="null"?"*":location.origin;
const demoDuration=`${Math.floor(demoSeconds/60)}:${String(demoSeconds%60).padStart(2,"0")}`;

const css=document.createElement("style");css.textContent=CSS;document.head.append(css);
document.body.insertAdjacentHTML("beforeend",`<header id="top"><div class="logo"><svg width="28" height="28" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="6" fill="#f5b72a"/><g stroke="#f5b72a" stroke-width="2.4" stroke-linecap="round"><path d="M15 2.5V6M15 24v3.5M2.5 15H6M24 15h3.5M6.2 6.2l2.4 2.4M21.4 21.4l2.4 2.4M6.2 23.8l2.4-2.4M21.4 8.6l2.4-2.4"/></g></svg><span>Helio</span></div>
<button id="sbtog" type="button" aria-label="Collapse sidebar" aria-expanded="true" title="Collapse sidebar"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M9.5 4.5v15M15.5 10l-2 2 2 2"/></svg></button>
<div class="sbsec"><div class="sbl">Main menu</div><div id="tabs" role="navigation" aria-label="Sections"><button type="button" data-tab="overview" title="Overview"><span class="ib"><svg class="ic" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/></svg></span><span class="tx">Overview</span><svg class="chev" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></button><button type="button" data-tab="dashboard" title="Dashboard"><span class="ib"><svg class="ic" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V11M10 19V5M16 19v-6M22 19H2"/></svg></span><span class="tx">Dashboard</span><svg class="chev" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></button><button type="button" data-tab="agents" title="Agents"><span class="ib"><svg class="ic" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/></svg></span><span class="tx">Agents</span><svg class="chev" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></button></div></div>
<div class="sbsec"><div class="sbl">Storylines</div><div id="stories" role="navigation" aria-label="Storylines">${STORY_ORDER.map(id=>`<button type="button" data-story="${id}" title="${STORIES[id].title}"><span class="ib"><svg class="ic" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20"/></svg></span><span class="tx">${STORIES[id].title}</span><small>${STORIES[id].tag}</small></button>`).join("")}</div></div>
<div class="plant" title="Demo Plant A · Malaysia"><i></i><div><b>Demo Plant A · MY</b><small>2.76 MWp · 12 inverters</small></div></div></header>
<section id="offline" hidden role="alert"><h1>The agents are offline</h1>
<p>Helio shows the farm and the solar-agents agents live, through the team gateway. Nothing is answering at <code>/health</code>.</p>
<p>Start the platform backend, solar-agents and <code>npm run gateway</code> (see RUN_WITH_BACKEND.md in vsf-command-centre), then open Helio from the gateway, for example <code>http://127.0.0.1:8080/helio.html</code>.</p>
<button type="button" id="retry" class="btn pri">Try again</button></section>`);
$('stories').insertAdjacentHTML('beforeend',`<button type="button" id="playAllStories"><span>▶ Play all stories</span><small>${demoDuration}</small></button>`);

/* ---------- sidebar ---------- */
function setSidebar(open){
  // hidden sidebar: a button at the top left slides it in over the farm, and the same button hides it
  document.body.classList.toggle("sbo",open);
  const t=$("sbtog");t.setAttribute("aria-expanded",String(open));t.setAttribute("aria-label",open?"Hide sidebar":"Show sidebar");t.title=t.getAttribute("aria-label");
}
document.body.append($("sbtog"));   // outside the sliding panel, so it stays on screen when the panel is hidden
setSidebar(false);

/* ---------- live views ---------- */
function syncFarmStory(f){
  try{f.contentDocument?.body?.classList.toggle("story",S.tab==="story")}catch{}
}
function frame(id,src,title,style){
  if($(id))return $(id);
  const f=document.createElement("iframe");f.id=id;f.title=title;f.src=src;
  f.addEventListener("load",()=>{try{const st=f.contentDocument.createElement("style");st.textContent=style;f.contentDocument.head.append(st)}catch{}});
  if(id==="tfarm")f.addEventListener("load",()=>syncFarmStory(f));
  document.body.append(f);return f;
}
function render(){
  document.body.dataset.tab=S.tab;
  document.querySelectorAll("#tabs button").forEach(b=>b.setAttribute("aria-current",b.dataset.tab===S.tab?"page":"false"));
  document.querySelectorAll("#stories button").forEach(b=>b.setAttribute("aria-current",S.tab==="story"&&b.dataset.story===S.story?"page":"false"));
  $("offline").hidden=S.live;
  if(!S.live)return;
  // Helio's Dashboard tab is the dashboard: hide the farm page's own shortcut to it; keep both titles clear of Helio's sidebar button
  const farm=frame("tfarm","index.html","Live 3D solar farm","#dashCard,#dashView,body.story #ctrl{display:none!important}#brand{left:72px!important}");
  syncFarmStory(farm);
  if(S.tab==="agents")mountAgents();
  if(S.tab==="story")showStory(S.story);else leaveStory();
  if(S.tab==="dashboard"){
    const known=!!$("tdash"),f=frame("tdash","dashboard.html","Command Centre dashboard","header{padding-left:52px}");
    // the dashboard stops refreshing when its "3D farm" button closes it; tell it when it is shown again
    if(known)try{f.contentWindow.postMessage({type:"vsf:dashboard-open"},ORIGIN)}catch{}
  }
}
// The Helio shell owns the live selection. An iframe may be mounted after the pick.
let selection = null, revision = 0, publishedMinute = null;
function publish(message) {
  for (const id of ['tfarm','tdash']) $(id)?.contentWindow?.postMessage({type:'vsf:map', ...message}, ORIGIN);
}
function setSelection(info) {
  revision++;
  selection = info;
  publish({select:info, silent:true});
  setAgentContext(info, clock.nowMs());
}
function tick() {
  const ms = clock.nowMs();
  if (ms == null || Math.floor(ms / 60000) === publishedMinute) return;
  publishedMinute = Math.floor(ms / 60000);
  publish({farmTime:ms});
  setAgentContext(selection, ms);
}
async function resolveSelection(info) {
  const seq = revision;
  if (!info) return;
  try {
    let next;
    if (info.incidentId) {
      const record = await api.incident(info.incidentId);
      if (record?.incident_id !== info.incidentId) return;
      next = caseSelection(record, info.type === 'incident' ? null : equipmentInfo(equipmentId(info)));
    } else if (equipmentId(info)) {
      const records = items(await api.incidents({status:'open'}));
      next = selectionForPick(info, records);
      if (!next.incidentId) return;
    }
    if (seq === revision && next && JSON.stringify(next) !== JSON.stringify(info)) setSelection(next);
  } catch { /* Keep the last confirmed case while the platform reconnects. */ }
}
function selectStory(id){S.tab="story";S.story=id;render()}
addEventListener("message",e=>{
  if(e.origin!==location.origin||!e.data)return;
  const farm = $('tfarm')?.contentWindow, dash = $('tdash')?.contentWindow;
  if (e.source !== farm && e.source !== dash) return;
  if (e.data.type === 'vsf:map-ready') {
    e.source.postMessage({type:'vsf:map', select:selection, silent:true, farmTime:clock.nowMs()}, ORIGIN); return;
  }
  if (e.data.type === 'vsf:map-select') {
    let info = e.data.info;
    if (info && !info.incidentId && selection?.incidentId) {
      const prior = {incident_id:selection.incidentId,targets:selection.targets,status:selection.status,assignee:selection.assignee};
      info = selectionForPick(info, [prior], selection.incidentId);
    }
    setSelection(info); void resolveSelection(info); return;
  }
  if(e.data.type==="vsf:dashboard-close"){S.tab="overview";render()}
  // the dashboard's "Ask about this": open the Agents tab on that agent with the question in the box
  if(e.data.type==="vsf:ask-agent"&&S.live){S.tab="agents";render();askAgent(agentKey(selection?.assignee) || e.data.agent || 'pe',
    e.data.text || 'What is happening with ' + selectionLabel(selection) + '?')}
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b)return;
  if (b.dataset.caseRef) {
    const ref = b.dataset.caseRef;
    const info = equipmentInfo(ref);
    S.tab = info && !['ess','meter'].includes(info.type) ? 'overview' : 'dashboard';
    render();
    const prior = selection?.incidentId ? [{incident_id:selection.incidentId, targets:selection.targets,status:selection.status,assignee:selection.assignee}] : [];
    setSelection(info ? selectionForPick(info, prior, selection?.incidentId) : caseSelection({incident_id:ref}));
    void resolveSelection(selection); return;
  }
  if(b.id==="sbtog"){setSidebar(!document.body.classList.contains("sbo"));return}
  if(b.id==="retry"){location.reload();return}
  if(b.id==="playAllStories"&&S.live){playAllStories(selectStory);return}
  if(b.dataset.tab){S.tab=b.dataset.tab;render()}
  if(b.dataset.story)selectStory(b.dataset.story)
});
addEventListener("keydown",e=>{if(e.key==="Escape")setSidebar(false)});

/* ---------- start: is the platform behind this page? ---------- */
function checkLive(){
  if(!/^https?:$/.test(location.protocol))return Promise.resolve(false);
  const t=new Promise(r=>setTimeout(()=>r(null),1500));
  return Promise.race([fetch("/health",{cache:"no-store"}).then(r=>r.ok?r.json():null).catch(()=>null),t]).then(h=>!!(h&&h.playback));
}
boot.step(.6,"Connecting to the platform");
S.live=await checkLive();
if (S.live) {
  clock.start(); setInterval(tick, 300);
  setInterval(() => resolveSelection(selection), 5000);
}
document.body.classList.toggle("live",S.live);
boot.step(.9,S.live?"Waking the agents":"The agents are offline");
render();
requestAnimationFrame(()=>requestAnimationFrame(()=>boot.done()));
