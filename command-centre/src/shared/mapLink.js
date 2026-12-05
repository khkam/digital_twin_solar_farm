// The dashboard's "Live 3D plant" is the realistic farm page (index.html) in dashboard mode, in an iframe.
// This module is the contract between the two: the chips' text and the messages they exchange.
//   dashboard → farm  {type:'vsf:map', mode:'panel'|'heat'} · {focus:'issue'|'plant'} · {select: info} · {clear:true}
//   farm → dashboard  {type:'vsf:map-select', info}  (info null when the selection is cleared) · {type:'vsf:map-ready'}
export const MAP_SRC = 'index.html?view=dash';
const pad = (n) => String(n).padStart(2, '0');
const num = (v, d = 0) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const int = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : Math.round(Number(v)).toLocaleString('en-US'));

export const chipText = {
  emi: (d) => `EMI-01 · ${int(d && d.irradiance_w_m2)} W/m²`,
  ess: (d) => `ESS ${d && d.soc != null ? Math.round(d.soc * 100) : '—'}% · ${int(d && d.power_kw)} kW`,
  grid: (d) => `GRID ${int(d && d.active_power_kw)} kW`,
  inverter: (id, d) => `${id} · ${int(d && d.ac_power_kw)} kW`,
};

// the farm's pick → the dashboard's selection (b = inverter index from 0, j = string index from 0)
export function pickToInfo(p) {
  if (!p) return null;
  if (p.string) { const m = /^INV-(\d+)\.PV(\d+)$/.exec(p.string); return m ? { type: 'string', b: +m[1] - 1, j: +m[2] - 1 } : null; }
  if (p.inverter) return { type: 'inverter', b: +p.inverter - 1 };
  for (const k of ['emi', 'ess', 'meter']) if (p[k]) return { type: k };
  return null;
}
// and back
export function infoToPick(i) {
  if (!i) return null;
  if (i.type === 'string') return { string: `INV-${pad(i.b + 1)}.PV${pad(i.j + 1)}` };
  if (i.type === 'inverter') return { inverter: i.b + 1 };
  return ['emi', 'ess', 'meter'].includes(i.type) ? { [i.type]: true } : null;
}
export { num };

// Keep the picked device separate from the incident's full electrical scope.
export function equipmentInfo(id) {
  for (const [asset, type] of [['EMI-01','emi'], ['ESS-01','ess'], ['METER-01','meter']]) {
    if (id === asset) return {type};
  }
  const m = /^INV-(\d{2})(?:\.PV(\d{2})(?:\.M(\d{2}))?)?$/.exec(id);
  if (!m || +m[1] < 1 || +m[1] > 12 || (m[2] && (+m[2] < 1 || +m[2] > 18))) return null;
  if (!m[2]) return {type:'inverter', b:+m[1]-1};
  const info = {type:'string', b:+m[1]-1, j:+m[2]-1};
  if (m[3]) info.module = +m[3];
  return info;
}
export function equipmentId(info) {
  const p = infoToPick(info);
  if (p?.string) return p.string + (info.module ? '.M' + pad(info.module) : '');
  return p?.inverter ? 'INV-' + pad(p.inverter) : ({emi:'EMI-01',ess:'ESS-01',meter:'METER-01'}[info?.type] || '');
}
function targetIds(record) {
  return [...new Set((record?.targets || []).map(id => id.replace(/^STR-(\d+)-(\d+)$/, 'INV-$1.PV$2')))];
}
export function caseSelection(record, pick) {
  const targets = targetIds(record);
  const info = pick || targets.map(equipmentInfo).find(Boolean);
  if (!record?.incident_id && !info) return null;
  return { ...(info || {type:'incident'}), targets, incidentId: record?.incident_id || null,
    status: record?.status || '', assignee: record?.assignee || '' };
}
export function selectionForPick(info, incidents, preferredId) {
  if (!info) return null;
  const id = equipmentId(info);
  const matches = id ? incidents.filter(r => targetIds(r).some(t =>
    t === id || t.startsWith(id + '.') || id.startsWith(t + '.'))) : [];
  const record = matches.find(r => r.incident_id === preferredId) || (matches.length === 1 ? matches[0] : null);
  return caseSelection(record, info);
}
export function selectionLabel(info) {
  if (!info) return '';
  const id = equipmentId(info);
  const ids = info.targets || [];
  const strings = ids.map(equipmentInfo).sort((a,b) => (a?.j ?? 0) - (b?.j ?? 0));
  const contiguous = strings.length > 1 && strings.every((s,i) =>
    s?.type === 'string' && s.b === strings[0].b && s.j === strings[0].j + i) && ids.every(s => !s.includes('.M'));
  const targets = contiguous ? equipmentId(strings[0]) + '–PV' + pad(strings.at(-1).j + 1)
    : ids.length ? ids.join(', ') : id || (info.type === 'incident' ? '' : info.type);
  return [info.incidentId, targets, info.status].filter(Boolean).join(' · ');
}
