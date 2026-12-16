/* HOODARCH shell: router, access gate, header, search, head poller, modal. */
(() => {
  'use strict';
  const H = window.HA, C = H.C, W = H.wallet;
  H.views = H.views || {};

  // ------------------------------------------------------------------ modal
  H.modal = (title, bodyHtml, { onMount, wide } = {}) => {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<section class="panel modal" style="${wide ? 'width:min(640px,100%)' : ''}" role="dialog" aria-modal="true"><header><h2>${H.esc(title)}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></header><div class="body">${bodyHtml}</div></section>`;
    const close = () => { bg.remove(); document.removeEventListener('keydown', esc); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', esc);
    document.body.appendChild(bg);
    if (onMount) onMount(bg, close);
    return close;
  };

  H.labelDialog = (addr) => {
    const cur = H.labels.custom[addr.toLowerCase()];
    H.modal('Label address', `
      <div class="muted mono" style="word-break:break-all">${addr}</div>
      <div class="field"><label>Label</label><input class="in" id="lbl-in" maxlength="48" placeholder="e.g. Market maker, Team wallet, Whale #3" value="${H.esc(cur ? cur.name : '')}"></div>
      <div class="row" style="justify-content:flex-end"><button class="btn ghost" data-close>Cancel</button>${cur ? '<button class="btn danger" id="lbl-del">Remove</button>' : ''}<button class="btn primary" id="lbl-save">Save label</button></div>
      <div class="faint">Labels are stored in this browser. Export / import them in Settings.</div>`, {
      onMount(el, close) {
        const inp = H.$('#lbl-in', el); inp.focus(); inp.select();
        const save = () => { H.labels.set(addr, inp.value.trim()); H.toast('Label saved', 'ok', 1500); close(); };
        H.$('#lbl-save', el).onclick = save;
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
        const d = H.$('#lbl-del', el); if (d) d.onclick = () => { H.labels.set(addr, ''); close(); };
      },
    });
  };

  // ------------------------------------------------------------------ head poller
  H.head = { n: null, ts: null, timer: null };
  H.startHead = () => {
    if (H.head.timer) return;
    const tick = async () => {
      if (document.hidden) return;
      try {
        // In explorer mode, retry the RPC only every 30 s instead of every poll.
        if (H.head.via === 'explorer' && Date.now() - (H.head.rpcAt || 0) < 30000) throw new Error('RPC unreachable');
        H.head.rpcAt = Date.now();
        const b = await H.eth.block('latest');
        const n = H.num(b.number), ts = H.num(b.timestamp);
        H.setAnchor(n, ts); H.head.via = 'rpc';
        if (n !== H.head.n) { const prev = H.head.n; H.head.n = n; H.head.ts = ts; H.emit('head', { n, prev, block: b }); }
        setNet(true);
      } catch (e) {
        // RPC unreachable (e.g. ISP DNS filtering): show the explorer's head instead, at most every 15 s.
        if (await H.bs.available() && Date.now() - (H.head.bsAt || 0) > 15000) {
          H.head.bsAt = Date.now();
          const r = await H.bs.get('/main-page/blocks');
          if (r && r[0]) { H.head.n = Number(r[0].height); H.head.ts = Math.floor(Date.parse(r[0].timestamp) / 1000); H.head.via = 'explorer'; return setNet(true); }
        }
        if (H.head.via !== 'explorer') setNet(false, e.message);
      }
    };
    tick();
    H.head.timer = setInterval(tick, C.POLL_MS);
  };
  function setNet(ok, err) {
    const el = H.$('#net-pill');
    if (!el) return;
    el.innerHTML = `<span class="dot ${ok ? '' : 'off'}"></span>${H.esc(C.CHAIN.name)}${ok && H.head.n ? ` · <span class="mono">#${H.head.n.toLocaleString('en-US')}</span>` : ok ? '' : ' · offline'}`;
    el.title = ok ? (H.head.via === 'explorer' ? 'RPC unreachable from this network: showing data from the Blockscout API. Add your own RPC endpoint in Settings.' : 'Connected via ' + (H.rpc.stats.via === 'wallet' ? 'wallet RPC' : H.rpc.stats.last)) : 'RPC unreachable: ' + (err || '') + '\nAdd your own RPC endpoint in Settings.';
  }

  // ------------------------------------------------------------------ header
  function renderHeader() {
    const hdr = H.$('#topbar');
    hdr.innerHTML = `
      <a class="brand" href="#/" aria-label="HOODARCH home"><img src="assets/logo.svg?v=2" alt=""><span class="word">HOOD<b>ARCH</b></span></a>
      <form class="search" id="search" autocomplete="off" role="search">
        <div class="box">
          <svg width="15" height="15" viewBox="0 0 24 24"><path fill="currentColor" d="M10 2a8 8 0 0 1 6.32 12.9l5.39 5.4-1.41 1.4-5.4-5.39A8 8 0 1 1 10 2Zm0 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z"/></svg>
          <input id="q" placeholder="Search address, token, label, tx hash or block…" spellcheck="false" aria-label="Search">
          <kbd>/</kbd>
        </div>
        <div class="suggest hidden" id="suggest"></div>
      </form>
      <nav class="nav" id="nav">
        <a href="#/dashboard" data-r="dashboard">Dashboard</a>
        <a href="#/profiler" data-r="address">Profiler</a>
        <a href="#/token" data-r="token">Token Intel</a>
        <a href="#/visualizer" data-r="viz">Visualizer</a>
        <a href="#/tracker" data-r="tracker">Tracker<span class="badge hidden" id="alert-badge">0</span></a>
      </nav>
      <div class="top-right">
        ${tokenPill()}
        ${socialLinks()}
        <button class="btn" id="wallet-btn"></button>
        <a class="icon-btn lg" href="#/settings" title="Settings" aria-label="Settings"><svg width="16" height="16" viewBox="0 0 24 24"><path fill="currentColor" d="M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-1.7-8h3.4l.6 2.9 1.5.8 2.8-1 1.7 3-2.2 2 .1 1.6 2.2 2-1.7 3-2.8-1-1.5.8-.6 2.9h-3.4l-.6-2.9-1.5-.8-2.8 1-1.7-3 2.2-2-.1-1.6-2.2-2 1.7-3 2.8 1 1.5-.8.6-2.9Z"/></svg></a>
      </div>`;
    H.$$('#nav a').forEach((a) => a.insertAdjacentHTML('beforeend', '<i class="sp" aria-hidden="true"></i>'.repeat(3)));
    H.$('#wallet-btn').onclick = walletMenu;
    H.$('#tp-ca').onclick = copyCA;
    bindSearch();
    renderWalletBtn();
  }

  const ICONS = {
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.65l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23 5.45-6.23Zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64Z"/></svg>',
    github: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .5C5.73.5.5 5.74.5 12.02c0 5.09 3.29 9.4 7.86 10.93.58.11.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.68.8.56A11.53 11.53 0 0 0 23.5 12C23.5 5.74 18.27.5 12 .5Z"/></svg>',
  };
  const COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h3Zm2 0h4a2 2 0 0 1 2 2v4h3V5h-9v3Zm-5 2v9h9v-9H5Z"/></svg>';
  /** $HOODARCH + Copy CA. Before launch (no TOKEN_ADDRESS) nothing is copied: the button says so. */
  function tokenPill() {
    const live = W.tokenConfigured();
    return `<div class="tok-pill"><a class="tp-name" href="${live ? '#/token/' + C.TOKEN_ADDRESS.toLowerCase() : '#/access'}" title="${live ? H.esc(C.TICKER) + ' token intel' : H.esc(C.TICKER) + ': launching soon'}">${H.esc(C.TICKER)}</a><button class="tp-ca" id="tp-ca" type="button" title="${live ? 'Copy contract address' : 'The contract address is published at launch'}">${COPY_SVG}<span>${live ? 'Copy CA' : 'CA at launch'}</span></button></div>`;
  }
  function copyCA() {
    const b = H.$('#tp-ca');
    if (!W.tokenConfigured()) {
      const x = C.SOCIAL && C.SOCIAL.x;
      return H.toast(`${H.esc(C.TICKER)} has not launched yet. The contract address is published only at launch${x ? ' on X' : ''}. Don't trust any other address.`, 'info', 5000);
    }
    navigator.clipboard.writeText(C.TOKEN_ADDRESS).then(() => {
      H.toast('Contract address copied', 'ok');
      b.classList.add('done'); b.querySelector('span').textContent = 'Copied';
      setTimeout(() => { b.classList.remove('done'); b.querySelector('span').textContent = 'Copy CA'; }, 1600);
    }, () => H.toast('Copy failed: ' + H.esc(C.TOKEN_ADDRESS), 'err', 6000));
  }

  /** X and GitHub icons for the header; an empty URL renders an inert "coming soon" icon. */
  function socialLinks() {
    const S = C.SOCIAL || {};
    const sp = '<i class="sp" aria-hidden="true"></i>'.repeat(2);
    return [['x', 'X'], ['github', 'GitHub']].map(([k, name]) => {
      const url = S[k] && /^https:\/\//.test(S[k]) ? S[k] : '';
      return url
        ? `<a class="soc" href="${H.esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="HOODARCH on ${name}" title="${name}">${ICONS[k]}${sp}</a>`
        : `<a class="soc" role="link" aria-disabled="true" aria-label="${name} (coming soon)" title="${name}: coming soon">${ICONS[k]}${sp}</a>`;
    }).join('');
  }

  function renderWalletBtn() {
    const b = H.$('#wallet-btn');
    if (!b) return;
    if (!W.account) { b.className = 'btn primary'; b.innerHTML = 'Connect Wallet'; return; }
    const wrong = W.chainId !== C.CHAIN.id;
    b.className = 'btn';
    b.innerHTML = `${H.avatar(W.account, 18)}<span class="mono">${H.short(W.account, 4)}</span>${wrong ? '<span class="badge warn">Wrong network</span>' : W.unlocked() ? '<span class="badge">Access</span>' : ''}`;
  }

  async function walletMenu() {
    if (!W.account) return connectFlow();
    const a = W.access;
    H.modal('Wallet', `
      <div class="row">${H.avatar(W.account, 36)}<div><div class="mono" style="word-break:break-all">${W.account}</div><div class="muted">${H.esc(W.info?.name || 'Wallet')} · chain ${W.chainId}${W.chainId !== C.CHAIN.id ? ' <span class="badge warn">switch to ' + C.CHAIN.id + '</span>' : ''}</div></div></div>
      ${a ? `<div class="kv" style="border:1px solid var(--line);border-radius:6px"><div><div class="k">${C.TICKER}</div><div class="v">${H.amt(a.balance)}</div></div><div><div class="k">Burned</div><div class="v">${H.amt(a.burned)}</div></div><div><div class="k">Access</div><div class="v ${a.has ? 'green' : 'red'}">${a.has ? 'Unlocked' : 'Locked'}</div></div></div>` : ''}
      <div class="row" style="justify-content:flex-end">
        ${W.chainId !== C.CHAIN.id ? '<button class="btn" id="w-switch">Switch network</button>' : ''}
        <a class="btn ghost" href="#/address/${W.account}" data-close>My profile</a>
        ${W.tokenConfigured() ? '<button class="btn ghost" id="w-watch">Add $HOODARCH to wallet</button>' : ''}
        <button class="btn danger" id="w-dc">Disconnect</button>
      </div>`, {
      onMount(el, close) {
        H.$('#w-dc', el).onclick = async () => { await W.disconnect(); close(); route(); };
        const s = H.$('#w-switch', el); if (s) s.onclick = () => W.ensureChain().then(close, (e) => H.toast(H.esc(e.message), 'err'));
        const w = H.$('#w-watch', el); if (w) w.onclick = () => W.watchToken().catch((e) => H.toast(H.esc(e.message), 'err'));
      },
    });
  }

  H.connectFlow = connectFlow;
  async function connectFlow() {
    const list = W.available();
    if (list.length > 1) {
      return H.modal('Connect a wallet', `<div class="flags">${list.map((p, i) => `<button class="btn block" style="justify-content:flex-start;height:44px" data-i="${i}">${p.info.icon ? `<img src="${H.esc(p.info.icon)}" width="22" height="22" alt="">` : ''}${H.esc(p.info.name)}</button>`).join('')}</div>`, {
        onMount(el, close) {
          H.$$('[data-i]', el).forEach((b) => (b.onclick = async () => { close(); await doConnect(list[+b.dataset.i]); }));
        },
      });
    }
    return doConnect(list[0]);
  }
  async function doConnect(entry) {
    try {
      await W.connect(entry);
      if (W.chainId !== C.CHAIN.id) await W.ensureChain().catch((e) => H.toast('Switch to ' + C.CHAIN.name + ': ' + H.esc(e.message), 'warn'));
      if (W.tokenConfigured()) await W.refreshAccess().catch((e) => H.toast('Could not read access: ' + H.esc(e.message), 'err'));
    } catch (e) {
      H.toast(H.esc(e.message || String(e)), 'err', 6000);
    }
    route();
  }

  // ------------------------------------------------------------------ search
  function bindSearch() {
    const form = H.$('#search'), q = H.$('#q'), sug = H.$('#suggest');
    let items = [], active = 0;
    const show = () => {
      const v = q.value.trim();
      items = [];
      if (H.isAddr(v)) {
        items.push({ k: 'Address', html: `<span class="mono">${H.short(v, 8)}</span>`, go: () => goAddr(v) });
        items.push({ k: 'Token', html: `Analyze <span class="mono">${H.short(v, 6)}</span> as a token`, href: '#/token/' + v.toLowerCase() });
        items.push({ k: 'Graph', html: `Visualize <span class="mono">${H.short(v, 6)}</span>`, href: '#/visualizer/' + v.toLowerCase() });
      } else if (H.isHash(v)) {
        items.push({ k: 'Tx', html: `<span class="mono">${H.short(v, 10)}</span>`, href: '#/tx/' + v.toLowerCase() });
      } else if (/^\d{1,12}$/.test(v)) {
        items.push({ k: 'Block', html: `#${Number(v).toLocaleString('en-US')}`, href: '#/block/' + v });
      }
      if (v.length >= 2 && !H.isAddr(v) && !H.isHash(v)) {
        const lv = v.toLowerCase();
        const all = { ...H.labels.auto, ...H.labels.custom };
        if (C.TOKEN_ADDRESS) all[C.TOKEN_ADDRESS.toLowerCase()] = { name: 'HOODARCH Token', type: 'token' };
        if (C.DEPLOYER) all[C.DEPLOYER.toLowerCase()] = { name: 'HOODARCH Deployer', type: 'team' };
        for (const [a, l] of Object.entries(all)) {
          if (l.name.toLowerCase().includes(lv) && items.length < 8) items.push({ k: 'Label', html: `<span class="lbl t-${H.esc(l.type)}">${H.esc(l.name)}</span> <span class="mono muted">${H.short(a)}</span>`, href: '#/address/' + a });
        }
        const toks = H.store.get('tokens', {});
        for (const [a, t] of Object.entries(toks)) {
          if (t && (t.symbol.toLowerCase().includes(lv) || t.name.toLowerCase().includes(lv)) && items.length < 10) items.push({ k: 'Token', html: `<b>${H.esc(t.symbol)}</b> <span class="muted">${H.esc(t.name)}</span>`, href: '#/token/' + a });
        }
      }
      active = 0;
      sug.innerHTML = items.map((it, i) => `<a href="${it.href || '#'}" data-i="${i}" class="${i === 0 ? 'active' : ''}"><span class="k">${it.k}</span>${it.html}</a>`).join('');
      sug.classList.toggle('hidden', !items.length);
    };
    const pick = (i) => {
      const it = items[i];
      if (!it) return;
      sug.classList.add('hidden'); q.blur();
      if (it.go) it.go(); else location.hash = it.href;
      q.value = '';
    };
    q.addEventListener('input', show);
    q.addEventListener('focus', show);
    q.addEventListener('blur', () => setTimeout(() => sug.classList.add('hidden'), 150));
    q.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
        H.$$('a', sug).forEach((a, i) => a.classList.toggle('active', i === active));
      }
      if (e.key === 'Escape') { sug.classList.add('hidden'); q.blur(); }
    });
    sug.addEventListener('mousedown', (e) => { const a = e.target.closest('[data-i]'); if (a) { e.preventDefault(); pick(+a.dataset.i); } });
    form.addEventListener('submit', (e) => { e.preventDefault(); if (items.length) pick(active); else if (q.value.trim()) H.toast('Enter an address, token, tx hash, block number or label', 'warn'); });
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); }
    });
  }
  async function goAddr(a) {
    a = a.toLowerCase();
    try {
      const code = await H.eth.code(a);
      if (code && code !== '0x') {
        const t = await H.token(a).catch(() => null);
        if (t) { location.hash = '#/token/' + a; return; }
      }
    } catch { /* fall through to profiler */ }
    location.hash = '#/address/' + a;
  }
  H.goAddr = goAddr;

  // ------------------------------------------------------------------ preview tier
  const P = C.PREVIEW || {};
  const BURN_TXT = `${Number(C.ACCESS_BURN_AMOUNT).toLocaleString('en-US')} ${C.TICKER}`;
  const LOCK_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a5 5 0 0 1 5 5v3h1a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h1V7a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v3h6V7a3 3 0 0 0-3-3Z"/></svg>';
  /** True while the visitor browses without access (limited preview). */
  H.preview = () => !!P.enabled && !W.unlocked();
  /** Splits a list into the rows a preview visitor may see and the count that stays locked. */
  H.cap = (list, n = P.rows || 10) => (H.preview() ? { rows: list.slice(0, n), hidden: Math.max(0, list.length - n) } : { rows: list, hidden: 0 });
  H.lockMsg = (html) => `<div class="lock"><span class="lock-ic">${LOCK_SVG}</span><span class="lock-t">${html}</span><a class="btn sm" href="#/access">Unlock</a></div>`;
  H.lockTr = (hidden, cols, noun = 'rows') => (hidden > 0 ? `<tr class="lock-tr"><td colspan="${cols}">${H.lockMsg(`<b>${hidden.toLocaleString('en-US')} more ${noun}</b> in the full terminal`)}</td></tr>` : '');
  H.lockPanel = (title, desc = '') => `<div class="lock-panel"><div class="lock-ghost">${'<i></i>'.repeat(7)}</div>${H.lockMsg(`<b>${title}</b>${desc ? ` <span class="muted">${desc}</span>` : ''}`)}</div>`;
  /** Guard for full-only actions: returns true when allowed, otherwise explains and returns false. */
  H.requireFull = (what) => {
    if (!H.preview()) return true;
    H.toast(`${what} is part of the full terminal. Burn ${BURN_TXT} once to unlock it.`, 'info');
    return false;
  };
  function renderPreviewBar(on) {
    const el = H.$('#preview-bar');
    if (!el) return;
    el.hidden = !on;
    if (on) el.innerHTML = `<div class="pv"><span class="pv-tag">Preview</span><span class="pv-t">You are exploring HOODARCH with live data and limited rows. Burn <b>${H.esc(BURN_TXT)}</b> once for full tables, CSV export, graph expansion, labels, tracker &amp; alerts.</span><a class="btn sm primary" href="#/access">Unlock full access</a></div>`;
  }

  // ------------------------------------------------------------------ router
  const routes = [
    [/^\/?$/, 'dashboard', 'dashboard'],
    [/^\/dashboard\/?$/, 'dashboard', 'dashboard'],
    [/^\/profiler\/?$/, 'profilerHome', 'address'],
    [/^\/address\/(0x[0-9a-fA-F]{40})\/?$/, 'address', 'address'],
    [/^\/token\/?$/, 'tokenHome', 'token'],
    [/^\/token\/(0x[0-9a-fA-F]{40})\/?$/, 'token', 'token'],
    [/^\/visualizer(?:\/(0x[0-9a-fA-F]{40}))?\/?$/, 'viz', 'viz'],
    [/^\/tracker\/?$/, 'tracker', 'tracker'],
    [/^\/tx\/(0x[0-9a-fA-F]{64})\/?$/, 'tx', ''],
    [/^\/block\/(\d+)\/?$/, 'block', ''],
    [/^\/settings\/?$/, 'settings', ''],
    [/^\/access\/?$/, 'access', ''],
    [/^\/x-link\/?(?:\?.*)?$/, 'xlink', ''],
  ];
  const OPEN = new Set(['access', 'settings', 'xlink']);
  const PREVIEW_OK = new Set(P.routes || []);
  let cleanup = null, lastKey = '';

  function route(force) {
    const path = decodeURIComponent(location.hash.replace(/^#/, '')) || '/';
    let view = 'notFound', params = [], nav = '';
    for (const [re, v, n] of routes) {
      const m = re.exec(path);
      if (m) { view = v; params = m.slice(1).filter(Boolean); nav = n; break; }
    }
    const unlocked = W.unlocked();
    // Without access: "/" is the landing page; preview routes are open with limits; the rest is gated.
    const landing = !unlocked && path === '/' ;
    const preview = !unlocked && !!P.enabled && PREVIEW_OK.has(view) && !landing;
    const gated = !OPEN.has(view) && !unlocked && !preview;
    const key = (gated ? 'gate:' : '') + path + '|' + (W.account || '') + '|' + unlocked;
    if (!force && key === lastKey) return;
    lastKey = key;

    H.$$('#nav a').forEach((a) => a.classList.toggle('active', !gated && a.dataset.r === nav));
    renderPreviewBar(preview);
    if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
    const root = H.$('#view');
    if (H.fx) H.fx.leave(root); // the old page recedes into the screen while the new one comes in
    root.innerHTML = '';
    window.scrollTo(0, 0);
    const fn = H.views[gated ? 'access' : view] || H.views.notFound;
    try {
      cleanup = fn(root, params, { intended: gated ? path : null }) || null;
    } catch (e) {
      console.error(e);
      root.innerHTML = `<div class="page"><div class="notice err">Something went wrong: ${H.esc(e.message)}</div></div>`;
    }
    // background mood: full scene on the landing/access page, dimmed behind data views
    document.documentElement.dataset.scene = gated || view === 'access' ? 'hero' : view === 'viz' ? 'viz' : 'app';
    if (H.fx) H.fx.enter(root);
    window.dispatchEvent(new CustomEvent('ha:route', { detail: { view: gated ? 'access' : view } }));
    if (unlocked || preview) H.startHead();
    if (unlocked) H.tracker && H.tracker.start();
  }
  H.route = route;

  H.views.notFound = (root) => {
    root.innerHTML = `<div class="page"><div class="panel"><div class="empty"><b>Page not found</b>Try the search bar, or go back to the <a href="#/">dashboard</a>.</div></div></div>`;
  };

  // ------------------------------------------------------------------ boot
  async function boot() {
    renderHeader();
    H.on('wallet', () => { renderWalletBtn(); route(); });
    H.on('access', () => { renderWalletBtn(); route(); });
    H.on('rpc-status', (s) => { if (!s.ok && H.head.via !== 'explorer') setNet(false, s.error); });
    window.addEventListener('hashchange', () => route());

    const acct = await W.restore();
    if (acct && W.tokenConfigured()) {
      if (W.cachedAccess(acct)) W.access = { has: true, burned: 0n, balance: 0n, eth: 0n, cached: true };
      route(true);
      W.refreshAccess().catch((e) => {
        if (W.access && W.access.cached) return; // keep optimistic unlock if RPC is temporarily down
        H.toast('Could not verify access: ' + H.esc(e.message), 'err');
      });
    } else route(true);
  }
  document.addEventListener('DOMContentLoaded', boot);
})();
