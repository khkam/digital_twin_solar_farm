// Helio's Agents tab against a stand-in gateway: the live platform's /health, and the agent routes
// /agent/chat/<role>/messages, /agent/profile/<role> and /agent/runs/<role>. Needs a built out/index.html (npm run build).
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const HELIO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'index.html');
const turn = (id, text, reply) => ({
  request: {id, text, farm_time: '2026-12-05T06:20:00Z'},
  task: {state: reply ? 'done' : 'running'},
  reply: reply && {id: `${id}:reply`, text: reply, farm_time: '2026-12-05T06:21:00Z'},
});
const RUNS = {
  mgr: [{run_id: 'r2', reason: 'routine.startup', incident_id: null, started_at: '2026-12-05T06:25:49Z', finished_at: '2026-12-05T06:27:02Z',
    status: 'failed', error: 'repeat_limit', tool_calls: 17, cost_usd: 2.66},
  {run_id: 'r1', reason: 'approval.requested', incident_id: 'INC-0002', started_at: '2026-12-05T02:50:34Z', finished_at: '2026-12-05T02:51:10Z',
    status: 'done', error: null, tool_calls: 6, cost_usd: 0.5}],
  pe: [], ops: [],
};

let server, base, browser, posted, runsRoute, feedRoute = true, feed = [], incidents = [];
// the agents' editable settings behind /agent/settings/<key>; null = the gateway has no such route yet
let settings = null, patched = [], conflict = false;
// workspace connectors behind /agent/connectors; null = no such gateway route
let connectors = null, connectorCalls = [];
const MCP_TOOLS = [{name: 'get_forecast', description: 'Hourly forecast for a site.', input_schema: {}, read_only: true, grantable: true, review: 'Declared read-only', fingerprint: 'a'},
  {name: 'delete_site', description: 'Removes a site.', input_schema: {}, read_only: false, grantable: false, review: 'Not declared read-only', fingerprint: 'b'}];
const chats = {};
before(async () => {
  assert.ok(fs.existsSync(HELIO), 'out/index.html missing: run npm run build');
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (status, body) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(body)); };
    if (u.pathname === '/helio.html') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(fs.readFileSync(HELIO)); }
    if (u.pathname === '/index.html' || u.pathname === '/dashboard.html') { res.writeHead(200, {'content-type': 'text/html'}); return res.end('<!doctype html><title>stub</title>'); }
    if (u.pathname === '/health') return send(200, {ok: true, playback: {paused: true, speed: 1}});
    const cm = /^\/agent\/connectors(?:\/([^/]+)(?:\/(test))?)?$/.exec(u.pathname);
    if (cm) {
      if (!connectors) return send(404, {ok: false, error: {code: 'not_found', message: 'Not an agent route.'}});
      let body = '';
      req.on('data', (c) => { body += c; });
      return req.on('end', () => {
        const input = body ? JSON.parse(body) : null;
        connectorCalls.push({method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: input});
        const [, id, action] = cm;
        const found = connectors.find((c) => c.id === id);
        if (!id && req.method === 'GET') return send(200, connectors);
        if (!id && req.method === 'POST') {
          const c = {id: `remote-${connectors.length + 1}`, kind: 'remote_mcp', name: input.name, revision: 1, configuration_revision: 1,
            config: {kind: 'remote_mcp', name: input.name, endpoint: input.endpoint, auth: input.auth}, enabled: false, health: 'untested',
            capabilities: [], resources: [], grants: [], last_test: null};
          connectors.push(c); return send(201, c);
        }
        if (!found) return send(404, {detail: {detail: 'No such connector.'}});
        if (action === 'test') {
          found.last_test = {revision: found.revision, configuration_revision: found.configuration_revision, tested_at: '2026-12-05T02:30:00Z', passed: true,
            server_name: 'Weather', server_version: '1.2', protocol: '2025-06-18', tools: MCP_TOOLS};
          found.health = 'healthy'; found.revision += 1; return send(200, found.last_test);
        }
        if (req.method === 'PATCH') {
          if (input.revision !== found.revision) return send(409, {detail: {detail: 'This connector changed. Reload it.'}});
          for (const k of ['enabled', 'grants', 'capabilities']) if (k in input) found[k] = input[k];
          found.revision += 1; return send(200, found);
        }
        if (req.method === 'DELETE') { connectors.splice(connectors.indexOf(found), 1); res.writeHead(204); return res.end(); }
        send(405, {});
      });
    }
    const sm = /^\/agent\/settings\/(pe|ops|mgr)$/.exec(u.pathname);
    if (sm) {
      const m = sm;
      if (!settings) return send(404, {ok: false, error: {code: 'not_found', message: 'Not an agent route.'}});
      const current = settings[m[1]];
      if (req.method === 'PATCH') {
        let body = '';
        req.on('data', (c) => { body += c; });
        return req.on('end', () => {
          const edit = JSON.parse(body); patched.push({role: m[1], ...edit});
          if (conflict || edit.revision !== current.revision) return send(409, {detail: 'These settings changed since you opened them.'});
          Object.assign(current, edit, {revision: current.revision + 1});
          send(200, current);
        });
      }
      return send(200, current);
    }
    if (u.pathname === '/api/v1/incidents') return send(200, {ok: true, data: {items: incidents, next_cursor: null}});
    if (u.pathname === '/agent/feed') return feedRoute ? send(200, {items: feed, next_before: null}) : send(404, {ok: false, error: {code: 'not_found', message: 'Not an agent route.'}});
    let m = /^\/agent\/chat\/(pe|ops|mgr|group)\/messages$/.exec(u.pathname);
    if (m) {
      const list = chats[m[1]] ||= [];
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (c) => { body += c; });
        return req.on('end', () => {
          const sent = JSON.parse(body); posted = {role: m[1], ...sent};
          const id = `msg_${list.length + 1}`;
          list.push(turn(id, sent.text, null));
          setTimeout(() => { list[list.length - 1] = turn(id, sent.text, 'Plant healthy. **INC-0001** stays open; waiting on VT-0001.\n- No new work\n- Recheck at 15:06'); }, 600);
          send(202, {message_id: id});
        });
      }
      const ids = u.searchParams.getAll('message_ids');
      return send(200, {context_epoch: 3, turns: ids.length ? list.filter((t) => ids.includes(t.request.id)) : list});
    }
    m = /^\/agent\/profile\/(pe|ops|mgr)$/.exec(u.pathname);
    if (m) return send(200, {soul: {text: '# Role\nYou coordinate the investigation.'}, playbooks: [{id: 'scenario:soiling'}], tools: ['get_incident', 'list_approvals'],
      memory: {facts: []}, limits: {root_turns: 12, root_tools: 24, root_seconds: 300}});
    m = /^\/agent\/runs\/(pe|ops|mgr)$/.exec(u.pathname);
    if (m) return runsRoute ? send(200, {runs: RUNS[m[1]]}) : send(404, {ok: false, error: {code: 'not_found', message: 'Not an agent route.'}});
    send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function openAgents(key = 'mgr') {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${base}/helio.html`);
  await page.locator('#boot').waitFor({state: 'detached', timeout: 15000});
  await page.click('#sbtog');
  await page.click('#tabs button[data-tab=agents]');
  await page.locator('#agents').waitFor({state: 'visible'});
  if (key) await page.click(`#agList button[data-agent=${key}]`);
  return page;
}

test('the Agents tab lists the three agents and shows a run that stopped', async () => {
  runsRoute = true;
  chats.mgr = [turn('msg_0', 'Why is INC-0001 still open?', 'The evidence cannot name the fault yet.')];
  const page = await openAgents();
  assert.deepEqual(await page.locator('#agList button b').allTextContents(), ['Solar Operations', 'Farm Manager', 'Platform Engineer', 'Field Ops Manager']);
  await page.locator('#agLog').getByText('The evidence cannot name the fault yet.').waitFor();
  assert.equal(await page.locator('#tabs button[data-tab=agents]').getAttribute('aria-current'), 'page');
  await page.getByText('Stopped · repeat guard').first().waitFor();
  assert.match(await page.locator('.ag-runs').innerText(), /Startup review[\s\S]*17 tool calls[\s\S]*Approval requested · INC-0002/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('a message goes to the agent and its reply shows with record IDs marked', async () => {
  runsRoute = true; chats.pe = [];
  const page = await openAgents();
  await page.click('#agList button[data-agent=pe]');
  await page.fill('#agInput', 'Anything abnormal right now?');
  await page.press('#agInput', 'Enter');
  await page.locator('#agLog').getByText('Recheck at 15:06').waitFor({timeout: 10000});
  assert.equal(posted.role, 'pe');
  assert.equal(posted.text, 'Anything abnormal right now?');
  assert.equal(posted.context_epoch, 3);
  assert.match(posted.client_message_id, /^[0-9a-f]{32}$/);
  assert.deepEqual(await page.locator('.ag-card .ag-id').allTextContents(), ['INC-0001', 'VT-0001']);
  assert.equal(await page.locator('.ag-card b').first().innerText(), 'INC-0001');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('agent text is shown as text, never as markup', async () => {
  runsRoute = true;
  chats.ops = [turn('msg_x', 'hi', '<img src=x onerror="window.__owned=1"> <b>not bold</b>')];
  const page = await openAgents();
  await page.click('#agList button[data-agent=ops]');
  await page.locator('#agLog').getByText('<img src=x onerror="window.__owned=1"> <b>not bold</b>').waitFor();
  assert.equal(await page.locator('#agLog img').count(), 0);
  assert.equal(await page.evaluate(() => window.__owned), undefined);
  await page.close();
});

test('without the runs route the Activity panel says so instead of failing', async () => {
  runsRoute = false;
  const page = await openAgents();
  await page.getByText('Run history needs the gateway route').waitFor();
  assert.deepEqual(page.errors, []);
  await page.close();
});

test("the dashboard's Ask about this opens the agent with the question in the box", async () => {
  runsRoute = true;
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  await page.goto(`${base}/helio.html`);
  await page.locator('#boot').waitFor({state: 'detached', timeout: 15000});
  await page.locator('button[data-tab="dashboard"]').evaluate(b => b.click());
  const dashboard = page.frameLocator('#tdash').locator('body');
  await dashboard.evaluate(() => parent.postMessage({type: 'vsf:ask-agent', agent: 'pe', text: "What's going on with INV-09.PV07?"}, location.origin));
  await page.locator('#agents').waitFor({state: 'visible'});
  assert.equal(await page.inputValue('#agInput'), "What's going on with INV-09.PV07?");
  assert.equal(await page.locator('#agList button[aria-current=true] b').innerText(), 'Platform Engineer');
  await dashboard.evaluate(() => parent.postMessage({type: 'vsf:ask-agent', agent: 'nobody', text: 'x'}, location.origin));
  assert.equal(await page.locator('#agList button[aria-current=true] b').innerText(), 'Platform Engineer');
  await page.close();
});

test('the list, chat and profile sit side by side, left to right, in the window', async () => {
  // Live 2026-12-04: Helio's own nav rules pinned the agent list to the bottom right and pushed the chat off screen.
  runsRoute = true;
  const page = await openAgents();
  await page.click('#sbtog'); // hide the sidebar, as when the tab is in use
  await page.waitForFunction(() => document.getElementById('agList').getBoundingClientRect().x === 0);
  const box = async (sel) => page.locator(sel).boundingBox();
  const [list, chat, side] = [await box('#agList'), await box('.ag-chat'), await box('#agSide')];
  assert.equal(list.x, 0); assert.equal(list.y, 0); assert.equal(list.height, 900);
  assert.equal(chat.x, list.x + list.width); assert.ok(chat.width >= 560, `chat is ${chat.width}px wide`);
  assert.equal(side.x, chat.x + chat.width); assert.equal(Math.round(side.x + side.width), 1440);
  await page.close();
});

test('with the sidebar open the agent list moves aside instead of hiding under it', async () => {
  runsRoute = true;
  const page = await openAgents(); // sidebar still open
  await page.waitForTimeout(400);
  const list = await page.locator('#agList').boundingBox();
  assert.equal(list.x, 280);
  await page.click('#agList button[data-agent=ops]');
  assert.equal(await page.locator('#agList button[aria-current=true] b').innerText(), 'Field Ops Manager');
  await page.close();
});

test('Settings is a grouped list whose rows open the soul, memory, tools and playbooks', async () => {
  runsRoute = true;
  const page = await openAgents();
  await page.click('.ag-tabs button[data-side=settings]');
  const set = page.locator('.ag-set');
  assert.deepEqual(await set.locator('h3').allTextContents(), ['Agent', 'Wakes up on', 'Limits', 'Soul and memory', 'Access']);
  const value = async (label) => (await set.locator(`.ag-row:has(.ag-row-l:text-is("${label}")) .ag-row-v`).innerText()).trim();
  assert.equal(await value('Chat'), 'Read-only');
  assert.equal(await value('Last run'), 'Stopped · 14:27');
  assert.equal(await value('Chat reply'), '12 turns · 24 tools');
  assert.equal(await value('Memory'), '0 notes');
  assert.equal(await value('Tools'), '2');
  assert.equal(await value('Playbooks'), '1');
  assert.ok((await set.locator('.ag-row-l').allTextContents()).includes('Approval requested'));
  // rows with more behind them open a page in the panel, with a way back
  await set.locator('button.ag-row:has-text("Soul")').click();
  assert.equal(await page.locator('.ag-sub-h').innerText(), 'Farm Manager / Soul');
  assert.match(await page.locator('.ag-sub').innerText(), /You coordinate the investigation\./);
  await page.click('.ag-back');
  await set.locator('button.ag-row:has-text("Tools")').click();
  assert.deepEqual(await page.locator('.ag-sub .ag-row-l').allTextContents(), ['get_incident', 'list_approvals']);
  await page.click('.ag-back');
  await set.locator('button.ag-row:has-text("Playbooks")').click();
  assert.deepEqual(await page.locator('.ag-sub .ag-row-l').allTextContents(), ['Soiling']);
  await page.click('.ag-back');
  assert.equal(await set.locator('h3').count(), 5);
  assert.deepEqual(page.errors, []);
  await page.close();
});

const groupTurn = (id, text, mentions, at, reply = null, consultations = []) => ({
  accepted: {message_id: id, recipient_id: mentions.length === 1 ? mentions[0] : 'farm_manager'},
  request: {id, text, actor_id: 'alice', actor_kind: 'human', mentions, farm_time: at},
  task: {state: reply ? 'done' : 'running'},
  reply: reply && {id: `${id}:reply`, actor_id: reply.by, actor_kind: 'agent', text: reply.text, farm_time: reply.at},
  consultations,
});

test('the group shows the chat and what the agents told each other, in farm-time order', async () => {
  runsRoute = true; feedRoute = true;
  chats.group = [groupTurn('g1', 'Is INV-09 back to normal?', [], '2026-12-05T03:20:00Z',
    {by: 'farm_manager', text: 'Yes. **INC-0002** can close.', at: '2026-12-05T03:21:30Z'},
    [{task: {requester_id: 'farm_manager', recipient_id: 'platform_engineer', brief: 'Has INV-09 recovered?', state: 'done'},
      assignee_account: {summary: 'Recovered to 98% of baseline.', suggested_next_step: 'Close INC-0002.'}}])];
  feed = [
    {id: 'evt-9', seq: 9, time: '2026-12-05T11:09:00+08:00', incident_id: 'INC-0002', kind: 'decision', agent: 'mgr', to: null, text: 'Approve the cleaning.', ref: null},
    {id: 'evt-6', seq: 6, time: '2026-12-05T10:06:00+08:00', incident_id: 'INC-0002', kind: 'note', agent: 'pe', to: null, text: 'Six strings near 80%.', ref: null},
    {id: 'evt-5', seq: 5, time: '2026-12-05T10:05:00+08:00', incident_id: 'INC-0002', kind: 'note', agent: 'pe', to: null, text: 'Six strings near 80%.', ref: null},
    {id: 'evt-4', seq: 4, time: '2026-12-05T10:04:00+08:00', incident_id: 'INC-0002', kind: 'handoff', agent: 'pe', to: 'ops', text: 'Please inspect INV-09.PV07–PV12.', ref: 'inspection_request'},
  ];
  const page = await openAgents(null);
  assert.equal(await page.locator('#agList button[aria-current=true] b').innerText(), 'Solar Operations');
  const log = page.locator('#agLog');
  await log.getByText('Recovered to 98% of baseline.').waitFor();
  const order = await log.locator('[data-at]').evaluateAll((els) => els.map((e) => e.dataset.who + ':' + e.dataset.kind));
  assert.deepEqual(order, ['pe:handoff', 'pe:note', 'mgr:decision', 'you:message', 'pe:consult', 'mgr:reply']);
  const handoff = log.locator('[data-kind=handoff]');
  assert.match(await handoff.innerText(), /Platform Engineer[\s\S]*Field Ops Manager[\s\S]*Please inspect INV-09\.PV07–PV12\./);
  // the same note twice in a row is shown once
  assert.equal(await log.getByText('Six strings near 80%.').count(), 1);
  assert.match(await log.locator('[data-kind=consult]').innerText(), /Farm Manager asked[\s\S]*Has INV-09 recovered\?[\s\S]*Recovered to 98% of baseline\./);
  assert.match(await log.locator('[data-kind=reply]').innerText(), /Farm Manager[\s\S]*INC-0002 can close\./);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('a group message goes to whoever Replies names', async () => {
  runsRoute = true; feedRoute = true; feed = []; chats.group = [];
  const page = await openAgents(null);
  const ask = async (who, text) => {
    await page.click('#agReplies');
    await page.locator('#agReplyMenu').getByRole('menuitemradio', {name: who}).click();
    assert.equal((await page.locator('#agReplies').textContent()).replace(/\s+/g, ' ').trim(), `Replies: ${who}`);
    await page.fill('#agInput', text);
    await page.press('#agInput', 'Enter');
    await page.locator('#agLog').getByText('Recheck at 15:06').nth(chats.group.length - 1).waitFor({timeout: 10000});
    return posted;
  };
  let sent = await ask('Farm Manager', 'Status?');
  assert.equal(sent.role, 'group'); assert.deepEqual(sent.mentions, []);
  sent = await ask('Platform Engineer', 'Any anomaly?');
  assert.deepEqual(sent.mentions, ['platform_engineer']);
  sent = await ask('All agents', 'Plan for INV-09?');
  assert.deepEqual(sent.mentions, ['farm_manager', 'platform_engineer', 'field_ops_manager']);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('without the feed route the group still chats and says the agent feed is coming', async () => {
  runsRoute = true; feedRoute = false; chats.group = [];
  const page = await openAgents(null);
  await page.locator('#agLog').getByText('needs the gateway route /agent/feed').waitFor();
  assert.deepEqual(page.errors, []);
  feedRoute = true;
  await page.close();
});

test('evidence ids in a reply become a small source chip, and backticks become code', async () => {
  // live 2026-12-04: a reply showed `chat_1a77633797a7445fa346d93d975c4efe:read:1` as raw text
  runsRoute = true;
  chats.ops = [turn('msg_e', 'hi', 'Output was within 1% (evidence `chat_1a77633797a7445fa346d93d975c4efe:read:1`). Call `get_plant_status` again.')];
  const page = await openAgents('ops');
  const card = page.locator('#agLog .ag-card').last();
  await card.waitFor();
  assert.doesNotMatch(await card.innerText(), /chat_1a77|`/);
  assert.equal(await card.locator('.ag-src').innerText(), 'source 1');
  assert.equal(await card.locator('.ag-src').getAttribute('title'), 'chat_1a77633797a7445fa346d93d975c4efe:read:1');
  assert.equal(await card.locator('code').innerText(), 'get_plant_status');
  await page.close();
});

test('the group panel lists what needs you, what is open and what is closed, and Members opens from the menu', async () => {
  runsRoute = true; feedRoute = true; chats.group = [];
  const ev = (seq, kind, agent, text, ref, to = null) => ({id: `evt-${seq}`, seq, time: `2026-12-05T10:${String(seq).padStart(2, '0')}:00+08:00`,
    incident_id: 'INC-0001', kind, agent, to, text, ref});
  feed = [ev(9, 'approval_requested', 'ops', 'T-0004 needs approval.', 'APR-0003', 'human'),
    ev(5, 'task_completed', 'ops', 'Drone inspection T-0002 finished: soiling.', 'T-0002')];
  incidents = [{incident_id: 'INC-0001', title: 'M14 power deficit', status: 'awaiting_field', assignee: 'ops', updated_at: '2026-12-05T10:07:00+08:00'}];
  const page = await openAgents(null);
  const side = page.locator('#agSide');
  await side.getByText('Needs your approval').waitFor();
  assert.equal(await side.locator('.ag-who p').innerText(), '1 needs you');
  assert.deepEqual(await side.locator('.ag-sec-h').allInnerTexts(), ['Needs you', 'Open', 'Closed']);
  assert.match(await side.locator('[data-sec=needs]').innerText(), /T-0004[\s\S]*Needs your approval[\s\S]*10:09/);
  assert.match(await side.locator('[data-sec=open]').innerText(), /INC-0001[\s\S]*M14 power deficit[\s\S]*Awaiting field/);
  assert.match(await side.locator('[data-sec=closed]').innerText(), /T-0002[\s\S]*Drone inspection T-0002 finished/);
  // the explanations of routing and of what the room shows are gone
  assert.doesNotMatch(await side.innerText(), /Who answers|Also shown here|Nobody named/);
  await page.click('#agMore');
  await page.getByRole('menuitem', {name: 'Members…'}).click();
  const sheet = page.getByRole('dialog', {name: 'Members'});
  await sheet.waitFor();
  assert.deepEqual(await sheet.locator('.ag-mem b').allInnerTexts(), ['Alice (you)', 'Farm Manager', 'Platform Engineer', 'Field Ops Manager']);
  await page.keyboard.press('Escape');
  await sheet.waitFor({state: 'detached'});
  assert.deepEqual(page.errors, []);
  feed = []; incidents = [];
  await page.close();
});

const SETTINGS = () => ({mgr: {role_id: 'farm_manager', revision: 0, soul: '# Farm Manager\n\nYou coordinate the investigation.', memory: 'Crew B prefers mornings.',
  disabled_tools: [], tools: [{name: 'create_incident', description: 'Act on the Solar-Farm platform.'},
    {name: 'get_incident', description: 'Read the Solar-Farm platform.'}, {name: 'consult_peer', description: 'Delegate a scoped question to another specialist.'}]}});

async function openSettings(page, row) {
  await page.click('#agSide button[data-side=settings]');
  await page.click(`#agSide button[data-sub=${row}]`);
}

test('Soul, Memory and Tools are edited in Settings and saved together as one revision', async () => {
  runsRoute = true; settings = SETTINGS(); patched = []; conflict = false;
  const page = await openAgents('mgr');
  await openSettings(page, 'soul');
  const soul = page.getByRole('textbox', {name: 'SOUL.md'});
  assert.equal(await soul.inputValue(), '# Farm Manager\n\nYou coordinate the investigation.');
  assert.equal(await page.locator('#agSaveState').innerText(), 'Revision 0');
  assert.equal(await page.locator('#agSave').isDisabled(), true);
  await soul.fill('# Farm Manager\n\nYou coordinate. Ask before cleaning.');
  assert.equal(await page.locator('#agSaveState').innerText(), 'Unsaved changes');
  // the edit survives moving to another page of Settings
  await page.click('.ag-back');
  await page.click('#agSide button[data-sub=memory]');
  await page.getByRole('textbox', {name: 'MEMORY.md'}).fill('Crew B prefers mornings.\nThe east gate is locked after 18:00.');
  await page.click('.ag-back');
  await page.click('#agSide button[data-sub=tools]');
  const tool = page.getByRole('switch', {name: 'Get incident'});
  assert.equal(await tool.isChecked(), true);
  await tool.uncheck();
  await page.click('#agSave');
  await page.getByRole('status').filter({hasText: 'Saved. Instructions apply to new runs.'}).waitFor();
  assert.deepEqual(patched, [{role: 'mgr', revision: 0, soul: '# Farm Manager\n\nYou coordinate. Ask before cleaning.',
    memory: 'Crew B prefers mornings.\nThe east gate is locked after 18:00.', disabled_tools: ['get_incident']}]);
  assert.equal(await page.locator('#agSaveState').innerText(), 'Revision 1');
  await page.click('.ag-back');
  assert.match(await page.locator('#agSide button[data-sub=tools]').innerText(), /2 of 3/);
  assert.deepEqual(page.errors, []);
  settings = null;
  await page.close();
});

const MODEL_CHOICE = {model: 'gpt-6.2-sol', effort: 'high', efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  models: [{id: 'gpt-6.1-terra', label: 'Terra'}, {id: 'gpt-6-luna', label: 'Luna'}, {id: 'gpt-6.2-sol', label: 'Sol'}, {id: 'gpt-6.2-astra', label: 'Astra'}]};
test('each agent picks its model and thinking level in Settings, saved with the rest', async () => {
  runsRoute = true; settings = SETTINGS(); Object.assign(settings.mgr, MODEL_CHOICE); patched = []; conflict = false;
  const page = await openAgents('mgr');
  await page.click('#agSide button[data-side=settings]');
  assert.match(await page.locator('#agSide button[data-sub=model]').innerText(), /Sol · High/);
  await page.click('#agSide button[data-sub=model]');
  assert.deepEqual(await page.getByRole('radiogroup', {name: 'Model'}).getByRole('radio').evaluateAll((rs) => rs.map((r) => r.closest('label').innerText.split('\n')[0])),
    ['Terra', 'Luna', 'Sol', 'Astra']);
  assert.equal(await page.getByRole('radio', {name: 'Sol'}).isChecked(), true);
  assert.equal(await page.getByRole('radio', {name: 'High', exact: true}).isChecked(), true);
  assert.equal(await page.locator('#agSave').isDisabled(), true);
  await page.getByRole('radio', {name: 'Astra'}).check();
  await page.getByRole('radio', {name: 'Extra high'}).check();
  assert.equal(await page.locator('#agSaveState').innerText(), 'Unsaved changes');
  await page.click('#agSave');
  await page.getByRole('status').filter({hasText: 'Saved. Instructions apply to new runs.'}).waitFor();
  assert.equal(patched.length, 1);
  assert.equal(patched[0].model, 'gpt-6.2-astra');
  assert.equal(patched[0].effort, 'xhigh');
  await page.click('.ag-back');
  assert.match(await page.locator('#agSide button[data-sub=model]').innerText(), /Astra · Extra high/);
  assert.deepEqual(page.errors, []);
  settings = null;
  await page.close();
});

test('saving other settings leaves the model and thinking level unchosen', async () => {
  // the agent shows the endpoint's default model (here one outside the four); a soul edit must not save it as a choice
  runsRoute = true; settings = SETTINGS(); Object.assign(settings.mgr, MODEL_CHOICE, {model: 'gpt-5.5'}); patched = []; conflict = false;
  const page = await openAgents('mgr');
  await openSettings(page, 'soul');
  await page.getByRole('textbox', {name: 'SOUL.md'}).fill('# Farm Manager\n\nShorter answers.');
  await page.click('#agSave');
  await page.getByRole('status').filter({hasText: 'Saved. Instructions apply to new runs.'}).waitFor();
  assert.equal(patched.length, 1);
  assert.equal('model' in patched[0], false);
  assert.equal('effort' in patched[0], false);
  await page.click('.ag-back');
  assert.match(await page.locator('#agSide button[data-sub=model]').innerText(), /gpt-5\.5 · High/);
  assert.deepEqual(page.errors, []);
  settings = null;
  await page.close();
});

test('a save over a newer revision says so and offers the saved settings back', async () => {
  runsRoute = true; settings = SETTINGS(); patched = []; conflict = true;
  const page = await openAgents('mgr');
  await openSettings(page, 'soul');
  await page.getByRole('textbox', {name: 'SOUL.md'}).fill('# Farm Manager\n\nChanged.');
  await page.click('#agSave');
  await page.getByRole('alert').filter({hasText: 'These settings changed since you opened them.'}).waitFor();
  conflict = false;
  await page.getByRole('button', {name: 'Reload saved settings'}).click();
  await page.waitForFunction(() => document.querySelector('#agSaveState')?.textContent === 'Revision 0');
  assert.equal(await page.getByRole('textbox', {name: 'SOUL.md'}).inputValue(), '# Farm Manager\n\nYou coordinate the investigation.');
  settings = null;
  await page.close();
});

test('without the settings route Soul stays readable and says editing is coming', async () => {
  runsRoute = true; settings = null;
  const page = await openAgents('mgr');
  await openSettings(page, 'soul');
  await page.locator('#agSide').getByText('Editing needs the gateway route /agent/settings (coming).').waitFor();
  assert.match(await page.locator('#agSide').innerText(), /You coordinate the investigation\./);
  assert.equal(await page.getByRole('textbox', {name: 'SOUL.md'}).count(), 0);
  await page.close();
});

test('an MCP server is added, tested, given to the agent with approved tools and switched on', async () => {
  runsRoute = true; settings = SETTINGS(); connectors = []; connectorCalls = [];
  const page = await openAgents('mgr');
  await openSettings(page, 'connectors');
  const side = page.locator('#agSide');
  await side.getByText('No sources for Farm Manager yet.').waitFor();
  assert.match(await side.locator('[data-add=supabase]').innerText(), /Supabase[\s\S]*Coming next/);
  await side.locator('button[data-add=remote_mcp]').click();
  await page.getByLabel('Connector name').fill('Weather');
  await page.getByLabel('Server URL').fill('https://weather.example/mcp');
  await page.getByLabel('Authentication').selectOption('bearer');
  await page.getByLabel('Access token').fill('tok-123');
  await page.getByRole('button', {name: 'Save and test'}).click();
  // the new server is tested straight away and opens on its own page
  await side.getByText('Passed').waitFor();
  const writes = connectorCalls.filter((c) => c.method !== 'GET');
  assert.deepEqual(writes[0], {method: 'POST', path: '/agent/connectors', query: {},
    body: {kind: 'remote_mcp', name: 'Weather', endpoint: 'https://weather.example/mcp', auth: 'bearer', secret: 'tok-123'}});
  assert.equal(writes[1].path, '/agent/connectors/remote-1/test');
  assert.deepEqual(writes[1].query, {config_revision: '1'});
  assert.match(await side.innerText(), /Weather 1\.2/);
  assert.equal(await page.getByRole('switch', {name: 'delete_site'}).isDisabled(), true);
  await page.getByRole('switch', {name: 'get_forecast'}).check();
  await page.getByRole('switch', {name: 'Farm Manager · Operator Alice'}).check();
  await page.getByRole('button', {name: 'Save access'}).click();
  await page.getByRole('switch', {name: 'Connector on'}).waitFor({state: 'attached'});
  await page.waitForFunction(() => !document.querySelector('#agSide [role=switch][aria-label="Connector on"]')?.disabled);
  await page.getByRole('switch', {name: 'Connector on'}).check();
  await page.waitForFunction(() => document.querySelector('#agSide')?.innerText.includes('On for agents'));
  const patches = connectorCalls.filter((c) => c.method === 'PATCH').map((c) => c.body);
  assert.deepEqual(patches, [{revision: 2, capabilities: ['get_forecast'], grants: [{role: 'farm_manager', identities: ['alice']}]}, {revision: 3, enabled: true}]);
  await page.click('.ag-back');
  assert.match(await side.locator('[data-src=remote-1]').innerText(), /Weather[\s\S]*MCP server · weather\.example[\s\S]*On/);
  await page.click('.ag-back');
  assert.match(await side.locator('#agSide button[data-sub=connectors], button[data-sub=connectors]').first().innerText(), /Connectors\s*1/);
  assert.deepEqual(page.errors, []);
  connectors = null; settings = null;
  await page.close();
});

test('a source another agent uses can be given to this agent, and taken away again', async () => {
  runsRoute = true; settings = SETTINGS(); connectorCalls = [];
  connectors = [{id: 'remote-9', kind: 'remote_mcp', name: 'Tariffs', revision: 4, configuration_revision: 1,
    config: {kind: 'remote_mcp', name: 'Tariffs', endpoint: 'https://tariffs.example/mcp', auth: 'none'}, enabled: true, health: 'healthy',
    capabilities: ['get_forecast'], resources: [], grants: [{role: 'platform_engineer', identities: ['alice']}],
    last_test: {revision: 3, configuration_revision: 1, tested_at: '2026-12-05T02:00:00Z', passed: true, tools: MCP_TOOLS}}];
  const page = await openAgents('mgr');
  await openSettings(page, 'connectors');
  const side = page.locator('#agSide');
  await side.getByText('No sources for Farm Manager yet.').waitFor();
  await page.getByRole('switch', {name: 'Show other workspace sources'}).check();
  await side.locator('[data-src=remote-9]').click();
  // the approved tools are shared, so only this agent's access can change here
  assert.equal(await page.getByRole('switch', {name: 'get_forecast'}).isDisabled(), true);
  await page.getByRole('switch', {name: 'Farm Manager · Operator Alice'}).check();
  await page.getByRole('button', {name: 'Save access'}).click();
  await page.waitForFunction(() => document.querySelector('#agSide')?.innerText.includes('Platform Engineer · Operator Alice, Farm Manager · Operator Alice')
    || document.querySelector('#agSide')?.innerText.includes('Farm Manager · Operator Alice'));
  assert.deepEqual(connectorCalls.filter((c) => c.method === 'PATCH')[0].body, {revision: 4, capabilities: ['get_forecast'],
    grants: [{role: 'platform_engineer', identities: ['alice']}, {role: 'farm_manager', identities: ['alice']}]});
  await page.getByRole('button', {name: 'Remove Farm Manager'}).click();
  await page.waitForFunction(() => document.querySelectorAll('#agSide [data-src]').length === 0 || document.querySelector('#agSide')?.innerText.includes('No sources for Farm Manager yet.'));
  assert.deepEqual(connectorCalls.filter((c) => c.method === 'PATCH')[1].body, {revision: 5, grants: [{role: 'platform_engineer', identities: ['alice']}]});
  connectors = null; settings = null;
  await page.close();
});

test('without the connectors route the page says connectors are coming', async () => {
  runsRoute = true; settings = SETTINGS(); connectors = null;
  const page = await openAgents('mgr');
  await openSettings(page, 'connectors');
  await page.locator('#agSide').getByText('Connectors need the gateway route /agent/connectors (coming).').waitFor();
  settings = null;
  await page.close();
});
