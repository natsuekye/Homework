const Sync = (() => {
  const PKEY = 'haeoreum.pending';
  const on = !!(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_KEY && window.supabase && window.supabase.createClient);
  let client = null;
  let pending = loadPending();
  let flushing = false, flushTimer = null, retryTimer = null;
  let pulledOnce = false, warned = false;

  function loadPending() {
    try { return JSON.parse(localStorage.getItem(PKEY)) || {}; } catch (e) { return {}; }
  }
  function savePending() {
    try { localStorage.setItem(PKEY, JSON.stringify(pending)); } catch (e) {}
  }

  function warn() {
    if (warned || typeof toast !== 'function') return;
    warned = true;
    toast('서버에 연결하지 못했어요 · 연결되면 자동으로 올려요');
  }

  function put(k, v) { queue(k, { v, deleted: false }); }
  function del(k) { queue(k, { v: null, deleted: true }); }
  function queue(k, item) {
    if (!on) return;
    pending[k] = item;
    savePending();
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 150);
  }

  async function flush() {
    if (!client || flushing) return;
    const keys = Object.keys(pending);
    if (!keys.length) return;
    flushing = true;
    const sent = {};
    const rows = keys.map(k => { sent[k] = pending[k]; return { k, v: pending[k].v, deleted: pending[k].deleted, updated_at: new Date().toISOString() }; });
    try {
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await client.from('kv').upsert(rows.slice(i, i + 200), { onConflict: 'k' });
        if (error) throw error;
      }
      keys.forEach(k => { if (pending[k] === sent[k]) delete pending[k]; });
      savePending();
      warned = false;
      clearTimeout(retryTimer); retryTimer = null;
    } catch (e) {
      warn();
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { retryTimer = null; flush(); }, 8000);
    } finally {
      flushing = false;
    }
    if (Object.keys(pending).length && !retryTimer) flushTimer = setTimeout(flush, 300);
  }

  async function pull() {
    if (!client) return;
    try {
      const all = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await client.from('kv').select('k,v,deleted').range(from, from + 999);
        if (error) throw error;
        all.push(...data);
        if (data.length < 1000) break;
      }
      const mine = Object.entries(pending).map(([k, p]) => ({ k, v: p.v, deleted: p.deleted }));
      Store.applyRemote(all.concat(mine), true);
      pulledOnce = true;
      flush();
    } catch (e) {
      warn();
    }
  }

  function onChange(payload) {
    const r = payload.new;
    if (!r || !r.k) return;
    if (pending[r.k]) return;
    Store.applyRemote([r], false);
  }

  function start() {
    if (!on) return;
    client = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    client.channel('kv-all')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kv' }, onChange)
      .subscribe(status => {
        if (status === 'SUBSCRIBED') pull();
      });
    pull();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { flush(); pull(); } });
    window.addEventListener('online', () => { flush(); pull(); });
  }

  const bucket = () => client.storage.from('clips');
  const clipUrl = (date, mid, cv) => `${CONFIG.SUPABASE_URL}/storage/v1/object/public/clips/${date}/${mid}?v=${cv || ''}`;

  async function uploadClip(date, mid, blob, type) {
    if (!client) return false;
    try {
      const { error } = await bucket().upload(`${date}/${mid}`, blob, { contentType: type || blob.type || 'video/webm', upsert: true, cacheControl: '60' });
      if (error) throw error;
      return true;
    } catch (e) { warn(); return false; }
  }
  async function downloadClip(date, mid, cv) {
    if (!on) return null;
    try {
      const r = await fetch(clipUrl(date, mid, cv));
      if (!r.ok) return null;
      return await r.blob();
    } catch (e) { return null; }
  }
  async function removeClip(date, mid) {
    if (!client) return;
    try { await bucket().remove([`${date}/${mid}`]); } catch (e) {}
  }
  async function pruneClips(today) {
    if (!client) return;
    try {
      const { data: folders } = await bucket().list('', { limit: 100 });
      for (const f of folders || []) {
        if (!f.name || f.name === today) continue;
        const { data: files } = await bucket().list(f.name, { limit: 100 });
        const paths = (files || []).filter(x => x.name).map(x => `${f.name}/${x.name}`);
        if (paths.length) await bucket().remove(paths);
      }
    } catch (e) {}
  }

  start();

  return {
    on, put, del, flush, pull,
    uploadClip, downloadClip, removeClip, pruneClips,
    ready: () => pulledOnce,
  };
})();
