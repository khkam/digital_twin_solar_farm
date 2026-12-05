import { mountInv09 } from './inv09-story.js';
const caseMode = window.__INV09_STANDALONE === true || new URLSearchParams(location.search).get('case') === 'inv09';
let advanceCase = null;
let lastClock = '', lastKw = '';
let lastNow = performance.now();
function frame() {
  const now = performance.now(); const rdt = Math.min((now - lastNow) / 1000, 0.2); lastNow = now;
  realT += rdt;
  const dt = rdt;
  for (const t of tweens.slice()) {
    t.t += dt; const k = Math.min(1, t.t / t.dur); t.fn(k);
    if (k >= 1) { tweens.splice(tweens.indexOf(t), 1); t.res(); }
  }
  for (const a of agents) updateAgent(a, dt);
  if (tech.a && tech.a.char.root.visible) { const c = tech.a.char; c.arms[1].rotation.x = -0.9 + Math.sin(realT * 3) * 0.25; c.elbows[1].rotation.x = -1.2; }
  updatePanelColors(dt);
  updateWeather(dt);
  updateEmi(dt);
  updateDrone(dt);
  updateRobot(dt);
  for (const r of rotors) r.rotation.y += rdt * (droneSpin ? 40 : 0);
  if (beam.visible) { beam.position.set(drone.position.x, drone.position.y - 4.6, drone.position.z); }
  drone.userData.led.material.color.setHex(droneSpin && Math.sin(realT * 10) > 0 ? 0xff5a4a : 0x36e08a);
  if (zone.visible) zoneLineMat.opacity = 0.55 + Math.sin(realT * 4) * 0.45;
  if (hotspot.visible) { const s = 2.2 + Math.sin(realT * 5) * 0.5; hotspot.userData.sprite.scale.set(s, s, 1); }

  if (advanceCase) advanceCase(rdt); else updateCamera(rdt);
  controls.update();
  vignette.uniforms.uTime.value = realT;
  bokeh.enabled = !!cardAgent && !LOWQ;
  if (bokeh.enabled) bokeh.uniforms.focus.value = camera.position.distanceTo(tmp.copy(cardAgent.root.position).setY(1.4));
  const tiltWant = cardAgent || cardInfo ? 0.7 : 1.7;
  tiltH.uniforms.amount.value += (tiltWant - tiltH.uniforms.amount.value) * 0.05;
  tiltV.uniforms.amount.value = tiltH.uniforms.amount.value;
  // a hidden frame (Helio's other tab, a closed dashboard card) has no size: skip the render
  if (!document.hidden && !window.__vsfPaused && window.innerWidth > 0) {
    if (window.__raw) renderer.render(scene, camera); else composer.render(rdt);
  }
  adaptQuality(rdt);

  for (const a of agents) place(a.tagEl, tmp.copy(a.root.position).add(new V3(0, 3.3, 0)));
  declutter();
  for (const s of siteLabels) place(s.el, s.p);
  for (const L of invLabels) if (!L.el.hidden) place(L.el, L.p);
  for (const c of dashChips) place(c.el, c.p);
  if (!zoneEl.hidden) place(zoneEl, zoneAnchor);
  if (!hotEl.hidden) place(hotEl, tmp.copy(hotspot.position).add(new V3(0, 1.4, 0)));
  if (!crewEl.hidden && tech.anchor) place(crewEl, tech.anchor);
  const ms = shellFarmTime ?? clock.nowMs();
  const cs = ms == null ? 'connecting…' : `${dayLabel(ms)} · ${hhmm(ms)}`;
  const label = [cs, mapSelection?.incidentId, mapSelection?.status].filter(Boolean).join(' · ');
  if (label !== lastClock) {
    $('clock').textContent = label; lastClock = label;
  }
  const ac = store.realtime && store.realtime.ac_power_kw;
  const kw = ac == null ? '— kW' : Math.round(ac).toLocaleString('en-US') + ' kW';
  if (kw !== lastKw) { $('kw').textContent = kw; lastKw = kw; }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  bloom.setSize(window.innerWidth, window.innerHeight);
  sizeTilt();
});

for (const a of agents) { a.root.position.copy(a.home); a.root.rotation.y = a.yaw; }
setTimeout(() => $('hint').classList.add('gone'), 9000);
syncHud();
if (caseMode) {
  intro=null;
  advanceCase=mountInv09({THREE,scene,renderer,camera,controls,panels,panelInfo:PANEL,
    stringPanels:STRING_PANELS,robot,parkX:RB.parkX,clean:CLEAN,dust:DUST,placeZone,zone,
    homePosition:HOME_P,homeTarget:HOME_T,pick});
} else {
  clock.start();
  connectEvents();
  startStore();
  if (!DASH) {
    const a=document.createElement('a');
    const url=new URL(location.href);url.searchParams.set('case','inv09');
    a.href=url.href;a.textContent='INV-09 cleaning replay';a.className='inv09-launch';
    a.style.cssText='position:fixed;right:14px;bottom:14px;z-index:21;padding:8px 12px;border-radius:9px;background:#14201ded;color:#ffdb9b;font:13px system-ui;text-decoration:none';
    document.body.append(a);
  }
}
frame();
window.__vsf = { DR, RB, drone, robot, zone, get tech() { return tech; }, sun, bokeh, get grass() { return GRASS; }, skipIntro: () => { intro = { t: 99 }; }, gtao, bloom, tiltH, tiltV, vignette, renderer, camera, controls, openCard, openInfo, AGENTS, store };
