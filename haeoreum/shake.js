const Shake = (() => {
  const subs = [];
  let listening = false;
  let lastZ = null;
  let peaks = [];
  let firstDir = 0;
  let coolUntil = 0;

  const grav = { x: 0, y: 0, z: 0 };
  let sign = 1;

  const supported = () => 'DeviceMotionEvent' in window;
  const needsPermission = () => supported() && typeof DeviceMotionEvent.requestPermission === 'function';

  function start() {
    if (listening || !supported()) return;
    listening = true;
    window.addEventListener('devicemotion', onMotion);
  }

  async function enable() {
    if (!needsPermission()) { start(); return true; }
    try {
      const r = await DeviceMotionEvent.requestPermission();
      if (r === 'granted') { start(); return true; }
    } catch (e) {}
    return false;
  }

  const has = v => v && v.x !== null && v.x !== undefined;

  function onMotion(e) {
    const a = e.acceleration;
    const g = e.accelerationIncludingGravity;

    const quiet = !has(a) || Math.hypot(a.x, a.y || 0, a.z || 0) < 2;
    if (has(g) && quiet) {
      grav.x = grav.x * 0.9 + g.x * 0.1;
      grav.y = grav.y * 0.9 + (g.y || 0) * 0.1;
      grav.z = grav.z * 0.9 + (g.z || 0) * 0.1;
      const ay = Math.abs(grav.y), az = Math.abs(grav.z);
      if (Math.max(ay, az) > 6 && Math.max(ay, az) > Math.abs(grav.x)) {
        sign = (ay > az ? grav.y : grav.z) >= 0 ? 1 : -1;
      }
    }

    let x = null;
    if (has(a)) x = -(a.z || 0);
    else if (has(g)) {
      if (lastZ !== null) x = -((g.z || 0) - lastZ);
      lastZ = g.z || 0;
    }
    if (x === null) return;
    x *= sign * (CONFIG.SHAKE_FLIP ? -1 : 1);

    const now = performance.now();
    if (debug) meter(x, now);
    if (now < coolUntil || Math.abs(x) < CONFIG.SHAKE_THRESHOLD) return;
    if (peaks.length && now - peaks[peaks.length - 1] < 90) return;
    peaks = peaks.filter(t => now - t < CONFIG.SHAKE_WINDOW_MS);
    if (!peaks.length) firstDir = x > 0 ? 1 : -1;
    peaks.push(now);
    if (peaks.length >= CONFIG.SHAKE_COUNT) {
      peaks = [];
      coolUntil = now + 1000;
      const dir = firstDir > 0 ? 'forward' : 'back';
      if (debug) meterHit(dir);
      subs.forEach(fn => fn(dir));
    }
  }

  const debug = /shake/.test(location.hash + location.search);
  let meterEl = null, peak = 0, peakAt = 0, cur = 0, lastHit = '', drawQueued = false;
  function meter(x, now) {
    cur = Math.abs(x);
    if (cur > peak || now - peakAt > 1500) { peak = cur; peakAt = now; }
    if (!drawQueued) { drawQueued = true; requestAnimationFrame(draw); }
  }
  function meterHit(dir) {
    lastHit = dir === 'forward' ? '앞으로 인식' : '뒤로 인식';
    setTimeout(() => { lastHit = ''; draw(); }, 1200);
  }
  function draw() {
    drawQueued = false;
    if (!meterEl) {
      meterEl = document.createElement('div');
      meterEl.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:999;background:#fff;border:1px solid #E8E4EE;border-radius:14px;padding:8px 14px;font:600 13px/1.5 Pretendard,system-ui,sans-serif;color:#3A3542;box-shadow:0 4px 16px rgba(0,0,0,.08);text-align:center;pointer-events:none;white-space:nowrap';
      document.body.appendChild(meterEl);
    }
    const th = CONFIG.SHAKE_THRESHOLD;
    meterEl.textContent = `지금 ${cur.toFixed(1)} · 최고 ${peak.toFixed(1)} · 기준 ${th}` + (lastHit ? ` · ${lastHit}` : '');
    meterEl.style.borderColor = lastHit ? '#F05A9D' : peak >= th ? '#9ED6B0' : '#E8E4EE';
  }

  if (supported() && !needsPermission()) start();
  else if (needsPermission()) {
    try {
      DeviceMotionEvent.requestPermission()
        .then(r => { if (r === 'granted') { start(); if (typeof Check !== 'undefined') Check.render(); } })
        .catch(() => {});
    } catch (e) {}
  }

  return {
    on(fn) { subs.push(fn); },
    enable,
    needsPermission,
    isOn: () => listening,
  };
})();
