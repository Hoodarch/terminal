/* HOODARCH Tracker: watchlist + whale alerts, polled on every new block, with browser notifications. */
(() => {
  'use strict';
  const H = window.HA;

  const T = (H.tracker = {
    watch: H.store.get('watch', []),
    tokens: H.store.get('watchTokens', []),
    alerts: H.store.get('alerts', []),
    unread: H.store.get('alertsUnread', 0),
    last: null,
    running: false,
    checking: false,
    lastChecked: null,
    has(a) { return this.watch.some((w) => w.addr === a.toLowerCase()); },
    save() {
      H.store.set('watch', this.watch); H.store.set('watchTokens', this.tokens);
      H.store.set('alerts', this.alerts.slice(0, 300)); H.store.set('alertsUnread', this.unread);
      badge(); H.emit('tracker');
    },
    add(a, label) {
      a = a.toLowerCase();
      if (!this.has(a)) this.watch.unshift({ addr: a, added: Date.now() });
      if (label) H.labels.set(a, label);
      this.save(); this.start();
    },
    remove(a) { this.watch = this.watch.filter((w) => w.addr !== a); this.save(); },
    addToken(t, minPct = 0.5) {
      t = t.toLowerCase();
      this.tokens = this.tokens.filter((x) => x.addr !== t);
      this.tokens.unshift({ addr: t, minPct: +minPct, added: Date.now() });
      this.save(); this.start();
    },
    removeToken(t) { this.tokens = this.tokens.filter((x) => x.addr !== t); this.save(); },
    markRead() { this.unread = 0; this.save(); },
    clear() { this.alerts = []; this.unread = 0; this.save(); },
    start() {
      if (this.running) return;
      this.running = true;
      H.on('head', (h) => this.onHead(h).catch(() => {}));
      H.startHead();
      badge();
    },
    async onHead({ n }) {
      if (this.checking) return;
      if (!this.watch.length && !this.tokens.length) { this.last = n; return; }
      if (this.last == null) { this.last = n; this.lastChecked = n; H.emit('tracker'); return; }
      if (n <= this.last) return;
      this.checking = true;
      const from = Math.max(this.last + 1, n - 2000), to = n;
      try {
        const watchSet = new Set(this.watch.map((w) => w.addr));
        const topics = [...watchSet].map(H.topicAddr);
        const reqs = [];
        if (topics.length) {
          reqs.push(H.eth.logs({ fromBlock: H.hex(from), toBlock: H.hex(to), topics: [H.T_TRANSFER, topics] }));
          reqs.push(H.eth.logs({ fromBlock: H.hex(from), toBlock: H.hex(to), topics: [H.T_TRANSFER, null, topics] }));
        }
        if (this.tokens.length) reqs.push(H.eth.logs({ fromBlock: H.hex(from), toBlock: H.hex(to), address: this.tokens.map((t) => t.addr), topics: [H.T_TRANSFER] }));
        const ethBlocks = [];
        for (let k = to; k >= Math.max(from, to - 24); k--) ethBlocks.push(k);
        const [res, blocks] = await Promise.all([
          Promise.allSettled(reqs),
          watchSet.size ? H.rpc.batch(ethBlocks.map((k) => ['eth_getBlockByNumber', [H.hex(k), true]])) : Promise.resolve([]),
        ]);
        const seen = new Set();
        const fresh = [];
        for (const r of res) {
          if (r.status !== 'fulfilled') continue;
          for (const l of r.value) {
            const k = l.transactionHash + l.logIndex;
            if (seen.has(k)) continue;
            seen.add(k);
            const t = H.decodeTransfer(l);
            if (!t) continue;
            if (watchSet.has(t.from) || watchSet.has(t.to)) {
              const w = watchSet.has(t.from) ? t.from : t.to;
              fresh.push({ kind: 'wallet', watched: w, dir: t.from === w ? 'out' : 'in', cp: t.from === w ? t.to : t.from, token: t.token, value: t.value.toString(), block: t.block, tx: t.tx });
            }
            const tw = this.tokens.find((x) => x.addr === t.token);
            if (tw) {
              const m = await H.token(t.token).catch(() => null);
              if (m && m.totalSupply && H.pct(t.value, m.totalSupply) >= tw.minPct) {
                fresh.push({ kind: 'whale', watched: t.token, dir: 'move', from: t.from, cp: t.to, token: t.token, value: t.value.toString(), block: t.block, tx: t.tx, pct: H.pct(t.value, m.totalSupply) });
              }
            }
          }
        }
        for (const r of blocks) {
          if (!r.result) continue;
          for (const tx of r.result.transactions) {
            if (H.isSystemTx(tx) || H.big(tx.value) === 0n) continue;
            const f = (tx.from || '').toLowerCase(), to2 = (tx.to || '').toLowerCase();
            if (watchSet.has(f) || watchSet.has(to2)) {
              const w = watchSet.has(f) ? f : to2;
              fresh.push({ kind: 'wallet', watched: w, dir: f === w ? 'out' : 'in', cp: f === w ? to2 : f, token: 'eth', value: H.big(tx.value).toString(), block: H.num(tx.blockNumber), tx: tx.hash });
            }
          }
        }
        this.last = to;
        this.lastChecked = to;
        if (fresh.length) {
          const now = Math.floor(Date.now() / 1000);
          fresh.forEach((a) => { a.ts = now; a.id = a.tx + a.watched + a.dir + a.token; });
          const ids = new Set(this.alerts.map((a) => a.id));
          const add = fresh.filter((a) => !ids.has(a.id));
          this.alerts = [...add, ...this.alerts].slice(0, 300);
          this.unread += add.length;
          this.save();
          add.slice(0, 3).forEach(notify);
        } else H.emit('tracker');
      } finally { this.checking = false; }
    },
  });

  function fmtAlert(a) {
    const m = a.token === 'eth' ? { symbol: 'ETH', decimals: 18 } : H.tokenCached(a.token);
    const amt = m ? `${H.amt(BigInt(a.value), m.decimals)} ${m.symbol}` : BigInt(a.value).toString();
    const name = (H.labels.get(a.watched) || {}).name || (a.kind === 'whale' && m ? m.symbol : H.short(a.watched));
    if (a.kind === 'whale') return { title: `🐋 ${name} whale move`, text: `${amt} (${H.fmtPct(a.pct || 0)} of supply) ${H.short(a.from)} → ${H.short(a.cp)}` };
    return { title: `${name} ${a.dir === 'out' ? 'sent' : 'received'} ${amt}`, text: `${a.dir === 'out' ? 'to' : 'from'} ${(H.labels.get(a.cp) || {}).name || H.short(a.cp)}` };
  }
  function notify(a) {
    const f = fmtAlert(a);
    H.toast(`<b>${H.esc(f.title)}</b><div class="muted">${H.esc(f.text)}</div><a href="#/tx/${a.tx}">view tx →</a>`, 'ok', 7000);
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      try { new Notification('HOODARCH · ' + f.title, { body: f.text, icon: 'assets/icon-192.png?v=2', tag: a.id }); } catch { /* ignore */ }
    }
  }
  function badge() {
    const b = H.$('#alert-badge');
    if (!b) return;
    b.textContent = T.unread > 99 ? '99+' : T.unread;
    b.classList.toggle('hidden', !T.unread);
  }

  H.views.tracker = (root) => {
    T.start();
    T.markRead();
    root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div><div class="eyebrow">Tracker</div><h1>Watchlist & Alerts</h1><p class="sub">Get alerted the moment a tracked wallet moves tokens or ETH, or a whale moves a token you follow.</p></div>
        <div class="row"><button class="btn" id="tr-notif">Enable browser notifications</button></div>
      </div>
      <div class="grid g-1-1">
        <section class="panel"><header><h2>Track a wallet</h2></header><div class="body">
          <form class="row" id="tr-w"><input class="in mono" id="tr-wa" style="flex:2;min-width:220px" placeholder="0x… wallet address" spellcheck="false"><input class="in" id="tr-wl" style="flex:1;min-width:120px" placeholder="Label (optional)" maxlength="48"><button class="btn primary">Track</button></form>
        </div></section>
        <section class="panel"><header><h2>Whale alerts for a token</h2></header><div class="body">
          <form class="row" id="tr-t"><input class="in mono" id="tr-ta" style="flex:2;min-width:220px" placeholder="0x… token address" spellcheck="false"><select class="in" id="tr-tp">${[0.1, 0.25, 0.5, 1, 2, 5].map((v) => `<option value="${v}" ${v === 0.5 ? 'selected' : ''}>≥ ${v}% supply</option>`).join('')}</select><button class="btn primary">Follow</button></form>
        </div></section>
      </div>
      <div class="scanline" id="tr-status" style="margin:-2px 0 12px"></div>
      <div class="grid g-1-2">
        <div>
          <section class="panel" id="tr-wlist"><header><h2>Tracked wallets</h2></header><div class="body flush"></div></section>
          <div style="height:14px"></div>
          <section class="panel" id="tr-tlist"><header><h2>Followed tokens</h2></header><div class="body flush"></div></section>
        </div>
        <section class="panel" id="tr-alerts"><header><h2>Alerts</h2><div class="tools"><button class="btn sm ghost" id="tr-clear">Clear</button></div></header><div class="body flush tbl-wrap" style="max-height:700px"></div></section>
      </div>
    </div>`;

    H.$('#tr-w', root).onsubmit = (e) => {
      e.preventDefault();
      const a = H.$('#tr-wa', root).value.trim();
      if (!H.isAddr(a)) return H.toast('Enter a valid wallet address', 'warn');
      T.add(a, H.$('#tr-wl', root).value.trim());
      H.$('#tr-wa', root).value = ''; H.$('#tr-wl', root).value = '';
    };
    H.$('#tr-t', root).onsubmit = async (e) => {
      e.preventDefault();
      const a = H.$('#tr-ta', root).value.trim();
      if (!H.isAddr(a)) return H.toast('Enter a valid token address', 'warn');
      const m = await H.token(a).catch(() => null);
      if (!m) return H.toast('That address is not an ERC-20 token', 'err');
      T.addToken(a, H.$('#tr-tp', root).value);
      H.$('#tr-ta', root).value = '';
    };
    H.$('#tr-clear', root).onclick = () => T.clear();
    const nb = H.$('#tr-notif', root);
    const setNb = () => {
      if (!('Notification' in window)) { nb.disabled = true; nb.textContent = 'Notifications unsupported'; return; }
      if (Notification.permission === 'granted') { nb.disabled = true; nb.textContent = 'Notifications on'; }
      else if (Notification.permission === 'denied') { nb.disabled = true; nb.textContent = 'Notifications blocked'; }
    };
    setNb();
    nb.onclick = () => Notification.requestPermission().then(setNb);

    function render() {
      T.unread = 0; H.store.set('alertsUnread', 0); badge();
      H.$('#tr-status', root).innerHTML = (T.watch.length || T.tokens.length)
        ? `<span class="live-dot"></span><span>Monitoring ${T.watch.length} wallet${T.watch.length === 1 ? '' : 's'} and ${T.tokens.length} token${T.tokens.length === 1 ? '' : 's'}${T.lastChecked ? ` · checked through block <span class="mono">#${T.lastChecked.toLocaleString('en-US')}</span>` : ' · starting…'}. Keep this tab open to receive alerts.</span>`
        : `<span class="dot wait"></span><span>Nothing tracked yet.</span>`;
      H.$('#tr-wlist .body', root).innerHTML = T.watch.length ? `<table class="tbl"><tbody>${T.watch.map((w) => `<tr><td>${H.avatar(w.addr, 22)}</td><td>${H.addr(w.addr, { copy: true })}</td><td class="right nowrap"><a class="btn sm ghost" href="#/visualizer/${w.addr}">Graph</a> <button class="btn sm danger" data-rm="${w.addr}">Remove</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Track wallets from here or from any profile.</div>';
      H.$('#tr-tlist .body', root).innerHTML = T.tokens.length ? `<table class="tbl"><tbody>${T.tokens.map((t) => { const m = H.tokenCached(t.addr); return `<tr><td>${m ? H.tok(m) : H.short(t.addr)}</td><td class="muted">≥ ${t.minPct}% supply</td><td class="right"><button class="btn sm danger" data-rmt="${t.addr}">Remove</button></td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Follow a token to get whale-move alerts.</div>';
      H.$$('[data-rm]', root).forEach((b) => (b.onclick = () => T.remove(b.dataset.rm)));
      H.$$('[data-rmt]', root).forEach((b) => (b.onclick = () => T.removeToken(b.dataset.rmt)));
      const al = T.alerts;
      H.$('#tr-alerts .body', root).innerHTML = al.length ? `<table class="tbl"><thead><tr><th>Time</th><th>Type</th><th>Entity</th><th></th><th>Counterparty</th><th class="num">Amount</th><th>Tx</th></tr></thead><tbody>${al.map((a) => {
        const m = a.token === 'eth' ? { symbol: 'ETH', decimals: 18 } : H.tokenCached(a.token);
        return `<tr><td class="muted nowrap">${H.ago(a.ts)}</td><td><span class="badge ${a.kind === 'whale' ? 'warn' : 'neutral'}">${a.kind}</span></td>
          <td>${a.kind === 'whale' ? (m && a.token !== 'eth' ? H.tok({ ...m, address: a.token }) : '') + ' ' + H.addr(a.from) : H.addr(a.watched)}</td>
          <td><span class="badge ${a.dir === 'in' ? 'in' : a.dir === 'out' ? 'out' : 'self'}">${a.dir === 'move' ? '→' : a.dir}</span></td>
          <td>${H.addr(a.cp)}</td><td class="num mono">${m ? H.amt(BigInt(a.value), m.decimals) + ' ' + H.esc(m.symbol) : a.value}${a.pct ? ` <span class="muted">${H.fmtPct(a.pct)}</span>` : ''}</td><td>${H.txLink(a.tx)}</td></tr>`;
      }).join('')}</tbody></table>` : '<div class="empty"><b>No alerts yet</b>New activity appears here in real time.</div>';
    }
    const off = H.on('tracker', render);
    const offL = H.on('labels', render);
    render();
    return () => { off(); offL(); };
  };
})();
