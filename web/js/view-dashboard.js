/* HOODARCH dashboard: network tiles, whale transfers, hot tokens, live blocks and transactions. */
(() => {
  'use strict';
  const H = window.HA, C = H.C;

  const slim = (b) => ({ n: H.num(b.number), ts: H.num(b.timestamp), txs: (b.transactions || []).length, gasUsed: H.big(b.gasUsed), hash: b.hash });

  H.views.dashboard = (root) => {
    const st = { blocks: [], transfers: [], last: null, minPct: H.store.get('whaleMin', 0.1), gas: null, alive: true, windowFrom: null, latestTxs: [], hood: null, explorer: false, stats: null, topTokens: [], timers: [] };
    root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div><div class="eyebrow">Live · ${H.esc(C.CHAIN.name)} <span class="src-pill" id="d-src" hidden></span></div><h1>Chain Intelligence</h1><p class="sub">Network activity, whale transfers and token flows — straight from the chain.</p></div>
        <div class="row"><a class="btn ghost" href="#/tracker">Tracker</a><a class="btn" href="#/visualizer">Open Visualizer</a></div>
      </div>
      <section class="tiles" id="d-tiles"></section>
      <div class="grid g-2-1">
        <section class="panel" id="d-whales">
          <header><h2>Whale Transfers <small id="d-window"></small></h2>
            <div class="tools"><span class="muted" style="font-size:11.5px">min share of supply</span>
              <select class="in" id="d-min" style="height:26px">${[0.01, 0.1, 0.5, 1, 5].map((v) => `<option value="${v}" ${v === st.minPct ? 'selected' : ''}>≥ ${v}%</option>`).join('')}</select>
            </div></header>
          <div class="body flush scroll" style="max-height:520px"><div class="scanline" style="padding:14px"><span class="live-dot"></span><span>Loading recent transfers…</span><div class="progress indet"><i></i></div></div></div>
        </section>
        <section class="panel">
          <header><h2>Live Blocks</h2><span class="live-dot"></span></header>
          <div class="body flush feed" id="d-blocks" style="max-height:520px"></div>
        </section>
      </div>
      <div class="grid g-2-1">
        <section class="panel" id="d-hot">
          <header><h2>Hot Tokens <small>by transfers in window</small></h2></header>
          <div class="body flush tbl-wrap"><div class="empty"><span class="sk w200"></span></div></div>
        </section>
        <section class="panel">
          <header><h2>Latest Transactions</h2><small class="muted" id="d-txblk"></small></header>
          <div class="body flush feed" id="d-txs"></div>
        </section>
      </div>
    </div>`;

    H.$('#d-min', root).onchange = (e) => { st.minPct = +e.target.value; H.store.set('whaleMin', st.minPct); renderWhales(); };

    // ---------------------------------------------------------------- tiles
    function renderTiles() {
      const b = st.blocks;
      let bt = null, tps = null;
      if (b.length > 2) {
        const span = b[0].ts - b[b.length - 1].ts;
        bt = span / (b.length - 1);
        tps = span > 0 ? b.reduce((s, x) => s + x.txs, 0) / span : null;
      }
      const toks = new Set(st.transfers.map((t) => t.token));
      const tile = (k, v, s, extra = '') => `<div class="panel tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s"><span>${s}</span>${extra}</div></div>`;
      const spark = H.spark(b.slice(0, 30).reverse().map((x) => x.txs), 90, 22);
      if (st.explorer) {
        const x = st.stats || {};
        const gp = x.gas_prices && x.gas_prices.average;
        const gwei = gp == null ? null : typeof gp === 'object' ? Number(gp.price) : Number(gp);
        const n = (v) => (v != null && v !== '' ? Number(v).toLocaleString('en-US') : '<span class="sk w40"></span>');
        H.$('#d-tiles', root).innerHTML =
          tile('Block height', b[0] ? b[0].n.toLocaleString('en-US') : '<span class="sk"></span>', b[0] ? H.ago(b[0].ts) : '', spark) +
          tile('Avg block time', x.average_block_time != null ? (x.average_block_time / 1000).toFixed(2) + 's' : '<span class="sk w40"></span>', 'explorer average') +
          tile('Transactions', n(x.total_transactions), x.transactions_today != null ? Number(x.transactions_today).toLocaleString('en-US') + ' today' : '') +
          tile('Gas price', gwei != null && isFinite(gwei) ? (gwei < 0.01 ? gwei.toFixed(5) : gwei.toFixed(3)) + ' <small class="muted">gwei</small>' : '<span class="sk w40"></span>', 'average') +
          tile('Wallets', n(x.total_addresses), 'addresses seen on chain') +
          hoodTile(tile);
        return;
      }
      H.$('#d-tiles', root).innerHTML =
        tile('Block height', b[0] ? b[0].n.toLocaleString('en-US') : '<span class="sk"></span>', b[0] ? H.ago(b[0].ts) : '', spark) +
        tile('Avg block time', bt != null ? bt.toFixed(2) + 's' : '<span class="sk w40"></span>', 'last ' + b.length + ' blocks') +
        tile('Throughput', tps != null ? tps.toFixed(2) + ' <small class="muted">tx/s</small>' : '<span class="sk w40"></span>', 'incl. system txs') +
        tile('Gas price', st.gas != null ? (H.toFloat(st.gas, 9) < 0.01 ? H.toFloat(st.gas, 9).toFixed(5) : H.toFloat(st.gas, 9).toFixed(3)) + ' <small class="muted">gwei</small>' : '<span class="sk w40"></span>', 'eth_gasPrice') +
        tile('Token transfers', st.windowFrom != null ? st.transfers.length.toLocaleString('en-US') : '<span class="sk w40"></span>', st.windowFrom != null ? `${toks.size.toLocaleString('en-US')} tokens active` : 'scanning…') +
        hoodTile(tile);
    }

    function hoodTile(tile) {
      if (st.hood) return tile(`${H.esc(C.TICKER)} burned`, H.amt(st.hood.burned), `${H.fmtPct(H.pct(st.hood.burned, st.hood.supply))} of supply`, `<a href="#/token/${C.TOKEN_ADDRESS}" class="muted">intel →</a>`);
      if (H.isAddr(C.TOKEN_ADDRESS)) return '';
      return tile(H.esc(C.TICKER), '<span class="soon">Launching soon</span>', 'access burn opens at launch', C.SOCIAL && C.SOCIAL.x ? `<a href="${H.esc(C.SOCIAL.x)}" target="_blank" rel="noopener noreferrer" class="muted">follow →</a>` : '');
    }

    // ---------------------------------------------------------------- blocks + txs
    function renderBlocks(newSet = new Set()) {
      H.$('#d-blocks', root).innerHTML = st.blocks.slice(0, 25).map((b) => `
        <div class="feed-row ${newSet.has(b.n) ? 'new' : ''}">
          <div class="blk-icon">BLK</div>
          <div><a href="#/block/${b.n}" class="mono">#${b.n.toLocaleString('en-US')}</a><div class="muted" style="font-size:11.5px">${b.txs} txs · ${H.compact(Number(b.gasUsed))} gas</div></div>
          <div class="muted right" style="font-size:11.5px">${H.ago(b.ts)}</div>
        </div>`).join('') || '<div class="empty">Waiting for blocks…</div>';
    }
    function renderTxs() {
      const txs = st.latestTxs;
      H.$('#d-txs', root).innerHTML = txs.length ? txs.slice(0, 25).map((t) => {
        const v = H.big(t.value);
        return `<div class="feed-row">
          <div class="blk-icon" style="color:var(--text-2)">TX</div>
          <div style="min-width:0">${H.txLink(t.hash)} <span class="badge neutral">${H.esc(t._method || H.method(t))}</span>
            <div style="font-size:11.5px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">${H.addr(t.from)}<span class="faint">→</span>${t.to ? H.addr(t.to) : '<span class="badge info">create</span>'}</div></div>
          <div class="right mono ${v >= 10n ** 18n ? 'green' : 'muted'}" style="font-size:12px">${v > 0n ? H.amt(v) + ' ETH' : '0 ETH'}</div>
        </div>`;
      }).join('') : '<div class="empty">No user transactions in the latest blocks.</div>';
    }
    async function pullLatestTxs(nums) {
      const res = await H.rpc.batch(nums.slice(0, 4).map((k) => ['eth_getBlockByNumber', [H.hex(k), true]]));
      const txs = [];
      res.forEach((r) => { if (r.result) for (const t of r.result.transactions) if (!H.isSystemTx(t)) txs.push(t); });
      if (txs.length) { st.latestTxs = [...txs, ...st.latestTxs].slice(0, 40); }
      H.$('#d-txblk', root).textContent = nums.length ? 'through #' + nums[0].toLocaleString('en-US') : '';
      renderTxs();
    }

    // ---------------------------------------------------------------- transfers window
    function addTransfers(logs) {
      for (const l of logs) { const t = H.decodeTransfer(l); if (t) st.transfers.push(t); }
      st.transfers.sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
      if (st.transfers.length > 25000) st.transfers.length = 25000;
    }
    async function enrich() {
      const counts = new Map();
      for (const t of st.transfers) counts.set(t.token, (counts.get(t.token) || 0) + 1);
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 200).map((x) => x[0]);
      await H.tokens(top);
    }
    async function renderWhales() {
      const body = H.$('#d-whales .body', root);
      const rows = [];
      for (const t of st.transfers) {
        const m = H.tokenCached(t.token);
        if (!m || !m.totalSupply) continue;
        const p = H.pct(t.value, m.totalSupply);
        const usd = H.usdOf(t.value, m);
        if (p >= st.minPct || (st.explorer && usd != null && usd >= 1000)) rows.push({ t, m, p, usd });
        if (rows.length > 400) break;
      }
      if (st.explorer) rows.sort((a, b) => (b.usd || 0) - (a.usd || 0) || b.p - a.p);
      else rows.sort((a, b) => b.p - a.p || b.t.block - a.t.block);
      const { rows: show, hidden: lockedN } = H.cap(rows.slice(0, 60));
      const times = st.explorer ? show.map((r) => r.t.ts) : await H.blockTimes(show.slice(0, 40).map((r) => r.t.block)).catch(() => []);
      if (!st.alive) return;
      body.innerHTML = show.length ? `<table class="tbl"><thead><tr><th>Token</th><th class="num">Amount</th>${st.explorer ? '<th class="num">Value</th>' : ''}<th class="num">Supply</th><th>From</th><th>To</th><th>Tx</th><th class="num">Time</th></tr></thead><tbody>${show.map(({ t, m, p }, i) => {
        const kind = t.from === H.ZERO ? '<span class="badge info">mint</span> ' : t.to === H.ZERO || t.to === H.DEAD ? '<span class="badge out">burn</span> ' : '';
        return `<tr><td>${kind}${H.tok(m)}</td><td class="num mono">${H.amt(t.value, m.decimals)}</td>${st.explorer ? `<td class="num mono">${H.fmtUsd(H.usdOf(t.value, m))}</td>` : ''}<td class="num"><div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:nowrap"><div class="bar" style="width:54px"><i style="width:${Math.min(100, p)}%"></i></div><span class="mono">${H.fmtPct(p)}</span></div></td><td>${H.addr(t.from)}</td><td>${H.addr(t.to)}</td><td>${H.txLink(t.tx)}</td><td class="num muted nowrap">${H.ago(times[i] || H.estTime(t.block))}</td></tr>`;
      }).join('')}${H.lockTr(lockedN, st.explorer ? 8 : 7, 'whale transfers')}</tbody></table>`
        : `<div class="empty"><b>No transfers ≥ ${st.minPct}% of supply</b>in the scanned window. Lower the threshold or wait for new blocks.</div>`;
      H.$('#d-window', root).textContent = st.explorer ? `· latest ${st.transfers.length} transfers, ≥ $1k or ≥ ${st.minPct}% of supply` : st.windowFrom != null ? `· blocks ${st.windowFrom.toLocaleString('en-US')} – ${(st.last || 0).toLocaleString('en-US')}` : '';
    }
    function renderTopTokens() {
      H.$('#d-hot h2', root).innerHTML = 'Top Tokens <small>by market cap (global) · explorer index</small>';
      const { rows, hidden } = H.cap(st.topTokens.slice(0, 15));
      H.$('#d-hot .body', root).innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>#</th><th>Token</th><th class="num">Price</th><th class="num">Market cap</th><th class="num">Volume 24h</th><th class="num">Holders</th></tr></thead><tbody>${rows.map((m, i) => `<tr><td class="muted">${i + 1}</td><td>${H.tok(m)} <span class="muted">${H.esc(m.name)}</span></td>
        <td class="num mono">${H.fmtPrice(m.price)}</td><td class="num mono">${H.fmtUsd(m.mcap)}</td><td class="num mono">${H.fmtUsd(m.vol24)}</td><td class="num mono">${m.holders != null ? m.holders.toLocaleString('en-US') : '—'}</td></tr>`).join('')}${H.lockTr(hidden, 6, 'tokens')}</tbody></table>`
        : '<div class="empty">The explorer returned no tokens.</div>';
    }
    async function renderHot() {
      if (st.explorer) return renderTopTokens();
      const agg = new Map();
      for (const t of st.transfers) {
        let a = agg.get(t.token);
        if (!a) agg.set(t.token, (a = { n: 0, wallets: new Set(), vol: 0n, last: 0 }));
        a.n++; a.wallets.add(t.from); a.wallets.add(t.to); a.vol += t.value; a.last = Math.max(a.last, t.block);
      }
      const { rows, hidden } = H.cap([...agg.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 15));
      const metas = await H.tokens(rows.map((r) => r[0]));
      if (!st.alive) return;
      const maxN = rows.length ? rows[0][1].n : 1;
      H.$('#d-hot .body', root).innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>#</th><th>Token</th><th class="num">Transfers</th><th class="num">Wallets</th><th class="num">Volume</th><th class="num">Vol / supply</th></tr></thead><tbody>${rows.map(([addr, a], i) => {
        const m = metas.get(addr);
        return `<tr><td class="muted">${i + 1}</td><td>${m ? `${H.tok(m)} <span class="muted">${H.esc(m.name)}</span>` : `<a class="mono" href="#/token/${addr}">${H.short(addr)}</a>`}</td>
          <td class="num"><div class="row" style="justify-content:flex-end;gap:8px;flex-wrap:nowrap"><div class="bar" style="width:70px"><i style="width:${(a.n / maxN) * 100}%"></i></div><span class="mono">${a.n.toLocaleString('en-US')}</span></div></td>
          <td class="num mono">${(a.wallets.size - (a.wallets.has(H.ZERO) ? 1 : 0)).toLocaleString('en-US')}</td>
          <td class="num mono">${m ? H.amt(a.vol, m.decimals) : '—'}</td><td class="num mono">${m && m.totalSupply ? H.fmtPct(H.pct(a.vol, m.totalSupply)) : '—'}</td></tr>`;
      }).join('')}${H.lockTr(hidden, 6, 'tokens')}</tbody></table>` : '<div class="empty">No token transfers in the scanned window yet.</div>';
    }
    let renderQueued = false;
    function queueRender() {
      if (renderQueued) return;
      renderQueued = true;
      setTimeout(async () => { renderQueued = false; if (!st.alive) return; await enrich().catch(() => {}); renderTiles(); renderWhales(); renderHot(); }, 1500);
    }

    async function loadHood() {
      if (!H.isAddr(C.TOKEN_ADDRESS)) return;
      st.hood = await H.hoodSupply().catch(() => st.hood);
    }

    // ---------------------------------------------------------------- explorer mode (indexed, instant)
    // Public RPCs refuse chain-wide log scans, so by default the dashboard reads the Blockscout index:
    // every request starts at once and each panel renders the moment its data lands. The last
    // snapshot is kept in localStorage, so a returning visitor sees data before any request returns.
    const bsBlock = (b) => ({ n: Number(b.height), ts: Math.floor(Date.parse(b.timestamp) / 1000), txs: Number(b.transactions_count ?? b.transaction_count ?? b.tx_count ?? 0), gasUsed: BigInt(b.gas_used || 0), hash: b.hash });
    const bsTx = (t) => ({ hash: t.hash, from: H.bs.addr(t.from), to: t.to ? H.bs.addr(t.to) : null, value: t.value || '0', input: '0x', _method: t.method || (t.to ? 'Transfer' : 'Contract create'), type: t.type });
    const CACHE = 'dashCache';
    const pick = (o, keys) => {
      if (!o || typeof o !== 'object') return null;
      const r = {};
      for (const k of keys) if (o[k] != null) r[k] = o[k];
      return r;
    };
    const slimAddr = (o) => {
      if (!o || !o.hash) return null;
      const a = pick(o, ['hash', 'name', 'is_contract', 'is_scam', 'ens_domain_name']);
      const pub = (o.public_tags || [])[0];
      if (pub) a.public_tags = [pick(pub, ['display_name', 'label'])];
      const tags = ((o.metadata && o.metadata.tags) || []).filter((t) => t && /^(name|generic|classifier)$/.test(t.tagType)).slice(0, 2);
      if (tags.length) a.metadata = { tags: tags.map((t) => pick(t, ['tagType', 'name'])) };
      return a;
    };
    const slimTok = (t) => pick(t, ['address_hash', 'address', 'name', 'symbol', 'decimals', 'total_supply', 'exchange_rate', 'icon_url', 'holders_count', 'circulating_market_cap', 'volume_24h']);
    const slimXfer = (it) => ({ token: slimTok(it.token), total: pick(it.total, ['value', 'decimals']), from: slimAddr(it.from), to: slimAddr(it.to), block_number: it.block_number, transaction_hash: it.transaction_hash || it.tx_hash, log_index: it.log_index, timestamp: it.timestamp, method: it.method });
    const saveCache = (part) => H.store.set(CACHE, { ...(H.store.get(CACHE, null) || {}), ...part, at: Date.now() });

    function applyBlocks(blocks) {
      if (!blocks || !blocks.length) return;
      const fresh = blocks.map(bsBlock);
      const known = new Set(st.blocks.map((b) => b.n));
      st.blocks = [...fresh, ...st.blocks].filter((b, i, a) => a.findIndex((x) => x.n === b.n) === i).sort((a, b) => b.n - a.n).slice(0, 40);
      st.last = st.blocks[0].n;
      renderBlocks(new Set(fresh.filter((b) => !known.has(b.n)).map((b) => b.n)));
    }
    function applyTxs(txs) {
      if (!txs || !txs.length) return;
      st.latestTxs = txs.filter((t) => !(Number(t.type) >= 100)).map(bsTx);
      H.$('#d-txblk', root).textContent = st.last ? 'through #' + st.last.toLocaleString('en-US') : '';
      renderTxs();
    }
    function applyTransfers(items) {
      if (!items || !items.length) return;
      st.transfers = items.map((it) => H.bs.transfer(it)).filter(Boolean);
      renderWhales();
    }
    function applyTokens(items) {
      if (!items) return;
      st.topTokens = items.map((t) => H.bs.token(t)).filter(Boolean);
      renderTopTokens();
    }
    async function applyHood(hood) {
      const t = H.bs.token(hood);
      const dead = await H.bs.get('/tokens/' + C.TOKEN_ADDRESS + '/holders').catch(() => null);
      const d = dead && (dead.items || []).find((h) => h.address && h.address.hash.toLowerCase() === H.DEAD);
      if (t) st.hood = { burned: d ? BigInt(d.value) : 0n, supply: t.totalSupply };
    }
    /** Latest ERC-20 transfers, page by page: the first page paints immediately, the rest fill in. */
    async function loadTransfers(pages = 4) {
      let next = null, items = [];
      for (let i = 0; i < pages; i++) {
        const r = await H.bs.get('/token-transfers', { type: 'ERC-20', ...(next || {}) });
        if (!st.alive || !r) break;
        items = items.concat(r.items || []);
        applyTransfers(items);
        next = r.next_page_params;
        if (!next) break;
      }
      if (items.length) { saveCache({ transfers: items.map(slimXfer) }); renderTiles(); }
      return items.length;
    }
    /** One refresh. Requests are started together, most important first; each renders on arrival. */
    function explorerTick(full) {
      const live = (fn) => (v) => { if (st.alive && v) fn(v); };
      const jobs = [];
      if (full) jobs.push(loadTransfers());
      if (full) jobs.push(H.bs.get('/tokens', { type: 'ERC-20' }).then(live((t) => { applyTokens(t.items || []); saveCache({ tokens: (t.items || []).map(slimTok) }); })));
      jobs.push(H.bs.get('/main-page/blocks').then(live((b) => { applyBlocks(b); renderTiles(); })));
      jobs.push(H.bs.get('/main-page/transactions').then(live(applyTxs)));
      if (full) jobs.push(H.bs.get('/stats').then(live((x) => { st.stats = x; saveCache({ stats: x }); renderTiles(); })));
      if (full && H.isAddr(C.TOKEN_ADDRESS)) jobs.push(H.bs.get('/tokens/' + C.TOKEN_ADDRESS).then(live(async (h) => { await applyHood(h); renderTiles(); })));
      return Promise.all(jobs.map((j) => j.catch(() => 0)));
    }
    async function explorerMode() {
      st.explorer = true;
      const src = H.$('#d-src', root);
      src.hidden = false; src.textContent = 'indexed';
      src.title = 'Loaded from the Blockscout index, so it opens instantly. Public RPCs refuse chain-wide log scans: add your own RPC in Settings to scan raw logs instead.';
      H.$('#d-min', root).value = String(st.minPct);
      const c = H.store.get(CACHE, null);
      if (c && c.at && Date.now() - c.at < 6 * 3600e3) {
        if (c.tokens) applyTokens(c.tokens);
        if (c.stats) st.stats = c.stats;
        if (c.transfers) applyTransfers(c.transfers);
        renderTiles();
      }
      const [n] = await explorerTick(true);
      if (!st.alive) return;
      if (!n && !st.transfers.length && !(await H.bs.available())) return rpcMode(); // index unreachable: scan logs instead
      st.timers.push(setInterval(() => { if (!document.hidden) explorerTick(false); }, 15000));
      st.timers.push(setInterval(() => { if (!document.hidden) explorerTick(true); }, 90000));
    }

    // ---------------------------------------------------------------- RPC mode (own RPC endpoint)
    async function rpcMode() {
      st.explorer = false;
      try {
        const n = await H.initAnchor();
        st.last = n;
        const nums = [];
        for (let i = 0; i < 40 && n - i >= 0; i++) nums.push(n - i);
        const [res, gas] = await Promise.all([H.rpc.batch(nums.map((k) => ['eth_getBlockByNumber', [H.hex(k), false]])), H.eth.gasPrice().catch(() => null), loadHood().catch(() => {})]);
        if (!st.alive) return;
        st.gas = gas;
        st.blocks = res.map((r) => r.result).filter(Boolean).map(slim);
        renderBlocks(); renderTiles();
        pullLatestTxs(nums).catch(() => {});
        const from = Math.max(0, n - C.DASHBOARD_LOOKBACK_BLOCKS);
        let painted = false;
        const r = await H.scanLogs({
          topicsList: [[H.T_TRANSFER]], from, to: n, backward: true, maxRequests: 30, chunk: 1000,
          onChunk: (logs, info) => {
            // paint the newest chunk right away instead of waiting for the whole window
            if (painted || !logs.length || !st.alive) return;
            painted = true;
            addTransfers(logs); st.windowFrom = info.a;
            enrich().catch(() => {}).then(() => { if (st.alive) { renderTiles(); renderWhales(); renderHot(); } });
          },
        });
        if (!st.alive) return;
        st.windowFrom = r.scannedFrom;
        st.transfers = [];
        addTransfers(r.logs);
        await enrich().catch(() => {});
        renderTiles(); renderWhales(); renderHot();
      } catch (e) {
        if (!st.alive) return;
        if (await H.bs.available()) { st.transfers = []; explorerMode().catch(() => {}); return; }
        H.$('#d-whales .body', root).innerHTML = `<div class="notice err" style="margin:14px">Could not load chain data: ${H.esc(e.message)}. Add a dedicated RPC endpoint in <a href="#/settings">Settings</a>.</div>`;
      }
    }

    // ---------------------------------------------------------------- init + live updates
    // Raw log scanning only when the visitor configured their own RPC (or in a local dev override).
    if (H.rpc.hasCustom() || H.devActive || !C.BLOCKSCOUT_API) rpcMode(); else explorerMode().catch(() => rpcMode());

    const off = H.on('head', async ({ n }) => {
      if (!st.alive || st.explorer || st.last == null || n <= st.last) return;
      const from = st.last + 1, to = n;
      st.last = n;
      try {
        const nums = [];
        for (let k = to; k >= Math.max(from, to - 7); k--) nums.push(k);
        const [res, logs, gas] = await Promise.all([
          H.rpc.batch(nums.map((k) => ['eth_getBlockByNumber', [H.hex(k), false]])),
          H.eth.logs({ fromBlock: H.hex(Math.max(from, to - 600)), toBlock: H.hex(to), topics: [H.T_TRANSFER] }).catch(() => []),
          H.eth.gasPrice().catch(() => st.gas),
        ]);
        if (!st.alive) return;
        st.gas = gas;
        const fresh = res.map((r) => r.result).filter(Boolean).map(slim);
        st.blocks = [...fresh, ...st.blocks.filter((b) => b.n < from)].slice(0, 40);
        renderBlocks(new Set(fresh.map((b) => b.n)));
        pullLatestTxs(nums).catch(() => {});
        if (logs.length && st.windowFrom != null) { addTransfers(logs); queueRender(); } else renderTiles();
      } catch { /* transient */ }
    });
    H.startHead();

    return () => { st.alive = false; off(); st.timers.forEach(clearInterval); };
  };
})();
