/* HOODARCH transaction, block and settings views. */
(() => {
  'use strict';
  const H = window.HA, C = H.C;

  // ------------------------------------------------------------------ transaction
  H.views.tx = (root, [hash]) => {
    let alive = true;
    root.innerHTML = `<div class="page"><section class="panel"><div class="body"><span class="sk w200"></span></div></section></div>`;
    (async () => {
      try {
        const [tx, rc] = await Promise.all([H.eth.tx(hash), H.eth.receipt(hash)]);
        if (!alive) return;
        if (!tx) { root.innerHTML = `<div class="page"><section class="panel"><div class="empty"><b>Transaction not found</b><span class="mono">${H.esc(hash)}</span></div></section></div>`; return; }
        const blk = tx.blockNumber ? await H.eth.block(H.num(tx.blockNumber)).catch(() => null) : null;
        const ts = blk ? H.num(blk.timestamp) : null;
        const ok = rc ? rc.status === '0x1' : null;
        const fee = rc ? H.big(rc.gasUsed) * H.big(rc.effectiveGasPrice || tx.gasPrice) : null;
        const transfers = rc ? rc.logs.map(H.decodeTransfer).filter(Boolean) : [];
        await H.tokens(transfers.map((t) => t.token));
        const created = rc && rc.contractAddress;
        const kv = [
          ['Status', ok == null ? '<span class="badge warn">Pending</span>' : ok ? '<span class="badge">Success</span>' : '<span class="badge high">Failed</span>'],
          ['Block', tx.blockNumber ? H.blockLink(H.num(tx.blockNumber)) : '—'],
          ['Time', ts ? `${H.ago(ts)} <div class="muted" style="font-size:11.5px;font-weight:400">${H.dateStr(ts)}</div>` : '—'],
          ['Value', `${H.formatUnits(H.big(tx.value), 18, 6)} ETH`],
          ['Fee', fee != null ? `${H.formatUnits(fee, 18, 8)} ETH` : '—'],
          ['Method', `<span class="badge neutral">${H.esc(H.method(tx))}</span>`],
          ['Gas used', rc ? `${H.num(rc.gasUsed).toLocaleString('en-US')} <small class="muted">/ ${H.num(tx.gas).toLocaleString('en-US')}</small>` : '—'],
          ['Nonce · type', `${H.num(tx.nonce)} · ${H.esc(tx.type || '0x0')}`],
        ];
        root.innerHTML = `
        <div class="page">
          <div class="page-head"><div><div class="eyebrow">Transaction</div><h1 class="mono" style="font-size:16px;word-break:break-all">${H.esc(hash)} ${H.copyBtn(hash)}</h1></div><a class="btn ghost" href="${H.explorer('tx', hash)}" target="_blank" rel="noopener">Open in explorer ↗</a></div>
          <section class="panel">
            <div class="kv">${kv.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div>
            <div class="body" style="border-top:1px solid var(--line)">
              <div class="row" style="gap:10px;font-size:14px">${H.addr(tx.from.toLowerCase(), { copy: true, n: 6 })}<span class="green" style="font-size:18px">→</span>${created ? `<span class="badge info">Contract created</span> ${H.addr(created.toLowerCase(), { copy: true, n: 6 })}` : tx.to ? H.addr(tx.to.toLowerCase(), { copy: true, n: 6 }) : '—'}</div>
            </div>
          </section>
          <div style="height:14px"></div>
          <section class="panel"><header><h2>Token transfers <small>${transfers.length}</small></h2></header><div class="body flush tbl-wrap">${transfers.length ? `<table class="tbl"><thead><tr><th>Token</th><th>From</th><th>To</th><th class="num">Amount</th></tr></thead><tbody>${transfers.map((t) => { const m = H.tokenCached(t.token); return `<tr><td>${m ? H.tok(m) : H.short(t.token)}</td><td>${H.addr(t.from)}</td><td>${H.addr(t.to)}</td><td class="num mono">${m ? H.formatUnits(t.value, m.decimals, 6) : t.value}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">No ERC-20 transfers in this transaction.</div>'}</div></section>
          <div style="height:14px"></div>
          <section class="panel"><header><h2>Input data <small>${Math.max(0, (tx.input.length - 2) / 2)} bytes · ${rc ? rc.logs.length : 0} logs</small></h2></header><div class="body"><pre class="code" style="max-height:220px">${H.esc(tx.input)}</pre></div></section>
        </div>`;
      } catch (e) {
        if (alive) root.innerHTML = `<div class="page"><div class="notice err">Could not load transaction: ${H.esc(e.message)}</div></div>`;
      }
    })();
    return () => { alive = false; };
  };

  // ------------------------------------------------------------------ block
  H.views.block = (root, [numStr]) => {
    let alive = true;
    const n = Number(numStr);
    root.innerHTML = `<div class="page"><section class="panel"><div class="body"><span class="sk w200"></span></div></section></div>`;
    (async () => {
      try {
        const b = await H.eth.block(n, true);
        if (!alive) return;
        if (!b) { root.innerHTML = `<div class="page"><section class="panel"><div class="empty"><b>Block #${n.toLocaleString('en-US')} not found</b>It may not be produced yet.</div></section></div>`; return; }
        const ts = H.num(b.timestamp);
        const txs = b.transactions;
        const user = txs.filter((t) => !H.isSystemTx(t));
        const kv = [
          ['Time', `${H.ago(ts)} <div class="muted" style="font-size:11.5px;font-weight:400">${H.dateStr(ts)}</div>`],
          ['Transactions', `${txs.length} <small class="muted">(${user.length} user)</small>`],
          ['Gas used', `${H.num(b.gasUsed).toLocaleString('en-US')}`],
          ['Base fee', b.baseFeePerGas ? `${H.toFloat(H.big(b.baseFeePerGas), 9).toFixed(4)} gwei` : '—'],
          ['Hash', `<span class="mono" style="font-size:12px">${H.short(b.hash, 10)}</span> ${H.copyBtn(b.hash)}`],
        ];
        root.innerHTML = `
        <div class="page">
          <div class="page-head"><div><div class="eyebrow">Block</div><h1>#${n.toLocaleString('en-US')}</h1></div>
            <div class="row"><a class="btn ghost" href="#/block/${n - 1}">← Prev</a><a class="btn ghost" href="#/block/${n + 1}">Next →</a><a class="btn ghost" href="${H.explorer('block', n)}" target="_blank" rel="noopener">Explorer ↗</a></div></div>
          <section class="panel"><div class="kv">${kv.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div></section>
          <div style="height:14px"></div>
          <section class="panel"><header><h2>Transactions</h2></header><div class="body flush tbl-wrap">${txs.length ? `<table class="tbl"><thead><tr><th>Hash</th><th>Method</th><th>From</th><th>To</th><th class="num">Value</th></tr></thead><tbody>${txs.map((t) => `<tr style="${H.isSystemTx(t) ? 'opacity:.5' : ''}"><td>${H.txLink(t.hash)}</td><td><span class="badge neutral">${H.isSystemTx(t) ? 'system' : H.esc(H.method(t))}</span></td><td>${H.addr(t.from.toLowerCase())}</td><td>${t.to ? H.addr(t.to.toLowerCase()) : '<span class="badge info">create</span>'}</td><td class="num mono">${H.amt(H.big(t.value))} ETH</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Empty block.</div>'}</div></section>
        </div>`;
      } catch (e) {
        if (alive) root.innerHTML = `<div class="page"><div class="notice err">Could not load block: ${H.esc(e.message)}</div></div>`;
      }
    })();
    return () => { alive = false; };
  };

  // ------------------------------------------------------------------ settings
  H.views.settings = (root) => {
    const dev = H.isLocal ? (() => { try { return JSON.parse(localStorage.getItem('hoodarch:devConfig') || '{}'); } catch { return {}; } })() : null;
    root.innerHTML = `
    <div class="page">
      <div class="page-head"><div><div class="eyebrow">Settings</div><h1>Settings</h1><p class="sub">Endpoints, labels and local data. Everything here stays in this browser.</p></div></div>
      <div class="grid g-1-1">
        <section class="panel">
          <header><h2>RPC endpoints</h2></header>
          <div class="body">
            <p class="muted" style="margin-top:0">Reads go to the first working endpoint, then fall back to your connected wallet. If the public endpoint is slow or blocked on your network, add your own (Alchemy, Chainstack, QuickNode, GetBlock…).</p>
            <div id="rpc-list"></div>
            <form class="row" id="rpc-add" style="margin-top:10px"><input class="in mono" id="rpc-url" style="flex:1;min-width:220px" placeholder="https://your-endpoint…" spellcheck="false"><button class="btn primary">Add & test</button></form>
          </div>
        </section>
        <section class="panel">
          <header><h2>Entity labels</h2><span class="muted" id="lbl-count"></span></header>
          <div class="body">
            <p class="muted" style="margin-top:0">Export your labels to share with your team, or import a label set (JSON: <span class="mono">{"0xaddr": {"name": "…"}}</span>).</p>
            <div class="row"><button class="btn" id="lbl-exp">Export JSON</button><label class="btn ghost" style="cursor:pointer">Import JSON<input type="file" id="lbl-imp" accept="application/json,.json" hidden></label></div>
          </div>
        </section>
      </div>
      <div class="grid g-1-1">
        <section class="panel">
          <header><h2>Local data</h2></header>
          <div class="body"><div class="row">
            <button class="btn ghost" id="clr-tok">Clear token cache</button>
            <button class="btn ghost" id="clr-alerts">Clear alerts</button>
            <button class="btn danger" id="clr-all">Reset everything</button>
          </div></div>
        </section>
        <section class="panel">
          <header><h2>About access</h2></header>
          <div class="body muted">
            Access is unlocked by burning ${Number(C.ACCESS_BURN_AMOUNT).toLocaleString('en-US')} ${H.esc(C.TICKER)} with a standard transfer to the burn address <span class="mono">0x…dEaD</span>. The site adds up each wallet's transfers to that address of the token${H.isAddr(C.TOKEN_ADDRESS) ? ` (<a class="mono" href="${H.explorer('token', C.TOKEN_ADDRESS)}" target="_blank" rel="noopener">${H.short(C.TOKEN_ADDRESS, 6)}</a>)` : ''} on ${H.esc(C.CHAIN.name)}. Data comes directly from the chain over JSON-RPC. Nothing here is financial advice.
          </div>
        </section>
      </div>
      ${dev ? `
      <section class="panel" style="border-color:rgba(255,194,71,.35)">
        <header><h2 class="amber">Developer overrides <small>localhost only</small></h2></header>
        <div class="body">
          <div class="grid g-3" style="margin:0">
            <div class="field"><label>Token address</label><input class="in mono" id="dv-token" value="${H.esc(dev.TOKEN_ADDRESS || '')}" placeholder="${H.esc(C.TOKEN_ADDRESS || '0x…')}"></div>
            <div class="field"><label>Token deploy block</label><input class="in mono" id="dv-block" value="${H.esc(dev.TOKEN_DEPLOY_BLOCK ?? '')}" placeholder="0"></div>
            <div class="field"><label>RPC URL (replaces list)</label><input class="in mono" id="dv-rpc" value="${H.esc((dev.RPC_URLS || [])[0] || '')}" placeholder="http://127.0.0.1:8545"></div>
            <div class="field"><label>Chain ID</label><input class="in mono" id="dv-chain" value="${H.esc(dev.CHAIN ? dev.CHAIN.id : '')}" placeholder="${C.CHAIN.id}"></div>
          </div>
          <div class="row" style="margin-top:12px"><button class="btn primary" id="dv-save">Save & reload</button><button class="btn ghost" id="dv-clear">Clear overrides</button>${H.devActive ? '<span class="badge warn">Overrides active</span>' : ''}</div>
        </div>
      </section>` : ''}
    </div>`;

    function renderRpc() {
      const custom = H.store.get('rpcCustom', []);
      const all = H.rpc.urls();
      H.$('#rpc-list', root).innerHTML = `<table class="tbl"><tbody>${all.map((u) => `<tr><td class="mono" style="word-break:break-all">${H.esc(u)}</td><td class="nowrap muted" data-lat="${H.esc(u)}"></td><td class="right nowrap"><button class="btn sm ghost" data-test="${H.esc(u)}">Test</button>${custom.includes(u) ? ` <button class="btn sm danger" data-del="${H.esc(u)}">Remove</button>` : ' <span class="badge neutral">default</span>'}</td></tr>`).join('')}</tbody></table>`;
      H.$$('[data-test]', root).forEach((b) => (b.onclick = () => test(b.dataset.test)));
      H.$$('[data-del]', root).forEach((b) => (b.onclick = () => { H.store.set('rpcCustom', custom.filter((x) => x !== b.dataset.del)); renderRpc(); }));
    }
    async function test(u) {
      const cell = H.$$('[data-lat]', root).find((c) => c.dataset.lat === u);
      if (cell) cell.innerHTML = '<span class="sk w40"></span>';
      const t0 = performance.now();
      try {
        const j = await H.rpc.post(u, [{ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }], 10000)
          .catch(() => null);
        let chain, block;
        if (Array.isArray(j)) { chain = H.num(j.find((x) => x.id === 1).result); block = H.num(j.find((x) => x.id === 2).result); }
        else {
          const a = await H.rpc.post(u, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, 10000);
          const b = await H.rpc.post(u, { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }, 10000);
          chain = H.num(a.result); block = H.num(b.result);
        }
        const ms = Math.round(performance.now() - t0);
        if (cell) cell.innerHTML = chain === C.CHAIN.id ? `<span class="green">✓ ${ms} ms · #${block.toLocaleString('en-US')}</span>` : `<span class="red">wrong chain ${chain}</span>`;
        return chain === C.CHAIN.id;
      } catch (e) {
        if (cell) cell.innerHTML = `<span class="red">✕ ${H.esc(e.message)}</span>`;
        return false;
      }
    }
    H.$('#rpc-add', root).onsubmit = async (e) => {
      e.preventDefault();
      const u = H.$('#rpc-url', root).value.trim();
      if (!/^https?:\/\//.test(u)) return H.toast('Enter an http(s) URL', 'warn');
      const custom = H.store.get('rpcCustom', []);
      H.store.set('rpcCustom', [u, ...custom.filter((x) => x !== u)]);
      H.$('#rpc-url', root).value = '';
      renderRpc();
      const ok = await test(u);
      H.toast(ok ? 'Endpoint added and working' : 'Endpoint added, but the test failed', ok ? 'ok' : 'warn');
    };
    renderRpc();

    const cnt = () => (H.$('#lbl-count', root).textContent = Object.keys(H.labels.custom).length + ' custom');
    cnt();
    H.$('#lbl-exp', root).onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([H.labels.export()], { type: 'application/json' }));
      a.download = 'hoodarch-labels.json';
      a.click();
    };
    H.$('#lbl-imp', root).onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { const n = H.labels.import(await f.text()); H.toast(`Imported ${n} labels`, 'ok'); cnt(); } catch (err) { H.toast('Invalid label file: ' + H.esc(err.message), 'err'); }
    };
    H.$('#clr-tok', root).onclick = () => { H.store.del('tokens'); H.toast('Token cache cleared', 'ok'); };
    H.$('#clr-alerts', root).onclick = () => { H.tracker && H.tracker.clear(); H.toast('Alerts cleared', 'ok'); };
    H.$('#clr-all', root).onclick = () => H.modal('Reset everything?', `<div class="notice warn">This deletes your labels, watchlist, alerts, custom RPC endpoints and cached data from this browser. It cannot be undone. Your on-chain access is not affected.</div><div class="row" style="justify-content:flex-end"><button class="btn ghost" data-close>Cancel</button><button class="btn danger" id="rs-go">Reset</button></div>`, {
      onMount(el) { H.$('#rs-go', el).onclick = () => { Object.keys(localStorage).filter((k) => k.startsWith('hoodarch:')).forEach((k) => localStorage.removeItem(k)); location.reload(); }; },
    });

    if (dev) {
      H.$('#dv-save', root).onclick = () => {
        const o = {};
        const t = H.$('#dv-token', root).value.trim(), b = H.$('#dv-block', root).value.trim(), r = H.$('#dv-rpc', root).value.trim(), c = H.$('#dv-chain', root).value.trim();
        if (t) { if (!H.isAddr(t)) return H.toast('Invalid token address', 'err'); o.TOKEN_ADDRESS = t; }
        if (b) o.TOKEN_DEPLOY_BLOCK = Number(b);
        if (r) { o.RPC_URLS = [r]; o.CHAIN = { ...(o.CHAIN || {}), walletRpcUrls: [r] }; }
        if (c) { o.CHAIN = { ...(o.CHAIN || {}), id: Number(c), hex: '0x' + Number(c).toString(16), name: Number(c) === 4663 ? 'Robinhood Chain' : 'Dev Chain ' + c }; }
        localStorage.setItem('hoodarch:devConfig', JSON.stringify(o));
        location.reload();
      };
      H.$('#dv-clear', root).onclick = () => { localStorage.removeItem('hoodarch:devConfig'); location.reload(); };
    }
  };
})();
