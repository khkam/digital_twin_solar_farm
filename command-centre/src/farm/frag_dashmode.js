
/* ---------------- dashboard mode (index.html?view=dash) ---------------- */
// The dashboard's "Live 3D plant" card embeds this page. Here the farm's own controls are hidden, chips show the
// live devices, and a click goes to the dashboard's details panel. src/shared/mapLink.js is the contract.
const DASH = new URLSearchParams(location.search).get('view') === 'dash';
const dashChips = [];
let mapMode = 'panel';
const HEAT_LOW = new THREE.Color('#e5484d'), HEAT_MID = new THREE.Color('#f5a623'), HEAT_OK = new THREE.Color('#2f6fd6');
// "Output vs baseline": red at 60% or less of a string's own baseline, amber at 85%, blue at 100%
function heatColor(r) {
  const c = new THREE.Color();
  if (r == null) return c.copy(NODATA);
  if (r >= 0.85) return c.copy(HEAT_MID).lerp(HEAT_OK, Math.min(1, (r - 0.85) / 0.15));
  return c.copy(HEAT_LOW).lerp(HEAT_MID, Math.max(0, (r - 0.6) / 0.25));
}
let mapSelection = null, shellFarmTime = null;
function dashPick(p, info = null, silent = false) {
  mapSelection = info;
  // the camera goes there; the dashboard shows the details
  if (p && p.string) openInfo({ kind: 'string', id: p.string, module: info?.module,
    scope: info?.targets?.map(t => t.replace(/\.M\d+$/, '')).filter(t => parseStr(t)) }, false);
  else if (p && p.inverter) openInfo({ kind: 'inverter', id: p.inverter }, false);
  else if (p && p.emi) openInfo({ kind: 'emi', id: 'EMI-01' }, false);
  else if (p && (p.ess || p.meter)) {
    const point = p.ess ? new V3(-16.5, 4.5, 23) : new V3(-42, 7.6, 23);
    closeCard(false); focus = { point, t: 0, dist: 18 }; homeAnim = null;
  }
  else closeCard(false);
  if (!silent) parent.postMessage({ type: 'vsf:map-select', info: pickToInfo(p) }, location.origin);
}
if (DASH) {
  document.body.classList.add('dash');
  const st = document.createElement('style');
  st.textContent = `body.dash :is(#brand,#ctrl,#opPanel,#dashCard,#dashView,#hint,#toasts,#tip,#card.info){display:none!important}
body.dash .site{display:none!important}
.chip{position:absolute;left:0;top:0;padding:4px 10px;border-radius:999px;border:1px solid var(--b,rgba(255,255,255,.18));background:rgba(14,18,24,.86);color:#eef1f4;font:600 12px Inter,system-ui,sans-serif;white-space:nowrap;cursor:pointer;pointer-events:auto}
.chip:hover,.chip:focus-visible{background:rgba(30,38,50,.95);outline:none;border-color:#fff}`;
  document.head.append(st);
  const chip = (cls, p, border, pick) => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'chip ' + cls;
    if (border) el.style.setProperty('--b', border);
    el.addEventListener('click', () => dashPick(pick)); overlay.appendChild(el);
    const c = { el, p }; dashChips.push(c); return c;
  };
  const emi = chip('emi', EMI_POS.clone().setY(6.5), '#f5a623', { emi: true });
  const ess = chip('ess', new V3(-16.5, 4.5, 23), '#7be0a6', { ess: true });
  const grid = chip('grid', new V3(-42, 7.6, 23), '#4cc3dd', { meter: true });
  const invs = INVERTERS.map((iv) => Object.assign(chip('inv', new V3(iv.position.x, 3.2, iv.position.z), null, { inverter: iv.userData.id }), { id: invId(iv.userData.id) }));
  const paint = () => {
    emi.el.textContent = chipText.emi(store.emi); ess.el.textContent = chipText.ess(store.ess); grid.el.textContent = chipText.grid(store.meter);
    for (const c of invs) c.el.textContent = chipText.inverter(c.id, store.inverters[c.id]);
  };
  for (const k of ['telemetry', 'emi', 'ess', 'meter', 'inverters']) bus.on('store:' + k, paint);
  paint();
}
if (!DASH && parent !== window) {
  const ask = document.createElement('button');
  ask.type = 'button'; ask.textContent = 'Ask about this'; ask.className = 'ib';
  ask.addEventListener('click', () => parent.postMessage({type:'vsf:ask-agent'}, location.origin));
  $('cInfo').after(ask);
  const style = document.createElement('style');
  style.textContent = '#card:not(.info) #cInfo + button{display:none}';
  document.head.append(style);
}
if (DASH || parent !== window) {
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.origin !== location.origin || e.source !== parent || !m || m.type !== 'vsf:map') return;
    if (Number.isFinite(m.farmTime)) shellFarmTime = m.farmTime;
    if (m.mode) { mapMode = m.mode === 'heat' ? 'heat' : 'panel'; paintStrings(); }
    if (m.focus === 'all') { cardAgent = null; cardInfo = null; card.classList.remove('open', 'info'); focus = null; homeAnim = { t: 0 }; }
    if (m.focus === 'issue') {
      const at = zone.visible ? zoneAnchor.clone() : hotspot.visible ? hotspot.position.clone() : null;
      if (at) { focus = { point: at, t: 0, dist: 30 }; homeAnim = null; }
    }
    if ('select' in m) dashPick(infoToPick(m.select), m.select, !!m.silent);
    if (m.clear) closeCard();
  });
  parent.postMessage({ type: 'vsf:map-ready' }, location.origin);
}
