/* EGYPlasma Staff — the mobile app of the staff board (register.egyplasma.com/admin/applicants)
 *
 * One page with screens chosen by the address after # (home, events, applicants, attendance, news, more).
 * Data comes from app_api.php on the server. What was opened once is kept on the phone, so the app opens
 * without internet; attendance marks taken offline wait in an "outbox" and are sent automatically.
 */
'use strict';
(function () {
  const CFG = window.EGY_CONFIG || {};
  const Cap = window.Capacitor;
  const IS_APP = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const plug = name => (Cap && Cap.Plugins && Cap.Plugins[name]) || null;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));

  /* ------------------------------------------------------------------ storage on the phone */
  const LS = {
    get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  // a native copy of the important keys survives the WebView clearing its storage
  const NATIVE_KEYS = ['egy_token', 'egy_me', 'egy_outbox', 'egy_failed'];
  function keep(k, v) {
    LS.set(k, v);
    const P = plug('Preferences');
    if (P && NATIVE_KEYS.includes(k)) { P.set({ key: k, value: JSON.stringify(v) }).catch(() => {}); }
  }
  function forget(k) { LS.del(k); const P = plug('Preferences'); if (P) P.remove({ key: k }).catch(() => {}); }
  async function restoreNative() {
    const P = plug('Preferences'); if (!P) return;
    for (const k of NATIVE_KEYS) {
      if (LS.get(k) !== null) continue;
      try { const r = await P.get({ key: k }); if (r && r.value) LS.set(k, JSON.parse(r.value)); } catch (e) {}
    }
  }

  let API = (!CFG.app && LS.get('egy_api')) || CFG.api;
  let TOKEN = '';
  let ME = null;
  const STATE = { filters: {}, lists: {}, attDay: {}, attFilter: {}, render: 0 };

  /* ------------------------------------------------------------------ small helpers */
  const ICONS = {
    home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17 14.5c2.6.2 4.5 2 4.5 5"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
    news: '<path d="M4 5h13v14H6a2 2 0 0 1-2-2z"/><path d="M17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    back: '<path d="M15 18l-6-6 6-6"/>', next: '<path d="M9 18l6-6-6-6"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1c-1-.5-1.5-1-2-2l1-1-1-2z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    cloud: '<path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/>', cloudoff: '<path d="M3 3l18 18"/><path d="M8 8.1A5 5 0 0 0 7 18h11M20.6 16.6A4 4 0 0 0 19 10a6 6 0 0 0-8.7-4.6"/>',
    light: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.4.3.5.7.5 1.1V16h6v-1c0-.4.2-.8.5-1.1A6 6 0 0 0 12 3z"/>',
    keyb: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    out: '<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5"/><path d="M15 8l4 4-4 4M19 12H9"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  };
  const ic = n => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = n => (String(n || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase();
  const pad2 = n => String(n).padStart(2, '0');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function parseDate(s) { if (!s) return null; const d = new Date(String(s).replace(' ', 'T')); return isNaN(d) ? null : d; }
  function fmtDay(s) { const d = parseDate(s); return d ? `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}` : ''; }
  function fmtTime(d) { d = d instanceof Date ? d : parseDate(d); return d ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : ''; }
  function ago(s) {
    const d = parseDate(s); if (!d) return '';
    const m = Math.round((Date.now() - d) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60); if (h < 24) return h + ' h ago';
    const dd = Math.round(h / 24); return dd < 8 ? dd + ' day' + (dd > 1 ? 's' : '') + ' ago' : fmtDay(s);
  }
  function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
  const can = p => !!(ME && ME.perms && ME.perms.includes(p));
  const EVAL = { yes: ['Accepted', 'ok'], wait: ['Waiting', 'warn'], no: ['Rejected', 'bad'] };
  const STAT = { Submitted: 'ok', Completed: 'warn', Incomplete: 'bad' };
  const evalChip = v => EVAL[v] ? `<span class="chip ${EVAL[v][1]}">${EVAL[v][0]}</span>` : '<span class="chip mute">Not evaluated</span>';
  const statChip = v => v ? `<span class="chip ${STAT[v] || 'mute'}">${esc(v)}</span>` : '';
  const digits = p => String(p || '').replace(/[^\d]/g, '');

  /* ------------------------------------------------------------------ messages */
  let toastTimer = 0;
  function toast(msg, kind = '') {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast ' + kind; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, kind === 'bad' ? 4200 : 2600);
  }
  function sheet(html) {
    const s = $('#sheet'); s.innerHTML = `<div class="sheet-in">${html}</div>`; s.hidden = false;
    s.onclick = e => { if (e.target === s) closeSheet(); };
    return s;
  }
  function closeSheet() { const s = $('#sheet'); s.hidden = true; s.innerHTML = ''; if (sheetResolve) { sheetResolve(false); sheetResolve = null; } }
  let sheetResolve = null;
  function ask(title, text, okLabel = 'Yes', danger = false) {
    return new Promise(res => {
      const s = sheet(`<h3>${esc(title)}</h3>${text ? `<p class="muted" style="margin:0 0 16px">${esc(text)}</p>` : ''}
        <div class="btns"><button class="btn ghost" data-a="no">Cancel</button><button class="btn ${danger ? 'bad' : ''}" data-a="yes">${esc(okLabel)}</button></div>`);
      sheetResolve = res;
      s.querySelector('[data-a=no]').onclick = () => closeSheet();
      s.querySelector('[data-a=yes]').onclick = () => { sheetResolve = null; closeSheet(); res(true); };
    });
  }
  function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
  let audio = null;
  function beep(kind) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const notes = kind === 'ok' ? [[880, 0, .09], [1320, .1, .12]] : kind === 'already' ? [[660, 0, .14]] : [[220, 0, .16], [180, .18, .2]];
      notes.forEach(([f, t, d]) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; o.type = 'sine'; g.gain.value = .0001;
        o.connect(g); g.connect(audio.destination);
        const s = audio.currentTime + t; g.gain.exponentialRampToValueAtTime(.25, s + .01); g.gain.exponentialRampToValueAtTime(.0001, s + d);
        o.start(s); o.stop(s + d + .02);
      });
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ the server */
  let online = navigator.onLine !== false;
  function setOnline(v) { if (online !== v) { online = v; netBar(); if (v) syncOutbox(); } }
  async function api(op, params = {}, opt = {}) {
    let url = API + (API.indexOf('?') === -1 ? '?' : '&') + 'op=' + encodeURIComponent(op);
    const init = { headers: { 'X-Egy-Token': TOKEN }, cache: 'no-store' };
    if (opt.form) {
      opt.form.append('op', op); init.method = 'POST'; init.body = opt.form;
    } else if (opt.post) {
      init.method = 'POST'; init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(Object.assign({ op }, params));
    } else {
      Object.keys(params).forEach(k => { if (params[k] !== undefined && params[k] !== null && params[k] !== '') url += '&' + k + '=' + encodeURIComponent(params[k]); });
    }
    let r;
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), opt.timeout || 25000); init.signal = ctl.signal;
    try { r = await fetch(url, init); }
    catch (e) { clearTimeout(timer); setOnline(false); const err = new Error('No connection to the server. Check the internet.'); err.offline = true; throw err; }
    clearTimeout(timer);
    setOnline(true);
    if (opt.blob && r.ok && /pdf/i.test(r.headers.get('Content-Type') || '')) return r.blob();
    let data = null;
    try { data = await r.json(); } catch (e) { throw new Error(`The server answered with an error (${r.status}).`); }
    if (r.status === 401 && data && data.signin) { signOut(true); const e = new Error(data.error); e.signin = true; throw e; }
    if (!data || !data.ok) { const e = new Error((data && data.error) || 'Something went wrong.'); e.status = r.status; throw e; }
    return data;
  }
  /** Read from the server and keep a copy; offline, give the copy (with ._saved = when it was saved) */
  async function load(op, params, key, opt = {}) {
    const ck = 'c:' + (ME ? ME.username : '') + ':' + key;
    if (opt.cacheFirst) { const c = LS.get(ck); if (c) { load(op, params, key).catch(() => {}); return Object.assign({}, c.d, { _saved: c.t }); } }
    try {
      const d = await api(op, params);
      LS.set(ck, { t: new Date().toISOString(), d });
      return d;
    } catch (e) {
      const c = LS.get(ck);
      if (e.offline && c) return Object.assign({}, c.d, { _saved: c.t });
      throw e;
    }
  }
  const cacheKey = key => 'c:' + (ME ? ME.username : '') + ':' + key;
  const cached = key => { const c = LS.get(cacheKey(key)); return c ? c.d : null; };
  const recache = (key, d) => { const c = LS.get(cacheKey(key)); LS.set(cacheKey(key), { t: c ? c.t : new Date().toISOString(), d }); };

  /* ------------------------------------------------------------------ attendance outbox (works offline) */
  const outbox = () => LS.get('egy_outbox', []);
  const failed = () => LS.get('egy_failed', []);
  let cidN = 0;
  function newCid() { return Date.now().toString(36) + (cidN++).toString(36) + Math.random().toString(36).slice(2, 6); }
  /** Save one mark: on the phone at once, then to the server */
  function queueMark(item) {
    item.cid = item.cid || newCid(); item.at = new Date().toISOString(); item.by = ME && ME.username; item.offline = online ? 0 : 1;
    const ob = outbox(); ob.push(item); keep('egy_outbox', ob);
    applyLocal(item.c, item);
    netBar();
    setTimeout(syncOutbox, 50);
    return item.cid;
  }
  /** Change the copy of the attendance list on the phone (so the screen and offline scans are right) */
  function applyLocal(code, it) {
    const key = 'att:' + code; const d = cached(key); if (!d) return;
    const p = d.people.find(x => (it.id && x.id === it.id) || (it.raw && cleanToken(it.raw) && x.token === cleanToken(it.raw)));
    if (!p) return;
    if (d.mode === 'daily') {
      p.marks = p.marks && !Array.isArray(p.marks) ? p.marks : {};
      const day = it.day || d.day;
      if (it.status === '') delete p.marks[day]; else p.marks[day] = it.status || 'present';
    } else if (it.att !== undefined || it.status !== undefined) {
      p.att = it.att !== undefined ? it.att : it.status;
    }
    recache(key, d);
  }
  let syncing = false;
  async function syncOutbox() {
    if (syncing || !TOKEN) return;
    let ob = outbox(); if (!ob.length) { netBar(); return; }
    syncing = true; netBar();
    try {
      const byCourse = {};
      ob.forEach(it => { (byCourse[it.c] = byCourse[it.c] || []).push(it); });
      for (const code of Object.keys(byCourse)) {
        const items = byCourse[code];
        for (let i = 0; i < items.length; i += 200) {
          const chunk = items.slice(i, i + 200);
          const res = await api('att_mark', { c: code, items: chunk.map(it => ({ cid: it.cid, id: it.id || 0, raw: it.raw || '', day: it.day || '', status: it.status, scan: it.scan ? 1 : 0, offline: it.offline ? 1 : 0 })) }, { post: true });
          const done = new Set(); const fl = failed();
          res.results.forEach(r => {
            done.add(r.cid);
            const it = chunk.find(x => x.cid === r.cid);
            if (r.ok) {
              if (r.id) applyLocal(code, { id: r.id, day: r.day || (it && it.day), status: r.status !== undefined ? r.status : (it && it.status), att: r.att });
            } else if (!scanWait[r.cid]) {      // (a scan answered on the screen right away is not listed again)
              fl.push({ cid: r.cid, c: code, name: r.name || (it && it.raw) || '', msg: r.msg || 'Refused', at: it ? it.at : '' });
            }
            if (scanWait[r.cid]) { scanWait[r.cid](r); delete scanWait[r.cid]; }
          });
          keep('egy_failed', fl.slice(-100));
          ob = outbox().filter(x => !done.has(x.cid)); keep('egy_outbox', ob);
        }
      }
    } catch (e) {
      if (e.signin) { /* signed out */ }
    } finally {
      syncing = false; netBar();
      if (CUR.route && /^#\/att\//.test(CUR.route)) refreshAttList();
    }
  }
  const scanWait = {};   // cid -> callback with the server's answer (online scans)
  setInterval(() => { if (outbox().length) syncOutbox(); }, 30000);
  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));

  function netBar() {
    const n = $('#net'); if (!TOKEN) { n.hidden = true; return; }
    const ob = outbox().length, fl = failed().length;
    let html = '', cls = '';
    if (!online) html = `${ic('cloudoff')}<span>You're offline.${ob ? ` <b>${ob}</b> mark${ob > 1 ? 's' : ''} saved on this phone, sent when online.` : ' Showing what was saved on this phone.'}</span>`;
    else if (ob) html = `${ic('cloud')}<span>${syncing ? 'Sending' : 'Not sent yet:'} <b>${ob}</b> attendance mark${ob > 1 ? 's' : ''}…</span><button data-net="send">Send now</button>`;
    else if (fl) { cls = ''; html = `${ic('x')}<span><b>${fl}</b> mark${fl > 1 ? 's were' : ' was'} refused by the server.</span><button data-net="review">Review</button>`; }
    n.className = 'net ' + cls; n.innerHTML = html; n.hidden = !html;
    const dot = $('#tabs a[data-tab=att] .dot'); if (dot) { dot.textContent = ob; dot.hidden = !ob; }
  }
  $('#net').addEventListener('click', e => {
    const b = e.target.closest('[data-net]'); if (!b) return;
    if (b.dataset.net === 'send') syncOutbox();
    if (b.dataset.net === 'review') showFailed();
  });
  function showFailed() {
    const fl = failed();
    const s = sheet(`<h3>Marks refused by the server</h3>
      <p class="muted small" style="margin-top:-6px">These scans or marks were not saved. Check the person and mark them again if needed.</p>
      <div class="list">${fl.map(f => `<div class="li"><div class="tx"><b>${esc(f.name || 'Card')}</b><small>${esc(f.msg)} · ${esc(f.c)} · ${esc(fmtTime(f.at))}</small></div></div>`).join('') || '<div class="empty">Nothing here.</div>'}</div>
      <div class="btns" style="margin-top:14px"><button class="btn ghost" data-a="close">Close</button><button class="btn" data-a="clear">Clear the list</button></div>`);
    s.querySelector('[data-a=close]').onclick = closeSheet;
    s.querySelector('[data-a=clear]').onclick = () => { keep('egy_failed', []); closeSheet(); netBar(); };
  }

  /* ------------------------------------------------------------------ frame: header, tabs, router */
  const CUR = { route: '', back: false };
  function top(opts) {
    const t = $('#top');
    const back = opts.back ? `<button class="ib" data-top="back" aria-label="Back">${ic('back')}</button>` : '';
    const title = opts.brand
      ? `<div class="brand"><span class="logo-dot"><img src="assets/logo-white.png" alt=""></span><div><b>EGY<span>Plasma</span></b><small>Staff</small></div></div>`
      : `<h1>${esc(opts.title || '')}${opts.sub ? `<small>${esc(opts.sub)}</small>` : ''}</h1>`;
    const act = (opts.actions || []).map(a => `<button class="ib" data-top="${a.id}" aria-label="${esc(a.label)}">${ic(a.icon)}</button>`).join('');
    t.innerHTML = `<div class="top-row">${back}${title}${act}</div>`;
    t.onclick = e => {
      const b = e.target.closest('[data-top]'); if (!b) return;
      if (b.dataset.top === 'back') goBack(); else if (opts.on) opts.on(b.dataset.top);
    };
  }
  function goBack() { if (history.length > 1 && CUR.back) history.back(); else location.hash = '#/home'; }
  function tabs() {
    const t = $('#tabs');
    const items = [['home', '#/home', 'home', 'Home', true], ['apps', '#/events', 'users', 'Applicants', can('applicants')],
                   ['att', '#/att', 'qr', 'Attendance', can('attendance')], ['news', '#/news', 'news', 'News', can('news')], ['more', '#/more', 'menu', 'More', true]];
    t.innerHTML = items.filter(x => x[4]).map(x => `<a href="${x[1]}" data-tab="${x[0]}">${ic(x[2])}<span>${x[3]}</span>${x[0] === 'att' ? '<i class="dot" hidden></i>' : ''}</a>`).join('');
    t.hidden = false;
    netBar();
  }
  function markTab(route) {
    const tab = /^#\/(events|event|app)\b/.test(route) ? 'apps' : /^#\/att/.test(route) ? 'att' : /^#\/(news|ann)/.test(route) ? 'news' : /^#\/more/.test(route) ? 'more' : 'home';
    $$('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  }
  const view = () => $('#view');
  function busy() { view().innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel" style="height:140px"></div>'; }
  function showError(e, retry) {
    view().innerHTML = `<div class="note bad">${ic('x')}<div>${esc(e.message || e)}</div></div>
      ${retry ? '<button class="btn ghost block" style="margin-top:12px" data-retry>Try again</button>' : ''}`;
    const b = $('[data-retry]'); if (b) b.onclick = retry;
  }
  const savedNote = d => d && d._saved ? `<div class="note warn" style="margin-bottom:12px">${ic('cloudoff')}<div>Offline — saved on this phone ${esc(ago(d._saved))} (${esc(fmtTime(d._saved))}).</div></div>` : '';

  const ROUTES = [
    [/^#\/home$/, viewHome], [/^#\/events$/, viewEvents], [/^#\/event\/([^/?]+)$/, viewApplicants], [/^#\/app\/([^/]+)\/(\d+)$/, viewApplicant],
    [/^#\/att$/, viewAttPick], [/^#\/att\/([^/?]+)(?:\?(scan))?$/, viewAtt], [/^#\/news$/, viewNews], [/^#\/news\/(new|\d+)$/, viewNewsEdit],
    [/^#\/ann$/, viewAnn], [/^#\/ann\/(new|\d+)$/, viewAnnEdit], [/^#\/more$/, viewMore],
  ];
  let lastHash = '';
  function route() {
    if (!TOKEN) { viewLogin(); return; }
    let h = location.hash || '#/home';
    if (!ROUTES.some(r => r[0].test(h))) { h = '#/home'; history.replaceState(null, '', h); }
    CUR.back = lastHash !== '' ; lastHash = h; CUR.route = h;
    closeScanner(); closePdf(); closeSheet();
    $('#top').hidden = false; $('#tabs').hidden = false; view().classList.remove('no-tabs'); view().style.padding = '';
    markTab(h);
    window.scrollTo(0, 0);
    STATE.render++;
    for (const [re, fn] of ROUTES) { const m = h.match(re); if (m) { fn(...m.slice(1).map(x => x && decodeURIComponent(x))); break; } }
  }
  window.addEventListener('hashchange', route);
  const stale = n => n !== STATE.render;

  /* ------------------------------------------------------------------ sign in */
  function viewLogin(msg) {
    $('#top').innerHTML = ''; $('#top').hidden = true; $('#tabs').hidden = true; $('#net').hidden = true;
    view().className = 'view no-tabs'; view().style.padding = '0';
    view().innerHTML = `<div class="login">
      <div class="login-logo"><span class="logo-dot"><img src="assets/logo-white.png" alt=""></span><div><b>EGY<span>Plasma</span></b><small>Staff app</small></div></div>
      <h2>Sign in</h2><p class="lead">Use your staff account of the EGYPlasma admin board.</p>
      <form class="card" id="lf" autocomplete="on">
        ${msg ? `<div class="note warn" style="margin-bottom:14px">${esc(msg)}</div>` : ''}
        <div id="lerr"></div>
        <label class="f"><span>Username or e-mail</span><input type="text" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
        <label class="f"><span>Password</span><div class="pw"><input type="password" name="password" autocomplete="current-password" required><button type="button" data-a="eye" aria-label="Show password">${ic('eye')}</button></div></label>
        <button class="btn big block" type="submit">Sign in</button>
      </form>
      <div class="server">${CFG.app ? '' : `Server: ${esc(API.replace(/^https?:\/\//, '').split('/')[0])} · <button type="button" data-a="server">change</button>`}</div>
    </div>`;
    const f = $('#lf');
    $('[data-a=eye]').onclick = () => { const p = f.password; p.type = p.type === 'password' ? 'text' : 'password'; };
    const sv = $('[data-a=server]');
    if (sv) sv.onclick = () => { const v = prompt('Address of app_api.php', API); if (v) { API = v.trim(); LS.set('egy_api', API); viewLogin(); } };
    f.onsubmit = async e => {
      e.preventDefault();
      const b = f.querySelector('button[type=submit]'); b.disabled = true; b.textContent = 'Signing in…';
      try {
        const dev = IS_APP ? 'App · ' + (navigator.userAgent.match(/Android [\d.]+|iPhone OS [\d_]+|iPad/) || ['phone'])[0] : 'Browser';
        const d = await api('login', { username: f.username.value.trim(), password: f.password.value, device: dev }, { post: true });
        TOKEN = d.token; ME = d.user; keep('egy_token', TOKEN); keep('egy_me', ME);
        view().style.padding = ''; $('#top').hidden = false;
        tabs(); location.hash = '#/home'; lastHash = ''; route();
      } catch (err) {
        $('#lerr').innerHTML = `<div class="note bad" style="margin-bottom:14px">${esc(err.message)}</div>`;
        b.disabled = false; b.textContent = 'Sign in';
      }
    };
  }
  async function signOut(expired) {
    const tok = TOKEN;
    TOKEN = ''; forget('egy_token');
    if (!expired && tok) { try { await fetch(API + '?op=logout', { method: 'POST', headers: { 'X-Egy-Token': tok } }); } catch (e) {} }
    viewLogin(expired ? 'Your sign-in has ended. Please sign in again.' : '');
  }

  /* ------------------------------------------------------------------ home */
  async function viewHome() {
    const n = STATE.render;
    top({ brand: true, actions: [{ id: 'refresh', icon: 'refresh', label: 'Refresh' }], on: id => { if (id === 'refresh') viewHome(); } });
    const c = cached('overview');
    if (c) renderHome(c, true); else busy();
    try {
      const d = await load('overview', {}, 'overview');
      if (d.user) { ME = d.user; keep('egy_me', ME); }
      if (!stale(n)) renderHome(d);
    } catch (e) { if (!stale(n) && !c) showError(e, viewHome); else if (!stale(n) && !e.offline) toast(e.message, 'bad'); }
  }
  function greet() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }
  function evCard(e, full) {
    const n = e.counts || {};
    const st = e.running ? '<span class="chip live">Running now</span>' : e.open ? '<span class="chip gold">Applications open</span>'
             : `<span class="chip mute">${esc(e.status || 'Closed')}</span>`;
    let nums = '';
    if (n.all !== undefined) {
      nums = `<div class="ev-n">
        <div><b>${n.all}</b><span>Applied</span></div><div class="okb"><b>${n.Submitted}</b><span>Submitted</span></div>
        ${e.open ? `<div class="hot"><b>${n.new24}</b><span>New 24h</span></div>` : `<div><b>${n.accepted}</b><span>Accepted</span></div>`}
        ${e.running && n.present !== null && n.present !== undefined ? `<div class="okb"><b>${n.present}</b><span>Present</span></div>` : e.open ? `<div><b>${n.new7}</b><span>New 7 days</span></div>` : `<div><b>${n.present === null || n.present === undefined ? '–' : n.present}</b><span>Attended</span></div>`}
      </div>`;
    } else if (n.accepted !== undefined) {
      nums = `<div class="ev-n" style="grid-template-columns:repeat(2,1fr)"><div><b>${n.accepted}</b><span>Accepted</span></div><div class="okb"><b>${n.present}</b><span>${e.mode === 'daily' ? 'Present today' : 'Attended'}</span></div></div>`;
    }
    const act = full ? `<div class="ev-act">
        ${can('applicants') ? `<a class="btn ghost sm" href="#/event/${encodeURIComponent(e.code)}">${ic('users')} Applicants</a>` : ''}
        ${can('attendance') && (e.running || (n.accepted || 0) > 0) ? `<a class="btn ${e.running ? '' : 'ghost'} sm" href="#/att/${encodeURIComponent(e.code)}${e.running ? '?scan' : ''}">${ic('qr')} ${e.running ? 'Scan cards' : 'Attendance'}</a>` : ''}
      </div>` : '';
    const day = e.mode === 'daily' && e.dayNo ? ` · day ${e.dayNo} of ${e.days}` : '';
    return `<div class="ev"><a href="${can('applicants') ? '#/event/' + encodeURIComponent(e.code) : '#/att/' + encodeURIComponent(e.code)}" style="text-decoration:none;color:inherit;display:block">
      <div class="ev-h"><div class="ev-t"><b>${esc(e.title)}</b><small>${esc(e.dates)}${e.open ? ' · deadline ' + esc(fmtDay(e.deadline)) : ''}${esc(day)}</small></div>${st}</div>${nums}</a>${act}</div>`;
  }
  function renderHome(d, fromCache) {
    const ev = d.events || [];
    const running = ev.filter(e => e.running), open = ev.filter(e => e.open && !e.running);
    const soon = ev.filter(e => !e.running && !e.open && e.start >= todayISO()).slice(-3);
    const name = (ME && ME.name || '').split(' ')[0];
    let h = savedNote(d) + `<div class="hello"><h2>${greet()}${name ? ', ' + esc(name) : ''}</h2><p>${WD[new Date().getDay()]} ${fmtDay(todayISO())}</p></div>`;
    if (running.length) h += `<div class="sec"><h2>Running now</h2></div><div class="card">${running.map(e => evCard(e, true)).join('')}</div>`;
    if (open.length) h += `<div class="sec"><h2>Open for applications</h2></div><div class="card">${open.map(e => evCard(e, true)).join('')}</div>`;
    if (soon.length) h += `<div class="sec"><h2>Coming up</h2></div><div class="card">${soon.map(e => evCard(e, true)).join('')}</div>`;
    if (can('applicants') && d.recent && d.recent.length) {
      h += `<div class="sec"><h2>New applications</h2><span class="muted small">last 7 days</span></div><div class="list">${d.recent.map(r => `
        <a class="li" href="#/app/${encodeURIComponent(r.code)}/${r.id}"><span class="av">${esc(initials(r.name))}</span>
        <span class="tx"><b>${esc(r.name)}</b><small>${esc(r.code)} · ${esc(r.university || '—')}</small></span>
        <span class="end">${statChip(r.status)}<small class="muted">${esc(ago(r.when))}</small></span></a>`).join('')}</div>`;
    }
    if (!running.length && !open.length && !soon.length) h += `<div class="card empty">${ic('cal')}No event is open or running now.</div>`;
    h += `<div class="sec"><h2>All events</h2><a href="#/events">See all ${ev.length}</a></div>`;
    view().innerHTML = h;
  }

  /* ------------------------------------------------------------------ events and applicants */
  async function viewEvents() {
    const n = STATE.render;
    top({ title: 'Events', sub: 'Applicants of each event', actions: [{ id: 'refresh', icon: 'refresh', label: 'Refresh' }], on: () => viewEvents() });
    const c = cached('overview'); if (c) draw(c); else busy();
    try { const d = await load('overview', {}, 'overview'); if (!stale(n)) draw(d); } catch (e) { if (!stale(n) && !c) showError(e, viewEvents); }
    function draw(d) {
      view().innerHTML = savedNote(d) + `<div class="list">${(d.events || []).map(e => `
        <a class="li" href="#/event/${encodeURIComponent(e.code)}">
          <span class="av" style="border-radius:12px">${esc(e.code.replace(/^\d+(st|nd|rd|th)?/i, '').slice(0, 4) || e.code.slice(0, 3))}</span>
          <span class="tx"><b>${esc(e.title)}</b><small>${esc(e.dates)}${e.counts && e.counts.all !== undefined ? ' · ' + e.counts.all + ' applied · ' + e.counts.Submitted + ' submitted' : ''}</small></span>
          <span class="end">${e.running ? '<span class="chip live">Now</span>' : e.open ? '<span class="chip gold">Open</span>' : ''}<span class="chev">${ic('next')}</span></span></a>`).join('')}</div>`;
    }
  }

  async function viewApplicants(code) {
    const n = STATE.render;
    const f = STATE.filters[code] = STATE.filters[code] || { st: '', ev: '', q: '' };
    top({ back: true, title: 'Applicants', sub: code, actions: [{ id: 'refresh', icon: 'refresh', label: 'Refresh' }], on: () => viewApplicants(code) });
    const key = 'apps:' + code;
    let d = cached(key);
    if (d) draw(); else busy();
    try { d = await load('applicants', { c: code }, key); if (!stale(n)) draw(); }
    catch (e) { if (!stale(n) && !cached(key)) showError(e, () => viewApplicants(code)); }
    function draw() {
      top({ back: true, title: d.event.title, sub: `${d.event.dates} · ${d.list.length} applicants`, actions: [{ id: 'refresh', icon: 'refresh', label: 'Refresh' }], on: () => viewApplicants(code) });
      const cnt = (k, v) => d.list.filter(p => p[k] === v).length;
      const stBtn = (v, l) => `<button data-st="${v}" class="${f.st === v ? 'on' : ''}">${l}<b>${v ? cnt('status', v) : d.list.length}</b></button>`;
      const evBtn = (v, l) => `<button data-ev="${v}" class="${f.ev === v ? 'on' : ''}">${l}<b>${v === 'none' ? d.list.filter(p => !EVAL[p.eval]).length : cnt('eval', v)}</b></button>`;
      view().innerHTML = savedNote(d) + `
        <div class="search">${ic('search')}<input type="search" id="q" placeholder="Search name, e-mail, phone, university, ID" value="${esc(f.q)}"></div>
        <div class="chips">${stBtn('', 'All')}${stBtn('Submitted', 'Submitted')}${stBtn('Completed', 'Completed')}${stBtn('Incomplete', 'Incomplete')}</div>
        <div class="chips">${evBtn('yes', 'Accepted')}${evBtn('wait', 'Waiting')}${evBtn('no', 'Rejected')}${evBtn('none', 'Not evaluated')}</div>
        <div class="muted small" id="cnt" style="margin:0 2px 8px"></div><div class="list" id="lst"></div>`;
      $('#q').oninput = e => { f.q = e.target.value; list(); };
      $$('[data-st]').forEach(b => b.onclick = () => { f.st = b.dataset.st; draw(); });
      $$('[data-ev]').forEach(b => b.onclick = () => { f.ev = f.ev === b.dataset.ev ? '' : b.dataset.ev; draw(); });
      list();
    }
    function list() {
      const q = f.q.trim().toLowerCase(), qd = digits(q);
      const rows = d.list.filter(p => (!f.st || p.status === f.st) && (!f.ev || (f.ev === 'none' ? !EVAL[p.eval] : p.eval === f.ev)) &&
        (!q || [p.name, p.email, p.university, p.faculty, String(p.id)].some(v => String(v).toLowerCase().includes(q)) || (qd.length >= 4 && digits(p.phone).includes(qd))));
      STATE.lists[code] = rows.map(p => p.id);
      $('#cnt').textContent = `${rows.length} shown`;
      $('#lst').innerHTML = rows.slice(0, 400).map(p => `
        <a class="li" href="#/app/${encodeURIComponent(code)}/${p.id}"><span class="av ${p.eval === 'yes' ? 'ok' : p.eval === 'no' ? 'no' : ''}">${esc(initials(p.name))}</span>
        <span class="tx"><b>${esc(p.name)}</b><small>${p.cid !== null ? '#' + String(p.cid).padStart(3, '0') + ' · ' : ''}${esc(p.university || p.email)}</small></span>
        <span class="end">${statChip(p.status)}${EVAL[p.eval] ? evalChip(p.eval) : ''}</span></a>`).join('') || `<div class="empty">${ic('users')}No applicant matches.</div>`;
    }
  }

  async function viewApplicant(code, id) {
    id = +id; const n = STATE.render;
    top({ back: true, title: 'Applicant', sub: code });
    const key = `app:${code}:${id}`;
    let d = cached(key); if (d) draw(); else busy();
    try { d = await load('applicant', { c: code, id }, key); if (!stale(n)) draw(); }
    catch (e) { if (!stale(n) && !cached(key)) showError(e, () => viewApplicant(code, id)); }
    function draw() {
      const p = d.person, a = d.app;
      top({ back: true, title: p.name, sub: d.event.title });
      const ids = STATE.lists[code] || []; const pos = ids.indexOf(id);
      const ph = digits(p.phone), wa = ph ? (ph.startsWith('0') ? '2' + ph : ph) : '';
      let h = savedNote(d) + `<div class="card person"><div class="av">${esc(initials(p.name))}</div><h2>${esc(p.name)}</h2>
          <p>ID ${p.id}${p.cid !== null ? ' · applicant #' + String(p.cid).padStart(3, '0') : ''}</p>
          <div class="chips2">${statChip(a.status)}${evalChip(a.eval)}${a.att === 'yes' ? '<span class="chip ok">Attended</span>' : ''}</div>
          <div class="contact">
            <a href="${ph ? 'tel:' + esc(p.phone.replace(/[^\d+]/g, '')) : '#'}" class="${ph ? '' : 'na'}">${ic('phone')}Call</a>
            <a href="${wa ? 'https://wa.me/' + wa : '#'}" class="${wa ? '' : 'na'}" target="_blank" rel="noopener">${ic('wa')}WhatsApp</a>
            <a href="${p.email ? 'mailto:' + esc(p.email) : '#'}" class="${p.email ? '' : 'na'}">${ic('mail')}E-mail</a>
          </div></div>`;
      if (d.canEvaluate) {
        h += `<div class="sec"><h2>Evaluation</h2></div><div class="card pad" id="evf">
          <div class="seg" style="margin-bottom:12px">${[['yes', 'Accept', 'ok'], ['wait', 'Wait', 'warn'], ['no', 'Reject', 'bad']].map(x => `<button type="button" data-v="${x[0]}" class="${x[2]} ${a.eval === x[0] ? 'on' : ''}">${x[1]}</button>`).join('')}</div>
          <div class="row" style="gap:10px;align-items:flex-start">
            <label class="f grow"><span>Fees after reduction</span><input type="text" inputmode="decimal" name="fees" value="${esc(a.fees)}" placeholder="e.g. 500"></label>
            <label class="f grow"><span>Payment</span><select name="pay"><option value="">—</option>${d.pay.concat(a.pay && !d.pay.some(x => x.toLowerCase() === a.pay.toLowerCase()) ? [a.pay] : []).map(x => `<option ${x.toLowerCase() === (a.pay || '').toLowerCase() ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
          </div>
          <button class="btn block" data-a="save">Save evaluation</button></div>`;
      } else {
        h += `<div class="sec"><h2>Evaluation</h2></div><div class="card pad"><dl class="kv"><dt>Result</dt><dd>${evalChip(a.eval)}</dd><dt>Fees</dt><dd>${esc(a.fees || '—')}</dd><dt>Payment</dt><dd>${esc(a.pay || '—')}</dd></dl></div>`;
      }
      h += `<div class="sec"><h2>Documents</h2><span class="muted small">${d.docs.filter(x => x.has).length} of ${d.docs.length}</span></div><div class="list">${d.docs.map(x => `
          <button class="doc ${x.has ? '' : 'no'}" data-doc="${x.kind}" ${x.has ? '' : 'disabled'}><span class="fi">${ic('file')}</span><span class="grow"><b>${esc(x.label)}</b>
          <small>${x.has ? 'PDF · ' + Math.max(1, Math.round(x.size / 1024)) + ' KB · ' + esc(fmtDay(x.date)) : 'Not uploaded'}</small></span>${x.has ? `<span class="chev">${ic('next')}</span>` : ''}</button>`).join('')}</div>`;
      h += `<div class="sec"><h2>Details</h2></div><div class="card pad"><dl class="kv">
          <dt>E-mail</dt><dd>${esc(p.email || '—')}</dd><dt>Phone</dt><dd>${esc(p.phone || '—')}</dd>
          <dt>University</dt><dd>${esc(p.university || '—')}</dd><dt>Faculty</dt><dd>${esc(p.faculty || '—')}</dd>
          <dt>Level</dt><dd>${esc(p.level || '—')}</dd><dt>Country</dt><dd>${esc(p.country || '—')}</dd>
          ${a.date ? `<dt>Applied</dt><dd>${esc(fmtDay(a.date))}</dd>` : ''}</dl></div>`;
      if (a.motivation) {
        const words = a.motivation.split(/\s+/).filter(Boolean).length;
        h += `<div class="sec"><h2>Motivation letter</h2><span class="muted small">${words} words · ${a.motivation.length} characters</span></div>
          <div class="card pad"><div class="mot ${a.motivation.length > 500 ? 'cut' : ''}" id="mot">${esc(a.motivation)}</div>
          ${a.motivation.length > 500 ? '<button class="btn ghost sm" data-a="more" style="margin-top:8px">Show all</button>' : ''}</div>`;
      }
      if (a.abstract || a.abstractTitle) h += `<div class="sec"><h2>Abstract</h2></div><div class="card pad"><b>${esc(a.abstractTitle)}</b><div class="mot" style="margin-top:6px">${esc(a.abstract)}</div></div>`;
      if (d.attendance.mode === 'daily' && (a.eval === 'yes' || a.eval === 'wait') && d.attendance.days.length) {
        const m = d.attendance.marks || {};
        h += `<div class="sec"><h2>Attendance</h2><span class="muted small">${d.attendance.result ? d.attendance.result.present + ' of ' + d.attendance.result.total + ' days' : ''}</span></div>
          <div class="card pad"><div class="row" style="flex-wrap:wrap;gap:6px">${d.attendance.days.map((x, i) => `<span class="chip ${m[x] === 'present' ? 'ok' : m[x] === 'absent' ? 'bad' : 'mute'}">Day ${i + 1} · ${m[x] === 'present' ? 'present' : m[x] === 'absent' ? 'absent' : '—'}</span>`).join('')}</div></div>`;
      }
      if (d.previous.length) h += `<div class="sec"><h2>Other EGYPlasma events</h2></div><div class="list">${d.previous.map(x => `
          <div class="li"><span class="tx"><b>${esc(x.title)}</b><small>${esc(x.status || '')}${x.att === 'yes' ? ' · attended' : ''}</small></span><span class="end">${evalChip(x.eval)}</span></div>`).join('')}</div>`;
      if (ids.length > 1 && pos !== -1) {
        h += `<div class="navp"><button class="btn ghost" data-nav="${ids[pos - 1] || ''}" ${pos > 0 ? '' : 'disabled'}>${ic('back')} Previous</button>
          <button class="btn ghost" data-nav="${ids[pos + 1] || ''}" ${pos < ids.length - 1 ? '' : 'disabled'}>Next ${ic('next')}</button></div>
          <p class="center muted small">${pos + 1} of ${ids.length} in the list</p>`;
      }
      view().innerHTML = h;
      $$('[data-nav]').forEach(b => b.onclick = () => { if (b.dataset.nav) location.replace(`#/app/${encodeURIComponent(code)}/${b.dataset.nav}`); });
      $$('[data-doc]').forEach(b => b.onclick = () => openDoc(code, id, b.dataset.doc, `${p.name} — ${b.querySelector('b').textContent}`));
      const more = $('[data-a=more]'); if (more) more.onclick = () => { $('#mot').classList.remove('cut'); more.remove(); };
      const ef = $('#evf');
      if (ef) {
        let pick = a.eval;
        $$('.seg button', ef).forEach(b => b.onclick = () => { pick = pick === b.dataset.v ? '' : b.dataset.v; $$('.seg button', ef).forEach(x => x.classList.toggle('on', x.dataset.v === pick)); });
        $('[data-a=save]', ef).onclick = async ev => {
          const btn = ev.currentTarget; btn.disabled = true; btn.textContent = 'Saving…';
          try {
            const r = await api('evaluate', { c: code, id, eval: pick, fees: $('[name=fees]', ef).value.trim(), pay: $('[name=pay]', ef).value }, { post: true });
            a.eval = r.eval; a.fees = r.fees; a.pay = r.pay; recache(key, d);
            const lk = 'apps:' + code, l = cached(lk); if (l) { const x = l.list.find(q => q.id === id); if (x) { x.eval = r.eval; recache(lk, l); } }
            toast('Evaluation saved', 'ok'); vibrate(30);
            draw();
          } catch (e) { toast(e.message, 'bad'); btn.disabled = false; btn.textContent = 'Save evaluation'; }
        };
      }
    }
  }

  /* ------------------------------------------------------------------ PDF viewer (documents) */
  let pdfOpen = null;
  async function openDoc(code, id, kind, title) {
    const box = document.createElement('div'); box.className = 'pdf';
    box.innerHTML = `<div class="scan-top"><button class="ib" data-p="close" aria-label="Close">${ic('x')}</button><b>${esc(title)}<small>Loading…</small></b>
      <button class="ib" data-p="share" aria-label="Share or save" hidden>${ic('share')}</button></div><div class="pdf-pages"><div class="spin"></div></div>`;
    document.body.appendChild(box); pdfOpen = box;
    box.querySelector('[data-p=close]').onclick = closePdf;
    let blob;
    try { blob = await api('doc', { c: code, id, kind }, { blob: true }); }
    catch (e) { box.querySelector('.pdf-pages').innerHTML = `<div class="note bad" style="margin:20px">${esc(e.message)}</div>`; box.querySelector('small').textContent = ''; return; }
    if (!(blob instanceof Blob)) return;
    const shareBtn = box.querySelector('[data-p=share]'); shareBtn.hidden = false;
    shareBtn.onclick = () => saveFile(blob, `${id}_${kind}.pdf`);
    try {
      const pdfjs = await import(new URL('assets/vendor/pdfjs/pdf.min.mjs', location.href).href);
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('assets/vendor/pdfjs/pdf.worker.min.mjs', location.href).href;
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
      if (pdfOpen !== box) return;
      box.querySelector('small').textContent = `${doc.numPages} page${doc.numPages > 1 ? 's' : ''}`;
      const holder = box.querySelector('.pdf-pages'); holder.innerHTML = '';
      const w = Math.min(holder.clientWidth - 20, 1000) * Math.min(window.devicePixelRatio || 1, 2.5);
      for (let i = 1; i <= Math.min(doc.numPages, 30); i++) {
        const page = await doc.getPage(i); if (pdfOpen !== box) return;
        const v1 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: w / v1.width });
        const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height); holder.appendChild(cv);
        await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      }
    } catch (e) {
      box.querySelector('.pdf-pages').innerHTML = `<div class="note warn" style="margin:20px">This PDF could not be shown here. Use the share button to open it in another app.</div>`;
    }
  }
  function closePdf() { if (pdfOpen) { pdfOpen.remove(); pdfOpen = null; } }
  async function saveFile(blob, name) {
    const FS = plug('Filesystem'), Share = plug('Share');
    if (FS && Share) {
      try {
        const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
        const w = await FS.writeFile({ path: name, data: b64, directory: 'CACHE' });
        await Share.share({ title: name, files: [w.uri] });
      } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('Could not share the file.', 'bad'); }
      return;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  /* ------------------------------------------------------------------ attendance */
  async function viewAttPick() {
    const n = STATE.render;
    top({ title: 'Attendance', sub: 'Choose the event', actions: [{ id: 'refresh', icon: 'refresh', label: 'Refresh' }], on: () => viewAttPick() });
    const c = cached('overview'); if (c) draw(c); else busy();
    try { const d = await load('overview', {}, 'overview'); if (!stale(n)) draw(d); } catch (e) { if (!stale(n) && !c) showError(e, viewAttPick); }
    function draw(d) {
      const ev = (d.events || []).slice();
      const today = todayISO();
      const rank = e => e.running ? 0 : e.start >= today ? 1 : 2;
      ev.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start)));
      const saved = e => !!cached('att:' + e.code);
      view().innerHTML = savedNote(d) + `<div class="list">${ev.map(e => `
        <a class="li" href="#/att/${encodeURIComponent(e.code)}"><span class="av" style="border-radius:12px;${e.running ? 'background:#1f8a4c;color:#fff' : ''}">${ic('qr')}</span>
        <span class="tx"><b>${esc(e.title)}</b><small>${esc(e.dates)}${e.counts && e.counts.accepted !== undefined ? ' · ' + e.counts.accepted + ' accepted' : ''}${saved(e) ? ' · saved for offline' : ''}</small></span>
        <span class="end">${e.running ? '<span class="chip live">Now</span>' : rank(e) === 1 ? '<span class="chip">Soon</span>' : ''}<span class="chev">${ic('next')}</span></span></a>`).join('')}</div>`;
    }
  }

  let attData = null, attCode = '';
  async function viewAtt(code, scanNow) {
    const n = STATE.render; attCode = code;
    top({ back: true, title: 'Attendance', sub: code });
    const key = 'att:' + code;
    attData = cached(key);
    if (attData) drawAtt(); else busy();
    try {
      const d = await load('att_list', { c: code }, key);
      // marks still waiting in the outbox are applied on top of the fresh list
      outbox().filter(it => it.c === code).forEach(it => applyLocal(code, it));
      if (stale(n)) return;
      attData = Object.assign(cached(key) || d, { _saved: d._saved });
      drawAtt();
    } catch (e) { if (!stale(n) && !attData) { showError(e, () => viewAtt(code, scanNow)); return; } }
    if (scanNow && !stale(n) && attData) openScanner();
  }
  function refreshAttList() { if (!attCode || !/^#\/att\//.test(CUR.route)) return; const d = cached('att:' + attCode); if (d) { attData = Object.assign(d, { _saved: attData && attData._saved }); if ($('#attl')) drawAtt(true); if (SC) SC.count(); } }
  function attDay() { const d = attData; if (!d || d.mode !== 'daily') return ''; const s = STATE.attDay[attCode]; return d.days.includes(s) ? s : d.day; }
  function isPresent(p, day) { return attData.mode === 'daily' ? (p.marks && p.marks[day]) === 'present' : p.att === 'yes'; }
  function isAbsent(p, day) { return attData.mode === 'daily' ? (p.marks && p.marks[day]) === 'absent' : p.att === 'no'; }
  function drawAtt(keepList) {
    const d = attData, day = attDay();
    const present = d.people.filter(p => isPresent(p, day)).length, total = d.people.length;
    const pct = total ? present / total : 0;
    const dayIdx = d.days.indexOf(day);
    top({ back: true, title: d.event.title, sub: d.mode === 'daily' ? `Every day · day ${dayIdx + 1} of ${d.days.length}` : 'Once for the event',
          actions: [{ id: 'refresh', icon: 'refresh', label: 'Refresh' }], on: () => viewAtt(attCode) });
    const flt = STATE.attFilter[attCode] = STATE.attFilter[attCode] || { q: '', show: '' };
    const pend = new Set(outbox().filter(it => it.c === attCode).map(it => it.id).filter(Boolean));
    if (keepList && $('#attl')) { $('#ring').innerHTML = ring(); list(); return; }
    function ring() {
      return `<div class="ring"><svg viewBox="0 0 84 84"><circle cx="42" cy="42" r="36" fill="none" stroke="#efe6f6" stroke-width="9"/>
        <circle cx="42" cy="42" r="36" fill="none" stroke="#1f8a4c" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(226.2 * pct).toFixed(1)} 226.2"/></svg><b>${present}</b></div>
        <div class="tx grow"><b>${present} of ${total} ${d.mode === 'daily' ? 'present' : 'attended'}</b><small>${d.mode === 'daily' ? esc(fmtDay(day)) + ' · ' : ''}${esc(d.rule)}</small></div>`;
    }
    let h = savedNote(d) + `<div class="card att-head" id="ring">${ring()}</div>`;
    if (d.mode === 'daily' && d.days.length) {
      const t = todayISO();
      h += `<div class="sec" style="margin-top:14px"><h2>Day</h2></div><div class="days">${d.days.map((x, i) => {
        const dt = parseDate(x); return `<button data-day="${x}" class="${x === day ? 'on' : ''} ${x === t ? 'today' : ''}"><small>Day ${i + 1}${x === t ? ' · today' : ''}</small><b>${dt ? WD[dt.getDay()] + ' ' + dt.getDate() + ' ' + MON[dt.getMonth()] : x}</b></button>`; }).join('')}</div>`;
    }
    h += `<button class="btn big block" data-a="scan" style="margin-top:12px">${ic('qr')} Scan attendee cards</button>
      <div class="sec"><h2>People</h2><span class="muted small" id="pc"></span></div>
      <div class="search">${ic('search')}<input type="search" id="aq" placeholder="Search name, ID or phone" value="${esc(flt.q)}"></div>
      <div class="chips">${[['', 'All'], ['in', d.mode === 'daily' ? 'Present' : 'Attended'], ['out', 'Not yet'], ['abs', 'Absent']].map(x => `<button data-show="${x[0]}" class="${flt.show === x[0] ? 'on' : ''}">${x[1]}</button>`).join('')}</div>
      <div class="list" id="attl"></div>`;
    view().innerHTML = h;
    $('[data-a=scan]').onclick = openScanner;
    $$('[data-day]').forEach(b => b.onclick = () => { STATE.attDay[attCode] = b.dataset.day; drawAtt(); });
    $('#aq').oninput = e => { flt.q = e.target.value; list(); };
    $$('[data-show]').forEach(b => b.onclick = () => { flt.show = b.dataset.show; $$('[data-show]').forEach(x => x.classList.toggle('on', x === b)); list(); });
    $('#attl').onclick = e => {
      const b = e.target.closest('[data-mk]'); if (!b) return;
      const id = +b.dataset.id, p = attData.people.find(x => x.id === id); if (!p) return;
      const want = b.dataset.mk;                    // 'in' or 'out'
      const on = want === 'in' ? isPresent(p, day) : isAbsent(p, day);
      const status = on ? '' : (d.mode === 'daily' ? (want === 'in' ? 'present' : 'absent') : (want === 'in' ? 'yes' : 'no'));
      queueMark({ c: attCode, id, day, status });
      attData = Object.assign(cached('att:' + attCode) || attData, { _saved: attData._saved });
      vibrate(20); drawAtt(true);
    };
    list();
    function list() {
      const q = flt.q.trim().toLowerCase(), qd = digits(q);
      const pend2 = new Set(outbox().filter(it => it.c === attCode).map(it => it.id).filter(Boolean));
      const rows = attData.people.filter(p => {
        const inn = isPresent(p, day), ab = isAbsent(p, day);
        if (flt.show === 'in' && !inn) return false; if (flt.show === 'out' && inn) return false; if (flt.show === 'abs' && !ab) return false;
        return !q || p.name.toLowerCase().includes(q) || String(p.id) === q || (p.org || '').toLowerCase().includes(q) || (qd.length >= 4 && digits(p.phone).includes(qd)) || p.token.toLowerCase() === q.replace(/[\s-]/g, '');
      });
      $('#pc').textContent = `${rows.length} shown`;
      $('#attl').innerHTML = rows.map(p => {
        const inn = isPresent(p, day), ab = isAbsent(p, day);
        return `<div class="li"><span class="av ${inn ? 'ok' : ab ? 'no' : ''}">${esc(initials(p.name))}</span>
          <span class="tx"><b>${esc(p.name)}</b><small>ID ${p.id}${p.eval === 'wait' ? ' · waiting list' : ''} · ${esc(p.org || '')}</small>${pend2.has(p.id) ? '<span class="pend">● not sent yet</span>' : ''}</span>
          <span class="mk"><button data-mk="in" data-id="${p.id}" class="y ${inn ? 'on' : ''}" aria-label="Present">${ic('check')}</button><button data-mk="out" data-id="${p.id}" class="n ${ab ? 'on' : ''}" aria-label="Absent">${ic('x')}</button></span></div>`;
      }).join('') || `<div class="empty">${ic('users')}${attData.people.length ? 'Nobody matches.' : 'Nobody is accepted in this event yet.'}</div>`;
    }
  }

  /* ---------------- the card scanner */
  const CARD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function cleanToken(raw) {
    raw = String(raw || '').trim();
    const m = raw.match(/[?&]t=([A-Za-z0-9]{6,16})/); if (m) raw = m[1];
    raw = raw.replace(/[\s-]+/g, '').toUpperCase();
    return new RegExp('^[' + CARD_ALPHABET + ']{10}$').test(raw) ? raw : '';
  }
  let SC = null;
  async function openScanner() {
    if (SC || !attData) return;
    const d = attData;
    const box = document.createElement('div'); box.className = 'scan';
    box.innerHTML = `<div class="scan-top"><button class="ib" data-s="close" aria-label="Close">${ic('x')}</button>
        <b>${esc(d.event.title)}<small>${d.mode === 'daily' ? 'Day ' + (d.days.indexOf(attDay()) + 1) + ' · ' + esc(fmtDay(attDay())) : 'Once for the event'}</small></b>
        <button class="ib" data-s="torch" aria-label="Light" hidden>${ic('light')}</button><button class="ib" data-s="type" aria-label="Type a code">${ic('keyb')}</button></div>
      <div class="scan-cam"><video playsinline muted></video><div class="scan-frame"></div><div class="scan-msg">Starting the camera…</div></div>
      <form class="scan-type" hidden><input type="text" name="code" placeholder="Card code or applicant ID" autocomplete="off" autocapitalize="characters"><button class="btn" type="submit">Mark</button></form>
      <div class="scan-res wait" id="sres"><b>Point the camera at the QR code</b><small>of the attendee card (on paper or on the phone).</small></div>
      <div class="scan-bot"><div class="cnt"><b id="scnt">0</b> / ${d.people.length} ${d.mode === 'daily' ? 'present' : 'attended'}</div><button class="btn sm" data-s="close">Done</button></div>`;
    document.body.appendChild(box);
    SC = { box, stream: null, last: '', lastAt: 0, raf: 0, busy: false };
    const count = () => { $('#scnt', box).textContent = attData.people.filter(p => isPresent(p, attDay())).length; };
    count(); SC.count = count;
    $$('[data-s=close]', box).forEach(b => b.onclick = () => { closeScanner(); drawAtt(); });
    const form = $('.scan-type', box);
    $('[data-s=type]', box).onclick = () => { form.hidden = !form.hidden; if (!form.hidden) form.code.focus(); };
    form.onsubmit = e => { e.preventDefault(); const v = form.code.value.trim(); if (v) { handleScan(v); form.code.value = ''; } };
    const video = $('video', box), msg = $('.scan-msg', box); let SCstream = null;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = 'The camera is not available here. Type the card code instead.'; form.hidden = false; return; }
    try {
      SCstream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (e) {
      msg.textContent = 'The camera could not start. Allow the camera for the app in the phone settings, or type the code.'; form.hidden = false; return;
    }
    if (!SC) { SCstream.getTracks().forEach(t => t.stop()); return; }
    SC.stream = SCstream; video.srcObject = SCstream; await video.play().catch(() => {});
    msg.textContent = '';
    const track = SC.stream.getVideoTracks()[0];
    try {
      const capb = track.getCapabilities ? track.getCapabilities() : {};
      if (capb.torch) { const tb = $('[data-s=torch]', box); tb.hidden = false; let on = false; tb.onclick = () => { on = !on; track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); tb.style.background = on ? '#ffc21a' : ''; }; }
    } catch (e) {}
    let detector = null;
    try { if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) {}
    const cv = document.createElement('canvas'), ctx = cv.getContext('2d', { willReadFrequently: true });
    let lastTry = 0;
    const loop = async ts => {
      if (!SC) return;
      SC.raf = requestAnimationFrame(loop);
      if (SC.busy || ts - lastTry < 120 || video.readyState < 2) return;
      lastTry = ts; SC.busy = true;
      try {
        let text = '';
        if (detector) { const r = await detector.detect(video); if (r && r[0]) text = r[0].rawValue; }
        else if (window.jsQR) {
          const vw = video.videoWidth, vh = video.videoHeight, s = Math.min(1, 640 / Math.max(vw, vh));
          const side = Math.min(vw, vh) * .8, sx = (vw - side) / 2, sy = (vh - side) / 2;   // the middle of the picture
          cv.width = Math.round(side * s); cv.height = Math.round(side * s);
          ctx.drawImage(video, sx, sy, side, side, 0, 0, cv.width, cv.height);
          const img = ctx.getImageData(0, 0, cv.width, cv.height);
          const r = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (r && r.data) text = r.data;
        }
        if (text) handleScan(text);
      } catch (e) {}
      SC.busy = false;
    };
    SC.raf = requestAnimationFrame(loop);
  }
  function closeScanner() {
    if (!SC) return;
    cancelAnimationFrame(SC.raf);
    if (SC.stream) SC.stream.getTracks().forEach(t => t.stop());
    SC.box.remove(); SC = null;
  }
  function showRes(kind, name, small) {
    if (!SC) return;
    const r = $('#sres', SC.box); r.className = 'scan-res ' + kind;
    r.innerHTML = `<b>${esc(name)}</b><small>${esc(small)}</small>`;
    const fr = $('.scan-frame', SC.box); fr.className = 'scan-frame ' + (kind === 'ok' || kind === 'already' ? 'hit' : kind === 'bad' ? 'miss' : '');
    setTimeout(() => { if (SC) $('.scan-frame', SC.box).className = 'scan-frame'; }, 700);
    if (kind !== 'wait') { beep(kind); vibrate(kind === 'ok' ? 60 : kind === 'already' ? [40, 60, 40] : [120, 80, 120]); }
  }
  function handleScan(raw) {
    if (!SC || !attData) return;
    const now = Date.now();
    const tok = cleanToken(raw); const idTyped = /^\d{1,9}$/.test(String(raw).trim()) ? +String(raw).trim() : 0;
    const key = tok || String(idTyped || raw);
    if (key === SC.last && now - SC.lastAt < 3000) { SC.lastAt = now; return; }   // the same card is still in front of the camera
    SC.last = key; SC.lastAt = now;
    const d = attData, day = attDay();
    if (!tok && !idTyped) { showRes('bad', 'Not an attendee card', 'This QR code is not an EGYPlasma attendee card.'); return; }
    const p = d.people.find(x => (tok && x.token === tok) || (idTyped && x.id === idTyped));
    if (p) {
      if (isPresent(p, day)) { showRes('already', p.name, d.mode === 'daily' ? 'Already marked present today.' : 'Already marked as attended.'); return; }
      queueMark({ c: attCode, id: p.id, day, status: d.mode === 'daily' ? 'present' : 'yes', scan: 1 });
      attData = Object.assign(cached('att:' + attCode) || attData, { _saved: attData._saved });
      const done = d.mode === 'daily' ? Object.values(attData.people.find(x => x.id === p.id).marks || {}).filter(v => v === 'present').length : 0;
      showRes('ok', p.name, (d.mode === 'daily' ? `Present · day ${d.days.indexOf(day) + 1} · ${done} of ${d.days.length} days` : 'Attended') + (online ? '' : ' · saved on the phone') + (p.org ? ' · ' + p.org : ''));
      SC.count();
      return;
    }
    // not in the list on the phone (accepted after the list was saved, or another event): ask the server
    const cid = queueMark({ c: attCode, raw: tok || String(idTyped), day, status: d.mode === 'daily' ? 'present' : 'yes', scan: 1 });
    if (!online) { showRes('wait', 'Saved — will be checked online', 'This card is not in the list saved on the phone. It is checked when the internet is back.'); return; }
    showRes('wait', 'Checking…', 'Asking the server about this card.');
    scanWait[cid] = r => {
      if (r.ok) { showRes(r.kind, r.name || 'Marked', r.msg || ''); viewAttReload(); }
      else showRes('bad', r.name || 'Not marked', r.msg || 'Refused.');
    };
  }
  async function viewAttReload() {
    try { await load('att_list', { c: attCode }, 'att:' + attCode); outbox().filter(it => it.c === attCode).forEach(it => applyLocal(attCode, it)); attData = cached('att:' + attCode); if (SC) SC.count(); } catch (e) {}
  }

  /* ------------------------------------------------------------------ news and announcements */
  function newsTop(which) {
    top({ title: 'News', sub: 'www.egyplasma.com', actions: [{ id: 'refresh', icon: 'refresh', label: 'Refresh' }], on: () => (which === 'news' ? viewNews() : viewAnn()) });
    return `<div class="seg" style="margin-bottom:14px"><button data-go="#/news" class="${which === 'news' ? 'on' : ''}">News</button><button data-go="#/ann" class="${which === 'ann' ? 'on' : ''}">Announcements</button></div>`;
  }
  function bindGo() { $$('[data-go]').forEach(b => b.onclick = () => { location.hash = b.dataset.go; }); }
  function fab(label, href) { return `<button class="fab" data-go="${href}">${ic('plus')} ${esc(label)}</button>`; }

  async function viewNews() {
    const n = STATE.render;
    const head = newsTop('news');
    let d = cached('news'); if (d) draw(); else { view().innerHTML = head + '<div class="skel"></div><div class="skel"></div>'; bindGo(); }
    try { d = await load('news_list', {}, 'news'); if (!stale(n)) draw(); } catch (e) { if (!stale(n) && !cached('news')) { view().innerHTML = head; bindGo(); view().insertAdjacentHTML('beforeend', `<div class="note bad">${esc(e.message)}</div>`); } }
    function draw() {
      view().innerHTML = head + savedNote(d) + `<div class="list">${d.list.map(x => `
        <button class="nw" data-go="#/news/${x.id}">${x.image ? `<img src="${esc(x.image)}" alt="" loading="lazy">` : '<span class="ph"></span>'}
        <span class="tx"><b>${esc(x.title)}</b><small>${esc(fmtDay(x.date))} · ${x.views} views</small></span></button>`).join('') || '<div class="empty">No news yet.</div>'}</div>` + fab('New', '#/news/new');
      bindGo();
    }
  }
  async function viewNewsEdit(id) {
    const isNew = id === 'new';
    top({ back: true, title: isNew ? 'New news item' : 'Edit news' });
    let it = { id: 0, title: '', date: todayISO(), content: '', image: '' };
    if (!isNew) {
      busy();
      try { it = (await api('news_get', { id })).item; } catch (e) { showError(e, () => viewNewsEdit(id)); return; }
    }
    // text from the website editor: <br> lines become plain lines; other formatting stays as it is (HTML)
    let text = it.content || '', isHtml = false;
    if (/<(?!br\s*\/?>)[a-z!/]/i.test(text)) isHtml = true; else text = text.replace(/<br\s*\/?>\s*\n?/gi, '\n').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
    view().innerHTML = `<form id="nf">
      <label class="f"><span>Main picture${isNew ? '' : ' (choose one to replace it)'}</span><div class="pic" id="pic">${it.image ? `<img src="${esc(it.image)}" alt="">` : `<div>${ic('plus')}<br>Take or choose a picture</div>`}<input type="file" name="image" accept="image/*"></div></label>
      <label class="f"><span>Title</span><input type="text" name="title" value="${esc(it.title)}" maxlength="250" required></label>
      <label class="f"><span>Publishing date</span><input type="date" name="date" value="${esc(it.date)}" required></label>
      <label class="f"><span>Text</span><textarea name="content" rows="10" required>${esc(text)}</textarea>
        <small>${isHtml ? 'This text has formatting (HTML tags) from the website editor. Keep the tags as they are, or edit it on the website.' : 'Write it as normal text; each new line stays a new line. Links (https://…) become clickable on the website.'}</small></label>
      <button class="btn big block" type="submit">${isNew ? 'Publish' : 'Save changes'}</button>
      ${isNew ? '' : `<div class="btns" style="margin-top:12px"><a class="btn ghost" href="${esc(it.url || '#')}" target="_blank" rel="noopener">${ic('web')} Open on the website</a><button type="button" class="btn bad" data-a="del">${ic('trash')} Delete</button></div>`}
    </form>`;
    const f = $('#nf');
    f.image.onchange = () => { const file = f.image.files[0]; if (file) { const u = URL.createObjectURL(file); $('#pic').querySelector('img, div').outerHTML = `<img src="${u}" alt="">`; } };
    f.onsubmit = async e => {
      e.preventDefault();
      const b = f.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Saving…';
      const fd = new FormData();
      fd.append('id', it.id || 0); fd.append('title', f.title.value.trim()); fd.append('date', f.date.value); fd.append('content', f.content.value);
      if (f.image.files[0]) fd.append('image', await shrinkImage(f.image.files[0]), 'picture.jpg');
      try {
        const r = await api('news_save', {}, { form: fd });
        toast(r.note ? 'Saved. ' + r.note : (isNew ? 'Published' : 'Saved'), r.note ? '' : 'ok'); LS.del(cacheKey('news'));
        history.back();
      } catch (err) { toast(err.message, 'bad'); b.disabled = false; b.textContent = isNew ? 'Publish' : 'Save changes'; }
    };
    const del = $('[data-a=del]');
    if (del) del.onclick = async () => {
      if (!(await ask('Delete this news item?', 'It is removed from www.egyplasma.com with its pictures and attachments.', 'Delete', true))) return;
      try { await api('news_delete', { id: it.id }, { post: true }); toast('Deleted', 'ok'); LS.del(cacheKey('news')); history.back(); } catch (e) { toast(e.message, 'bad'); }
    };
  }
  /** Phone photos are big: make them at most 1600 px (JPEG) before sending */
  async function shrinkImage(file) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s);
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
      return await new Promise(res => cv.toBlob(b => res(b || file), 'image/jpeg', .88));
    } catch (e) { return file; }
  }

  async function viewAnn() {
    const n = STATE.render;
    const head = newsTop('ann');
    let d = cached('ann'); if (d) draw(); else { view().innerHTML = head + '<div class="skel"></div>'; bindGo(); }
    try { d = await load('ann_list', {}, 'ann'); if (!stale(n)) draw(); } catch (e) { if (!stale(n) && !cached('ann')) { view().innerHTML = head + `<div class="note bad">${esc(e.message)}</div>`; bindGo(); } }
    function draw() {
      const ST = { live: ['Showing now', 'live'], scheduled: ['Scheduled', 'gold'], ended: ['Ended', 'mute'], hidden: ['Hidden', 'mute'] };
      view().innerHTML = head + savedNote(d) + `<div class="list">${d.list.map(x => `
        <div class="li" style="align-items:flex-start"><span class="tx" data-go="#/ann/${x.id}" style="cursor:pointer"><b style="white-space:normal">${esc(x.title)}</b>
          <small>${esc(x.course || 'No event')} · ${[x.home ? 'home page' : '', x.register ? 'registration' : ''].filter(Boolean).join(' + ')}${x.end ? ' · until ' + esc(fmtDay(x.end)) : ''}</small>
          <span class="chip ${ST[x.state][1]}" style="margin-top:6px">${ST[x.state][0]}</span></span>
          <span class="end"><button class="btn sm ${x.active ? 'ghost' : ''}" data-tog="${x.id}">${x.active ? ic('eyeoff') + ' Hide' : ic('eye') + ' Show'}</button></span></div>`).join('') || '<div class="empty">No announcements yet.</div>'}</div>` + fab('New', '#/ann/new');
      bindGo();
      $$('[data-tog]').forEach(b => b.onclick = async () => {
        b.disabled = true;
        try { const r = await api('ann_toggle', { id: +b.dataset.tog }, { post: true }); const i = d.list.findIndex(x => x.id === r.item.id); d.list[i] = r.item; recache('ann', d); draw(); toast(r.item.active ? 'Shown' : 'Hidden', 'ok'); }
        catch (e) { toast(e.message, 'bad'); b.disabled = false; }
      });
    }
  }
  async function viewAnnEdit(id) {
    const isNew = id === 'new';
    top({ back: true, title: isNew ? 'New announcement' : 'Edit announcement' });
    busy();
    let d;
    try { d = await load('ann_list', {}, 'ann'); } catch (e) { showError(e, () => viewAnnEdit(id)); return; }
    const it = isNew ? { id: 0, course: '', title: '', body: '', link: 'https://register.egyplasma.com/', label: 'Apply now', home: true, register: true, start: '', end: '', active: true, image: '' }
                     : d.list.find(x => x.id === +id);
    if (!it) { showError('This announcement was not found.'); return; }
    const now = new Date(); const nowLocal = `${todayISO()}T${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    view().innerHTML = `<form id="af">
      <label class="f"><span>Event</span><select name="course"><option value="">— not about one event —</option>${d.courses.map(c => `<option value="${esc(c.code)}" ${c.code === it.course ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></label>
      <label class="f"><span>Title</span><input type="text" name="title" value="${esc(it.title)}" maxlength="250" required></label>
      <label class="f"><span>Text</span><textarea name="body" rows="6" required>${esc(it.body)}</textarea></label>
      <div class="row" style="gap:10px;align-items:flex-start"><label class="f grow"><span>Button text</span><input type="text" name="label" value="${esc(it.label)}" maxlength="80"></label>
      <label class="f grow"><span>Button link</span><input type="url" name="link" value="${esc(it.link)}" placeholder="https://"></label></div>
      <span style="display:block;margin-bottom:6px;font-size:.84rem;font-weight:800;color:var(--ink)">Show it on</span>
      <label class="check"><input type="checkbox" name="home" ${it.home ? 'checked' : ''}> The home page of www.egyplasma.com</label>
      <label class="check"><input type="checkbox" name="register" ${it.register ? 'checked' : ''}> The applicants' dashboard (register.egyplasma.com)</label>
      <div class="row" style="gap:10px;align-items:flex-start;margin-top:6px"><label class="f grow"><span>Show from</span><input type="datetime-local" name="start" value="${esc(it.start || nowLocal)}"></label>
      <label class="f grow"><span>Show until</span><input type="datetime-local" name="end" value="${esc(it.end)}"></label></div>
      <label class="f"><span>Picture (optional)</span><div class="pic" id="pic" style="min-height:110px">${it.image ? `<img src="${esc(it.image)}" alt="">` : `<div>${ic('plus')}<br>Choose a picture</div>`}<input type="file" name="image" accept="image/*"></div></label>
      <label class="check"><input type="checkbox" name="active" ${it.active ? 'checked' : ''}> Active (uncheck to hide it)</label>
      <button class="btn big block" type="submit" style="margin-top:6px">${isNew ? 'Publish' : 'Save changes'}</button>
      ${isNew ? '' : `<button type="button" class="btn bad block" data-a="del" style="margin-top:12px">${ic('trash')} Delete</button>`}
    </form>`;
    const f = $('#af');
    f.image.onchange = () => { const file = f.image.files[0]; if (file) $('#pic').querySelector('img, div').outerHTML = `<img src="${URL.createObjectURL(file)}" alt="">`; };
    f.onsubmit = async e => {
      e.preventDefault();
      const b = f.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Saving…';
      const fd = new FormData();
      [['id', it.id || 0], ['course', f.course.value], ['title', f.title.value.trim()], ['body', f.body.value], ['label', f.label.value.trim()], ['link', f.link.value.trim()],
       ['home', f.home.checked ? 1 : 0], ['register', f.register.checked ? 1 : 0], ['start', f.start.value], ['end', f.end.value], ['active', f.active.checked ? 1 : 0]].forEach(([k, v]) => fd.append(k, v));
      if (f.image.files[0]) fd.append('image', await shrinkImage(f.image.files[0]), 'picture.jpg');
      try { const r = await api('ann_save', {}, { form: fd }); LS.del(cacheKey('ann')); toast(r.note ? 'Saved. ' + r.note : 'Saved', r.note ? '' : 'ok'); history.back(); }
      catch (err) { toast(err.message, 'bad'); b.disabled = false; b.textContent = isNew ? 'Publish' : 'Save changes'; }
    };
    const del = $('[data-a=del]');
    if (del) del.onclick = async () => {
      if (!(await ask('Delete this announcement?', 'It disappears from the home page and the applicants\' dashboard.', 'Delete', true))) return;
      try { await api('ann_delete', { id: it.id }, { post: true }); LS.del(cacheKey('ann')); toast('Deleted', 'ok'); history.back(); } catch (e) { toast(e.message, 'bad'); }
    };
  }

  /* ------------------------------------------------------------------ more */
  function viewMore() {
    top({ title: 'More' });
    const P = { applicants: 'Applicants', evaluate: 'Evaluate', attendance: 'Attendance', certificates: 'Certificates', grades: 'Assignments', feedback: 'Feedback', events: 'Events', news: 'News', staff: 'Staff' };
    const ob = outbox().length, fl = failed().length;
    const ov = cached('overview');
    const upcoming = ov ? ov.events.filter(e => e.running || (e.start >= todayISO() && e.start <= new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10))) : [];
    view().innerHTML = `
      <div class="card person"><div class="av">${esc(initials(ME.name))}</div><h2>${esc(ME.name)}</h2><p>${esc(ME.username)}${ME.owner ? ' · owner' : ''}</p>
        <div class="chips2">${(ME.perms || []).map(p => `<span class="chip">${esc(P[p] || p)}</span>`).join('')}</div></div>
      <div class="sec"><h2>Offline attendance</h2></div>
      <div class="card pad">
        <p style="margin:0 0 10px">${online ? 'Online.' : '<b>Offline.</b>'} ${ob ? `<b>${ob}</b> mark${ob > 1 ? 's are' : ' is'} waiting to be sent.` : 'Every mark has been sent.'}${fl ? ` <b>${fl}</b> refused.` : ''}</p>
        <p class="muted small" style="margin:0 0 12px">Before an event in a place with weak internet, save its list on the phone. Scans then work without internet and are sent later.</p>
        <div class="btns">${ob ? `<button class="btn" data-a="send">${ic('cloud')} Send now</button>` : ''}${fl ? '<button class="btn ghost" data-a="review">Refused marks</button>' : ''}
          <button class="btn ghost" data-a="dl" ${upcoming.length ? '' : 'disabled'}>${ic('down')} Save lists (${upcoming.length})</button></div>
      </div>
      <div class="sec"><h2>Website</h2></div>
      <div class="list">
        <a class="li" href="https://register.egyplasma.com/admin/applicants/panel.php" target="_blank" rel="noopener"><span class="av" style="border-radius:12px">${ic('web')}</span><span class="tx"><b>Staff board</b><small>Certificates, events, staff and everything else</small></span><span class="chev">${ic('next')}</span></a>
        <a class="li" href="https://www.egyplasma.com/" target="_blank" rel="noopener"><span class="av" style="border-radius:12px">${ic('star')}</span><span class="tx"><b>www.egyplasma.com</b><small>The public website</small></span><span class="chev">${ic('next')}</span></a>
      </div>
      <button class="btn bad block" data-a="out" style="margin-top:18px">${ic('out')} Sign out</button>
      <p class="center muted small" style="margin-top:14px">EGYPlasma Staff ${esc(CFG.version || '')} · ${esc(API.replace(/^https?:\/\//, '').split('/')[0])}</p>`;
    const on = (a, fn) => { const b = $(`[data-a=${a}]`); if (b) b.onclick = fn; };
    on('send', async () => { await syncOutbox(); viewMore(); });
    on('review', showFailed);
    on('dl', async ev => {
      const b = ev.currentTarget; b.disabled = true; let okN = 0;
      for (const e of upcoming) { b.textContent = `Saving ${e.code}…`; try { await load('att_list', { c: e.code }, 'att:' + e.code); okN++; } catch (er) {} }
      toast(`${okN} list${okN === 1 ? '' : 's'} saved on this phone`, okN ? 'ok' : 'bad'); viewMore();
    });
    on('out', async () => {
      const n = outbox().length;
      if (!(await ask('Sign out?', n ? `${n} attendance mark${n > 1 ? 's have' : ' has'} not been sent yet. They stay on this phone and are sent when you sign in again.` : '', 'Sign out', true))) return;
      signOut(false);
    });
  }

  /* ------------------------------------------------------------------ the phone's back button, coming back to the app */
  function onBack() {
    if ($('#sheet').hidden === false) { closeSheet(); return; }
    if (pdfOpen) { closePdf(); return; }
    if (SC) { closeScanner(); drawAtt(); return; }
    const h = location.hash || '#/home';
    if (['#/home', ''].includes(h) || !TOKEN) { const App = plug('App'); if (App) App.exitApp(); return; }
    if (/^#\/(events|att|news|more)$/.test(h)) { location.hash = '#/home'; return; }
    history.back();
  }
  const App = plug('App');
  if (App) {
    App.addListener('backButton', onBack);
    App.addListener('resume', () => { if (TOKEN) syncOutbox(); });
  }
  const Net = plug('Network');
  if (Net) { Net.addListener('networkStatusChange', s => setOnline(!!s.connected)); Net.getStatus().then(s => setOnline(!!s.connected)).catch(() => {}); }

  /* ------------------------------------------------------------------ start */
  (async function start() {
    await restoreNative();
    TOKEN = LS.get('egy_token', '') || ''; ME = LS.get('egy_me', null);
    if (!TOKEN || !ME) { TOKEN = ''; viewLogin(); return; }
    tabs(); route();
    syncOutbox();
    api('me').then(d => { ME = d.user; keep('egy_me', ME); tabs(); markTab(location.hash); }).catch(() => {});
  })();
})();
