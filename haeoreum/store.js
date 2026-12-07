const Store = (() => {
  const KEY = 'haeoreum.v1';
  const subs = [];
  let state = load();

  function blank() {
    return {
      v: 1,
      me: null,
      checkins: {},
      schedules: seedSchedules(),
      seedV: SEED_VERSION,
      checks: {},
      tasks: JSON.parse(JSON.stringify(TASKS_DEFAULT)),
      tasksV: TASKS_VERSION,
      photos: {},
      names: {},
    };
  }

  function applyNames() {
    MEMBERS.forEach(m => {
      const n = state.names && state.names[m.id];
      m.name = n || m.label;
      m.custom = !!n;
    });
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s && s.v === 1) {
          s.photos = s.photos || {}; s.names = s.names || {};
          ['am', 'pm'].forEach(k => (s.tasks[k] || []).forEach(t => {
            if ('day' in t) { if (!('days' in t)) t.days = t.day === null ? null : [t.day]; delete t.day; }
          }));
          if (s.tasksV !== TASKS_VERSION) {
            const fresh = JSON.parse(JSON.stringify(TASKS_DEFAULT));
            ['am', 'pm'].forEach(k => {
              const mine = (s.tasks[k] || []).filter(t => !OLD_DEFAULT_TASK_IDS.includes(t.id) && !fresh[k].some(f => f.id === t.id));
              s.tasks[k] = fresh[k].concat(mine);
            });
            s.tasksV = TASKS_VERSION;
          }
          if (s.seedV !== SEED_VERSION) {
            if ((s.seedV || 0) < 3) s.names = {};
            s.schedules = s.schedules.filter(x => !x.ex && !x.seed).concat(seedSchedules());
            s.seedV = SEED_VERSION;
          }
          return s;
        }
      }
    } catch (e) {}
    return blank();
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    subs.forEach(fn => fn());
  }

  applyNames();

  window.addEventListener('storage', e => {
    if (e.key !== KEY) return;
    state = load();
    applyNames();
    subs.forEach(fn => fn());
  });

  const today = () => ymd(new Date());
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const push = (k, v) => { if (typeof Sync !== 'undefined') Sync.put(k, JSON.parse(JSON.stringify(v))); };
  const drop = k => { if (typeof Sync !== 'undefined') Sync.del(k); };
  const pushAtt = (d, mid) => {
    const rec = (state.checkins[d] || {})[mid];
    if (rec) push(`att/${d}/${mid}`, rec); else drop(`att/${d}/${mid}`);
  };
  const pushSch = id => {
    const s = state.schedules.find(x => x.id === id);
    if (s) push(`sch/${id}`, s); else drop(`sch/${id}`);
  };
  const pushTasks = slot => push(`tasks/${slot}`, state.tasks[slot]);

  function applyRow(r) {
    const [kind, a, b, c] = r.k.split('/');
    const gone = r.deleted || r.v === null || r.v === undefined;
    if (kind === 'att') {
      state.checkins[a] = state.checkins[a] || {};
      if (gone) delete state.checkins[a][b]; else state.checkins[a][b] = r.v;
    } else if (kind === 'chk') {
      state.checks[a] = state.checks[a] || { am: {}, pm: {} };
      state.checks[a][b] = state.checks[a][b] || {};
      if (gone) delete state.checks[a][b][c]; else state.checks[a][b][c] = r.v;
    } else if (kind === 'sch') {
      const i = state.schedules.findIndex(x => x.id === a);
      if (gone) { if (i >= 0) state.schedules.splice(i, 1); }
      else if (i >= 0) state.schedules[i] = r.v; else state.schedules.push(r.v);
    } else if (kind === 'tasks') {
      if (!gone && Array.isArray(r.v) && (a === 'am' || a === 'pm')) state.tasks[a] = r.v;
    } else if (kind === 'photo') {
      if (gone) delete state.photos[a]; else state.photos[a] = r.v;
    } else if (kind === 'name') {
      if (gone) delete state.names[a]; else state.names[a] = r.v;
    }
  }

  return {
    on(fn) { subs.push(fn); },
    today,

    applyRemote(rows, full) {
      if (full) {
        state.checkins = {};
        state.checks = {};
        state.schedules = seedSchedules();
        state.tasks = JSON.parse(JSON.stringify(TASKS_DEFAULT));
        state.photos = {};
        state.names = {};
      }
      rows.forEach(applyRow);
      applyNames();
      save();
    },

    me() { return state.me; },
    setMe(id) { state.me = id; save(); },

    photo(mid) { return state.photos[mid] || null; },
    setPhoto(mid, url) {
      if (url) state.photos[mid] = url; else delete state.photos[mid];
      save();
      if (url) push(`photo/${mid}`, url); else drop(`photo/${mid}`);
    },

    setName(mid, name) {
      const m = memberById(mid);
      if (!m) return;
      if (name && name !== m.label) state.names[mid] = name; else delete state.names[mid];
      applyNames();
      save();
      if (state.names[mid]) push(`name/${mid}`, state.names[mid]); else drop(`name/${mid}`);
    },

    attendance(date) { return state.checkins[date || today()] || {}; },
    checkin(mid, ts) {
      ts = this.snap(mid, ts, 'in');
      const d = today();
      state.checkins[d] = state.checkins[d] || {};
      state.checkins[d][mid] = { in: ts, out: null, clip: false };
      save();
      pushAtt(d, mid);
      return ts;
    },
    checkout(mid, ts) {
      const rec = (state.checkins[today()] || {})[mid];
      if (!rec) return ts;
      ts = Math.max(this.snap(mid, ts, 'out'), rec.in);
      rec.out = ts;
      save();
      pushAtt(today(), mid);
      return ts;
    },
    checkinBlock(mid, ts) {
      const day = new Date(ts);
      const starts = this.schedulesOn(ymd(day)).filter(s => s.member === mid && s.kind === 'work' && s.start && s.end).map(s => s.start).sort();
      if (!starts.length) return { reason: 'none' };
      const [h, m] = starts[0].split(':').map(Number);
      const t = new Date(day); t.setHours(h, m, 0, 0);
      return ts < t.getTime() - CONFIG.SNAP_MIN * 60 * 1000 ? { reason: 'early', start: starts[0] } : null;
    },
    snap(mid, ts, which) {
      const day = new Date(ts);
      const works = this.schedulesOn(ymd(day)).filter(s => s.member === mid && s.kind === 'work' && s.start && s.end);
      const at = t => { const [h, m] = t.split(':').map(Number); const x = new Date(day); x.setHours(h, m, 0, 0); return x.getTime(); };
      const win = CONFIG.SNAP_MIN * 60 * 1000;
      if (which === 'in') {
        for (const s of works) { const t = at(s.start); if (ts < t && t - ts <= win) return t; }
        return ts;
      }
      const passed = works.map(s => at(s.end)).filter(t => ts > t);
      return passed.length ? Math.max(...passed) : ts;
    },
    setAttendance(mid, rec) {
      const d = today();
      state.checkins[d] = state.checkins[d] || {};
      if (rec) state.checkins[d][mid] = { ...rec }; else delete state.checkins[d][mid];
      save();
      pushAtt(d, mid);
    },
    markClip(mid, meta) {
      const rec = (state.checkins[today()] || {})[mid];
      if (rec) { rec.clip = true; Object.assign(rec, meta || {}); save(); pushAtt(today(), mid); }
    },

    schedulesOn(dateStr) {
      const d = parseYmd(dateStr);
      const closed = !!closedInfo(dateStr);
      return state.schedules.filter(s => {
        if (s.date === dateStr) return true;
        if (!s.weekly || closed) return false;
        const start = parseYmd(s.date);
        return d >= start && d.getDay() === start.getDay();
      }).sort((a, b) => ((b.kind === 'etc') - (a.kind === 'etc')) || (a.start || '00:00').localeCompare(b.start || '00:00'));
    },
    addSchedule(s) { const id = uid(); state.schedules.push({ ...s, id }); save(); pushSch(id); },
    updateSchedule(id, patch) {
      const s = state.schedules.find(x => x.id === id);
      if (s) { Object.assign(s, patch); save(); pushSch(id); }
    },
    removeSchedule(id) {
      state.schedules = state.schedules.filter(x => x.id !== id);
      save();
      pushSch(id);
    },
    isOff(mid, dateStr) {
      return this.schedulesOn(dateStr).some(s => s.member === mid && s.kind === 'off');
    },

    tasksFor(dateStr, slot) {
      const wd = parseYmd(dateStr).getDay();
      return state.tasks[slot].filter(t => onDay(t, wd));
    },
    allTasks(slot) { return state.tasks[slot]; },
    addTask(slot, t) { state.tasks[slot].push({ ...t, id: uid() }); save(); pushTasks(slot); },
    updateTask(slot, id, patch) {
      const t = state.tasks[slot].find(x => x.id === id);
      if (t) { Object.assign(t, patch); save(); pushTasks(slot); }
    },
    moveTask(slot, id, targetId, after) {
      const list = state.tasks[slot];
      const item = list.find(t => t.id === id);
      if (!item || id === targetId) return;
      const rest = list.filter(t => t.id !== id);
      let at = rest.findIndex(t => t.id === targetId);
      if (at < 0) return;
      if (after) at += 1;
      rest.splice(at, 0, item);
      state.tasks[slot] = rest;
      save();
      pushTasks(slot);
    },
    removeTask(slot, id) {
      state.tasks[slot] = state.tasks[slot].filter(t => t.id !== id);
      save();
      pushTasks(slot);
    },
    checksFor(dateStr, slot) {
      return ((state.checks[dateStr] || {})[slot]) || {};
    },
    check(dateStr, slot, tid, by) {
      state.checks[dateStr] = state.checks[dateStr] || { am: {}, pm: {} };
      state.checks[dateStr][slot][tid] = { by, at: Date.now() };
      save();
      push(`chk/${dateStr}/${slot}/${tid}`, state.checks[dateStr][slot][tid]);
    },
    uncheck(dateStr, slot, tid) {
      const c = (state.checks[dateStr] || {})[slot];
      if (c) { delete c[tid]; save(); drop(`chk/${dateStr}/${slot}/${tid}`); }
    },

    resetMember(mid) {
      Object.entries(state.checkins).forEach(([d, day]) => { if (day[mid]) { delete day[mid]; drop(`att/${d}/${mid}`); } });
      Object.entries(state.checks).forEach(([d, day]) => ['am', 'pm'].forEach(k => {
        const c = day[k] || {};
        Object.keys(c).forEach(tid => { if (c[tid].by === mid) { delete c[tid]; drop(`chk/${d}/${k}/${tid}`); } });
      }));
      state.schedules.filter(x => x.member === mid && !x.seed).forEach(x => drop(`sch/${x.id}`));
      state.schedules = state.schedules.filter(x => !(x.member === mid && !x.seed));
      save();
      Clips.removeMember(mid);
    },

    reset() {
      const photos = state.photos, names = state.names;
      state = blank();
      state.photos = photos;
      state.names = names;
      save();
      Clips.clear();
    },
  };
})();

const Clips = (() => {
  const mem = new Map();
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(resolve => {
      try {
        const req = indexedDB.open('haeoreum-clips', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('clips');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
    return dbp;
  }

  async function tx(mode, fn) {
    const db = await open();
    if (!db) return null;
    return new Promise(resolve => {
      const t = db.transaction('clips', mode);
      const r = fn(t.objectStore('clips'));
      t.oncomplete = () => resolve(r && r.result);
      t.onerror = () => resolve(null);
    });
  }

  const key = (date, mid) => date + '|' + mid;

  const hasSync = () => typeof Sync !== 'undefined' && Sync.on;

  return {
    async put(date, mid, blob, type, ms) {
      const cv = Date.now();
      const v = { blob, type, ms, at: cv, cv };
      mem.set(key(date, mid), v);
      await tx('readwrite', s => s.put(v, key(date, mid)));
      if (hasSync()) Sync.uploadClip(date, mid, blob, type);
      return cv;
    },
    async remove(date, mid) {
      mem.delete(key(date, mid));
      await tx('readwrite', s => s.delete(key(date, mid)));
      if (hasSync()) Sync.removeClip(date, mid);
    },
    async get(date, mid) {
      const k = key(date, mid);
      const rec = Store.attendance(date)[mid];
      const want = rec && rec.cv;
      let v = mem.get(k) || await tx('readonly', s => s.get(k));
      if (v && (!want || v.cv === want)) { mem.set(k, v); return v; }
      if (rec && rec.clip && hasSync()) {
        const blob = await Sync.downloadClip(date, mid, want);
        if (blob) {
          v = { blob, type: rec.ct || blob.type, ms: rec.ms, at: want, cv: want };
          mem.set(k, v);
          return v;
        }
      }
      return v || null;
    },
    async prune(today) {
      if (hasSync()) Sync.pruneClips(today);
      for (const k of [...mem.keys()]) if (!k.startsWith(today + '|')) mem.delete(k);
      const keys = await tx('readonly', s => s.getAllKeys());
      if (!keys) return;
      const old = keys.filter(k => !String(k).startsWith(today + '|'));
      if (old.length) await tx('readwrite', s => { old.forEach(k => s.delete(k)); });
    },
    async removeMember(mid) {
      if (hasSync()) Sync.removeClip(ymd(new Date()), mid);
      for (const k of [...mem.keys()]) if (k.endsWith('|' + mid)) mem.delete(k);
      const keys = await tx('readonly', s => s.getAllKeys());
      const mine = (keys || []).filter(k => String(k).endsWith('|' + mid));
      if (mine.length) await tx('readwrite', s => { mine.forEach(k => s.delete(k)); });
    },
    async clear() {
      mem.clear();
      await tx('readwrite', s => s.clear());
    },
  };
})();
