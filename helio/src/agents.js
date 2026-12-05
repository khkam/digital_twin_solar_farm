// Helio's Agents tab: chat with each solar-agents agent and see what it has been doing.
// Everything comes through the team gateway: /agent/chat/<role>/messages (the operator's direct messages),
// /agent/profile/<role> (soul, playbooks, tools, memory, limits) and /agent/runs/<role> (recent platform runs).
// Agent text is shown as text: it is escaped before the few formatting marks (bold, bullets, record IDs) are applied.
import CSS from './agents.css';
import {clay} from './avatar.js';
import {KEY, mentionsFor, timeline, workItems} from './group.js';

import {selectionLabel} from '../../command-centre/src/shared/mapLink.js';
let activeCase = null, farmTime = null;
export function setAgentContext(info, ms) {
  activeCase = info; farmTime = ms;
  const label = document.getElementById('agCaseContext');
  if (label) label.textContent = [ms == null ? '' : time(ms), selectionLabel(info)].filter(Boolean).join(' · ');
}
export const AGENTS = [
  {key: 'mgr', name: 'Farm Manager', role: 'Coordinator · approvals and case closure', color: '#7c5ce0',
    asks: ['What did you approve today?', 'What are you waiting on?', 'What is it costing us?'],
    wakes: ['Approval requested', 'Isolation requested', 'Stale incident', 'Handoff from a teammate']},
  {key: 'pe', name: 'Platform Engineer', role: 'Telemetry, anomalies and incidents', color: '#1aa3c4',
    asks: ['Why is a string low?', 'Anything abnormal right now?', 'How is the plant doing vs expected?'],
    wakes: ['New anomaly', 'Recovery progress', 'Module replaced', 'Handoff from a teammate']},
  {key: 'ops', name: 'Field Ops Manager', role: 'Field tasks, crews and vendors', color: '#f08a24',
    asks: ['What field work is open?', 'Any reply from the vendor?', 'Who is on site?'],
    wakes: ['Field task update', 'Isolation decided', 'Handoff from a teammate']},
];
export const GROUP = {key: 'group', name: 'Solar Operations', role: 'You and the three agents', color: '#8fe33a',
  asks: ['What is everyone working on?', 'Does anything need me?', 'Summarise the morning so far']};
const REPLIES = [['mgr', 'Farm Manager'], ['pe', 'Platform Engineer'], ['ops', 'Field Ops Manager'], ['all', 'All agents']];
const FEED_KINDS = {handoff: 'Handoff', decision: 'Decision', action: 'Action', result: 'Result', approval_requested: 'Approval requested',
  approval_decided: 'Approval', task_completed: 'Task finished', ticket_opened: 'Vendor ticket', incident_opened: 'Opened'};
const POLL_MS = 1500, REPLY_TIMEOUT_MS = 180000, REFRESH_MS = 15000;
const REASONS = {'routine.hourly': 'Hourly check', 'routine.startup': 'Startup review', 'routine.daily': 'Daily review',
  'anomaly.detected': 'New anomaly', 'approval.requested': 'Approval requested', 'task.completed': 'Task completed',
  'incident.updated': 'Incident updated', 'incident.stale': 'Stale incident check', 'handoff': 'Handoff'};
const STOPS = {MaxTurnsExceeded: 'ran out of turns', repeat_limit: 'repeat guard', UserError: 'stopped by a guard',
  workspace_limit: 'spend cap', timeout: 'time limit', tool_limit: 'tool budget'};

const S = {who: 'group', tab: 'activity', sub: null, replyTo: 'mgr', mounted: false, data: {}, sending: false, timer: null};
const $ = (id) => document.getElementById(id);
const agent = (key) => key === 'group' ? GROUP : AGENTS.find((a) => a.key === key);
const nameOf = (key) => agent(key)?.name || 'An agent';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const time = (iso) => iso ? new Date(iso).toLocaleTimeString('en-GB', {timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit'}) : '';
const oneLine = (s, n = 90) => { const t = String(s || '').replace(/\s+/g, ' ').replace(/\*\*/g, '').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const ID = /\b(?:INC|T|APR|VT|ISO|CMD|RPT|ALM|ANO)-\d{3,}\b|\b(?:ESS|EMI|METER)-01\b|\bINV-\d{2}(?:[. ]PV\d{2}(?:\.M\d{2})?)?\b/g;

const ICONS = {
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 010 7M21.5 20c-.5-2.6-1.8-4.3-3.5-5"/>',
  pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  bell: '<path d="M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  gauge: '<path d="M4 18a8 8 0 1116 0M12 18l4-6"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3v3l5 6-5 6v3M17 3v3l-5 6 5 6v3"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.1 1.8 3.5 1.8s2.5-.6 3.5-1.8M9 9.5h.01M15 9.5h.01"/>',
  brain: '<path d="M9 4a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 002 5 3 3 0 006 0V7a3 3 0 00-3-3zM15 4a3 3 0 013 3 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-6 0"/>',
  wrench: '<path d="M15 4a5 5 0 00-4.6 7L4 17.4 6.6 20l6.4-6.4A5 5 0 0020 9l-3 1-2-2 1-3z"/>',
  book: '<path d="M4 19V5a2 2 0 012-2h13v16H6a2 2 0 00-2 2 2 2 0 002 2h13"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  dot: '<circle cx="12" cy="12" r="2.5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 01-12 0zM12 17v4"/>',
  server: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>',
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  cpu: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',
  chev: '<path d="M9 6l6 6-6 6"/>', back: '<path d="M15 6l-6 6 6 6"/>',
};
const icon = (k, cls = 'ag-ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;
// one settings row: a button with a chevron when it opens a page (sub), otherwise plain
const row = (ic, label, value = '', sub = null) => {
  const body = `${icon(ic)}<span class="ag-row-b"><span class="ag-row-l">${esc(label)}</span>${value !== '' ? `<span class="ag-row-v">${esc(value)}</span>` : ''}${sub ? icon('chev', 'ag-chev') : ''}</span>`;
  return sub ? `<button type="button" class="ag-row" data-sub="${sub}">${body}</button>` : `<div class="ag-row">${body}</div>`;
};
const group = (title, rows) => `${title ? `<h3>${esc(title)}</h3>` : ''}<div class="ag-group">${rows.filter(Boolean).join('')}</div>`;
const playbookName = (id) => { const t = String(id).replace(/^scenario:/, '').replace(/-/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

// The agents cite what they read as evidence ids (chat_<hex>:read:<n>): shown as a small source chip.
const EVIDENCE = /^[a-z]+_[0-9a-f]{8,}:[a-z_]+:\d+$/;
const EVIDENCE_ANY = /\b[a-z]+_[0-9a-f]{8,}:[a-z_]+:(\d+)\b/g;
// escaped text → paragraphs, bullet lists, **bold** and record-ID chips
export function rich(text) {
  const blocks = [];
  let list = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    const bullet = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (bullet) { (list ||= []).push(bullet[1]); continue; }
    if (list) { blocks.push({list}); list = null; }
    if (line.trim()) blocks.push({p: line});
  }
  if (list) blocks.push({list});
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, (m, code) => EVIDENCE.test(code) ? code : `<code>${code}</code>`)
    .replace(EVIDENCE_ANY, (id, n) => `<span class="ag-src" title="${id}">source ${n}</span>`)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(ID, (id) => /^(INC|INV|EMI|ESS|METER)-/.test(id)
      ? `<button type="button" class="ag-id" data-case-ref="${id.replace(' ', '.')}" title="Open ${id}">${id}</button>`
      : `<span class="ag-id">${id}</span>`);
  return blocks.map((b) => b.list ? `<ul>${b.list.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>` : `<p>${inline(b.p)}</p>`).join('');
}

async function json(url, options) {
  const res = await fetch(url, {cache: 'no-store', headers: {Accept: 'application/json', ...(options?.body ? {'Content-Type': 'application/json'} : {})}, ...options});
  let body = null;
  try { body = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const detail = body && (body.detail?.message || body.detail?.detail || (Array.isArray(body.detail) && body.detail[0]?.msg) || body.detail || body.error?.message);
    const err = new Error(typeof detail === 'string' ? detail : `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}
const chatUrl = (key, q = '') => `/agent/chat/${key}/messages${q}`;

async function loadChat(key) {
  const d = S.data[key] ||= {};
  try {
    const page = await json(chatUrl(key, '?limit=30'));
    d.turns = page.turns || []; d.epoch = page.context_epoch; d.chatError = null;
  } catch (e) { d.chatError = e.message; d.turns ||= []; }
}
async function loadProfile(key) {
  const d = S.data[key] ||= {};
  try { d.profile = await json(`/agent/profile/${key}`); d.profileError = null; } catch (e) { d.profileError = e.message; }
}
async function loadRuns(key) {
  const d = S.data[key] ||= {};
  try { d.runs = (await json(`/agent/runs/${key}?limit=20`)).runs || []; d.runsError = null; } catch (e) {
    d.runsError = e.status === 404 ? 'Run history needs the gateway route /agent/runs (coming).' : e.message;
  }
}

async function loadIncidents() {
  const d = S.data.group ||= {};
  try { d.incidents = (await json('/api/v1/incidents?limit=50')).data?.items || []; } catch { d.incidents ||= []; }
}
// SOUL.md, MEMORY.md and tool permissions: one editable revision per agent (PATCH /agent/settings/<key>).
// The draft lives here, so a re-render or a move between Settings pages never loses an edit.
async function loadSettings(key, {discard = false} = {}) {
  const d = S.data[key] ||= {};
  try {
    const saved = await json(`/agent/settings/${key}`);
    d.settings = saved; d.settingsError = null;
    if (discard || !d.draft || !changed(d)) d.draft = draftOf(saved);
  } catch (e) {
    d.settingsError = e.status === 404 ? 'Editing needs the gateway route /agent/settings (coming).' : e.message;
  }
}
// model and effort are sent only when the agents backend offers a choice of them
const draftOf = (v) => ({revision: v.revision, soul: v.soul, memory: v.memory, disabled_tools: [...v.disabled_tools],
  ...(v.models ? {model: v.model, effort: v.effort} : {})});
const changed = (d) => !!d.settings && !!d.draft && (d.settings.soul !== d.draft.soul || d.settings.memory !== d.draft.memory
  || d.settings.model !== d.draft.model || d.settings.effort !== d.draft.effort
  || [...d.settings.disabled_tools].sort().join() !== [...d.draft.disabled_tools].sort().join());
const EFFORTS = {low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max'};
const EFFORT_NOTES = {low: 'Fastest replies', medium: 'Balanced', high: 'Careful reasoning', xhigh: 'Slower, more thorough', max: 'Most thorough, slowest'};
const modelLabel = (st, id) => st.models.find((m) => m.id === id)?.label || id;
const modelSummary = (st, dr) => `${modelLabel(st, dr.model)} · ${EFFORTS[dr.effort] || dr.effort}`;
async function saveSettings(key) {
  const d = S.data[key];
  if (!d?.draft || d.saving) return;
  d.saving = true; d.saveError = null; d.saveNotice = null; renderSide();
  try {
    // the model and thinking level go only when changed: the shown default is not saved as the agent's own choice
    const {model, effort, ...edit} = d.draft;
    const body = {...edit, ...(model !== d.settings.model ? {model} : {}), ...(effort !== d.settings.effort ? {effort} : {})};
    const next = await json(`/agent/settings/${key}`, {method: 'PATCH', body: JSON.stringify(body)});
    d.settings = next; d.draft = draftOf(next); d.saveNotice = 'Saved. Instructions apply to new runs.';
    loadProfile(key).then(() => { if (S.who === key && !S.sub) renderSide(); });
  } catch (e) { d.saveError = e.message; }
  d.saving = false;
  if (S.who === key) renderSide();
}
// Workspace sources (MCP servers, Supabase projects, inspection media) and which agents may use them.
// One list for the workspace; each agent's Connectors page shows the ones granted to it.
const CONN = {items: null, error: null, others: false, busy: false, err: null, draft: null, confirm: false};
const ROLE_OF = {mgr: 'farm_manager', pe: 'platform_engineer', ops: 'field_ops_manager'};
const PEOPLE = {alice: 'Operator Alice', bob: 'Engineer Bob', 'farm-service': 'Farm service'};
const ROLE_NAMES = {farm_manager: 'Farm Manager', platform_engineer: 'Platform Engineer', field_ops_manager: 'Field Ops Manager'};
const KINDS = {remote_mcp: 'MCP server', supabase: 'Supabase', inspection_media: 'Inspection media'};
async function loadConnectors() {
  try { CONN.items = await json('/agent/connectors'); CONN.error = null; } catch (e) {
    CONN.error = e.status === 404 ? 'Connectors need the gateway route /agent/connectors (coming).' : e.message;
  }
  const c = CONN.draft && CONN.items?.find((x) => x.id === CONN.draft.id);
  if (c && !accessChanged(c)) CONN.draft = accessDraft(c);
}
const mine = (c, key) => c.grants.some((g) => g.role === ROLE_OF[key]);
const accessDraft = (c) => ({id: c.id, caps: [...(c.capabilities || [])], grants: c.grants.map((g) => ({role: g.role, identities: [...g.identities]}))});
const grantKey = (gs) => JSON.stringify([...gs].map((g) => [g.role, [...g.identities].sort()]).sort());
const accessChanged = (c) => !!CONN.draft && CONN.draft.id === c.id
  && ([...CONN.draft.caps].sort().join() !== [...(c.capabilities || [])].sort().join() || grantKey(CONN.draft.grants) !== grantKey(c.grants));
const hostOf = (url) => { try { return new URL(url).host; } catch { return url || ''; } };
const tested = (c) => (c.last_test?.passed ? c.last_test : null);
async function connectorAction(work, after) {
  CONN.busy = true; CONN.err = null; renderSide();
  try { const r = await work(); await loadConnectors(); after?.(r); } catch (e) { CONN.err = e.message; await loadConnectors(); }
  CONN.busy = false; renderSide();
}
const patchConnector = (c, edit) => json(`/agent/connectors/${c.id}`, {method: 'PATCH', body: JSON.stringify({revision: c.revision, ...edit})});
const testConnector = (c) => json(`/agent/connectors/${c.id}/test?config_revision=${c.configuration_revision}`, {method: 'POST'});
async function loadFeed() {
  const d = S.data.group ||= {};
  try { d.feed = (await json('/agent/feed?limit=200')).items || []; d.feedError = null; } catch (e) {
    d.feedError = e.status === 404 ? "What the agents tell each other needs the gateway route /agent/feed (coming)." : e.message;
  }
}

function msgId() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''); }

async function send(text) {
  const key = S.who, d = S.data[key] ||= {};
  text = text.trim();
  if (!text || S.sending) return;
  if (activeCase?.incidentId && !text.includes(activeCase.incidentId)) text += '\n\nCase: ' + selectionLabel(activeCase);
  S.sending = true; d.sendError = null;
  const mentions = key === 'group' ? mentionsFor(S.replyTo) : undefined;
  const pending = {request: {text, mentions: mentions || [], farm_time: farmTime == null ? null : new Date(farmTime).toISOString()}, task: {state: 'running'}, local: true};
  d.turns = [...(d.turns || []), pending];
  renderChat(); $('agInput').value = '';
  try {
    if (d.epoch == null) await loadChat(key);
    const sent = await json(chatUrl(key), {method: 'POST', body: JSON.stringify({client_message_id: msgId(), context_epoch: d.epoch, text, ...(mentions ? {mentions} : {})})});
    const until = Date.now() + REPLY_TIMEOUT_MS;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const turn = ((await json(chatUrl(key, `?message_ids=${encodeURIComponent(sent.message_id)}`))).turns || [])[0];
      if (turn) d.turns = [...d.turns.filter((t) => t !== pending && t.request?.id !== turn.request?.id), turn];
      if (key === S.who) renderChat();
      if (turn?.reply || ['blocked', 'cancelled'].includes(turn?.task?.state)) break;
    }
  } catch (e) {
    d.sendError = e.message;
    d.turns = d.turns.filter((t) => t !== pending);
  } finally {
    S.sending = false;
    renderList(); if (key === S.who) renderChat();
  }
}

/* ---------- rendering ---------- */
function face(key, size) {
  if (key === 'group') {
    const s = Math.round(size * 0.62);
    return `<span class="ag-stack" style="width:${size}px;height:${size}px">${AGENTS.map((a) => `<span class="ag-face" style="--ac:${a.color};width:${s}px;height:${s}px">${clay(a.key)}</span>`).join('')}</span>`;
  }
  const a = agent(key);
  return `<span class="ag-face" style="--ac:${a.color};width:${size}px;height:${size}px">${clay(key)}</span>`;
}
function lastReply(key) {
  const turns = S.data[key]?.turns || [];
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].reply) return turns[i].reply;
  return null;
}
function groupPreview() {
  const items = timeline(S.data.group?.turns, (S.data.group?.feed || []).slice(0, 20)).filter((e) => e.text || e.lines);
  const e = items[items.length - 1];
  if (!e) return {text: GROUP.role, at: null};
  const text = e.lines ? e.lines[e.lines.length - 1].text : e.text;
  return {text: `${e.who === 'you' ? 'You' : nameOf(e.who)}: ${text}`, at: e.lines ? e.lines[e.lines.length - 1].at : e.at};
}
function renderList() {
  const g = groupPreview();
  const groupItem = `<button type="button" data-agent="group" aria-current="${S.who === 'group'}">${face('group', 40)}
      <span class="ag-li"><b>${GROUP.name}</b><small>${esc(oneLine(g.text, 60))}</small></span>
      <span class="ag-meta"><time>${esc(time(g.at))}</time></span></button>`;
  $('agList').innerHTML = groupItem + AGENTS.map((a) => {
    const last = lastReply(a.key), runs = S.data[a.key]?.runs || [];
    const flag = runs[0]?.status === 'failed' ? '<i class="ag-flag" title="Last run stopped"></i>' : runs[0]?.status === 'running' ? '<i class="ag-live" title="Working now"></i>' : '';
    return `<button type="button" data-agent="${a.key}" aria-current="${a.key === S.who ? 'true' : 'false'}">${face(a.key, 40)}
      <span class="ag-li"><b>${a.name}</b><small>${esc(last ? oneLine(last.text, 60) : a.role)}</small></span>
      <span class="ag-meta"><time>${esc(time(last?.farm_time))}</time>${flag}</span></button>`;
  }).join('');
}
function turnHTML(t, a) {
  let out = '';
  if (t.request) out += `<div class="ag-you"><p>${esc(t.request.text)}</p></div>`;
  if (t.reply) {
    out += `<article class="ag-card" style="--ac:${a.color}">${rich(t.reply.text)}<footer>${esc(time(t.reply.farm_time))} · ${a.name}</footer></article>`;
  } else if (['blocked', 'cancelled'].includes(t.task?.state)) {
    out += `<article class="ag-card ag-stop">${esc(t.task.detail || `The reply was ${t.task.state}.`)}</article>`;
  } else if (t.request) {
    out += `<article class="ag-card ag-wait" style="--ac:${a.color}"><span class="ag-dots"><i></i><i></i><i></i></span> ${a.name} is checking the farm…</article>`;
  }
  return out;
}
function postHTML(e) {
  const by = agent(e.who) ? e.who : null, color = by ? agent(by).color : '#8a94a3';
  const head = (tag) => `<header>${by ? face(by, 28) : ''}<b>${esc(by ? nameOf(by) : 'Platform')}</b>${tag ? `<span class="ag-tagline">${tag}</span>` : ''}<time>${esc(time(e.at))}</time></header>`;
  const attrs = `data-at="${esc(e.at || '')}" data-who="${esc(e.who || '')}" data-kind="${esc(e.kind)}" style="--ac:${color}"`;
  if (e.kind === 'message') {
    const to = e.mentions.length === 3 ? '<span class="ag-at">@everyone</span> ' : e.mentions.map((m) => `<span class="ag-at">@${esc(nameOf(KEY[m]))}</span> `).join('');
    return `<div class="ag-you" ${attrs}><p>${to}${esc(e.text)}</p></div>`;
  }
  if (e.kind === 'wait') return `<article class="ag-post ag-wait" data-kind="wait" style="--ac:${color}"><span class="ag-dots"><i></i><i></i><i></i></span> ${esc(nameOf(by))} ${e.coordinating ? 'is asking the team…' : 'is checking the farm…'}</article>`;
  if (e.kind === 'stop') return `<article class="ag-post ag-stop" ${attrs}>${head('')}<div class="ag-body"><p>${esc(e.text)}</p></div></article>`;
  if (e.kind === 'note') {
    const lines = e.lines.map((l) => `<li><time>${esc(time(l.at))}</time>${rich(l.text)}</li>`).join('');
    return `<details class="ag-notes" ${attrs}${e.lines.length <= 2 ? ' open' : ''}><summary>${by ? face(by, 18) : ''}<b>${esc(nameOf(by))}</b> · ${e.lines.length} working note${e.lines.length === 1 ? '' : 's'}</summary><ul>${lines}</ul></details>`;
  }
  if (e.kind === 'consult') {
    const ans = e.answer ? rich(e.answer.summary) + (e.answer.suggested_next_step ? `<p class="ag-next">Next: ${esc(e.answer.suggested_next_step)}</p>` : '')
      : e.state === 'running' ? '<p class="ag-muted">Working on it…</p>' : `<p class="ag-muted">${esc(e.detail || 'No answer.')}</p>`;
    return `<article class="ag-post" ${attrs}>${head(`answered ${esc(nameOf(e.from))}`)}<div class="ag-body"><p class="ag-q">${esc(nameOf(e.from))} asked: “${esc(e.brief)}”</p>${ans}</div></article>`;
  }
  if (e.kind === 'reply') return `<article class="ag-post" ${attrs}>${head('replied')}<div class="ag-body">${rich(e.text)}</div></article>`;
  const kind = FEED_KINDS[e.kind] || e.kind;
  const tag = e.kind === 'handoff' ? `→ ${esc(nameOf(e.to))} · ${esc(String(e.ref || 'handoff').replace(/_/g, ' '))}`
    : e.kind === 'approval_requested' ? `asks ${esc(nameOf(e.to))} · ${esc(e.ref || '')}`
    : `${esc(kind)}${e.ref || e.incident ? ` · ${esc(e.ref || e.incident)}` : ''}`;
  return `<article class="ag-post ag-work" ${attrs}>${head(tag)}<div class="ag-body">${rich(e.text)}</div></article>`;
}
function renderGroup() {
  const d = S.data.group || {};
  $('agHead').innerHTML = `${face('group', 28)}<b>${GROUP.name}</b>`;
  const intro = `<div class="ag-intro">${face('group', 64)}<h2>${GROUP.name}</h2><p>Ask the team here. What the agents tell each other while they work shows up too.</p></div>`;
  const notes = [d.chatError ? `<p class="ag-err">Could not load the group chat: ${esc(d.chatError)}</p>` : '',
    d.feedError ? `<p class="ag-note">${esc(d.feedError)}</p>` : '', d.sendError ? `<p class="ag-err">Not sent: ${esc(d.sendError)}</p>` : ''].join('');
  const log = $('agLog'), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.innerHTML = intro + notes + timeline(d.turns, d.feed).map(postHTML).join('');
  if (atEnd || S.sending) log.scrollTop = log.scrollHeight;
  $('agAsks').innerHTML = GROUP.asks.map((q) => `<button type="button" data-ask="${esc(q)}">${esc(q)}</button>`).join('');
  $('agInput').placeholder = 'Message the team…';
  $('agSend').disabled = S.sending;
  renderReplies();
}
function renderReplies() {
  const on = S.who === 'group', btn = $('agReplies'), menu = $('agReplyMenu');
  btn.hidden = !on; $('agFormNote').hidden = on;
  if (!on) { menu.hidden = true; return; }
  btn.innerHTML = `Replies: <b>${REPLIES.find(([k]) => k === S.replyTo)[1]}</b>${icon('chev', 'ag-down')}`;
  btn.setAttribute('aria-expanded', String(!menu.hidden));
  menu.innerHTML = `<p>Who answers your messages</p>${REPLIES.map(([k, l]) => `<button type="button" role="menuitemradio" data-reply="${k}" aria-checked="${k === S.replyTo}">${k === 'all' ? face('group', 22) : face(k, 22)}<span>${l}</span></button>`).join('')}
    <small>${S.replyTo === 'all' ? 'The Farm Manager coordinates the other two.' : S.replyTo === 'mgr' ? 'The default when you name nobody.' : 'It may consult a teammate.'}</small>`;
}
function renderChat() {
  if (S.who === 'group') return renderGroup();
  renderReplies();
  const a = agent(S.who), d = S.data[S.who] || {};
  $('agHead').innerHTML = `${face(a.key, 28)}<b>${a.name}</b>`;
  const turns = d.turns || [];
  const intro = `<div class="ag-intro">${face(a.key, 64)}<h2>${a.name}</h2><p>${a.role}. It answers from the live platform; this chat is read-only.</p></div>`;
  const err = d.chatError ? `<p class="ag-err">Could not load the chat: ${esc(d.chatError)}</p>` : '';
  const sendErr = d.sendError ? `<p class="ag-err">Not sent: ${esc(d.sendError)}</p>` : '';
  const log = $('agLog'), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.innerHTML = intro + err + turns.map((t) => turnHTML(t, a)).join('') + sendErr;
  if (atEnd || S.sending) log.scrollTop = log.scrollHeight;
  $('agAsks').innerHTML = a.asks.map((q) => `<button type="button" data-ask="${esc(q)}">${esc(q)}</button>`).join('');
  $('agInput').placeholder = `Message ${a.name}…`;
  $('agSend').disabled = S.sending;
}
function runHTML(r) {
  const what = REASONS[r.reason] || r.reason || 'Run';
  const secs = r.finished_at ? Math.round((new Date(r.finished_at) - new Date(r.started_at)) / 1000) : null;
  const how = r.status === 'running' ? 'Working now' : r.status === 'failed' ? `Stopped · ${STOPS[r.error] || r.error || 'error'}` : 'Done';
  const bits = [how, `${r.tool_calls} tool calls`, secs != null ? `${secs} s` : null, r.cost_usd ? `$${r.cost_usd.toFixed(2)}` : null].filter(Boolean);
  return `<li class="ag-run ag-${esc(r.status)}"><time>${esc(time(r.started_at))}</time><span><b>${esc(what)}${r.incident_id ? ` · ${esc(r.incident_id)}` : ''}</b><small>${esc(bits.join(' · '))}</small></span><i></i></li>`;
}
function settingsList(a, p, last) {
  const L = p.limits || {}, notes = p.memory?.usage?.entries ?? (p.memory?.facts || []).length;
  const d = S.data[a.key] || {}, dirty = changed(d);
  const toolCount = d.settings ? `${d.settings.tools.length - d.draft.disabled_tools.length} of ${d.settings.tools.length}` : String((p.tools || []).length);
  const lastRun = !last ? '—' : last.status === 'running' ? 'Working now'
    : `${last.status === 'failed' ? 'Stopped' : 'Done'} · ${time(last.finished_at || last.started_at)}`;
  return `<div class="ag-set">
    ${group('Agent', [row('shield', 'Chat', 'Read-only'), row('users', 'Who can ask', p.audience === 'workspace' ? 'Workspace' : (p.audience || '—')), row('pulse', 'Last run', lastRun)])}
    ${group('Wakes up on', [...(a.wakes || []).map((w) => row('bell', w)), row('clock', 'Routines', 'Startup · hourly · daily')])}
    ${group('Limits', [row('gauge', 'Chat reply', `${L.root_turns ?? '—'} turns · ${L.root_tools ?? '—'} tools`), row('clock', 'Reply time', L.root_seconds != null ? `${L.root_seconds} s` : '—'),
      L.case_turns != null ? row('hourglass', 'Case budget', `${L.case_turns} turns · ${L.case_tools} tools`) : ''])}
    ${d.settings?.models ? group('Model', [row('cpu', 'Model', modelSummary(d.settings, d.draft), 'model')]) : ''}
    ${group('Soul and memory', [row('smile', 'Soul', dirty ? 'Unsaved' : '', 'soul'), row('brain', 'Memory', `${notes} ${notes === 1 ? 'note' : 'notes'}`, 'memory')])}
    ${group('Access', [row('wrench', 'Tools', toolCount, 'tools'), row('book', 'Playbooks', String((p.playbooks || []).length), 'playbooks'),
      row('plug', 'Connectors', CONN.items ? String(CONN.items.filter((c) => mine(c, a.key)).length) : '', 'connectors'),
      L.consultation_depth != null ? row('link', 'Consults teammates', `up to ${L.consultation_depth} deep`) : ''])}
  </div>`;
}
const SUBS = {model: 'Model', soul: 'Soul', memory: 'Memory', tools: 'Tools', playbooks: 'Playbooks', connectors: 'Connectors', 'add-mcp': 'MCP server'};
const subTitle = () => (S.sub === 'source' ? CONN.items?.find((c) => c.id === S.src)?.name || 'Source' : SUBS[S.sub]);
const toolLabel = (name) => { const w = name.replace(/_/g, ' '); return w.charAt(0).toUpperCase() + w.slice(1); };
function editPage(a, p, d) {
  const dr = d.draft, st = d.settings, off = !!d.saving;
  let body;
  if (S.sub === 'soul') {
    body = `<h3>Personality &amp; instructions</h3><p class="ag-ed-p">Define how this agent works, communicates and makes decisions.</p>
      <label class="ag-ed-l" for="agSoul">SOUL.md</label><textarea id="agSoul" class="ag-ed-t" data-field="soul" spellcheck="false" maxlength="16000" ${off ? 'disabled' : ''}>${esc(dr.soul)}</textarea>`;
  } else if (S.sub === 'memory') {
    const facts = p.memory?.facts || [];
    body = `<h3>Memory notes</h3><p class="ag-ed-p">Shared context for this agent. Verified outcomes are listed separately below.</p>
      <label class="ag-ed-l" for="agMemory">MEMORY.md</label><textarea id="agMemory" class="ag-ed-t ag-ed-short" data-field="memory" spellcheck="false" maxlength="8000"
        placeholder="Site knowledge, team preferences and things this agent should remember…" ${off ? 'disabled' : ''}>${esc(dr.memory)}</textarea>
      ${facts.length ? group('Verified outcomes', facts.map((f) => row('check', oneLine(f.text || f.value || JSON.stringify(f), 120)))) : ''}`;
  } else if (S.sub === 'model') {
    const choice = (name, value, label, note, on) => `<label class="ag-row ag-tool"><span class="ag-row-b"><span class="ag-row-l">${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span>
      <input type="radio" class="ag-radio" name="${name}" data-field="${name}" value="${esc(value)}" aria-label="${esc(label)}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}></span></label>`;
    body = `<h3 id="agModelH">Model</h3><p class="ag-ed-p">The model this agent thinks with, for chat replies and incident runs. Each takes the same amount of context.</p>
      <div class="ag-group" role="radiogroup" aria-labelledby="agModelH">${st.models.map((m) => choice('model', m.id, m.label, m.id, dr.model === m.id)).join('')}</div>
      <h3 id="agEffortH">Thinking level</h3><p class="ag-ed-p">How long the model reasons before it answers. Higher is more thorough and slower.</p>
      <div class="ag-group" role="radiogroup" aria-labelledby="agEffortH">${st.efforts.map((e) => choice('effort', e, EFFORTS[e] || e, EFFORT_NOTES[e], dr.effort === e)).join('')}</div>`;
  } else {
    body = `<h3>Tool permissions</h3><p class="ag-ed-p">Choose the tools this agent may use. Each task also needs access to the relevant source.</p>
      <div class="ag-group">${st.tools.map((t) => `<label class="ag-row ag-tool"><span class="ag-row-b"><span class="ag-row-l">${esc(toolLabel(t.name))}<small>${esc(t.description)}</small></span>
        <input type="checkbox" role="switch" class="ag-switch" data-tool="${esc(t.name)}" aria-label="${esc(toolLabel(t.name))}" ${dr.disabled_tools.includes(t.name) ? '' : 'checked'} ${off ? 'disabled' : ''}></span></label>`).join('')}</div>`;
  }
  const dirty = changed(d);
  return `<div class="ag-edit">${body}</div>
    ${d.saveError ? `<p class="ag-ed-err" role="alert">${esc(d.saveError)} <button type="button" class="ag-ed-reload" data-reload="1">Reload saved settings</button></p>` : ''}
    <div class="ag-ed-foot"><span id="agSaveState">${dirty ? 'Unsaved changes' : `Revision ${st.revision}`}</span>
      <button type="button" id="agSave" class="ag-ed-save" ${!dirty || off || !dr.soul.trim() ? 'disabled' : ''}>${off ? 'Saving…' : 'Save settings'}</button></div>
    ${d.saveNotice ? `<p class="ag-ed-ok" role="status">${esc(d.saveNotice)}</p>` : ''}`;
}
function srcRow(c) {
  const issue = c.runtime_issue || c.last_test?.issue;
  const state = issue || c.health === 'failed' ? 'Failed' : c.enabled ? 'On' : 'Off';
  const sub = c.kind === 'remote_mcp' ? `MCP server · ${hostOf(c.config?.endpoint)}` : KINDS[c.kind] || c.kind;
  const ic = {remote_mcp: 'server', supabase: 'bolt', inspection_media: 'camera'}[c.kind] || 'plug';
  return `<button type="button" class="ag-row" data-src="${esc(c.id)}">${icon(ic)}<span class="ag-row-b"><span class="ag-row-l">${esc(c.name)}<small>${esc(sub)}</small></span>
    <span class="ag-row-v ag-st-${state.toLowerCase()}">${state}</span>${icon('chev', 'ag-chev')}</span></button>`;
}
const toggle = (label, checked, attrs = '', disabled = false, sub = '') => `<label class="ag-row ag-tool"><span class="ag-row-b"><span class="ag-row-l">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
  <input type="checkbox" role="switch" class="ag-switch" aria-label="${esc(label)}" ${attrs} ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}></span></label>`;
function connectorsPage(a) {
  if (CONN.error) return `<p class="ag-note">${esc(CONN.error)}</p>`;
  if (!CONN.items) return '<p class="ag-note">Loading…</p>';
  const own = CONN.items.filter((c) => mine(c, a.key)), rest = CONN.items.filter((c) => !mine(c, a.key));
  const card = (kind, ic, name, text, ready) => ready
    ? `<button type="button" class="ag-add" data-add="${kind}"><span class="ag-add-i ag-add-${kind}">${icon(ic)}</span><span><b>${name}</b><small>${text}</small></span><span class="ag-add-go">Connect</span></button>`
    : `<div class="ag-add ag-add-off" data-add="${kind}"><span class="ag-add-i ag-add-${kind}">${icon(ic)}</span><span><b>${name}</b><small>${text}</small></span><span class="ag-add-go">Coming next</span></div>`;
  return `<div class="ag-edit"><h3>Agent connectors</h3><p class="ag-ed-p">Sources available to ${esc(a.name)}.</p>
    ${own.length ? `<div class="ag-group">${own.map(srcRow).join('')}</div>` : `<p class="ag-note">No sources for ${esc(a.name)} yet.</p>`}
    <div class="ag-group">${toggle('Show other workspace sources', CONN.others, 'data-others="1"')}</div>
    ${CONN.others ? (rest.length ? `<div class="ag-group">${rest.map(srcRow).join('')}</div>` : '<p class="ag-note">No other sources in this workspace.</p>') : ''}
    <h4 class="ag-h4">Add a source</h4><p class="ag-ed-p">Every source starts switched off until it passes a test and you give an agent access.</p>
    <div class="ag-adds">${card('supabase', 'bolt', 'Supabase', 'Sign in, pick a project, and agents can query its database read-only', false)}
      ${card('remote_mcp', 'server', 'MCP server', 'Any HTTPS MCP server; approve its read-only tools', true)}
      ${card('inspection_media', 'camera', 'Inspection media', 'Upload drone photos or video for an inspection', false)}</div></div>`;
}
function sourcePage(a) {
  const c = CONN.items?.find((x) => x.id === S.src);
  if (!c) return `<p class="ag-note">${CONN.error ? esc(CONN.error) : 'This source is gone.'}</p>`;
  if (CONN.draft?.id !== c.id) CONN.draft = accessDraft(c);
  const d = CONN.draft, t = c.last_test, ok = tested(c), role = ROLE_OF[a.key], off = CONN.busy;
  const shared = c.grants.some((g) => g.role !== role);
  const issue = c.runtime_issue || t?.issue;
  const canEnable = !!ok && (c.kind !== 'remote_mcp' || c.capabilities.length > 0) && c.grants.length > 0;
  const meta = [['Server URL', c.config?.endpoint], ['Last test', t ? `${t.passed ? 'Passed' : 'Failed'} · ${time(t.tested_at)}` : 'No test yet'],
    t?.server_name ? ['Server', `${t.server_name} ${t.server_version || ''} · MCP ${t.protocol || ''}`] : null,
    ['Status', c.enabled ? 'On for agents' : 'Off']].filter(Boolean);
  const tools = ok?.tools || [];
  const theirs = c.grants.filter((g) => g.role !== role).map((g) => `${ROLE_NAMES[g.role]} · ${g.identities.map((i) => PEOPLE[i] || i).join(', ')}`);
  const grantOf = (who) => !!d.grants.find((g) => g.role === role)?.identities.includes(who);
  return `<div class="ag-edit"><h3>${esc(c.name)}</h3><p class="ag-ed-p">${esc(KINDS[c.kind] || c.kind)}</p>
    <div class="ag-group">${meta.map(([k, v]) => `<div class="ag-row"><span class="ag-row-b"><span class="ag-row-l">${esc(k)}</span><span class="ag-row-v ag-wrap">${esc(v || '—')}</span></span></div>`).join('')}</div>
    ${issue ? `<p class="ag-ed-err" role="alert">${esc(issue.detail || issue.code)}</p>` : ''}
    <div class="ag-btns"><button type="button" class="ag-btn" data-ctest="1" ${off ? 'disabled' : ''}>${off ? 'Working…' : 'Test'}</button></div>
    <div class="ag-group">${toggle('Connector on', c.enabled, 'data-enable="1"', off || (!c.enabled && !canEnable), c.enabled ? '' : canEnable ? 'Ready to switch on' : 'Needs a passing test, an approved tool and an agent with access')}</div>
    ${c.kind === 'remote_mcp' ? `<h4 class="ag-h4">Tools</h4>${tools.length ? `<div class="ag-group">${tools.map((x) => toggle(x.name, d.caps.includes(x.name), `data-cap="${esc(x.name)}"`, off || !x.grantable || shared,
      `${x.description || 'No description.'} · ${x.grantable ? 'Read-only' : 'Not available'} · ${x.review}`)).join('')}</div>
      ${shared ? '<p class="ag-ed-p">Other agents use this source, so its approved tools stay as they are.</p>' : ''}` : '<p class="ag-note">Pass the test to review this server\'s tools.</p>'}` : ''}
    <h4 class="ag-h4">Agent access</h4>
    <div class="ag-group">${['alice', 'bob'].map((who) => toggle(`${a.name} · ${PEOPLE[who]}`, grantOf(who), `data-grant="${who}"`, off)).join('')}</div>
    ${theirs.length ? `<p class="ag-ed-p">Also used by ${esc(theirs.join(', '))}.</p>` : ''}
    <div class="ag-btns"><button type="button" class="ag-btn ag-btn-p" data-csave="1" ${off || !accessChanged(c) ? 'disabled' : ''}>Save access</button>
      ${mine(c, a.key) ? `<button type="button" class="ag-btn" data-cunassign="1" ${off ? 'disabled' : ''}>Remove ${esc(a.name)}</button>` : ''}
      ${CONN.confirm ? `<button type="button" class="ag-btn ag-btn-d" data-cremove="2" ${off ? 'disabled' : ''}>Remove ${esc(c.name)} and its saved token</button><button type="button" class="ag-btn" data-cremove="0">Keep it</button>`
        : `<button type="button" class="ag-btn ag-btn-d" data-cremove="1" ${off ? 'disabled' : ''}>Remove connector</button>`}</div>
    ${CONN.err ? `<p class="ag-ed-err" role="alert">${esc(CONN.err)}</p>` : ''}</div>`;
}
function addMcpPage() {
  return `<form id="agMcpForm" class="ag-edit" autocomplete="off"><h3>Connect an MCP server</h3>
    <p class="ag-ed-p">Use the server's Streamable HTTP URL over HTTPS. Keep tokens out of the URL. Agents only get tools the server declares read-only and that you approve after a test.</p>
    <label class="ag-ed-l" for="agMcpName">Connector name</label><input id="agMcpName" class="ag-in" name="name" maxlength="80" required>
    <label class="ag-ed-l" for="agMcpUrl">Server URL</label><input id="agMcpUrl" class="ag-in" name="endpoint" type="url" maxlength="500" required placeholder="https://example.com/mcp">
    <label class="ag-ed-l" for="agMcpAuth">Authentication</label><select id="agMcpAuth" class="ag-in" name="auth"><option value="bearer">Bearer token</option><option value="api_key">X-API-Key header</option><option value="none">No authentication</option></select>
    <div id="agMcpTok"><label class="ag-ed-l" for="agMcpSecret">Access token</label><input id="agMcpSecret" class="ag-in" name="credential" type="password" autocomplete="new-password" maxlength="512" required></div>
    <div class="ag-btns"><button type="submit" class="ag-btn ag-btn-p" ${CONN.busy ? 'disabled' : ''}>${CONN.busy ? 'Saving…' : 'Save and test'}</button><button type="button" class="ag-btn ag-back-c">Cancel</button></div>
    ${CONN.err ? `<p class="ag-ed-err" role="alert">${esc(CONN.err)}</p>` : ''}</form>`;
}
async function addMcp(form) {
  const f = new FormData(form), auth = String(f.get('auth'));
  const secret = auth !== 'none' ? String(f.get('credential') || '') : '';
  form.elements.credential.value = '';
  const body = {kind: 'remote_mcp', name: String(f.get('name')).trim(), endpoint: String(f.get('endpoint')).trim(), auth, ...(secret ? {secret} : {})};
  const name = body.name;
  const keep = {name: body.name, endpoint: body.endpoint, auth};
  CONN.busy = true; CONN.err = null;
  try {
    const c = await json('/agent/connectors', {method: 'POST', body: JSON.stringify(body)});
    S.sub = 'source'; S.src = c.id; CONN.draft = null;
    try { await testConnector(c); } catch (e) { CONN.err = `Saved ${name}, but its test failed: ${e.message}`; }
    await loadConnectors();
  } catch (e) { CONN.err = e.message; CONN.keep = keep; }
  CONN.busy = false; renderSide();
  if (S.sub === 'add-mcp' && CONN.keep) {
    const el = $('agMcpForm'); el.elements.name.value = CONN.keep.name; el.elements.endpoint.value = CONN.keep.endpoint; el.elements.auth.value = CONN.keep.auth;
    $('agMcpTok').hidden = CONN.keep.auth === 'none'; CONN.keep = null;
  }
}
function settingsPage(a, p) {
  let inner;
  const d = S.data[a.key] || {};
  if (S.sub === 'connectors') inner = connectorsPage(a);
  else if (S.sub === 'source') inner = sourcePage(a);
  else if (S.sub === 'add-mcp') inner = addMcpPage();
  else if (['model', 'soul', 'memory', 'tools'].includes(S.sub) && d.settings && d.draft) inner = editPage(a, p, d);
  else if (S.sub === 'soul') inner = `<div class="ag-group ag-soul">${rich((p.soul?.text || '').replace(/^#+\s*(.+)$/gm, '**$1**'))}</div>`;
  else if (S.sub === 'memory') {
    const facts = p.memory?.facts || [], u = p.memory?.usage;
    inner = (facts.length ? group('', facts.map((f) => row('dot', oneLine(f.text || f.value || JSON.stringify(f), 120)))) : '<p class="ag-note">Nothing remembered yet.</p>')
      + (u ? `<p class="ag-foot">${u.entries} of ${u.max_entries} notes used</p>` : '');
  } else if (S.sub === 'tools') inner = `<div class="ag-mono">${group('', (p.tools || []).map((t) => row('wrench', t)))}</div>`;
  else inner = group('', (p.playbooks || []).map((x) => row('book', playbookName(x.id))));
  const note = ['model', 'soul', 'memory', 'tools'].includes(S.sub) && d.settingsError ? `<p class="ag-note">${esc(d.settingsError)}</p>` : '';
  return `<div class="ag-sub"><div class="ag-subbar"><button type="button" class="ag-back" aria-label="Back to settings">${icon('back')}</button>
    <span class="ag-sub-h">${esc(a.name)} / <b>${esc(subTitle())}</b></span></div>${note}${inner}</div>`;
}
const MARK = {needs: ['alert', 'ag-wi-needs'], open: ['circle', 'ag-wi-open'], closed: ['check', 'ag-wi-done']};
function workRow(sec, x) {
  const [ic, cls] = MARK[sec];
  return `<li class="ag-wi">${icon(ic, cls)}${AGENTS.some((a) => a.key === x.who) ? face(x.who, 22) : '<span class="ag-wi-nf"></span>'}
    <span class="ag-wi-b"><span class="ag-wi-t"><span class="ag-wi-id">${esc(x.id || '')}</span> ${esc(x.title || '')}</span><span class="ag-wi-s">${esc(x.sub || '')}</span></span>
    <time>${time(x.at)}</time></li>`;
}
function renderGroupSide() {
  const d = S.data.group || {}, w = workItems(d.feed, d.incidents);
  const secs = [['needs', 'Needs you'], ['open', 'Open'], ['closed', 'Closed']].filter(([k]) => w[k].length);
  const fold = (k) => S.folded?.[k];
  $('agSide').innerHTML = `<div class="ag-who ag-who-g">${face('group', 52)}<div><h2>${GROUP.name}</h2><p>${w.needs.length ? `${w.needs.length} needs you` : 'Nothing needs you'}</p></div>
      <button type="button" id="agMore" class="ag-more" aria-label="More" aria-haspopup="menu" aria-expanded="${!!S.more}">${icon('more')}</button>
      <div id="agMoreMenu" class="ag-menu ag-more-menu" role="menu" ${S.more ? '' : 'hidden'}><button type="button" role="menuitem" data-members="1">${icon('users')}Members…</button></div></div>
    ${secs.length ? secs.map(([k, label]) => `<section class="ag-sec" data-sec="${k}"><button type="button" class="ag-sec-h" data-fold="${k}" aria-expanded="${!fold(k)}">${label}${icon('down', 'ag-sec-c')}</button>
      ${fold(k) ? '' : `<ul class="ag-wl">${w[k].slice(0, 12).map((x) => workRow(k, x)).join('')}</ul>`}</section>`).join('')
      : '<p class="ag-note">No incidents, approvals or finished tasks yet.</p>'}`;
}
function renderMembers() {
  $('agSheet')?.remove();
  if (!S.members) return;
  const rows = [`<li class="ag-mem"><span class="ag-mem-you">${icon('users')}</span><span><b>Alice (you)</b><span>Operator · approves work and asks the agents</span></span></li>`,
    ...AGENTS.map((a) => `<li class="ag-mem">${face(a.key, 40)}<span><b>${a.name}</b><span>${a.role}</span></span></li>`)];
  $('agents').insertAdjacentHTML('beforeend', `<div id="agSheet" class="ag-sheet-bg"><div class="ag-sheet" role="dialog" aria-modal="true" aria-labelledby="agSheetT">
    <button type="button" class="ag-sheet-x" data-close="1" aria-label="Close">${icon('x')}</button>
    <h2 id="agSheetT">Members</h2><p>You and the three agents share one room.</p>
    <div class="ag-sheet-face">${face('group', 96)}</div><div class="ag-sheet-n">${GROUP.name}</div>
    <div class="ag-sheet-h"><span>Members</span><span>4 in this room</span></div><ul class="ag-mems">${rows.join('')}</ul></div></div>`);
  $('agSheet').querySelector('.ag-sheet-x').focus();
}
function renderSide() {
  if (S.who === 'group') return renderGroupSide();
  const a = agent(S.who), d = S.data[S.who] || {}, p = d.profile;
  const last = (d.runs || [])[0];
  const status = !last ? '' : last.status === 'running' ? '<span class="ag-pill ag-on">Working now</span>'
    : last.status === 'failed' ? `<span class="ag-pill ag-warn">Last run stopped · ${esc(STOPS[last.error] || last.error)}</span>` : '<span class="ag-pill ag-ok">Last run done</span>';
  let body;
  if (S.tab === 'activity') {
    body = d.runsError ? `<p class="ag-note">${esc(d.runsError)}</p>`
      : !d.runs ? '<p class="ag-note">Loading…</p>'
      : d.runs.length ? `<ul class="ag-runs">${d.runs.map(runHTML).join('')}</ul>` : '<p class="ag-note">No platform runs yet.</p>';
  } else if (d.profileError) body = `<p class="ag-note">${esc(d.profileError)}</p>`;
  else if (!p) body = '<p class="ag-note">Loading…</p>';
  else body = S.sub ? settingsPage(a, p) : settingsList(a, p, last);
  $('agSide').innerHTML = `<div class="ag-who">${face(a.key, 52)}<div><h2>${a.name}</h2><p>${a.role}</p>${status}</div></div>
    <div class="ag-tabs" role="tablist">${[['activity', 'Activity'], ['settings', 'Settings']].map(([k, l]) => `<button type="button" role="tab" data-side="${k}" aria-selected="${S.tab === k}">${l}</button>`).join('')}</div>
    <div class="ag-tabbody">${body}</div>`;
}
// an edit page with focus or an unsaved draft is left alone by the 15 s refresh
const editing = () => S.who !== 'group' && (['add-mcp', 'source'].includes(S.sub)
  || (['soul', 'memory', 'tools'].includes(S.sub) && (changed(S.data[S.who] || {}) || $('agSide')?.contains(document.activeElement))));
function renderAll() { renderList(); renderChat(); renderSide(); }

async function select(key) {
  S.who = key; S.sub = null; renderAll();
  await Promise.all(key === 'group' ? [loadChat('group'), loadFeed(), loadIncidents()] : [loadChat(key), loadProfile(key), loadRuns(key), loadSettings(key), loadConnectors()]);
  if (S.who === key) renderAll();
}
async function refresh() {
  if (document.body.dataset.tab !== 'agents' || S.sending) return;
  await Promise.all([loadChat('group'), loadFeed(), loadIncidents(), ...AGENTS.map((a) => Promise.all([loadChat(a.key), loadRuns(a.key)]))]);
  renderList();
  if (!S.sending) { renderChat(); if (!editing()) renderSide(); }
}

export function mountAgents() {
  if (!S.mounted) {
    S.mounted = true;
    const css = document.createElement('style'); css.textContent = CSS; document.head.append(css);
    document.body.insertAdjacentHTML('beforeend', `<section id="agents" aria-label="Agents">
      <div id="agList" role="navigation" aria-label="Agents"></div>
      <main class="ag-chat"><header class="ag-top"><span id="agHead" class="ag-pillhead"></span><small id="agCaseContext" class="ag-note"></small></header>
        <div id="agLog" class="ag-log" aria-live="polite"></div>
        <div id="agAsks" class="ag-asks"></div>
        <form id="agForm" class="ag-form"><textarea id="agInput" rows="2" aria-label="Message"></textarea>
          <div class="ag-formrow"><button type="button" id="agReplies" class="ag-replies" aria-haspopup="menu" aria-expanded="false" hidden></button><div id="agReplyMenu" class="ag-menu" role="menu" aria-label="Who answers your messages" hidden></div><small id="agFormNote">Answers from live platform data · read-only</small><button id="agSend" type="submit" aria-label="Send"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button></div></form>
      </main>
      <aside id="agSide" class="ag-side" aria-label="Agent profile"></aside></section>`);
    $('agents').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.agent) select(b.dataset.agent);
      else if (b.dataset.side) { S.tab = b.dataset.side; S.sub = null; renderSide(); }
      else if (b.dataset.sub) { S.sub = b.dataset.sub; renderSide(); $('agSide').scrollTop = 0; }
      else if (b.classList.contains('ag-back') || b.classList.contains('ag-back-c')) {
        S.sub = ['source', 'add-mcp'].includes(S.sub) ? 'connectors' : null; CONN.err = null; CONN.confirm = false; renderSide();
      }
      else if (b.dataset.src) { S.sub = 'source'; S.src = b.dataset.src; CONN.draft = null; CONN.err = null; CONN.confirm = false; renderSide(); $('agSide').scrollTop = 0; }
      else if (b.dataset.add === 'remote_mcp') { S.sub = 'add-mcp'; CONN.err = null; renderSide(); $('agMcpName')?.focus(); }
      else if (b.dataset.ctest) { const c = CONN.items.find((x) => x.id === S.src); connectorAction(() => testConnector(c)); }
      else if (b.dataset.csave) {
        const c = CONN.items.find((x) => x.id === S.src), d = CONN.draft;
        connectorAction(() => patchConnector(c, {...(c.kind === 'remote_mcp' ? {capabilities: d.caps} : {}), grants: d.grants}), () => { CONN.draft = null; });
      }
      else if (b.dataset.cunassign) {
        const c = CONN.items.find((x) => x.id === S.src), role = ROLE_OF[S.who];
        connectorAction(() => patchConnector(c, {grants: c.grants.filter((g) => g.role !== role)}), () => { CONN.draft = null; S.sub = 'connectors'; });
      }
      else if (b.dataset.cremove) {
        if (b.dataset.cremove !== '2') { CONN.confirm = b.dataset.cremove === '1'; renderSide(); }
        else {
          const c = CONN.items.find((x) => x.id === S.src); CONN.confirm = false;
          connectorAction(() => json(`/agent/connectors/${c.id}?revision=${c.revision}`, {method: 'DELETE'}), () => { S.sub = 'connectors'; });
        }
      }
      else if (b.dataset.ask) send(b.dataset.ask);
      else if (b.id === 'agReplies') { $('agReplyMenu').hidden = !$('agReplyMenu').hidden; renderReplies(); }
      else if (b.id === 'agMore') { S.more = !S.more; renderSide(); }
      else if (b.dataset.members) { S.more = false; S.members = true; renderSide(); renderMembers(); }
      else if (b.dataset.close) { S.members = false; renderMembers(); }
      else if (b.dataset.fold) { (S.folded ||= {})[b.dataset.fold] = !S.folded[b.dataset.fold]; renderSide(); }
      else if (b.id === 'agSave') saveSettings(S.who);
      else if (b.dataset.reload) { const d = S.data[S.who]; d.saveError = null; loadSettings(S.who, {discard: true}).then(renderSide); }
      else if (b.dataset.reply) { S.replyTo = b.dataset.reply; $('agReplyMenu').hidden = true; renderReplies(); $('agInput').focus(); }
    });
    // the path is fixed when the click is dispatched, so it still holds the button after renderReplies replaced its contents
    document.addEventListener('click', (e) => { if (!e.composedPath().some((n) => n.id === 'agReplyMenu' || n.id === 'agReplies') && !$('agReplyMenu').hidden) { $('agReplyMenu').hidden = true; renderReplies(); } });
    document.addEventListener('click', (e) => {
      const path = e.composedPath();
      if (S.more && !path.some((n) => n.id === 'agMore' || n.id === 'agMoreMenu')) { S.more = false; renderSide(); }
      if (S.members && path[0]?.id === 'agSheet') { S.members = false; renderMembers(); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (S.members) { S.members = false; renderMembers(); return; }
      if (S.more) { S.more = false; renderSide(); $('agMore')?.focus(); }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('agReplyMenu').hidden) { $('agReplyMenu').hidden = true; renderReplies(); $('agReplies').focus(); } });
    // typing and switches change the draft in place; only the footer is redrawn, so focus and caret stay
    const footer = () => {
      const d = S.data[S.who]; if (!d?.draft) return;
      const dirty = changed(d); d.saveNotice = null; $('agSide').querySelector('.ag-ed-ok')?.remove();
      $('agSaveState').textContent = dirty ? 'Unsaved changes' : `Revision ${d.settings.revision}`;
      $('agSave').disabled = !dirty || !d.draft.soul.trim();
    };
    $('agSide').addEventListener('input', (e) => {
      const d = S.data[S.who]; const f = e.target.dataset?.field;
      if (d?.draft && f) { d.draft[f] = e.target.value; footer(); }
    });
    $('agSide').addEventListener('change', (e) => {
      const ds = e.target.dataset || {};
      if (ds.others) { CONN.others = e.target.checked; renderSide(); return; }
      if (e.target.id === 'agMcpAuth') { $('agMcpTok').hidden = e.target.value === 'none'; $('agMcpSecret').required = e.target.value !== 'none'; return; }
      if (ds.enable) { const c = CONN.items.find((x) => x.id === S.src); connectorAction(() => patchConnector(c, {enabled: e.target.checked})); return; }
      if (ds.cap || ds.grant) {
        const dr = CONN.draft; if (!dr) return;
        if (ds.cap) dr.caps = e.target.checked ? [...dr.caps, ds.cap] : dr.caps.filter((n) => n !== ds.cap);
        else {
          const role = ROLE_OF[S.who], g = dr.grants.find((x) => x.role === role), ids = g ? g.identities : [];
          const next = e.target.checked ? [...ids, ds.grant] : ids.filter((i) => i !== ds.grant);
          dr.grants = [...dr.grants.filter((x) => x.role !== role), ...(next.length ? [{role, identities: next}] : [])];
        }
        const c = CONN.items.find((x) => x.id === S.src), btn = $('agSide').querySelector('[data-csave]');
        if (btn && c) btn.disabled = CONN.busy || !accessChanged(c);
        return;
      }
      const d = S.data[S.who]; const t = e.target.dataset?.tool;
      if (!d?.draft || !t) return;
      d.draft.disabled_tools = e.target.checked ? d.draft.disabled_tools.filter((n) => n !== t) : [...d.draft.disabled_tools, t];
      footer();
    });
    $('agSide').addEventListener('submit', (e) => { if (e.target.id === 'agMcpForm') { e.preventDefault(); addMcp(e.target); } });
    $('agForm').addEventListener('submit', (e) => { e.preventDefault(); send($('agInput').value); });
    $('agInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send($('agInput').value); } });
    renderAll(); setAgentContext(activeCase, farmTime);
    Promise.all([loadChat('group'), loadFeed(), loadIncidents(), ...AGENTS.map((a) => Promise.all([loadChat(a.key), loadRuns(a.key)]))]).then(renderAll);
    select(S.who);
    S.timer = setInterval(refresh, REFRESH_MS);
  } else refresh();
}

// The dashboard's "Ask about this" posts {type:'vsf:ask-agent', agent, text}: select that agent and prefill the box.
export function askAgent(key, text) {
  if (!AGENTS.some((a) => a.key === key)) return;
  mountAgents();
  if (S.who !== key) select(key);
  const box = $('agInput');
  box.value = String(text || '').slice(0, 2000);
  box.focus();
}
