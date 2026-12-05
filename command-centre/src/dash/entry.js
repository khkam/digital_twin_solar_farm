// VSF Command Centre — live dashboard. All figures come from the platform REST API and SSE.
import { api, CFG, items, invId, strId, parseStr, normId } from '../shared/api.js';
import { bus } from '../shared/bus.js';
import { clock, hhmm, dayLabel, dateKey, isoLocal, dayStartMs, tsHHMM, localParts } from '../shared/clock.js';
import { connectEvents, sseState } from '../shared/sse.js';
import { clay } from '../shared/avatar.js';
import { store, startStore, refreshers, invState, stringRatio, STATE_LABEL, fmt, money, AGENT_META, agentKey, N_INV, N_STR, AUX } from '../shared/store.js';
import { MAP_SRC, caseSelection, equipmentInfo, selectionForPick, selectionLabel } from '../shared/mapLink.js';
import { profileHTML } from './agentCard.js';
import { hotspotList, hotspotCount } from './droneResult.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (v) => (v == null ? '—' : Math.round(v * 100) + '%');
const CAP_AC = 2220;
const svgNS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(svgNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (parent) parent.appendChild(e); return e; };

/* ---------------- shell: back to the farm, data-source toggle, offline banner ---------------- */
$('closeDash').addEventListener('click', back);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('agCard').classList.contains('open') && !$('info').classList.contains('open')) back(); });
let dashOpen = true;
function back() {
  dashOpen = false;
  if (window.parent && window.parent !== window) window.parent.postMessage({ type: 'vsf:dashboard-close' }, location.origin);
  else location.href = 'index.html';
}
let farmTime = null;
addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.source !== parent || !e.data) return;
  const m = e.data;
  if (m.type === 'vsf:dashboard-open') { dashOpen = true; refreshAllViews(); }
  if (m.type !== 'vsf:map') return;
  if (Number.isFinite(m.farmTime)) { farmTime = m.farmTime; headerClock(); }
  if ('select' in m) selectOnMap(m.select, false);
});
$('srcBtn').addEventListener('click', () => { const on = document.body.classList.toggle('showsrc'); $('srcBtn').setAttribute('aria-pressed', String(on)); });
function setOffline() { $('offline').hidden = !(clock.error && !clock.ready) && !(Object.keys(store.errors).length > 6); }
bus.on('clock:error', setOffline); bus.on('store:telemetry', setOffline);

// background rows of panels (decoration, matches the 3D farm)
{
  const g = $('bgrows'); if (g) for (let r = 0; r < 5; r++) {
    const y = 520 + r * 70, s = 1 + r * 0.35;
    for (let x = -100 + (r % 2) * 40; x < 1700; x += 120 * s) el('rect', { x, y, width: 100 * s, height: 22 * s, rx: 3, fill: 'url(#pnl)', opacity: 0.55 - r * 0.06, transform: `skewX(-18)` }, g);
  }
}

/* ---------------- header ---------------- */
function headerClock() {
  const ms = farmTime ?? clock.nowMs();
  const c = $('hClock');
  if (ms == null) { c.querySelector('span').textContent = 'connecting…'; return; }
  const live = sseState.connected && !clock.error;
  c.querySelector('i').style.background = !live ? 'var(--bad)' : clock.paused ? 'var(--warn)' : 'var(--ok)';
  c.querySelector('span').textContent = `${dayLabel(ms)} · ${hhmm(ms)} · ${!live ? 'offline' : clock.paused ? 'paused' : 'live'}`;
  // countdown to the next 5-minute data point, in real seconds
  const left = 300000 - ((clock.nowMs() ?? ms) % 300000);
  const real = clock.paused ? null : left / Math.max(1, clock.speed) / 1000;
  $('cdt').textContent = real == null ? 'paused' : real > 90 ? `${Math.ceil(real / 60)} min` : `${Math.ceil(real)} s`;
  $('cd').setAttribute('stroke-dashoffset', String((left / 300000) * 50.3));
}
setInterval(headerClock, 500);
function headerStatus() {
  const rt = store.realtime || {};
  const alarms = store.alarms || [], inc = openIncidents();
  const bad = alarms.some((a) => a.severity === 'critical' || a.severity === 'major') || rt.health === 'faulty';
  const h = $('hHealth');
  h.querySelector('i').style.background = bad ? 'var(--bad)' : 'var(--ok)';
  h.querySelector('span').textContent = `Device health: ${bad ? 'Alarm' : rt.health === 'disconnected' ? 'Disconnected' : 'Normal'}`;
  const ic = $('hInc');
  ic.querySelector('i').style.background = inc.length ? 'var(--warn)' : 'var(--ok)';
  ic.style.borderColor = inc.length ? 'rgba(240,162,58,.5)' : '';
  ic.querySelector('span').textContent = selected?.incidentId ? [selected.incidentId, selected.status].filter(Boolean).join(' · ') : inc.length ? `Agents: ${inc.length} open incident${inc.length > 1 ? 's' : ''}` : 'Agents: nothing open';
}
const openIncidents = () => (store.incidents || []).filter((i) => !['resolved', 'closed'].includes(i.status));

/* ---------------- power gauge ---------------- */
function drawGauge(v) {
  const s = $('gauge'); s.innerHTML = '';
  const cx = 150, cy = 150, r = 110, a0 = Math.PI * 0.95, a1 = Math.PI * 2.05;
  const at = (a, rr = r) => [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
  const arc = (from, to, rr, color, w) => { const [x0, y0] = at(from, rr), [x1, y1] = at(to, rr); el('path', { d: `M${x0} ${y0} A${rr} ${rr} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x1} ${y1}`, stroke: color, 'stroke-width': w, fill: 'none', 'stroke-linecap': 'round' }, s); };
  arc(a0, a1, r, 'rgba(255,255,255,.08)', 16);
  const k = Math.max(0, Math.min(1, (v || 0) / CAP_AC));
  if (k > 0.002) arc(a0, a0 + (a1 - a0) * k, r, 'url(#gg)', 16);
  const d = el('defs', {}, s), lg = el('linearGradient', { id: 'gg', x1: 0, x2: 1 }, d);
  el('stop', { offset: 0, 'stop-color': '#f5a623' }, lg); el('stop', { offset: 1, 'stop-color': '#ffd76a' }, lg);
  for (const i of [0, 2, 4]) { const a = a0 + (a1 - a0) * (i / 4), [x, y] = at(a, r + 17); const t = el('text', { x, y: y + 4, 'text-anchor': 'middle', 'font-size': 10, fill: '#6f7a89' }, s); t.textContent = Math.round((CAP_AC * i) / 4 / 100) / 10 + 'k'; }
}
function paintPower() {
  const rt = store.realtime || {};
  $('gnum').textContent = rt.ac_power_kw == null ? '—' : fmt(rt.ac_power_kw, 0);
  $('gSub').textContent = rt.ac_power_kw == null ? 'kW' : `kW · ${Math.round((rt.ac_power_kw / CAP_AC) * 100)}% of AC capacity`;
  $('tE').textContent = fmt(rt.energy_today_kwh, 0);
  $('tR').textContent = money(rt.revenue_today);
  $('tP').textContent = rt.performance_ratio_today == null ? '—' : Math.round(rt.performance_ratio_today * 100) + '%';
  drawGauge(rt.ac_power_kw);
}

/* ---------------- battery & grid ---------------- */
function paintBattery() {
  const e = store.ess || {}, m = store.meter || {}, l = store.acd || {};
  const soc = e.soc != null ? e.soc * (e.soc <= 1 ? 100 : 1) : null;
  $('bSoc').textContent = soc == null ? '—' : Math.round(soc) + '%';
  $('bLvl').setAttribute('transform', `translate(0 ${soc == null ? 120 : 126 - (soc / 100) * 116})`);
  const p = e.power_kw;
  $('kB').textContent = p == null ? '—' : Math.abs(p) < 1 ? 'idle' : `${p > 0 ? '+' : '−'}${fmt(Math.abs(p), 0)} kW ${p > 0 ? 'charging' : 'discharging'}`;
  $('kH').textContent = e.soh == null ? '—' : Math.round(e.soh * (e.soh <= 1 ? 100 : 1)) + '%';
  const g = m.active_power_kw;
  $('kG').textContent = g == null ? '—' : `${fmt(Math.abs(g), 0)} kW ${g >= 0 ? 'export' : 'import'}`;
  $('kL').textContent = l.active_power_kw == null ? '—' : `${fmt(l.active_power_kw, 1)} kW`;
  $('kS').textContent = Array.isArray(e.schedule) && e.schedule.length ? e.schedule.map((s) => `${s.mode === 'charge' ? '+' : '−'}${s.from}`).join(' ') : e.active_dispatch ? e.active_dispatch.mode : '—';
}
let bView = 'now';
document.querySelectorAll('[data-bv]').forEach((b) => b.addEventListener('click', () => {
  bView = b.dataset.bv;
  document.querySelectorAll('[data-bv]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  $('bNow').hidden = bView !== 'now'; $('bDayV').hidden = bView !== 'day'; $('bDay').hidden = bView !== 'day';
  if (bView === 'day') drawBatteryDay();
}));
$('bDay').addEventListener('change', drawBatteryDay);
const seriesOf = (d, id, metric) => { const s = (d && d.series || []).find((x) => x.id === id && x.metric === metric); return s ? s.points.map((p) => (Array.isArray(p) ? { t: Date.parse(p[0]), v: p[1] } : { t: Date.parse(p.t || p.ts || p.time), v: p.v != null ? p.v : p.value })) : []; };
async function drawBatteryDay() {
  const day = +$('bDay').value || dayStartMs(clock.nowMs());
  const svg = $('bsvg'); svg.innerHTML = '';
  let d;
  try { d = await api.history([AUX.ess, AUX.meter], ['soc', 'power_kw', 'active_power_kw'], isoLocal(day), isoLocal(day + 86400000), '5m'); }
  catch (e) { svg.innerHTML = `<text x="10" y="20" fill="#a3adba" font-size="12">History unavailable: ${esc(e.message)}</text>`; return; }
  const soc = seriesOf(d, AUX.ess, 'soc'), pw = seriesOf(d, AUX.ess, 'power_kw'), gr = seriesOf(d, AUX.meter, 'active_power_kw');
  const W = svg.clientWidth || 300, H = svg.clientHeight || 170, pad = 22;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const X = (t) => pad + ((t - day) / 86400000) * (W - pad - 6), Yp = (v) => H / 2 - (v / 600) * (H / 2 - 10), Ys = (v) => H - 14 - v * (H - 28), Yg = (v) => H - 14 - Math.max(0, v) / 2400 * (H - 28);
  for (let h = 0; h <= 24; h += 6) { el('line', { x1: X(day + h * 3600000), x2: X(day + h * 3600000), y1: 6, y2: H - 14, stroke: 'rgba(255,255,255,.06)' }, svg); el('text', { x: X(day + h * 3600000), y: H - 2, 'font-size': 10, fill: '#6f7a89', 'text-anchor': 'middle' }, svg).textContent = `${String(h).padStart(2, '0')}:00`; }
  for (const p of pw) if (p.v) el('rect', { x: X(p.t), width: Math.max(1, (W - pad) / 288), y: Math.min(Yp(0), Yp(p.v)), height: Math.abs(Yp(p.v) - Yp(0)), fill: p.v > 0 ? 'rgba(123,224,166,.6)' : 'rgba(240,162,58,.7)' }, svg);
  const line = (pts, Y, color, w = 2) => { const v = pts.filter((p) => p.v != null); if (v.length > 1) el('path', { d: v.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`).join(''), stroke: color, 'stroke-width': w, fill: 'none' }, svg); };
  line(gr, Yg, '#1aa3c4', 1.5); line(soc, Ys, '#7be0a6', 2.2);
}

/* ---------------- agents group + agent card ---------------- */
const TRACE = { pe: [], ops: [], mgr: [] };
const FEED = [];
const seenKeys = new Set();
function addTrace(agent, e) {
  const k = agentKey(agent); if (!k) return;
  const key = `${e.inc || ''}|${e.t}|${e.kind}|${(e.text || '').slice(0, 40)}`;
  if (seenKeys.has(k + key)) return; seenKeys.add(k + key);
  TRACE[k].push(e); TRACE[k].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  if (TRACE[k].length > 200) TRACE[k].shift();
  if (openAgent === k) renderAgentCard();
}
function addFeed(agent, text, time, kind) {
  const k = agentKey(agent) || 'sys';
  FEED.unshift({ k, text, time, kind }); if (FEED.length > 40) FEED.pop();
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-agent]'); if (b) { e.preventDefault(); openAgentCard(b.dataset.agent); } });
let openAgent = null;
const KCOL = { TRIGGER: '#e09a1a', THOUGHT: '#8a94a3', ACTION: '#1aa3c4', OBSERVATION: '#3f7fe0', HANDOFF: '#7c5ce0', DECISION: '#2fb36b', RESULT: '#2fb36b' };
function openAgentCard(k) {
  openAgent = k; renderAgentCard(); loadProfile(k);
  $('agCard').classList.add('open'); $('agCard').setAttribute('aria-hidden', 'false'); $('scrim').classList.add('on');
}
function closeAgentCard() { openAgent = null; $('agCard').classList.remove('open'); $('agCard').setAttribute('aria-hidden', 'true'); $('scrim').classList.remove('on'); }
$('scrim').addEventListener('click', closeAgentCard);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && openAgent) { e.stopImmediatePropagation(); closeAgentCard(); } }, true);
function renderAgentCard() {
  const k = openAgent, m = AGENT_META[k]; if (!m) return;
  const a = (store.agents || []).find((x) => agentKey(x.agent_id) === k) || {};
  $('agCard').style.setProperty('--c', m.color);
  $('agHead').innerHTML = `<div class="crew" style="margin:0"><span class="face clay" style="--c:${m.color};width:64px;height:64px">${clay(k)}</span></div><div><h3>${esc(m.name)}</h3><div class="role">${esc(m.role)}</div><div class="role">● ${esc(a.status || 'idle')}${a.current_task ? ' · ' + esc(a.current_task) : ''}</div></div><button class="x" type="button" id="agX" aria-label="Close"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`;
  $('agX').addEventListener('click', closeAgentCard);
  const tr = TRACE[k] || [];
  $('agBody').innerHTML = `<h4 style="margin:14px 0 10px;font-size:12px;color:var(--mute)">Reasoning and actions (ReAct)</h4>` +
    (tr.length ? `<ol class="trace">${tr.map((e) => `<li style="--k:${KCOL[e.kind] || '#8a94a3'}"><div class="mt"><time>${esc(e.t)}</time><span class="k">${esc(e.kind)}</span>${e.inc ? `<span class="fr">${esc(e.inc)}</span>` : ''}${e.to ? `<span class="fr">to ${esc((AGENT_META[agentKey(e.to)] || {}).name || e.to)}</span>` : ''}</div><p>${esc(e.text)}</p>${e.code ? `<pre class="tool">${esc(e.code)}</pre>` : ''}</li>`).join('')}</ol>`
      : '<p class="empty">No steps yet. The platform event stream will fill this in.</p>') +
    `<div id="agProfile">${PROFILES[k] ? profileHTML(PROFILES[k]) : '<p class="empty">Loading this agent\'s profile from solar-agents…</p>'}</div>`;
  const b = $('agBody'); b.scrollTop = b.scrollHeight;
}
// the agent's definition lives in solar-agents (SOUL.md, skills, tools, memory); re-read it each time the card opens
function loadProfile(k) {
  if (!profileLoading[k]) {
    profileLoading[k] = api.agentProfile(k)
      .then((p) => { PROFILES[k] = p; })
      .catch((e) => { PROFILES[k] = null; profileError[k] = e.message; })
      .finally(() => {
        profileLoading[k] = null;
        if (openAgent !== k || !$('agProfile')) return;
        $('agProfile').innerHTML = PROFILES[k] ? profileHTML(PROFILES[k]) : `<p class="empty">Profile unavailable: ${esc(profileError[k] || 'no answer')}</p>`;
      });
  }
}
const PROFILES = {}, profileLoading = {}, profileError = {};
const STEP_KIND = { trigger: 'TRIGGER', thought: 'THOUGHT', action: 'ACTION', observation: 'OBSERVATION', decision: 'DECISION', result: 'RESULT', handoff: 'HANDOFF' };
const toolText = (tc) => (!tc ? '' : typeof tc === 'string' ? tc : `${tc.method || ''} ${tc.path || tc.tool || ''}${tc.params ? '\n' + JSON.stringify(tc.params) : ''}${tc.response_summary ? '\n→ ' + tc.response_summary : ''}`.trim());
async function loadTimelines() {
  for (const inc of store.incidents || []) {
    try {
      const d = await api.incident(inc.incident_id);
      for (const s0 of d.timeline || []) {
        // the platform logs every read (also the dashboard's own) as human action/observation: not an agent step
        if (s0.agent === 'human' && (s0.kind === 'action' || s0.kind === 'observation')) continue;
        const s = { ...s0, ts: s0.ts || s0.time, text: s0.text || (s0.kind === 'status' ? `Incident ${s0.status}` : '') };
        const kind = s.kind === 'handoff' ? 'HANDOFF' : STEP_KIND[s.kind] || String(s.kind || '').toUpperCase();
        const e = { t: tsHHMM(s.ts), ts: Date.parse(s.ts), kind, text: s.text || s.summary || '', code: toolText(s.tool_call), inc: inc.incident_id, to: s.to, key: `${inc.incident_id}|${s.ts}|${s.kind}|${(s.text || '').slice(0, 30)}` };
        addTrace(s.agent, e); if (s.to) addTrace(s.to, { ...e });
      }
    } catch (e) { /* ignore */ }
  }
  if (!FEED.length) {
    const all = [];
    for (const [k, list] of Object.entries(TRACE)) for (const e of list) all.push({ k, ...e });
    all.sort((a, b) => b.ts - a.ts).slice(0, 12).reverse().forEach((e) => addFeed(e.k, e.text, e.t, e.kind));
  }
}
bus.on('ev:incident.step', (ev) => {
  const d = ev.data, t = ev.time ? tsHHMM(ev.time) : hhmm(clock.nowMs());
  const kind = STEP_KIND[d.kind] || String(d.kind || '').toUpperCase();
  addTrace(d.agent, { t, ts: ev.time ? Date.parse(ev.time) : clock.nowMs(), kind, text: d.text, code: toolText(d.tool_call), inc: ev.incident_id, key: 'e' + ev.seq });
  addFeed(d.agent, d.text, t, kind);
});
bus.on('ev:handoff', (ev) => {
  const d = ev.data, t = ev.time ? tsHHMM(ev.time) : hhmm(clock.nowMs());
  const e = { t, ts: ev.time ? Date.parse(ev.time) : clock.nowMs(), kind: 'HANDOFF', text: d.summary || d.type, inc: ev.incident_id, to: d.to, key: 'e' + ev.seq };
  addTrace(d.from, e); addTrace(d.to, { ...e });
  addFeed(d.from, `→ ${(AGENT_META[agentKey(d.to)] || {}).name || d.to}: ${d.summary || d.type}`, t, 'HANDOFF');
});
for (const [type, fmtFn] of Object.entries({
  'task.started': (d) => `${d.task_id} ${String(d.type || '').replace('_', ' ')} started${d.asset_id ? ' · ' + d.asset_id : ''}`,
  'task.completed': (d) => `${d.task_id} completed${d.result && d.result.finding ? ' · finding: ' + d.result.finding : ''}`,
  'approval.requested': (d) => `Approval requested: ${d.summary || d.approval_id}`,
  'approval.decided': (d) => `${d.approval_id} ${d.decision}`,
  'anomaly.detected': (d) => `Anomaly: ${(d.targets || []).length} string(s) below baseline`,
  'ticket.updated': (d) => `Vendor ticket ${d.ticket_id}: ${d.status}`,
  'field.visit': (d) => `Field visit ${d.status}${d.result ? ' · ' + d.result : ''}`,
  'isolation.updated': (d) => `Isolation ${d.target || ''}: ${d.status}`,
})) bus.on('ev:' + type, (ev) => addFeed(type.startsWith('approval') ? 'mgr' : type.startsWith('task') || type.startsWith('field') || type.startsWith('isolation') ? 'ops' : null, fmtFn(ev.data), ev.time ? tsHHMM(ev.time) : '', type));

/* ---------------- 3D plant map: the realistic farm page in dashboard mode ---------------- */
// The farm page (index.html?view=dash) draws the plant with the chips; clicks there come back as vsf:map-select
// and open this page's details panel. src/shared/mapLink.js is the contract.
let map3d = null, mapMode = 'panel';
function ensureMap() {
  if (map3d) return;
  const f = document.createElement('iframe'); f.id = 'mapFrame'; f.title = 'Live 3D plant'; f.src = MAP_SRC;
  $('map').prepend(f);
  const post = (m) => { try { f.contentWindow.postMessage({ type: 'vsf:map', ...m }, location.origin); } catch (e) { /* not loaded yet */ } };
  map3d = {
    frame: f, post,
    setMode: (m) => { mapMode = m; post({ mode: m }); },
    focus: (x) => post({ focus: x }),
    selectString: (b, j) => post({ select: { type: 'string', b, j } }),
    pickType: (t) => post({ select: { type: t } }),
    clear: () => selectOnMap(null),
  };
}
addEventListener('message', (e) => {
  if (e.origin !== location.origin || !map3d || e.source !== map3d.frame.contentWindow || !e.data) return;
  if (e.data.type === 'vsf:map-ready') map3d.post({ mode: mapMode, select: selected, silent: true });
  if (e.data.type === 'vsf:map-select') selectOnMap(selectionForPick(e.data.info, store.incidents, selected?.incidentId));
});
function paintMap() {
  ensureMap();
  const busy = (store.assets || []).find((a) => a.type === 'drone' && a.status === 'busy');
  $('legendDrone').textContent = busy ? `Drone ${busy.asset_id} in the air` : '';
}
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  if (map3d) map3d.setMode(b.dataset.mode);
}));
document.querySelectorAll('[data-focus]').forEach((b) => b.addEventListener('click', () => { if (map3d) map3d.focus(b.dataset.focus); }));
let selected = null, infoSeq = 0;
function selectOnMap(info, notify = true) {
  ensureMap();
  map3d.post({ select: info, silent: true });
  onSelect(info);
  headerStatus();
  if (notify && parent !== window) parent.postMessage({ type: 'vsf:map-select', info }, location.origin);
}
function onSelect(info) {
  infoSeq++;
  selected = info;
  if (!info) { $('info').classList.remove('open'); $('info').setAttribute('aria-hidden', 'true'); return; }
  $('info').classList.add('open'); $('info').setAttribute('aria-hidden', 'false'); $('hint3d').hidden = true;
  if (info.type === 'string') { chartInv = info.b + 1; $('cInvBtn').textContent = invId(chartInv); if (cView === 'inv') drawChart(); }
  if (info.type === 'inverter') { chartInv = info.b + 1; $('cInvBtn').textContent = invId(chartInv); if (cView === 'inv') drawChart(); }
  renderInfo();
}
$('iClose').addEventListener('click', () => { selectOnMap(null); });
$('iAsk').addEventListener('click', () => {
  const s = selected; if (!s) return;
  const what = s.type === 'string' ? strId(s.b + 1, s.j + 1) : s.type === 'inverter' ? invId(s.b + 1) : s.type === 'ess' ? 'the battery' : s.type === 'meter' ? 'the grid meter' : s.type === 'emi' ? 'the weather station' : 'the drone';
  // chat with the agents is Helio's Agents tab: hand it the question
  if (window.parent !== window) window.parent.postMessage({ type: 'vsf:ask-agent', agent: agentKey(s.assignee) || (s.incidentId || s.type === 'string' || s.type === 'inverter' ? 'pe' : 'mgr'), text: `What's going on with ${s.incidentId || s.targets?.length ? selectionLabel(s) : what}?` }, location.origin);
});
async function renderInfo() {
  const s = selected; if (!s) return;
  const my = ++infoSeq;
  const pill = (txt, c) => { $('iPill').textContent = txt; $('iPill').style.setProperty('--pc', c); };
  if (s.type === 'incident') {
    $('iKind').textContent = 'Incident'; $('iName').textContent = s.incidentId;
    pill(s.status || 'Status unavailable', 'var(--warn)'); $('iBody').textContent = selectionLabel(s); return;
  }
  if (s.type === 'string') {
    const id = strId(s.b + 1, s.j + 1), d = (store.strings[invId(s.b + 1)] || []).find((x) => x.string_id === id) || {};
    $('iKind').textContent = 'String · 22 × 580 W'; $('iName').textContent = id;
    const tone = { low: ['Below own baseline', '#f0a23a'], zero: ['No current', '#ff5d5d'], no_data: ['No data', '#8a94a3'] }[d.status] || ['Normal', '#3fbf7f'];
    pill(tone[0], tone[1]);
    const r = stringRatio(d);
    $('iBody').innerHTML = `<div class="big"><b>${pct(r)}</b><span>of its own 14-day baseline</span></div><div class="bar"><i style="width:${Math.min(100, (r || 0) * 100)}%;background:${tone[1]}"></i></div>
      <div class="kvl"><div>Current<b>${fmt(d.current_a, 2)} A</b></div><div>Voltage<b>${fmt(d.voltage_v, 0)} V</b></div><div>vs peers now<b>${pct(d.peer_ratio)}</b></div><div>Lost today<b>${fmt(d.est_loss_today_kwh, 1)} kWh</b></div></div>
      ${d.low_since ? `<p class="smp">Low since ${esc(tsHHMM(d.low_since))}${d.comparable === false ? ' · not comparable right now' : ''}</p>` : ''}
      ${d.optimizer_count ? '<h4 style="margin:10px 0 2px;font-size:11.5px;color:var(--mute)">Modules (optimizers)</h4><div class="mstrip" id="mstrip"><span class="smp">Loading…</span></div><div id="mdet"></div>' : ''}`;
    if (d.optimizer_count) {
      let opts = [];
      try { opts = items(await api.optimizers(id)); } catch (e) { if (my === infoSeq) $('mstrip').innerHTML = `<span class="smp">Unavailable: ${esc(e.message)}</span>`; return; }
      if (my !== infoSeq) return;
      if (!opts.length) { $('mstrip').innerHTML = '<span class="smp">Optimizers are off (no light).</span>'; return; }
      $('mstrip').innerHTML = opts.map((o) => { const m = o.position || o.module, h = Math.max(0, Math.min(1, (o.temp_delta_c || 0) / 18)); return `<button type="button" data-m="${m}" style="background:${o.status === 'disconnected' ? '#3a4556' : `hsl(${Math.round(210 - h * 200)} ${55 + h * 35}% ${30 + h * 22}%)`}" title="M${m}">${m}</button>`; }).join('');
      const pick = (m) => { const o = opts.find((x) => (x.position || x.module) === m); if (!o) return; $('mdet').innerHTML = `<div class="kvl"><div>M${String(m).padStart(2, '0')} output<b>${fmt(o.output_power_w, 0)} W</b></div><div>vs string<b>${pct(o.peer_ratio)}</b></div><div>Temperature<b>${fmt(o.temp_c, 1)} °C</b></div><div>vs string<b>${o.temp_delta_c >= 0 ? '+' : ''}${fmt(o.temp_delta_c, 1)} °C</b></div></div>`; $('mstrip').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.m === m))); };
      $('mstrip').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => pick(+b.dataset.m)));
      const requested = opts.find(o => (o.position || o.module) === s.module);
      pick(requested ? s.module : opts.reduce((a, b) => ((b.temp_delta_c || 0) > (a.temp_delta_c || 0) ? b : a)).position);
    }
  } else if (s.type === 'inverter') {
    const id = invId(s.b + 1), d = store.inverters[id] || {}, st = invState(d), list = store.strings[id] || [];
    const low = list.filter((x) => x.status === 'low' || x.status === 'zero').length;
    $('iKind').textContent = 'Inverter · 185 kW · 18 strings'; $('iName').textContent = id;
    pill(STATE_LABEL[st] || st, st === 'grid_connected' ? '#3fbf7f' : st === 'comm_lost' ? '#8a94a3' : '#f0a23a');
    $('iBody').innerHTML = `<div class="big"><b>${fmt(d.ac_power_kw, 1)}</b><span>kW AC</span></div><div class="bar"><i style="width:${Math.min(100, ((d.ac_power_kw || 0) / 185) * 100)}%;background:#f5a623"></i></div>
      <div class="kvl"><div>DC in<b>${fmt(d.dc_power_kw, 1)} kW</b></div><div>Efficiency<b>${d.efficiency == null ? '—' : (d.efficiency * 100).toFixed(1) + '%'}</b></div><div>Internal temp<b>${fmt(d.internal_temp_c, 1)} °C</b></div><div>Energy today<b>${fmt(d.energy_today_kwh, 0)} kWh</b></div></div>
      <p class="smp">${low ? `${low} string(s) below baseline` : 'All strings normal'} · data ${esc(tsHHMM(d.as_of))}</p>`;
  } else if (s.type === 'ess') {
    const e = store.ess || {};
    $('iKind').textContent = 'Battery · 1 MWh / 500 kW'; $('iName').textContent = AUX.ess;
    pill(e.mode || '—', '#7be0a6');
    $('iBody').innerHTML = `<div class="big"><b>${e.soc == null ? '—' : Math.round(e.soc * 100) + '%'}</b><span>state of charge</span></div><div class="kvl"><div>Power<b>${fmt(e.power_kw, 0)} kW</b></div><div>Health<b>${e.soh == null ? '—' : Math.round(e.soh * 100) + '%'}</b></div></div><p class="smp">A charging step at 10:30 lowers grid export by about 250 kW. That is the schedule, not a fault.</p>`;
  } else if (s.type === 'meter') {
    const m = store.meter || {};
    $('iKind').textContent = 'Grid meter · 11 kV'; $('iName').textContent = AUX.meter;
    pill(m.active_power_kw >= 0 ? 'Exporting' : 'Importing', '#1aa3c4');
    $('iBody').innerHTML = `<div class="big"><b>${fmt(Math.abs(m.active_power_kw), 0)}</b><span>kW ${m.active_power_kw >= 0 ? 'to the grid' : 'from the grid'}</span></div><div class="kvl"><div>Export today<b>${fmt(m.export_energy_today_kwh, 0)} kWh</b></div><div>Power factor<b>${fmt(m.power_factor, 3)}</b></div></div>`;
  } else if (s.type === 'emi') {
    const e = store.emi || {}, w = store.weather || {};
    $('iKind').textContent = 'Environmental monitor · weather station'; $('iName').textContent = AUX.emi;
    pill(String(w.condition || 'online').replace('_', ' '), '#f5a623');
    const dirTxt = e.wind_direction_deg == null ? '' : ' ' + ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(e.wind_direction_deg / 45) % 8];
    $('iBody').innerHTML = `<div class="big"><b>${fmt(e.irradiance_w_m2, 0)}</b><span>W/m² on the module plane</span></div><div class="bar"><i style="width:${Math.min(100, ((e.irradiance_w_m2 || 0) / 1000) * 100)}%;background:#f5a623"></i></div>
      <div class="kvl"><div>Today<b>${fmt(e.irradiation_today_kwh_m2, 2)} kWh/m²</b></div><div>Module temp<b>${fmt(e.module_temp_c, 1)} °C</b></div><div>Ambient<b>${fmt(e.ambient_temp_c, 1)} °C</b></div><div>Humidity<b>${w.humidity_pct == null ? '—' : w.humidity_pct + '%'}</b></div><div>Wind<b>${fmt(e.wind_speed_m_s, 1)} m/s${dirTxt}</b></div><div>Cloud · rain<b>${w.cloud_pct == null ? '—' : w.cloud_pct + '%'} · ${fmt(w.rain_mm, 1)} mm</b></div></div>
      <p class="smp">Every string and inverter is judged against this station's sunlight. Data ${esc(tsHHMM(e.as_of))}.</p>`;
  } else {
    $('iKind').textContent = 'Drone'; $('iName').textContent = 'Drone'; pill('In the air', '#4cc3dd'); $('iBody').innerHTML = '<p class="smp">See the Drone &amp; thermal card for the result.</p>';
  }
}

/* ---------------- chart: power & sunlight / inverter strings / 14 days ---------------- */
let cView = 'plant', chartInv = 9;
document.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => {
  cView = b.dataset.v; document.querySelectorAll('[data-v]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); drawChart();
}));
$('cDay').addEventListener('change', drawChart);
function fillDays() {
  const now = clock.nowMs(); if (now == null) return;
  const today = dayStartMs(now), start = Date.parse('2026-09-01T00:00:00+08:00');
  for (const sel of [$('cDay'), $('bDay')]) {
    const cur = sel.value;
    const opts = [];
    for (let d = today, n = 0; d >= start && n < 120; d -= 86400000, n++) opts.push(`<option value="${d}">${n === 0 ? 'Today · ' : n === 1 ? 'Yesterday · ' : ''}${dayLabel(d + 3600000)}</option>`);
    const html = opts.join('');
    if (sel.dataset.today !== String(today)) { sel.innerHTML = html; sel.dataset.today = String(today); if (cur && opts.some((o) => o.includes(`"${cur}"`))) sel.value = cur; }
  }
}
let chartSeq = 0;
async function drawChart() {
  fillDays();
  const my = ++chartSeq, svg = $('csvg'), day = +$('cDay').value || dayStartMs(clock.nowMs());
  $('cDay').hidden = cView === 'days';
  const W = svg.clientWidth || 400, H = svg.clientHeight || 200, padL = 36, padB = 18;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const clear = () => { svg.innerHTML = ''; };
  const X = (t) => padL + ((t - day) / 86400000) * (W - padL - 8);
  const axisT = () => { for (let h = 0; h <= 24; h += 3) { el('line', { x1: X(day + h * 3600000), x2: X(day + h * 3600000), y1: 4, y2: H - padB, stroke: 'rgba(255,255,255,.06)' }, svg); el('text', { x: X(day + h * 3600000), y: H - 4, 'font-size': 10, fill: '#6f7a89', 'text-anchor': 'middle' }, svg).textContent = String(h).padStart(2, '0'); } };
  const path = (pts, Y, color, w = 2, dash) => { let d = '', pen = false, prev = null; for (const p of pts) { if (p.v == null || (prev && p.t - prev > 1200000)) { pen = false; } if (p.v != null) { d += `${pen ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`; pen = true; prev = p.t; } } if (d) el('path', { d, stroke: color, 'stroke-width': w, fill: 'none', ...(dash ? { 'stroke-dasharray': dash } : {}) }, svg); };
  try {
    if (cView === 'plant') {
      $('ctitle').textContent = 'Power and sunlight';
      const d = await api.history([CFG.plantId, AUX.emi], ['ac_power_kw', 'irradiance_w_m2'], isoLocal(day), isoLocal(day + 86400000), '5m');
      if (my !== chartSeq) return; clear(); axisT();
      const ac = seriesOf(d, CFG.plantId, 'ac_power_kw'), irr = seriesOf(d, AUX.emi, 'irradiance_w_m2');
      const Y = (v) => H - padB - (v / CAP_AC) * (H - padB - 8), Yi = (v) => H - padB - (v / 1100) * (H - padB - 8);
      for (let k = 0; k <= 4; k++) el('text', { x: padL - 4, y: Y((CAP_AC * k) / 4) + 3, 'font-size': 9.5, fill: '#6f7a89', 'text-anchor': 'end' }, svg).textContent = Math.round((CAP_AC * k) / 4);
      if (ac.length) el('path', { d: `M${X(ac[0].t)} ${Y(0)}` + ac.filter((p) => p.v != null).map((p) => `L${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`).join('') + `L${X(ac[ac.length - 1].t)} ${Y(0)}Z`, fill: 'rgba(245,166,35,.16)' }, svg);
      path(irr, Yi, '#4cc3dd', 1.4, '3 3'); path(ac, Y, '#f5a623', 2.2);
      $('clegend').innerHTML = '<span><i style="background:#f5a623"></i>Plant AC power (kW)</span><span><i style="background:#4cc3dd"></i>Irradiance (W/m², right scale 0–1,100)</span>';
      $('csrc').innerHTML = '<b>GET /history?ids=INV-01…INV-12,EMI-01&amp;metrics=ac_power_kw,irradiance_w_m2&amp;interval=5m</b> (plant = sum of inverters)';
      hover(svg, ac, X, Y, (p) => `${hhmm(p.t)} · ${fmt(p.v, 0)} kW`);
    } else if (cView === 'inv') {
      const iid = invId(chartInv);
      $('ctitle').textContent = `${iid} string currents`;
      const ids = Array.from({ length: N_STR }, (_, j) => strId(chartInv, j + 1));
      const d = await api.history(ids, ['current_a'], isoLocal(day), isoLocal(day + 86400000), '5m');
      if (my !== chartSeq) return; clear(); axisT();
      const all = ids.map((id) => seriesOf(d, id, 'current_a'));
      const max = Math.max(4, ...all.flat().map((p) => p.v || 0)) * 1.08;
      const Y = (v) => H - padB - (v / max) * (H - padB - 8);
      for (let k = 0; k <= 4; k++) el('text', { x: padL - 4, y: Y((max * k) / 4) + 3, 'font-size': 9.5, fill: '#6f7a89', 'text-anchor': 'end' }, svg).textContent = ((max * k) / 4).toFixed(1);
      const lowIds = new Set((store.strings[iid] || []).filter((s) => s.status === 'low' || s.status === 'zero').map((s) => s.string_id));
      all.forEach((pts, j) => { if (!lowIds.has(ids[j])) path(pts, Y, 'rgba(61,100,180,.55)', 1.1); });
      all.forEach((pts, j) => { if (lowIds.has(ids[j])) path(pts, Y, '#ffb03a', 1.8); });
      $('clegend').innerHTML = `<span><i style="background:#3d64b4"></i>Normal strings</span><span><i style="background:#ffb03a"></i>Below baseline now${lowIds.size ? ` (${[...lowIds].map((x) => x.slice(-4)).join(', ')})` : ''}</span><span>A (amps)</span>`;
      $('csrc').innerHTML = `<b>GET /history?ids=${iid}.PV01…PV18&amp;metrics=current_a&amp;interval=5m</b>`;
    } else {
      $('ctitle').textContent = 'Energy, last 14 days';
      const now = clock.nowMs();
      const d = await api.energy(dateKey(now - 14 * 86400000), dateKey(now), '1d');
      if (my !== chartSeq) return; clear();
      const rows = items(d).slice(-14);
      const max = Math.max(1, ...rows.map((r) => r.energy_kwh || 0)) * 1.1;
      const bw = (W - padL - 8) / Math.max(1, rows.length);
      const Y = (v) => H - padB - (v / max) * (H - padB - 8);
      for (let k = 0; k <= 4; k++) el('text', { x: padL - 4, y: Y((max * k) / 4) + 3, 'font-size': 9.5, fill: '#6f7a89', 'text-anchor': 'end' }, svg).textContent = Math.round((max * k) / 4 / 100) / 10 + 'k';
      rows.forEach((r, i) => {
        const x = padL + i * bw + 3, isToday = i === rows.length - 1;
        el('rect', { x, y: Y(r.energy_kwh || 0), width: bw - 6, height: Math.max(0, H - padB - Y(r.energy_kwh || 0)), rx: 3, fill: isToday ? 'rgba(245,166,35,.45)' : '#f5a623' }, svg);
        el('text', { x: x + (bw - 6) / 2, y: H - 4, 'font-size': 9.5, fill: '#6f7a89', 'text-anchor': 'middle' }, svg).textContent = String(r.period || '').slice(8, 10);
      });
      $('clegend').innerHTML = `<span><i style="background:#f5a623"></i>Energy per day (kWh)</span><span><i style="background:rgba(245,166,35,.45)"></i>Today so far</span>`;
      $('csrc').innerHTML = '<b>GET /plants/{id}/energy?interval=1d</b>';
    }
  } catch (e) { if (my === chartSeq) { clear(); el('text', { x: 12, y: 24, fill: '#a3adba', 'font-size': 12 }, svg).textContent = `Chart unavailable: ${e.message}`; } }
}
function hover(svg, pts, X, Y, label) {
  const tip = $('ctip'), fig = $('cfig');
  svg.onmousemove = (e) => {
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left;
    let best = null; for (const p of pts) if (p.v != null && (!best || Math.abs(X(p.t) - x) < Math.abs(X(best.t) - x))) best = p;
    if (!best) return; tip.textContent = label(best); tip.style.left = X(best.t) + 'px'; tip.style.top = Y(best.v) + 'px'; tip.style.opacity = 1;
  };
  svg.onmouseleave = () => { tip.style.opacity = 0; };
}

/* ---------------- drone & thermal ---------------- */
let vMode = 'rgb', vTask = null, vOpts = null;
$('vRgb').addEventListener('click', () => { vMode = 'rgb'; $('vRgb').setAttribute('aria-pressed', 'true'); $('vIr').setAttribute('aria-pressed', 'false'); drawDrone(); });
$('vIr').addEventListener('click', () => { vMode = 'ir'; $('vIr').setAttribute('aria-pressed', 'true'); $('vRgb').setAttribute('aria-pressed', 'false'); drawDrone(); });
const droneTasks = new Map();
async function collectDroneTasks() {
  const ids = new Set();
  for (const t of Object.values(store.tasks)) if (t.type === 'drone_inspection') ids.add(t.task_id);
  for (const inc of store.incidents || []) for (const id of (inc.linked && inc.linked.tasks) || []) ids.add(id);
  for (const id of ids) {
    if (droneTasks.has(id) && droneTasks.get(id).status === 'completed') continue;
    try { const t = await api.task(id); if (t && (t.type === 'drone_inspection' || !t.type)) droneTasks.set(id, t); } catch (e) { /* not found */ }
  }
  renderClips();
}
function renderClips() {
  const list = [...droneTasks.values()].sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
  if (!vTask && list.length) vTask = list[0].task_id;
  $('clips').innerHTML = list.map((t) => `<button type="button" class="quickd" data-task="${esc(t.task_id)}" aria-pressed="${t.task_id === vTask}" style="padding:5px 9px;border-radius:9px;border:1px solid var(--line);background:${t.task_id === vTask ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.04)'};font-size:11.5px;cursor:pointer;color:inherit;white-space:nowrap">${esc(t.task_id)} · ${esc(String(t.started_at || '').slice(5, 10).replace('-', '/'))} ${esc(tsHHMM(t.started_at))}${t.mode === 'thermal' ? ' · IR' : ''}</button>`).join('');
  $('clips').querySelectorAll('[data-task]').forEach((b) => b.addEventListener('click', () => { vTask = b.dataset.task; vOpts = null; renderClips(); drawDrone(); }));
  drawDrone();
}
async function drawDrone() {
  const t = droneTasks.get(vTask);
  const cv = $('vcv'), vid = $('vvid'), img = $('vimg');
  if (!t) { $('vMeta').textContent = 'no flight yet'; $('vFind').textContent = ''; paintCanvas(null); return; }
  const r = t.result || {};
  $('vMeta').textContent = `${t.task_id} · ${t.asset_id || ''} · ${tsHHMM(t.started_at)}${t.completed_at ? '–' + tsHHMM(t.completed_at) : ''}`;
  $('vFind').textContent = t.status !== 'completed' ? 'In the air…' : `Finding: ${String(r.finding || '—').replace('_', ' ')}${r.coverage != null ? ` · ${Math.round(r.coverage * 100)}% coverage` : ''}${hotspotCount(r) ? ` · ${hotspotCount(r)} hotspot(s)` : ''}`;
  const media = (r.media || []).find((m) => m.url && (vMode === 'ir' ? /ir|therm/i.test(m.kind || m.media_id || '') || m.type === 'image' : true));
  vid.hidden = img.hidden = true; cv.hidden = false;
  if (media) {
    if (media.type === 'video') { vid.src = media.url; vid.hidden = false; cv.hidden = true; vid.play().catch(() => {}); return; }
    img.src = media.url; img.hidden = false; cv.hidden = true; return;
  }
  // no media attached: draw the inspected strings from live data
  const targets = (t.targets || []).map(normId);
  const str = targets.map(parseStr).filter(Boolean);
  if (vMode === 'ir' && str.length && str[0].inv === 12 && !vOpts) {
    try { vOpts = items(await api.optimizers(strId(12, str[0].pv))); } catch (e) { vOpts = []; }
  }
  paintCanvas({ t, r, str });
}
function paintCanvas(ctx) {
  const cv = $('vcv'), w = cv.clientWidth || 300, h = cv.clientHeight || 160;
  cv.width = w * devicePixelRatio; cv.height = h * devicePixelRatio;
  const g = cv.getContext('2d'); g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  g.fillStyle = '#0b0f15'; g.fillRect(0, 0, w, h);
  if (!ctx) { g.fillStyle = '#6f7a89'; g.font = '12px Inter, sans-serif'; g.fillText('Drone results appear here after a flight.', 14, h / 2); return; }
  const { r, str } = ctx;
  const rows = Math.max(1, Math.min(6, str.length || 1)), cols = 22;
  const gx = 74, cw = (w - gx - 10) / cols, rh = Math.min(28, (h - 30) / rows);
  const hot = new Set(hotspotList(r).map((x) => `${normId(x.string_id)}|${x.module_idx}`));
  for (let i = 0; i < rows; i++) {
    const p = str[i] || { inv: 0, pv: 0 }, sid = p.inv ? strId(p.inv, p.pv) : '';
    for (let m = 1; m <= cols; m++) {
      const x = gx + (m - 1) * cw, y = 10 + i * (rh + 4);
      if (vMode === 'ir') {
        let d = 0;
        const o = vOpts && p.inv === 12 ? vOpts.find((q) => (q.position || q.module) === m) : null;
        if (o) d = o.temp_delta_c || 0; else if (hot.has(`${sid}|${m}`)) d = 18;
        const k = Math.max(0, Math.min(1, (d + 3) / 21));
        g.fillStyle = `hsl(${Math.round(250 - k * 245)} 85% ${22 + k * 40}%)`;
      } else {
        g.fillStyle = '#2b4a86';
      }
      g.fillRect(x, y, cw - 2, rh);
      if (vMode === 'rgb' && r.finding === 'soiling') { g.fillStyle = `rgba(233,207,152,${0.25 + (r.coverage || 0.6) * 0.45})`; g.fillRect(x, y, cw - 2, rh); }
      if (vMode === 'rgb' && r.finding === 'shading') { g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(x, y, (cw - 2) * (m < 8 ? 1 : 0.2), rh); }
      if (hot.has(`${sid}|${m}`)) { g.strokeStyle = '#ff5d5d'; g.lineWidth = 2; g.strokeRect(x - 1, y - 1, cw, rh + 2); }
    }
    g.fillStyle = '#a3adba'; g.font = '10px "JetBrains Mono", monospace'; g.fillText(sid.replace('INV-', ''), 8, 10 + i * (rh + 4) + rh / 2 + 3);
  }
  g.fillStyle = 'rgba(255,255,255,.5)'; g.font = '10px Inter, sans-serif';
  g.fillText(vMode === 'ir' ? 'Thermal view from optimizer temperatures' : 'Visual view reconstructed from the inspection result', 12, h - 6);
}
bus.on('ev:task.started', (ev) => { if (ev.data.type === 'drone_inspection') { droneTasks.set(ev.data.task_id, { ...ev.data, started_at: ev.time }); vTask = ev.data.task_id; vOpts = null; renderClips(); } });
bus.on('ev:task.completed', (ev) => { if (ev.data.type === 'drone_inspection') { droneTasks.set(ev.data.task_id, { ...(droneTasks.get(ev.data.task_id) || {}), ...ev.data, completed_at: ev.time, status: 'completed' }); vTask = ev.data.task_id; vOpts = null; renderClips(); } paintMap(); });

/* ---------------- sky & site ---------------- */
function paintSky() {
  const e = store.emi || {}, w = store.weather || {};
  $('e1').textContent = fmt(e.irradiance_w_m2, 0);
  $('e2').textContent = e.module_temp_c == null ? '—' : `${fmt(e.module_temp_c, 1)} °C`;
  $('e3').textContent = `${e.ambient_temp_c == null ? '—' : fmt(e.ambient_temp_c, 1) + ' °C'} · ${w.humidity_pct == null ? '—' : w.humidity_pct + '%'}`;
  $('e4').textContent = e.wind_speed_m_s == null ? '—' : `${fmt(e.wind_speed_m_s, 1)} m/s`;
  $('e5').textContent = `Wind · ${e.wind_direction_deg == null ? '—' : e.wind_direction_deg + '°'}${w.gust_m_s ? ` · gust ${fmt(w.gust_m_s, 1)}` : ''}`;
  $('wArr').style.transform = `rotate(${(e.wind_direction_deg || 0) + 180}deg)`;
  const cond = String(w.condition || '—').replace('_', ' ');
  $('wxCond').textContent = `${cond}${w.rain_mm ? ` · ${w.rain_mm} mm` : w.cloud_pct != null ? ` · ${w.cloud_pct}% cloud` : ''}`;
  $('wxCond').title = `visibility ${fmt(w.visibility_km, 0)} km · gust ${fmt(w.gust_m_s, 1)} m/s`;
  drawSun();
}
function drawSun() {
  const s = $('sun'); s.innerHTML = '';
  const ms = clock.nowMs(); if (ms == null) return;
  const lat = (store.plant && store.plant.latitude) || 3.03;
  const t = localParts(ms), hour = t.h + t.mi / 60;
  // simple day arc 07:05–19:10 (Selangor, December); position from plant time
  const rise = 7.1, set = 19.15, k = (hour - rise) / (set - rise);
  el('path', { d: 'M10 86 Q130 -20 250 86', stroke: 'rgba(255,255,255,.15)', 'stroke-width': 1.5, fill: 'none', 'stroke-dasharray': '3 4' }, s);
  el('line', { x1: 0, x2: 260, y1: 86, y2: 86, stroke: 'rgba(255,255,255,.12)' }, s);
  for (const [x, txt] of [[10, '07:06'], [250, '19:09']]) el('text', { x, y: 95, 'font-size': 9, fill: '#6f7a89', 'text-anchor': 'middle' }, s).textContent = txt;
  if (k >= 0 && k <= 1) {
    const x = 10 + 240 * k, y = (1 - k) * (1 - k) * 86 + 2 * (1 - k) * k * -20 + k * k * 86;
    const irr = (store.emi || {}).irradiance_w_m2 || 0;
    el('circle', { cx: x, cy: y, r: 14, fill: 'rgba(255,207,128,.25)' }, s);
    el('circle', { cx: x, cy: y, r: 7, fill: irr > 300 ? '#ffd76a' : '#c9b48a' }, s);
  } else el('text', { x: 130, y: 60, 'font-size': 11, fill: '#6f7a89', 'text-anchor': 'middle' }, s).textContent = 'Night';
  void lat;
}
function paintForecast() {
  const f = store.forecast || [];
  $('fc').innerHTML = f.slice(0, 6).map((x) => {
    const rp = x.rain_probability != null ? x.rain_probability : (x.rain_prob != null ? x.rain_prob / 100 : null);
    const cc = x.cloud_cover != null ? x.cloud_cover : (x.cloud_pct != null ? x.cloud_pct / 100 : null);
    return `<div title="cloud ${cc == null ? '—' : Math.round(cc * 100) + '%'}"><span>${esc(tsHHMM(x.time || x.valid_at))}</span><b>${rp == null ? '—' : Math.round(rp * 100) + '%'}</b><span class="rp"><i style="width:${Math.round((rp || 0) * 100)}%"></i></span><span>${cc >= 0.7 ? '☁' : cc >= 0.3 ? '⛅' : '☀'}</span></div>`;
  }).join('') || '<span class="empty">No forecast</span>';
}

/* ---------------- alarms & findings ---------------- */
const SEV = { critical: 'var(--bad)', major: 'var(--bad)', minor: 'var(--warn)', warning: 'var(--warn)' };
let anomalies = [];
let anomalyRequest = 0;
async function loadAnomalies() {
  const request = ++anomalyRequest;
  try {
    const rows = items(await api.anomalies());
    if (request === anomalyRequest) { anomalies = rows; paintEvents(); }
  } catch { /* Alarm and incident rows remain available. */ }
}
function paintEvents() {
  const alarms = store.alarms || [], inc = openIncidents();
  $('aN').textContent = alarms.length; $('aN').style.color = alarms.length ? 'var(--bad)' : 'var(--ok)';
  $('fN').textContent = inc.length;
  const rows = [
    ...alarms.map((a) => ({ c: SEV[a.severity] || 'var(--warn)', t: `${a.device_id} · ${a.name}`, s: a.cause || a.severity, time: tsHHMM(a.raised_at), click: selectionForPick(equipmentInfo(normId(a.device_id)), inc, selected?.incidentId) })),
    ...anomalies.map(a => ({ c: 'var(--warn)', t: a.rule || 'Anomaly', s: [a.anomaly_id, ...(a.targets || [])].join(' · '), time: tsHHMM(a.detected_at), click: caseSelection(inc.find(i => i.incident_id === a.incident_id) || { ...a, status: '' }) })),
    ...inc.map((i) => { const m = AGENT_META[agentKey(i.assignee)]; return { c: m ? m.color : 'var(--warn)', t: i.title, s: `${i.incident_id} · ${String(i.status || '').replace('_', ' ')}${m ? ' · ' + m.name : ''}`, time: tsHHMM(i.updated_at || i.created_at), click: caseSelection(i) }; }),
  ];
  $('evl').innerHTML = rows.length ? rows.map((r, n) => `<li class="${r.click ? 'click' : ''}" data-n="${n}"><i style="background:${r.c}"></i><span>${esc(r.t)}<small>${esc(r.s)}</small></span><time class="mono">${esc(r.time)}</time></li>`).join('') : '<li><i style="background:var(--ok)"></i><span>No active alarms or open incidents</span><time></time></li>';
  $('evl').querySelectorAll('li.click').forEach((li) => li.addEventListener('click', () => {
    selectOnMap(rows[+li.dataset.n].click);
  }));
}

/* ---------------- vendor tickets, field visits, approvals ---------------- */
function paintTickets() {
  const list = store.tickets || [];
  $('tkN').textContent = list.length ? `${list.filter((t) => t.status !== 'closed').length} open` : '';
  $('tk').innerHTML = list.length ? list.map((t) => {
    const steps = [{ ts: t.opened_at, text: `Ticket opened with ${t.vendor_name || t.vendor_id}`, done: true }];
    for (const r of t.replies || []) steps.push({ ts: r.ts, text: r.text, done: true });
    if (t.isolation) steps.push({ ts: t.isolation.at, text: `Isolation ${t.isolation.target}: ${t.isolation.status.replace('_', ' ')}`, done: t.isolation.status !== 'pending_approval', now: t.isolation.status === 'pending_approval' });
    if (t.visit) steps.push({ ts: t.visit.at, text: `${t.visit.who || 'Technician'} ${t.visit.status}${t.visit.result ? ' · ' + t.visit.result : ''}`, done: t.visit.status === 'completed', now: t.visit.status === 'arrived' });
    const lastReply = (t.replies || []).slice(-1)[0];
    if (t.status !== 'closed' && !t.visit && lastReply && lastReply.visit_at) steps.push({ ts: lastReply.visit_at, text: 'Technician visit scheduled', next: true });
    steps.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    return `<div class="tkt"><div class="th"><b>${esc(t.ticket_id)}</b><span>${esc(normId(t.asset_id))}</span><span class="st" data-s="${esc(t.status)}">${esc(t.status)}</span></div><p>${esc(t.symptom || '')}</p>
      <ol class="tl">${steps.map((s) => `<li class="${s.next ? 'next' : s.now ? 'now' : s.done ? 'done' : ''}"><time>${esc(String(s.ts || '').slice(5, 10).replace('-', '/'))}<br>${esc(tsHHMM(s.ts))}</time><i></i><span>${esc(s.text)}</span></li>`).join('')}</ol></div>`;
  }).join('') : '<p class="empty">No vendor tickets.</p>';
}
function paintApprovals() {
  const list = store.approvals || [];
  $('appr').innerHTML = list.map((a) => `<div class="appr"><b>${esc(a.approval_id)}</b> · ${esc(a.summary || '')}${a.cost != null ? ` · cost ${money(a.cost)}` : ''}${a.payback_days ? ` · payback ~${a.payback_days} days` : ''}<div class="smp" style="color:var(--mute);font-size:11.5px;margin-top:4px">Waiting for the Farm Manager. You can decide as the operator.</div><div class="ab"><button type="button" data-ap="${esc(a.approval_id)}" data-d="approve">Approve</button><button type="button" data-ap="${esc(a.approval_id)}" data-d="reject">Reject</button></div></div>`).join('');
  $('appr').querySelectorAll('[data-ap]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api.decideApproval(b.dataset.ap, b.dataset.d, 'Decided by the owner in the Command Centre'); refreshers.approvals(); }
    catch (e) { b.disabled = false; alert(`Could not send the decision: ${e.message}`); }
  }));
}

/* ---------------- past cases (weekly review) ---------------- */
let cases = [];
const CAUSE_WORDS = { soiling: /soil|dust|clean/i, shading: /shad|tree|billboard/i, crack: /crack|hotspot|module/i, fan: /fan|temp/i, comm: /comm|data missing|logger/i, open: /open circuit|connector/i };
function similarTo(c) {
  const out = [];
  for (const inc of openIncidents()) {
    const text = `${inc.title} ${(inc.hypotheses || []).map((h) => h.cause).join(' ')}`;
    for (const re of Object.values(CAUSE_WORDS)) if (re.test(text) && re.test(`${c.title} ${c.root_cause} ${c.symptom}`)) { out.push(inc.incident_id); break; }
  }
  return out;
}
async function loadCases() { try { cases = items(await api.incidents({ source: 'historical' })); } catch (e) { cases = []; } paintCases(); }
function paintCases() {
  $('cases').innerHTML = cases.length ? cases.map((c) => {
    const sim = similarTo(c);
    return `<li><details><summary><b>${esc(c.title)}${sim.length ? `<span class="sim">like ${esc(sim.join(', '))}</span>` : ''}</b><span>${esc(String(c.opened_at || '').slice(5, 10).replace('-', '/'))} · ${esc(c.incident_id)} · loss ${fmt(c.loss_kwh, 0)} kWh · ${money(c.cost)}</span></summary>
      <p><b>Symptom</b> ${esc(c.symptom || '')}</p><p><b>Cause</b> ${esc(c.root_cause || '')}</p><p><b>Fix</b> ${esc(c.resolution || '')}</p></details></li>`;
  }).join('') : '<li class="empty">No past cases.</li>';
}


/* ---------------- wiring ---------------- */
function refreshAllViews() { paintPower(); paintBattery(); paintSky(); paintForecast(); paintEvents(); paintTickets(); paintApprovals(); headerStatus(); paintMap(); drawChart(); if (bView === 'day') drawBatteryDay(); }
bus.on('store:realtime', () => { paintPower(); headerStatus(); });
bus.on('store:telemetry', () => { paintBattery(); paintSky(); paintMap(); fillDays(); if (selected) renderInfo(); });
bus.on('store:forecast', paintForecast);
bus.on('store:alarms', () => { paintEvents(); headerStatus(); });
bus.on('store:incidents', () => { loadAnomalies(); paintEvents(); headerStatus(); paintCases(); loadTimelines(); collectDroneTasks(); });
bus.on('store:tickets', paintTickets);
bus.on('store:approvals', paintApprovals);
bus.on('store:agents', () => { if (openAgent) renderAgentCard(); });
bus.on('store:assets', () => { paintMap(); collectDroneTasks(); });
bus.on('store:plant', (p) => { if (p && p.capacity_kwp) $('plantSub').textContent = `${fmt(p.capacity_kwp / 1000, 2)} MWp · 12 × 185 kW inverters · 216 strings · 1 MWh ESS${p.address ? ' · ' + p.address : ''}`; });
// re-draw curves after a tick (new point) or after an action rewrote data
let chartTimer = null;
const redrawSoon = () => { clearTimeout(chartTimer); chartTimer = setTimeout(() => { drawChart(); if (bView === 'day') drawBatteryDay(); }, 400); };
bus.on('tick', redrawSoon); bus.on('data:rewritten', redrawSoon);
bus.on('sse:state', headerClock);
addEventListener('resize', redrawSoon);

drawGauge(0); paintCanvas(null);
clock.start();
connectEvents();
startStore();
loadCases();
const waitClock = setInterval(() => { if (clock.ready) { clearInterval(waitClock); fillDays(); drawChart(); } }, 300);
if (parent !== window) parent.postMessage({ type: 'vsf:map-ready' }, location.origin);
window.__dash = { store, get map() { return map3d; } };


// "EMI-01" in the Sky & site card selects the weather station on the 3D map
$('emiBtn').addEventListener('click', () => { ensureMap(); map3d.pickType('emi'); $('map').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
