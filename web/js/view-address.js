/* HOODARCH wallet profiler: entity header, portfolio, transfers, counterparties, flow. */
(() => {
  'use strict';
  const H = window.HA, C = H.C, W = H.wallet;

  H.views.profilerHome = (root) => {
    const recent = H.store.get('recentAddr', []);
    const mine = W.account;
    root.innerHTML = `<div class="page">
      <div class="page-head"><div><div class="eyebrow">Profiler</div><h1>Wallet Profiler</h1><p class="sub">Portfolio, transfers, counterparties and flows for any Robinhood Chain address.</p></div></div>
      <section class="panel"><div class="body">
        <form id="pf" class="row"><input class="in mono" id="pf-a" style="flex:1;min-width:260px;height:40px" placeholder="0x… address to profile" spellcheck="false"><button class="btn primary lg">Profile</button></form>
        ${mine ? `<div class="row" style="margin-top:12px"><span class="muted">Your wallet:</span>${H.addr(mine, { full: true })}</div>` : ''}
      </div></section>
      <div class="grid g-1-1" style="margin-top:14px">
        <section class="panel"><header><h2>Recently viewed</h2></header><div class="body flush">${recent.length ? `<table class="tbl"><tbody>${recent.map((a) => `<tr><td>${H.avatar(a, 22)}</td><td>${H.addr(a, { full: true })}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nothing yet.</div>'}</div></section>
        <section class="panel"><header><h2>Labeled entities</h2><a href="#/settings" class="muted" style="font-size:12px">manage →</a></header><div class="body flush">${(() => {
          const l = Object.entries(H.labels.custom);
          return l.length ? `<table class="tbl"><tbody>${l.slice(0, 30).map(([a]) => `<tr><td>${H.addr(a, { full: true })}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Label any address from its profile to build your own entity map.</div>';
        })()}</div></section>
      </div></div>`;
    H.$('#pf', root).onsubmit = (e) => {
      e.preventDefault();
      const a = H.$('#pf-a', root).value.trim();
      if (!H.isAddr(a)) return H.toast('Enter a valid 0x address', 'warn');
      H.goAddr(a);
    };
  };

  H.views.address = (root, [addrIn]) => {
    const addr = addrIn.toLowerCase();
    const recent = H.store.get('recentAddr', []).filter((x) => x !== addr);
    H.store.set('recentAddr', [addr, ...recent].slice(0, 12));
    const st = { alive: true, ctl: new AbortController(), transfers: [], seen: new Set(), head: null, scannedFrom: null, complete: false, nextChunk: null, tab: 'portfolio', dir: 'all', tok: 'all', q: '', limit: 100, balances: new Map(), info: null, scanning: false, bs: null, bsNext: null, counters: null };

    root.innerHTML = `
    <div class="page">
      <section class="panel" id="a-head">
        <div class="entity">
          ${H.avatar(addr, 56)}
          <div class="who"><div class="name" id="a-name"><span class="sk w200"></span></div>
            <div class="full"><span class="mono">${addr}</span>${H.copyBtn(addr)}<a class="icon-btn" href="${H.explorer('address', addr)}" target="_blank" rel="noopener" title="Open in explorer">↗</a></div>
            <div class="chips" id="a-badges" style="margin-top:8px"></div></div>
          <div class="actions">
            <button class="btn" id="a-label">Label</button>
            <button class="btn" id="a-track">Track</button>
            <a class="btn primary" href="#/visualizer/${addr}">Visualize flows</a>
          </div>
        </div>
        <div class="kv" id="a-kv">${['ETH balance', 'Transactions sent', 'Tokens found', 'Token transfers', 'Scanned range'].map((k) => `<div><div class="k">${k}</div><div class="v"><span class="sk"></span></div></div>`).join('')}</div>
      </section>
      <div style="height:14px"></div>
      <section class="panel" id="a-main">
        <div class="tabs" id="a-tabs">
          <button data-t="portfolio" class="active">Portfolio<span class="count" id="c-portfolio"></span></button>
          <button data-t="transfers">Transfers<span class="count" id="c-transfers"></span></button>
          <button data-t="counterparties">Counterparties<span class="count" id="c-counterparties"></span></button>
          <button data-t="flow">Flow</button>
        </div>
        <div id="a-scan" style="padding:10px 14px;border-bottom:1px solid var(--line)"></div>
        <div id="a-body"></div>
      </section>
    </div>`;

    H.$('#a-label', root).onclick = () => H.requireFull('Custom labels') && H.labelDialog(addr);
    H.$('#a-track', root).onclick = () => { if (H.tracker && H.requireFull('Tracker & alerts')) { H.tracker.add(addr); H.toast('Tracking ' + H.short(addr) + ' — alerts in Tracker', 'ok'); renderBadges(); } };
    H.$$('#a-tabs button', root).forEach((b) => (b.onclick = () => { st.tab = b.dataset.t; H.$$('#a-tabs button', root).forEach((x) => x.classList.toggle('active', x === b)); renderBody(); }));
    const offLabels = H.on('labels', () => { renderName(); renderBody(); });

    function renderName() {
      const l = H.labels.get(addr);
      const i = st.info;
      H.$('#a-name', root).innerHTML = l ? `<span>${H.esc(l.name)}</span>` : `<span>${i && i.isContract ? (i.token ? H.esc(i.token.name) : i.bsName ? H.esc(i.bsName) : 'Contract') : 'Unlabeled wallet'}</span>`;
    }
    function renderBadges() {
      const i = st.info || {};
      const b = [];
      b.push(i.isContract ? '<span class="badge info">Contract</span>' : '<span class="badge neutral">EOA</span>');
      if (i.token) b.push(`<a class="badge warn" href="#/token/${addr}">ERC-20 · ${H.esc(i.token.symbol)} → Token Intel</a>`);
      if (i.verified) b.push('<span class="badge">Verified source</span>');
      if (i.scam) b.push('<span class="badge high">Flagged as scam</span>');
      if (i.access === true) b.push('<span class="badge">HOODARCH access</span>');
      if (H.labels.get(addr)) b.push(`<span class="badge neutral">${H.esc(H.labels.get(addr).type)}</span>`);
      if (H.tracker && H.tracker.has(addr)) b.push('<span class="badge">Tracked</span>');
      if (W.account === addr) b.push('<span class="badge">You</span>');
      H.$('#a-badges', root).innerHTML = b.join('');
    }
    function renderKv() {
      const i = st.info;
      const tokensHeld = [...st.balances.values()].filter((x) => x.bal > 0n).length;
      let worth = null;
      if (i && i.ethPrice != null) {
        worth = H.toFloat(i.eth, 18) * i.ethPrice;
        for (const x of st.balances.values()) { const u = H.usdOf(x.bal, x.meta); if (u) worth += u; }
      }
      const cells = [
        ...(st.bs ? [['Net worth', i ? `<span class="green">${H.fmtUsd(worth)}</span>` : '<span class="sk"></span>']] : []),
        ['ETH balance', i ? `${H.amt(i.eth)} <small class="muted">ETH</small>` : '<span class="sk"></span>'],
        [st.bs ? 'Transactions' : 'Transactions sent', i && i.nonce != null ? i.nonce.toLocaleString('en-US') : i ? '—' : '<span class="sk"></span>'],
        ['Tokens held', st.balances.size ? tokensHeld.toLocaleString('en-US') : st.scanning ? '<span class="sk w40"></span>' : '0'],
        ['Token transfers', st.counters && st.counters.token_transfers_count != null ? Number(st.counters.token_transfers_count).toLocaleString('en-US') : st.transfers.length.toLocaleString('en-US') + (st.complete ? '' : '+')],
        st.bs ? ['Creator', i && i.creator ? H.addr(i.creator) : '—'] : ['Scanned range', st.scannedFrom != null && st.head != null ? `<span class="mono" style="font-size:12.5px">${st.scannedFrom.toLocaleString('en-US')} → ${st.head.toLocaleString('en-US')}</span>` : '<span class="sk"></span>'],
      ];
      H.$('#a-kv', root).innerHTML = cells.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    }

    // ---------------------------------------------------------------- summary
    async function loadSummary() {
      st.bs = await H.bs.available();
      if (st.bs) {
        const [a, c] = await Promise.all([H.bs.get('/addresses/' + addr), H.bs.get('/addresses/' + addr + '/counters')]);
        if (a) {
          H.bs.addr(a);
          st.counters = c;
          st.info = {
            eth: BigInt(a.coin_balance || 0), ethPrice: a.exchange_rate ? Number(a.exchange_rate) : null,
            nonce: c && c.transactions_count != null ? Number(c.transactions_count) : null,
            isContract: !!a.is_contract, verified: !!a.is_verified, bsName: a.name || null,
            token: a.token ? H.bs.token(a.token) : null, creator: a.creator_address_hash ? a.creator_address_hash.toLowerCase() : null,
            scam: !!a.is_scam, access: null,
          };
        }
      }
      if (!st.info) {
        const r = await H.rpc.batch([['eth_getBalance', [addr, 'latest']], ['eth_getTransactionCount', [addr, 'latest']], ['eth_getCode', [addr, 'latest']]]);
        if (r[0].error && r[2].error) throw r[0].error;
        const code = r[2].result || '0x';
        st.info = { eth: H.big(r[0].result), nonce: H.num(r[1].result), isContract: code !== '0x' && code.length > 2, token: null, access: null };
        if (st.info.isContract) st.info.token = await H.token(addr).catch(() => null);
      }
      if (W.tokenConfigured()) {
        const b = await H.burnedBy(addr).catch(() => null);
        st.info.access = b == null ? null : b >= H.ACCESS_WEI;
      }
    }
    loadSummary().then(() => { if (st.alive) { renderName(); renderBadges(); renderKv(); renderBody(); } }).catch((e) => {
      if (st.alive) H.$('#a-name', root).innerHTML = `<span class="red">Data source error</span> <small class="muted">${H.esc(e.message)}</small>`;
    });

    // ---------------------------------------------------------------- scanning
    async function scanExplorer(more) {
      const r = await H.bs.pages(`/addresses/${addr}/token-transfers`, { type: 'ERC-20' }, more ? 4 : 3, st.bsNext);
      for (const it of r.items) {
        const t = H.bs.transfer(it);
        if (!t) continue;
        const k = t.tx + ':' + t.logIndex;
        if (!st.seen.has(k)) { st.seen.add(k); st.transfers.push(t); }
      }
      st.bsNext = r.next;
      st.complete = !r.next;
      st.transfers.sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
      if (!more || !st.balances.size) {
        const p = await H.bs.pages(`/addresses/${addr}/tokens`, { type: 'ERC-20' }, 3);
        for (const it of p.items) {
          const tok = H.bs.token(it.token);
          if (!tok) continue;
          const cnt = st.transfers.filter((x) => x.token === tok.address);
          st.balances.set(tok.address, { meta: tok, bal: BigInt(it.value || 0), n: cnt.length, last: cnt[0] ? cnt[0].block : 0, ts: cnt[0] ? cnt[0].ts : null });
        }
      }
    }
    async function scan(more) {
      if (st.scanning) return;
      st.scanning = true;
      renderScan();
      try {
        if (st.bs == null) st.bs = await H.bs.available();
        if (st.bs) { await scanExplorer(more); return; }
        if (st.head == null) { st.head = await H.initAnchor(); st.scannedFrom = st.head + 1; }
        const to = st.scannedFrom - 1;
        if (to < 0) { st.complete = true; return; }
        const t = H.topicAddr(addr);
        const res = await H.scanLogs({
          topicsList: [[H.T_TRANSFER, t], [H.T_TRANSFER, null, t]],
          from: 0, to, backward: true, maxRequests: more ? 120 : 60, signal: st.ctl.signal, chunk: st.nextChunk || undefined,
          onChunk: (logs, info) => {
            for (const l of logs) {
              const d = H.decodeTransfer(l);
              const k = l.transactionHash + l.logIndex;
              if (d && !st.seen.has(k)) { st.seen.add(k); st.transfers.push(d); }
            }
            st.scannedFrom = info.a;
            if (st.alive) { renderScan(info); renderKv(); }
          },
        });
        st.complete = res.complete;
        st.nextChunk = res.nextChunk;
        st.scannedFrom = res.scannedFrom;
        st.transfers.sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
        await refreshBalances();
      } catch (e) {
        if (st.alive) H.toast('Scan error: ' + H.esc(e.message), 'err');
      } finally {
        st.scanning = false;
        if (st.alive) { renderScan(); renderKv(); renderBody(); }
      }
    }
    async function refreshBalances() {
      const toks = [...new Set(st.transfers.map((t) => t.token))].slice(0, 150);
      const metas = await H.tokens(toks);
      const bals = await H.rpc.batch(toks.map((t) => ['eth_call', [{ to: t, data: H.SEL.balanceOf + H.abi.addr(addr) }, 'latest']]));
      toks.forEach((t, i) => {
        const m = metas.get(t);
        if (!m) return;
        const cnt = st.transfers.filter((x) => x.token === t);
        st.balances.set(t, { meta: m, bal: bals[i].result ? H.abi.decUint(bals[i].result) : 0n, n: cnt.length, last: cnt[0] ? cnt[0].block : 0 });
      });
    }
    function renderScan(info) {
      const el = H.$('#a-scan', root);
      if (st.scanning && st.bs) {
        el.innerHTML = `<div class="scanline"><span class="live-dot"></span><span>Loading transfers and portfolio from the explorer index…</span><div class="progress indet"><i></i></div></div>`;
      } else if (st.scanning) {
        const span = st.head ? st.head - (st.scannedFrom || st.head) : 0;
        const p = st.head ? Math.min(100, (span / Math.max(1, st.head)) * 100) : 0;
        el.innerHTML = `<div class="scanline"><span class="live-dot"></span><span>Scanning token transfers… block ${(info ? info.a : st.scannedFrom || 0).toLocaleString('en-US')}</span><div class="progress"><i style="width:${p.toFixed(1)}%"></i></div><span class="mono">${st.transfers.length.toLocaleString('en-US')} found</span></div>`;
      } else if (st.bs) {
        const total = st.counters && st.counters.token_transfers_count != null ? Number(st.counters.token_transfers_count) : null;
        el.innerHTML = `<div class="scanline"><span class="dot"></span><span>${st.complete ? `Full history loaded: ${st.transfers.length.toLocaleString('en-US')} ERC-20 transfers.` : `Latest ${st.transfers.length.toLocaleString('en-US')}${total ? ` of ${total.toLocaleString('en-US')}` : ''} token transfers (explorer index).`}</span>${st.complete ? '' : '<button class="btn sm" id="a-more">Load older</button>'}<span class="src-pill">Blockscout</span></div>`;
        const b = H.$('#a-more', root); if (b) b.onclick = () => scan(true);
      } else if (st.complete) {
        el.innerHTML = `<div class="scanline"><span class="dot"></span><span>Full history scanned: ${st.transfers.length.toLocaleString('en-US')} ERC-20 transfers since genesis.</span></div>`;
      } else {
        el.innerHTML = `<div class="scanline"><span class="dot wait"></span><span>Showing transfers from block ${(st.scannedFrom || 0).toLocaleString('en-US')} onward.</span><button class="btn sm" id="a-more">Scan deeper</button></div>`;
        H.$('#a-more', root).onclick = () => scan(true);
      }
    }

    // ---------------------------------------------------------------- tabs
    function filtered() {
      return st.transfers.filter((t) => {
        if (st.tok !== 'all' && t.token !== st.tok) return false;
        const dir = t.from === addr && t.to === addr ? 'self' : t.from === addr ? 'out' : 'in';
        if (st.dir !== 'all' && dir !== st.dir) return false;
        if (st.q) {
          const cp = dir === 'out' ? t.to : t.from;
          const l = H.labels.get(cp);
          if (!cp.includes(st.q) && !(l && l.name.toLowerCase().includes(st.q))) return false;
        }
        return true;
      });
    }
    function counterparties() {
      const m = new Map();
      for (const t of st.transfers) {
        const out = t.from === addr;
        const cp = out ? t.to : t.from;
        if (cp === addr) continue;
        let c = m.get(cp);
        if (!c) m.set(cp, (c = { addr: cp, in: 0, out: 0, tokens: new Set(), last: 0, ts: 0 }));
        if (t.ts) c.ts = Math.max(c.ts, t.ts);
        if (out) c.out++; else c.in++;
        c.tokens.add(t.token);
        c.last = Math.max(c.last, t.block);
      }
      return [...m.values()].sort((a, b) => b.in + b.out - (a.in + a.out));
    }

    async function renderBody() {
      if (!st.alive) return;
      const body = H.$('#a-body', root);
      H.$('#c-transfers', root).textContent = st.transfers.length ? st.transfers.length.toLocaleString('en-US') : '';
      H.$('#c-portfolio', root).textContent = st.balances.size ? [...st.balances.values()].filter((x) => x.bal > 0n).length : '';
      const cps = counterparties();
      H.$('#c-counterparties', root).textContent = cps.length ? cps.length.toLocaleString('en-US') : '';

      let cpCap;
      if (st.tab === 'portfolio') {
        const usd = (x) => H.usdOf(x.bal, x.meta) || 0;
        const { rows, hidden } = H.cap([...st.balances.entries()].sort((a, b) => (b[1].bal > 0n) - (a[1].bal > 0n) || usd(b[1]) - usd(a[1]) || H.pct(b[1].bal, b[1].meta.totalSupply || 1n) - H.pct(a[1].bal, a[1].meta.totalSupply || 1n)));
        const eth = st.info ? st.info.eth : null;
        const ethUsd = eth != null && st.info.ethPrice ? H.toFloat(eth, 18) * st.info.ethPrice : null;
        body.innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Asset</th><th class="num">Price</th><th class="num">Balance</th><th class="num">Value</th><th class="num">% of supply</th><th class="num">Transfers</th><th class="num">Last active</th></tr></thead><tbody>
          <tr><td><b>ETH</b> <span class="muted">Ether (native)</span></td><td class="num mono">${H.fmtPrice(st.info && st.info.ethPrice)}</td><td class="num mono">${eth != null ? H.formatUnits(eth, 18, 6) : '—'}</td><td class="num mono green">${H.fmtUsd(ethUsd)}</td><td class="num muted">—</td><td class="num muted">—</td><td class="num muted">—</td></tr>
          ${rows.map(([t, x]) => {
            const p = x.meta.totalSupply ? H.pct(x.bal, x.meta.totalSupply) : 0;
            return `<tr style="${x.bal > 0n ? '' : 'opacity:.55'}"><td>${H.tok(x.meta)} <span class="muted">${H.esc(x.meta.name)}</span></td><td class="num mono">${H.fmtPrice(x.meta.price)}</td><td class="num mono">${H.formatUnits(x.bal, x.meta.decimals, 4)}</td><td class="num mono green">${H.fmtUsd(H.usdOf(x.bal, x.meta))}</td>
              <td class="num"><div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:nowrap"><div class="bar" style="width:60px"><i style="width:${Math.min(100, p)}%"></i></div><span class="mono">${H.fmtPct(p)}</span></div></td>
              <td class="num mono">${x.n || '—'}</td><td class="num muted">${x.last ? H.ago(x.ts || H.estTime(x.last)) : '—'}</td></tr>`;
          }).join('')}
          ${H.lockTr(hidden, 7, 'assets')}
          ${!rows.length && !st.scanning ? '<tr><td colspan="7"><div class="empty">No ERC-20 activity found in the scanned range.</div></td></tr>' : ''}
          ${st.scanning && !rows.length ? '<tr><td colspan="7"><div class="empty"><span class="sk w200"></span></div></td></tr>' : ''}
        </tbody></table></div>`;
      } else if (st.tab === 'transfers') {
        const toks = [...st.balances.values()].map((x) => x.meta);
        const list = filtered();
        const { rows, hidden } = H.cap(list.slice(0, st.limit));
        const times = rows.every((t) => t.ts) ? [] : await H.blockTimes(rows.slice(0, 50).filter((t) => !t.ts).map((t) => t.block)).catch(() => []);
        if (!st.alive || st.tab !== 'transfers') return;
        body.innerHTML = `
          <div class="row" style="padding:10px 14px;border-bottom:1px solid var(--line)">
            <select class="in" id="f-tok" style="height:28px"><option value="all">All tokens</option>${toks.map((m) => `<option value="${m.address}" ${st.tok === m.address ? 'selected' : ''}>${H.esc(m.symbol)}</option>`).join('')}</select>
            <select class="in" id="f-dir" style="height:28px">${['all', 'in', 'out', 'self'].map((d) => `<option value="${d}" ${st.dir === d ? 'selected' : ''}>${d === 'all' ? 'All directions' : d.toUpperCase()}</option>`).join('')}</select>
            <input class="in" id="f-q" style="height:28px;flex:1;min-width:180px" placeholder="Filter counterparty (address or label)" value="${H.esc(st.q)}">
            <span class="muted">${list.length.toLocaleString('en-US')} transfers</span>
            <button class="btn sm ghost" id="f-csv">Export CSV</button>
          </div>
          <div class="tbl-wrap" style="max-height:620px"><table class="tbl"><thead><tr><th>Time</th><th></th><th>Counterparty</th><th class="num">Amount</th><th>Token</th><th>Tx</th><th class="num">Block</th></tr></thead><tbody>
          ${rows.map((t, i) => {
            const m = H.tokenCached(t.token);
            const dir = t.from === addr && t.to === addr ? 'self' : t.from === addr ? 'out' : 'in';
            const cp = dir === 'out' ? t.to : t.from;
            return `<tr><td class="muted nowrap">${H.ago(t.ts || times[i] || H.estTime(t.block))}</td><td><span class="badge ${dir}">${dir}</span></td><td>${H.addr(cp)}</td>
              <td class="num mono ${dir === 'in' ? 'green' : dir === 'out' ? 'red' : ''}">${dir === 'out' ? '−' : dir === 'in' ? '+' : ''}${m ? H.amt(t.value, m.decimals) : t.value.toString()}${m && m.price ? `<div class="muted" style="font-size:11px">${H.fmtUsd(H.usdOf(t.value, m))}</div>` : ''}</td>
              <td>${m ? H.tok(m) : `<a class="mono" href="#/token/${t.token}">${H.short(t.token)}</a>`}</td><td>${H.txLink(t.tx)}</td><td class="num">${H.blockLink(t.block)}</td></tr>`;
          }).join('') || '<tr><td colspan="7"><div class="empty">No transfers match.</div></td></tr>'}
          ${H.lockTr(H.preview() ? list.length - rows.length : 0, 7, 'transfers')}
          </tbody></table></div>
          ${list.length > st.limit && !H.preview() ? `<footer style="padding:10px 14px;border-top:1px solid var(--line)"><button class="btn sm" id="f-more">Show more (${(list.length - st.limit).toLocaleString('en-US')} left)</button></footer>` : ''}`;
        H.$('#f-tok', root).onchange = (e) => { st.tok = e.target.value; st.limit = 100; renderBody(); };
        H.$('#f-dir', root).onchange = (e) => { st.dir = e.target.value; st.limit = 100; renderBody(); };
        let deb;
        H.$('#f-q', root).oninput = (e) => { clearTimeout(deb); deb = setTimeout(() => { st.q = e.target.value.trim().toLowerCase(); st.limit = 100; renderBody().then(() => { const q = H.$('#f-q', root); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); }, 250); };
        const more = H.$('#f-more', root); if (more) more.onclick = () => { st.limit += 200; renderBody(); };
        H.$('#f-csv', root).onclick = () => H.requireFull('CSV export') && exportCsv(list);
      } else if (st.tab === 'counterparties') {
        const max = cps.length ? cps[0].in + cps[0].out : 1;
        body.innerHTML = `<div class="tbl-wrap" style="max-height:640px"><table class="tbl"><thead><tr><th>#</th><th>Counterparty</th><th class="num">Received from</th><th class="num">Sent to</th><th>Share of activity</th><th>Tokens</th><th class="num">Last seen</th><th></th></tr></thead><tbody>
          ${(cpCap = H.cap(cps.slice(0, 200))).rows.map((c, i) => `<tr><td class="muted">${i + 1}</td><td>${H.addr(c.addr, { copy: true })}</td><td class="num mono green">${c.in || ''}</td><td class="num mono red">${c.out || ''}</td>
            <td><div class="bar" style="width:120px"><i style="width:${((c.in + c.out) / max) * 100}%"></i></div></td>
            <td>${[...c.tokens].slice(0, 3).map((t) => { const m = H.tokenCached(t); return m ? H.tok(m) : ''; }).join(' ')}${c.tokens.size > 3 ? ` <span class="muted">+${c.tokens.size - 3}</span>` : ''}</td>
            <td class="num muted">${H.ago(c.ts || H.estTime(c.last))}</td><td><a class="btn sm ghost" href="#/visualizer/${c.addr}">Graph</a></td></tr>`).join('') || '<tr><td colspan="8"><div class="empty">No counterparties found yet.</div></td></tr>'}
          ${H.lockTr(cpCap.hidden, 8, 'counterparties')}
          </tbody></table></div>`;
      } else if (st.tab === 'flow') {
        if (H.preview()) { body.innerHTML = H.lockPanel('Flow history', 'Inflow and outflow over time and net flow per token.'); return; }
        if (!st.transfers.length) { body.innerHTML = '<div class="empty">No flow data in the scanned range.</div>'; return; }
        const byTime = st.transfers.every((t) => t.ts);
        const key = (t) => (byTime ? t.ts : t.block);
        const lo = key(st.transfers[st.transfers.length - 1]), hi = key(st.transfers[0]);
        const when = (k) => (byTime ? k : H.estTime(k));
        const N = 48, span = Math.max(1, hi - lo + 1);
        const buckets = Array.from({ length: N }, (_, i) => ({ in: 0, out: 0, a: lo + Math.floor((i * span) / N), b: lo + Math.floor(((i + 1) * span) / N) - 1 }));
        for (const t of st.transfers) {
          const i = Math.min(N - 1, Math.floor(((key(t) - lo) / span) * N));
          if (t.from === addr) buckets[i].out++;
          if (t.to === addr) buckets[i].in++;
        }
        buckets.forEach((b) => (b.label = byTime ? `${H.dateStr(b.a).slice(0, 16)} → ${H.dateStr(b.b).slice(0, 16)}` : `blocks ${b.a.toLocaleString('en-US')}–${b.b.toLocaleString('en-US')} (≈${H.dateStr(H.estTime(b.a)).slice(0, 10)})`));
        const byTok = new Map();
        for (const t of st.transfers) { const x = byTok.get(t.token) || { in: 0n, out: 0n, n: 0 }; if (t.to === addr) x.in += t.value; if (t.from === addr) x.out += t.value; x.n++; byTok.set(t.token, x); }
        const tokRows = [...byTok.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 12);
        body.innerHTML = `<div style="padding:14px">
          <div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="muted">Transfer count over time — <span class="green">inflow</span> above, <span class="red">outflow</span> below</span><span class="muted mono" style="font-size:11.5px">${byTime ? '' : '≈'}${H.dateStr(when(lo)).slice(0, 16)} → ${H.dateStr(when(hi)).slice(0, 16)}</span></div>
          ${H.flowBars(buckets)}
        </div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Token</th><th class="num">Total in</th><th class="num">Total out</th><th class="num">Net</th><th class="num">Transfers</th></tr></thead><tbody>
          ${tokRows.map(([t, x]) => { const m = H.tokenCached(t); const d = m ? m.decimals : 18; const net = x.in - x.out; return `<tr><td>${m ? H.tok(m) : H.short(t)}</td><td class="num mono green">${H.amt(x.in, d)}</td><td class="num mono red">${H.amt(x.out, d)}</td><td class="num mono ${net >= 0n ? 'green' : 'red'}">${net >= 0n ? '+' : '−'}${H.amt(net >= 0n ? net : -net, d)}</td><td class="num mono">${x.n}</td></tr>`; }).join('')}
        </tbody></table></div>`;
      }
    }

    function exportCsv(list) {
      const lines = [['block', 'tx', 'token', 'symbol', 'from', 'to', 'amount'].join(',')];
      for (const t of list) { const m = H.tokenCached(t.token); lines.push([t.block, t.tx, t.token, m ? m.symbol : '', t.from, t.to, m ? H.formatUnits(t.value, m.decimals, 18).replace(/,/g, '') : t.value].join(',')); }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
      a.download = `hoodarch-${addr.slice(0, 10)}-transfers.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    renderKv(); renderBadges(); renderBody();
    scan(false);
    return () => { st.alive = false; st.ctl.abort(); offLabels(); };
  };
})();
