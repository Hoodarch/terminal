/* HOODARCH Token Intel: supply, holders, distribution, contract risk flags, LP detection, transfer simulation. */
(() => {
  'use strict';
  const H = window.HA, C = H.C;

  H.views.tokenHome = (root) => {
    const toks = Object.values(H.store.get('tokens', {})).filter(Boolean).slice(-24).reverse();
    root.innerHTML = `<div class="page">
      <div class="page-head"><div><div class="eyebrow">Token Intel</div><h1>Token Scanner</h1><p class="sub">Holder distribution, contract risk flags, ownership, liquidity pairs and a live transfer simulation for any ERC-20 on ${H.esc(C.CHAIN.name)}.</p></div></div>
      <section class="panel"><div class="body">
        <form id="tf" class="row"><input class="in mono" id="tf-a" style="flex:1;min-width:260px;height:40px" placeholder="0x… token contract address" spellcheck="false"><button class="btn primary lg">Scan token</button></form>
        ${H.isAddr(C.TOKEN_ADDRESS) ? `<div class="row" style="margin-top:12px"><span class="muted">Featured:</span><a class="btn sm" href="#/token/${C.TOKEN_ADDRESS.toLowerCase()}">${H.esc(C.TICKER)}</a></div>` : ''}
      </div></section>
      <section class="panel" style="margin-top:14px"><header><h2>Recently seen tokens</h2></header><div class="body flush">${toks.length ? `<table class="tbl"><thead><tr><th>Token</th><th>Name</th><th class="num">Total supply</th><th>Contract</th></tr></thead><tbody>${toks.map((t) => `<tr><td>${H.tok(t)}</td><td class="muted">${H.esc(t.name)}</td><td class="num mono">${H.amt(BigInt(t.totalSupply), t.decimals)}</td><td><a class="mono dim-link" href="#/token/${t.address}">${H.short(t.address, 6)}</a></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Tokens you scan, or that appear on the dashboard, are listed here.</div>'}</div></section>
    </div>`;
    H.$('#tf', root).onsubmit = (e) => {
      e.preventDefault();
      const a = H.$('#tf-a', root).value.trim();
      if (!H.isAddr(a)) return H.toast('Enter a valid token address', 'warn');
      location.hash = '#/token/' + a.toLowerCase();
    };
  };

  H.views.token = (root, [addrIn]) => {
    const addr = addrIn.toLowerCase();
    const st = { alive: true, ctl: new AbortController(), meta: null, bal: new Map(), seen: new Set(), transfers: [], firstLog: null, complete: false, scannedFrom: null, head: null, analysis: null, holders: null, sim: null, lp: new Map(), contracts: new Set(), bs: false, creator: null };
    const isHood = H.sameAddr(addr, C.TOKEN_ADDRESS);

    root.innerHTML = `<div class="page"><section class="panel"><div class="entity">${H.tokenMark(addr, 56)}<div class="who"><div class="name"><span class="sk w200"></span></div><div class="full mono">${addr}</div></div></div></section></div>`;

    // Explorer requests start at once (in the order they are needed); each step awaits only its own.
    const idx = !H.devActive && C.BLOCKSCOUT_API ? {
      tok: H.bs.get('/tokens/' + addr),
      hp: H.bs.get(`/tokens/${addr}/holders`),
      tp: H.bs.get(`/tokens/${addr}/transfers`),
      ad: H.bs.get('/addresses/' + addr),
    } : null;

    (async () => {
      try {
        st.bs = await H.bs.available();
        if (st.bs) { const b = await (idx ? idx.tok : H.bs.get('/tokens/' + addr)); if (b && b.symbol != null) st.meta = H.bs.token(b); }
        if (!st.meta || !st.bs) st.meta = await H.token(addr, true);
      } catch (e) {
        root.innerHTML = `<div class="page"><div class="notice err">RPC error: ${H.esc(e.message)}</div></div>`;
        return;
      }
      if (!st.alive) return;
      if (!st.meta) {
        root.innerHTML = `<div class="page"><section class="panel"><div class="empty"><b>Not an ERC-20 token</b><span class="mono">${addr}</span> did not answer <span class="mono">decimals()</span> / <span class="mono">totalSupply()</span>.<br><br><a class="btn" href="#/address/${addr}">Open in Wallet Profiler</a></div></section></div>`;
        return;
      }
      layout();
      analyze().catch((e) => H.toast('Contract analysis failed: ' + H.esc(e.message), 'err'));
      scanHolders();
    })();

    function layout() {
      const m = st.meta;
      root.innerHTML = `
      <div class="page">
        <section class="panel">
          <div class="entity">
            ${H.tokenMark(addr, 56)}
            <div class="who">
              <div class="name">${H.esc(m.name)} <span class="badge warn">${H.esc(m.symbol)}</span>${isHood ? '<span class="badge">HOODARCH access token</span>' : ''}</div>
              <div class="full"><span class="mono">${addr}</span>${H.copyBtn(addr)}<a class="icon-btn" href="${H.explorer('token', addr)}" target="_blank" rel="noopener" title="Open in explorer">↗</a></div>
            </div>
            <div class="actions">
              <button class="btn" id="t-label">Label</button>
              <button class="btn" id="t-track">Track whale moves</button>
              <a class="btn" href="#/address/${addr}">Contract profile</a>
              <button class="btn primary" id="t-rescan">Rescan</button>
            </div>
          </div>
          <div class="kv" id="t-kv"></div>
        </section>
        ${H.locksley.on() ? `<section class="panel lk" id="t-lk" style="margin-top:14px"><header><h2>Locksley read <small>live tools by OffRouter · reads data, not financial advice</small></h2><span class="badge neutral lk-tag">Off Router</span></header><div class="body"><div class="scanline"><span class="live-dot"></span><span>Locksley is looking this token up…</span></div></div></section>` : ''}
        <div class="grid g-1-1" style="margin-top:14px">
          <section class="panel" id="t-risk"><header><h2>Risk assessment <small>automated heuristics — not financial advice</small></h2></header><div class="body"><span class="sk w200"></span></div></section>
          <section class="panel" id="t-dist"><header><h2>Holder distribution</h2></header><div class="body"><span class="sk w200"></span></div></section>
        </div>
        <section class="panel" id="t-contract"><header><h2>Contract analysis</h2></header><div class="body"><span class="sk w200"></span></div></section>
        <div style="height:14px"></div>
        <section class="panel" id="t-holders"><header><h2>Top holders</h2><div class="tools" id="t-scan"></div></header><div class="body flush tbl-wrap" style="max-height:640px"></div></section>
        <div style="height:14px"></div>
        <section class="panel" id="t-tx"><header><h2>Recent transfers</h2></header><div class="body flush tbl-wrap" style="max-height:560px"></div></section>
      </div>`;
      H.$('#t-label', root).onclick = () => H.requireFull('Custom labels') && H.labelDialog(addr);
      H.$('#t-track', root).onclick = () => { if (H.tracker && H.requireFull('Tracker & alerts')) { H.tracker.addToken(addr, 0.5); H.toast(`Alerts on for ${H.esc(m.symbol)} transfers ≥ 0.5% of supply`, 'ok'); } };
      H.$('#t-rescan', root).onclick = () => { if (!st.scanning) { st.bal.clear(); st.seen.clear(); st.transfers = []; st.scannedFrom = null; st.complete = false; scanHolders(); } };
      renderKv();
      loadLocksley();
    }

    // ---------------------------------------------------------------- Locksley read (OffRouter tools)
    async function loadLocksley() {
      const el = H.$('#t-lk .body', root);
      if (!el) return;
      const L = H.locksley;
      const [tok, tech, sent, risk] = await Promise.all(['get_token', 'check_tech', 'get_sentiment', 'check_token_risk'].map((n) => L.tool(n, { address: addr })));
      if (!st.alive) return;
      if (![tok, tech, sent, risk].some(L.ok)) {
        el.innerHTML = '<div class="empty"><b>No Locksley read for this token</b>Locksley covers tokens launched on Robinhood Chain launchpads such as Pons.</div>';
        return;
      }
      const f = (k, v, cls = '') => `<div class="lk-f"><span class="k">${k}</span><span class="v ${cls}">${v}</span></div>`;
      const yn = (b, yes = 'yes', no = 'no') => (b == null ? '<span class="muted">unknown</span>' : b ? yes : no);
      const usd = (n) => (n == null ? '<span class="muted">unknown</span>' : H.fmtUsd(n));
      const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
      const blocks = [];
      if (L.ok(tok)) {
        const ch = tok.price_change_pct;
        blocks.push(`<div class="lk-b"><h3>Launch</h3><div class="lk-grid">
          ${f('launchpad', H.esc(L.launchpad(tok.launchpad) || '—'))}
          ${f('bonded', yn(tok.bonded, '<span class="badge in">bonded</span>', '<span class="badge neutral">on curve</span>'))}
          ${f('age', L.age(tok.age_minutes))}
          ${f('unique buyers', num(tok.unique_buyers))}
          ${f('buys / sells', `${num(tok.buys)} / ${num(tok.sells)}`)}
          ${f('bought / sold', `${usd(tok.bought_usd)} / ${usd(tok.sold_usd)}`)}
          ${f('price change', ch == null ? '—' : (ch > 0 ? '+' : '') + Number(ch).toFixed(1) + '%', ch == null ? '' : ch >= 0 ? 'green' : 'red')}
          ${f('dev sold', usd(tok.dev_sold_usd))}
          ${tok.narrative ? f('narrative', `${H.esc(tok.narrative.theme || '—')}${tok.narrative.theme_bonded_pct != null ? ` <span class="muted">· ${Number(tok.narrative.theme_bonded_pct)}% of the theme bonded</span>` : ''}`) : ''}
          ${tok.socials ? f('socials', ['twitter', 'website', 'telegram'].filter((k) => tok.socials[k]).map((k) => `<span class="badge neutral">${k}</span>`).join(' ') || '<span class="muted">none</span>') : ''}
        </div>${[tok.note, tok.data_note].filter(Boolean).map((n) => `<p class="lk-note">${H.esc(n)}</p>`).join('')}</div>`);
      }
      if (L.ok(tech)) {
        const w = tech.website || {}, g = tech.github || {}, c = tech.contract || {};
        blocks.push(`<div class="lk-b"><h3>Does the tech work</h3><div class="lk-grid">
          ${f('website', w.url ? `${yn(w.loads, 'loads', '<span class="red">does not load</span>')}${w.kind ? ` <span class="muted">· ${H.esc(w.kind)}${w.app_works != null ? (w.app_works ? ', works' : ', broken') : ''}</span>` : ''}` : '<span class="muted">none</span>')}
          ${f('github', g.exists ? (g.url ? `<a href="${H.esc(g.url)}" target="_blank" rel="noopener noreferrer">repo</a>` : 'yes') : '<span class="muted">none</span>')}
          ${f('source verified', yn(c.source_verified))}
        </div>${(tech.claims_checked || []).slice(0, 3).map((x) => `<p class="lk-claim">“${H.esc(String(x.claim).slice(0, 140))}” <span class="badge ${x.evidence === 'supported' || x.evidence === 'verified' ? 'in' : x.evidence === 'contradicted' ? 'out' : 'neutral'}">${H.esc(x.evidence || 'unchecked')}</span></p>`).join('')}</div>`);
      }
      if (L.ok(sent)) {
        const h = sent.history || {};
        blocks.push(`<div class="lk-b"><h3>Sentiment</h3><div class="lk-grid">
          ${f('calls, 24h', num(sent.calls_last_24h))}
          ${f('bullish / bearish', `${num(sent.bullish)} / ${num(sent.bearish)}`)}
          ${f('market cap', usd(sent.market_cap_usd))}
          ${h.bullish_calls_up_after_24h_pct != null ? f('bullish calls up 24h later', h.bullish_calls_up_after_24h_pct + '%') : ''}
          ${h.bullish_calls_touching_2x_within_24h_pct != null ? f('touched 2x within 24h', h.bullish_calls_touching_2x_within_24h_pct + '%') : ''}
        </div><p class="lk-note">How calls like these played out on Robinhood Chain, measured, not a forecast.</p></div>`);
      }
      if (L.ok(risk)) {
        const lvl = String(risk.level || '').toLowerCase();
        blocks.push(`<div class="lk-b"><h3>Rug-risk check <small>Autonomo</small></h3><div class="lk-grid">
          ${f('level', `<span class="badge ${lvl === 'high' ? 'high' : lvl === 'medium' ? 'med' : 'low'}">${H.esc(lvl || '—')}</span>`)}
          ${risk.score != null ? f('warning signs', num(risk.score)) : ''}
        </div>${(risk.flags || []).slice(0, 4).map((x) => `<p class="lk-claim">${H.esc(typeof x === 'string' ? x : x.explanation || x.flag || x.name || JSON.stringify(x)).slice(0, 180)}</p>`).join('')}</div>`);
      }
      el.innerHTML = `<div class="lk-wrap">${blocks.join('')}</div>`;
    }

    // ---------------------------------------------------------------- contract analysis
    async function analyze() {
      // RPC first; every piece degrades gracefully (and falls back to the explorer) when RPC is unreachable.
      const net = (p) => p.then((v) => ({ v }), (e) => ({ e, revert: e instanceof H.RpcError }));
      const [code, ownerR, getOwnerR, implR, deadR, zeroR] = await Promise.all([
        net(H.eth.code(addr)), net(H.eth.call(addr, H.SEL.owner)), net(H.eth.call(addr, H.SEL.getOwner)),
        net(H.eth.storage(addr, H.EIP1967_IMPL)), net(H.balanceOf(addr, H.DEAD)), net(H.balanceOf(addr, H.ZERO)),
      ]);
      const rpcOk = code.v != null;
      const [bsContract, bsAddr] = st.bs ? await Promise.all([H.bs.get('/smart-contracts/' + addr), H.bs.get('/addresses/' + addr)]) : [null, null];
      let impl = implR.v && H.big(implR.v) !== 0n ? '0x' + implR.v.slice(-40) : null;
      const bsImpl = bsAddr && bsAddr.implementations && bsAddr.implementations[0];
      if (!impl && bsImpl) impl = (bsImpl.address_hash || bsImpl.address || '').toLowerCase() || null;
      const codeHex = (code.v || (bsContract && bsContract.deployed_bytecode) || '').toLowerCase();
      let scanCode = codeHex;
      if (impl) {
        let ic = await H.eth.code(impl).catch(() => null);
        if (!ic && st.bs) { const ib = await H.bs.get('/smart-contracts/' + impl); ic = ib && ib.deployed_bytecode; }
        scanCode += (ic || '').toLowerCase();
      }
      const found = scanCode ? H.RISKY.filter((r) => scanCode.includes('63' + r.sel)) : [];
      const pick = (r) => (r.v && r.v.length >= 66 ? r.v : null);
      const ownerHex = pick(ownerR) || pick(getOwnerR);
      const owner = ownerHex ? H.abi.decAddr(ownerHex) : null;
      st.analysis = {
        codeSize: Math.max(0, (codeHex.length - 2) / 2), codeKnown: !!codeHex, impl, found, owner,
        ownerKnown: !!ownerHex || ((ownerR.revert || ownerR.v === '0x') && (getOwnerR.revert || getOwnerR.v === '0x')),
        renounced: owner != null && (owner === H.ZERO || owner === H.DEAD),
        deadBal: deadR.v != null ? deadR.v : null, zeroBal: zeroR.v != null ? zeroR.v : null, rpcOk,
        verified: bsContract ? !!(bsContract.is_verified || bsContract.source_code) : null,
        bsName: bsContract && bsContract.name, compiler: bsContract && bsContract.compiler_version,
        bsHolders: st.meta.holders,
      };
      if (!st.alive) return;
      renderContract(); renderKv(); renderRisk();
    }

    function renderContract() {
      const a = st.analysis;
      if (!a) return;
      const tags = new Map();
      for (const f of a.found) if (!tags.has(f.tag)) tags.set(f.tag, f);
      H.$('#t-contract .body', root).innerHTML = `
        <div class="grid g-3" style="margin:0">
          <div><div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.1em">Bytecode</div><div class="mono">${a.codeKnown ? a.codeSize.toLocaleString('en-US') + ' bytes' : 'unavailable'}</div></div>
          <div><div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.1em">Proxy</div><div>${a.impl ? `<span class="badge high">EIP-1967 proxy</span> → ${H.addr(a.impl)}` : '<span class="badge">Not a proxy</span>'}</div></div>
          <div><div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.1em">Source</div><div>${a.verified == null ? '<span class="badge neutral">Explorer unavailable</span>' : a.verified ? `<span class="badge">Verified</span> <span class="muted">${H.esc(a.bsName || '')} ${H.esc(a.compiler || '')}</span>` : '<span class="badge warn">Unverified</span>'}</div></div>
        </div>
        <div style="margin-top:14px" class="muted">Privileged functions detected in bytecode${a.impl ? ' (proxy + implementation)' : ''}:</div>
        <div class="chips" style="margin-top:8px">${tags.size ? [...tags.values()].map((f) => `<span class="badge ${f.sev}" title="${H.esc(f.name)}">${H.esc(f.tag)}</span>`).join('') : '<span class="badge">None of the known admin selectors found</span>'}</div>
        <div style="margin-top:10px" class="faint">Matched selectors: ${a.found.length ? a.found.map((f) => `<span class="mono">${H.esc(f.name)}</span>`).join(', ') : '—'}</div>`;
    }

    // ---------------------------------------------------------------- holder scan
    async function holdersExplorer() {
      let [hp, tp, ad] = await Promise.all(idx ? [idx.hp, idx.tp, idx.ad] : [H.bs.get(`/tokens/${addr}/holders`), H.bs.get(`/tokens/${addr}/transfers`), H.bs.get('/addresses/' + addr)]);
      // a freshly launched token sometimes comes back with transfers but an empty holder page: ask again
      for (let i = 0; i < 2 && !(hp && hp.items && hp.items.length) && tp && tp.items && tp.items.length; i++) {
        await H.sleep(1200);
        hp = await H.bs.get(`/tokens/${addr}/holders`) || hp;
      }
      const items = (hp && hp.items) || [];
      if (!items.length && !(tp && tp.items && tp.items.length)) return false;
      const holder = (it) => {
        const a = H.bs.addr(it.address);
        if (it.address && it.address.is_contract) st.contracts.add(a);
        const l = H.labels.get(a);
        if (l && l.type === 'lp') st.lp.set(a, { name: l.name });
        return { addr: a, bal: BigInt(it.value || 0) };
      };
      const byBal = (a, b) => (b.bal > a.bal ? 1 : b.bal < a.bal ? -1 : 0);
      let list = items.map(holder).filter((x) => x.addr && x.bal > 0n).sort(byBal);
      st.transfers = ((tp && tp.items) || []).map((it) => H.bs.transfer(it)).filter(Boolean);
      if (ad) { H.bs.addr(ad); if (ad.creator_address_hash) { st.creator = ad.creator_address_hash.toLowerCase(); H.labels.auto_(st.creator, `${st.meta.symbol} deployer`, 'team'); } }
      st.holders = { list, count: st.meta.holders != null ? st.meta.holders : list.length, exact: st.meta.holders != null, explorer: true };
      st.complete = true;
      st.seen = new Set(st.transfers.map((t) => t.tx + t.logIndex));
      // paint now; the second holder page, LP detection and the transfer simulation fill in after
      if (st.alive) { renderKv(); renderHolders(); renderDist(); renderTransfers(); renderRisk(); }
      if (hp && hp.next_page_params) {
        const p2 = await H.bs.get(`/tokens/${addr}/holders`, hp.next_page_params);
        if (p2 && p2.items) {
          list = list.concat(p2.items.map(holder).filter((x) => x.addr && x.bal > 0n)).sort(byBal);
          st.holders.list = list;
          if (!st.holders.exact) st.holders.count = list.length;
        }
      }
      const cands = list.slice(0, 20).map((x) => x.addr).filter((a) => st.contracts.has(a) && !st.lp.has(a));
      if (cands.length) {
        const r = await H.rpc.batch(cands.flatMap((c) => [['eth_call', [{ to: c, data: H.SEL.token0 }, 'latest']], ['eth_call', [{ to: c, data: H.SEL.token1 }, 'latest']]])).catch(() => []);
        cands.forEach((c, i) => {
          const a = r[2 * i], b = r[2 * i + 1];
          if (a && b && a.result && b.result && a.result.length >= 66 && b.result.length >= 66) {
            const t0 = H.abi.decAddr(a.result), t1 = H.abi.decAddr(b.result);
            if (t0 === addr || t1 === addr) { const o = H.tokenCached(t0 === addr ? t1 : t0); const name = `LP ${st.meta.symbol}/${o ? o.symbol : '?'}`; st.lp.set(c, { name }); H.labels.auto_(c, name, 'lp'); }
          }
        });
      }
      await simulate();
      return true;
    }
    async function simulate() {
      if (H.preview()) return; // transfer simulation is a full-access feature
      const list = st.holders ? st.holders.list : [];
      const eoa = list.find((x) => !st.contracts.has(x.addr) && x.addr !== H.DEAD && x.addr !== H.ZERO && x.addr !== addr);
      if (!eoa) return;
      const amt = eoa.bal < 10n ** BigInt(st.meta.decimals) ? eoa.bal : 10n ** BigInt(st.meta.decimals);
      try {
        const r = await H.eth.call(addr, H.SEL.transfer + H.abi.addr('0x000000000000000000000000000000000000bEEF') + H.abi.uint(amt), eoa.addr);
        const ok = r === '0x' || H.abi.decUint(r) === 1n;
        st.sim = { ok, from: eoa.addr, amt, msg: ok ? 'transfer() succeeded' : 'transfer() returned false' };
      } catch (e) {
        if (e instanceof H.RpcError) st.sim = { ok: false, from: eoa.addr, amt, msg: e.message };
      }
    }
    async function scanHolders() {
      st.scanning = true;
      renderScan();
      try {
        if (st.bs && (await holdersExplorer())) return;
        st.head = await H.initAnchor();
        const from = isHood ? (C.TOKEN_DEPLOY_BLOCK || 0) : 0;
        const res = await H.scanLogs({
          address: addr, topicsList: [[H.T_TRANSFER]], from, to: st.head, backward: true, maxRequests: 320, signal: st.ctl.signal,
          onChunk: (logs, info) => {
            for (const l of logs) {
              const t = H.decodeTransfer(l);
              const k = l.transactionHash + l.logIndex;
              if (!t || st.seen.has(k)) continue;
              st.seen.add(k);
              if (t.from !== H.ZERO) st.bal.set(t.from, (st.bal.get(t.from) || 0n) - t.value);
              st.bal.set(t.to, (st.bal.get(t.to) || 0n) + t.value);
              if (st.transfers.length < 400) st.transfers.push(t);
              if (!st.firstLog || t.block < st.firstLog.block || (t.block === st.firstLog.block && t.logIndex < st.firstLog.logIndex)) st.firstLog = t;
            }
            st.scannedFrom = info.a;
            if (st.alive) renderScan(info);
          },
        });
        st.complete = res.complete;
        st.scannedFrom = res.scannedFrom;
        await finalizeHolders();
      } catch (e) {
        if (st.alive) H.toast('Holder scan error: ' + H.esc(e.message), 'err');
      } finally {
        st.scanning = false;
        if (st.alive) { renderScan(); renderKv(); renderHolders(); renderDist(); renderTransfers(); renderRisk(); }
      }
    }

    async function finalizeHolders() {
      const entries = [...st.bal.entries()].filter(([a]) => a !== H.ZERO);
      const byBal = entries.slice().sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0)).slice(0, 90).map((x) => x[0]);
      const cand = [...new Set([...byBal, H.DEAD])];
      const real = await H.balancesOf(addr, cand);
      const list = cand.map((a, i) => ({ addr: a, bal: real[i] != null ? real[i] : st.bal.get(a) || 0n })).filter((x) => x.bal > 0n).sort((a, b) => (b.bal > a.bal ? 1 : b.bal < a.bal ? -1 : 0));
      // contracts + LP detection among top holders
      const top = list.slice(0, 30).map((x) => x.addr);
      const codes = await H.rpc.batch(top.map((a) => ['eth_getCode', [a, 'latest']]));
      const contracts = top.filter((_, i) => codes[i].result && codes[i].result !== '0x');
      contracts.forEach((c) => st.contracts.add(c));
      if (contracts.length) {
        const r = await H.rpc.batch(contracts.flatMap((c) => [['eth_call', [{ to: c, data: H.SEL.token0 }, 'latest']], ['eth_call', [{ to: c, data: H.SEL.token1 }, 'latest']]]));
        for (let i = 0; i < contracts.length; i++) {
          const a = r[2 * i], b = r[2 * i + 1];
          if (a.result && b.result && a.result.length >= 66 && b.result.length >= 66) {
            const t0 = H.abi.decAddr(a.result), t1 = H.abi.decAddr(b.result);
            if (t0 === addr || t1 === addr) {
              const other = t0 === addr ? t1 : t0;
              const om = await H.token(other).catch(() => null);
              const name = `LP ${st.meta.symbol}/${om ? om.symbol : H.short(other, 3)}`;
              st.lp.set(contracts[i], { other, name });
              H.labels.auto_(contracts[i], name, 'lp');
            }
          }
        }
      }
      if (st.firstLog && st.firstLog.from === H.ZERO) H.labels.auto_(st.firstLog.to, `${st.meta.symbol} initial mint`, 'team');
      const positive = entries.filter(([, v]) => v > 0n).length;
      st.holders = { list, count: st.complete ? positive : Math.max(positive, list.length), exact: st.complete };
      // transfer simulation from the largest plain (EOA, non-burn) holder
      const eoa = list.find((x) => !st.contracts.has(x.addr) && x.addr !== H.DEAD && x.addr !== addr);
      if (eoa) {
        const amt = eoa.bal < 10n ** BigInt(st.meta.decimals) ? eoa.bal : 10n ** BigInt(st.meta.decimals);
        try {
          const r = await H.eth.call(addr, H.SEL.transfer + H.abi.addr('0x000000000000000000000000000000000000bEEF') + H.abi.uint(amt), eoa.addr);
          const ok = r === '0x' || H.abi.decUint(r) === 1n;
          st.sim = { ok, from: eoa.addr, amt, msg: ok ? 'transfer() succeeded' : 'transfer() returned false' };
        } catch (e) {
          st.sim = { ok: false, from: eoa.addr, amt, msg: e.message };
        }
      }
    }

    function renderScan(info) {
      const el = H.$('#t-scan', root);
      if (!el) return;
      if (st.scanning && st.bs) {
        el.innerHTML = `<div class="scanline" style="min-width:260px"><span class="live-dot"></span><span>Loading holders from the explorer index…</span><div class="progress indet"><i></i></div></div>`;
      } else if (st.bs && st.holders) {
        el.innerHTML = `<span class="muted" style="font-size:12px">Top ${st.holders.list.length} of ${st.holders.count.toLocaleString('en-US')} holders</span> <span class="src-pill">Blockscout</span>`;
      } else if (st.scanning) {
        const lo = isHood ? (C.TOKEN_DEPLOY_BLOCK || 0) : 0;
        const p = st.head ? Math.min(100, ((st.head - (info ? info.a : st.head)) / Math.max(1, st.head - lo)) * 100) : 0;
        el.innerHTML = `<div class="scanline" style="min-width:300px"><span class="live-dot"></span><span>Replaying transfers… ${st.seen.size.toLocaleString('en-US')}</span><div class="progress"><i style="width:${p.toFixed(1)}%"></i></div></div>`;
      } else {
        el.innerHTML = `<span class="muted" style="font-size:12px">${st.complete ? `Full history · ${st.seen.size.toLocaleString('en-US')} transfers` : `Partial · from block ${(st.scannedFrom || 0).toLocaleString('en-US')}`}</span>`;
      }
    }

    // ---------------------------------------------------------------- render
    function heldBy(a) { const x = st.holders && st.holders.list.find((h) => h.addr === a); return x ? x.bal : 0n; }
    function burned() {
      const a = st.analysis;
      if (!a) return 0n;
      return (a.deadBal != null ? a.deadBal : heldBy(H.DEAD)) + (a.zeroBal != null ? a.zeroBal : heldBy(H.ZERO));
    }
    function holderTag(a) {
      if (a === H.DEAD || a === H.ZERO) return '<span class="badge out">burn</span>';
      if (st.lp.has(a)) return '<span class="badge" style="color:var(--violet);border-color:rgba(177,140,255,.4);background:rgba(177,140,255,.1)">LP</span>';
      if (a === addr) return '<span class="badge warn">token contract</span>';
      if (st.contracts.has(a)) return '<span class="badge info">contract</span>';
      return '';
    }
    function renderKv() {
      const m = st.meta;
      if (!m || !H.$('#t-kv', root)) return;
      const a = st.analysis;
      const b = burned();
      const hc = st.holders ? st.holders.count.toLocaleString('en-US') + (st.holders.exact ? '' : '+') : a && a.bsHolders ? a.bsHolders.toLocaleString('en-US') : '<span class="sk w40"></span>';
      const top10 = st.holders ? top10Share() : null;
      const created = st.complete && st.firstLog ? `#${st.firstLog.block.toLocaleString('en-US')} <small class="muted">${H.ago(H.estTime(st.firstLog.block))}</small>` : st.scanning ? '<span class="sk w40"></span>' : '—';
      const circ = a ? m.totalSupply - b : m.totalSupply;
      const cells = [
        ...(m.price != null ? [['Price', H.fmtPrice(m.price)], ['Market cap', H.fmtUsd(H.toFloat(circ, m.decimals) * m.price)]] : []),
        ...(m.vol24 ? [['Volume 24h', H.fmtUsd(m.vol24)]] : []),
        ['Total supply', H.amt(m.totalSupply, m.decimals)],
        ['Circulating', a ? H.amt(m.totalSupply - b, m.decimals) : '<span class="sk w40"></span>'],
        ['Burned', a ? `${H.amt(b, m.decimals)} <small class="muted">${H.fmtPct(H.pct(b, m.totalSupply))}</small>` : '<span class="sk w40"></span>'],
        ['Holders', hc],
        ['Top 10 share', top10 != null ? H.fmtPct(top10) : '<span class="sk w40"></span>'],
        ['Owner', a ? (a.owner != null ? (a.renounced ? '<span class="green">renounced</span>' : H.addr(a.owner)) : a.ownerKnown ? '<span class="muted">none</span>' : '<span class="muted">unknown</span>') : '<span class="sk w40"></span>'],
        st.bs ? ['Creator', st.creator ? H.addr(st.creator) : '—'] : ['First transfer', created],
        ['Decimals', m.decimals],
      ];
      H.$('#t-kv', root).innerHTML = cells.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    }
    function excluded(a) { return a === H.DEAD || a === H.ZERO || a === addr || st.lp.has(a); }
    function top10Share() {
      if (!st.holders) return null;
      const s = st.holders.list.filter((x) => !excluded(x.addr)).slice(0, 10).reduce((t, x) => t + x.bal, 0n);
      const circ = st.meta.totalSupply - burned();
      return H.pct(s, circ > 0n ? circ : st.meta.totalSupply);
    }
    function renderHolders() {
      const body = H.$('#t-holders .body', root);
      if (!body) return;
      const list = st.holders ? st.holders.list : [];
      const m = st.meta;
      let hc;
      body.innerHTML = list.length ? `<table class="tbl"><thead><tr><th>#</th><th>Holder</th><th></th><th class="num">Balance</th>${m.price ? '<th class="num">Value</th>' : ''}<th>Share of supply</th><th></th></tr></thead><tbody>${(hc = H.cap(list.slice(0, 100))).rows.map((x, i) => {
        const p = H.pct(x.bal, m.totalSupply);
        return `<tr><td class="muted">${i + 1}</td><td>${H.addr(x.addr, { copy: true })}</td><td>${holderTag(x.addr)}</td><td class="num mono">${H.formatUnits(x.bal, m.decimals, 2)}</td>${m.price ? `<td class="num mono">${H.fmtUsd(H.usdOf(x.bal, m))}</td>` : ''}
          <td><div class="row" style="gap:8px;flex-wrap:nowrap"><div class="bar ${x.addr === H.DEAD ? 'red' : ''}" style="width:140px"><i style="width:${Math.min(100, p)}%"></i></div><span class="mono">${H.fmtPct(p)}</span></div></td>
          <td><a class="btn sm ghost" href="#/visualizer/${x.addr}">Graph</a></td></tr>`;
      }).join('')}${H.lockTr(hc.hidden + (H.preview() ? Math.max(0, (st.holders.count || 0) - list.length) : 0), m.price ? 7 : 6, 'holders')}</tbody></table>` : `<div class="empty">${st.scanning ? '<span class="sk w200"></span>' : 'No holders found in the scanned range.'}</div>`;
    }
    function renderDist() {
      const body = H.$('#t-dist .body', root);
      if (!body || !st.holders) return;
      const m = st.meta, ts = m.totalSupply || 1n;
      const list = st.holders.list;
      const burnP = H.pct(burned(), ts);
      const lpP = H.pct(list.filter((x) => st.lp.has(x.addr)).reduce((s, x) => s + x.bal, 0n), ts);
      const rest = list.filter((x) => !excluded(x.addr));
      const t1 = H.pct(rest.slice(0, 1).reduce((s, x) => s + x.bal, 0n), ts);
      const t10 = H.pct(rest.slice(1, 10).reduce((s, x) => s + x.bal, 0n), ts);
      const t50 = H.pct(rest.slice(10, 50).reduce((s, x) => s + x.bal, 0n), ts);
      const other = Math.max(0, 100 - burnP - lpP - t1 - t10 - t50);
      const segs = [
        { label: 'Top holder', v: t1, color: '#e9edf2' },
        { label: 'Holders 2–10', v: t10, color: '#9aa5b4' },
        { label: 'Holders 11–50', v: t50, color: '#5f6b7b' },
        { label: 'Everyone else', v: other, color: '#343c48' },
        { label: 'Liquidity pairs', v: lpP, color: '#a78bfa' },
        { label: 'Burned', v: burnP, color: '#f26d7d' },
      ].filter((s) => s.v > 0.0001);
      body.innerHTML = `<div class="row" style="gap:22px;align-items:center;flex-wrap:nowrap">${H.donut(segs, 170, 20)}
        <div style="flex:1;display:flex;flex-direction:column;gap:7px">${segs.map((s) => `<div class="row" style="justify-content:space-between;flex-wrap:nowrap"><span><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${s.color};margin-right:7px"></i>${s.label}</span><span class="mono">${s.v.toFixed(2)}%</span></div>`).join('')}
        <div class="faint" style="margin-top:4px">${st.holders.explorer ? `Top ${st.holders.list.length} holders from the Blockscout index; the rest is grouped as everyone else.` : st.holders.exact ? 'Computed from the full transfer history.' : 'Partial history — top balances are read live with balanceOf().'}</div></div></div>`;
    }
    async function renderTransfers() {
      const body = H.$('#t-tx .body', root);
      if (!body) return;
      const { rows, hidden } = H.cap(st.transfers.slice().sort((a, b) => b.block - a.block || b.logIndex - a.logIndex).slice(0, 50));
      const times = rows.every((t) => t.ts) ? [] : await H.blockTimes(rows.slice(0, 40).map((t) => t.block)).catch(() => []);
      if (!st.alive) return;
      const m = st.meta;
      body.innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Time</th><th>From</th><th>To</th><th class="num">Amount</th><th class="num">Supply</th><th>Tx</th></tr></thead><tbody>${rows.map((t, i) => `<tr><td class="muted nowrap">${H.ago(t.ts || times[i] || H.estTime(t.block))}</td><td>${H.addr(t.from)}</td><td>${H.addr(t.to)}</td><td class="num mono">${H.amt(t.value, m.decimals)}${m.price ? ` <span class="muted">${H.fmtUsd(H.usdOf(t.value, m))}</span>` : ''}</td><td class="num mono muted">${H.fmtPct(H.pct(t.value, m.totalSupply))}</td><td>${H.txLink(t.tx)}</td></tr>`).join('')}${H.lockTr(hidden, 6, 'transfers')}</tbody></table>` : '<div class="empty">No transfers found.</div>';
    }

    function renderRisk() {
      const body = H.$('#t-risk .body', root);
      const a = st.analysis;
      if (!body || !a) return;
      const flags = [];
      const add = (sev, html) => flags.push({ sev, html });
      const tags = new Map();
      for (const f of a.found) if (f.sev !== 'info' && !tags.has(f.tag)) tags.set(f.tag, f);
      for (const f of tags.values()) add(f.sev === 'low' ? 'low' : f.sev, `<b>${H.esc(f.tag)}</b> — contract exposes <span class="mono">${H.esc(f.name)}</span>.`);
      if (a.impl) add('high', `<b>Upgradeable proxy</b> — the logic contract can be swapped by its admin.`);
      if (!a.codeKnown) add('info', `<b>Bytecode unavailable</b> — RPC unreachable and the explorer returned no bytecode; admin-function checks skipped.`);
      if (a.owner == null && !a.ownerKnown) add('info', `<b>Owner unknown</b> — RPC unreachable, owner() could not be read.`);
      else if (a.owner == null) add('ok', `<b>No owner()</b> — no single admin address exposed.`);
      else if (a.renounced) add('ok', `<b>Ownership renounced</b> — owner is ${a.owner === H.ZERO ? 'the zero address' : 'the dead address'}.`);
      else add(tags.size || a.impl ? 'high' : 'low', `<b>Active owner</b> ${H.addr(a.owner)} ${tags.size || a.impl ? 'can use the privileged functions above.' : 'is set (no known admin functions detected).'}`);
      if (st.holders) {
        const t10 = top10Share();
        if (t10 > 50) add('high', `<b>Concentrated supply</b> — top 10 wallets hold ${H.fmtPct(t10)} of circulating supply (excl. burn & LP).`);
        else if (t10 > 30) add('med', `<b>Moderate concentration</b> — top 10 wallets hold ${H.fmtPct(t10)} of circulating supply.`);
        else add('ok', `<b>Distributed supply</b> — top 10 wallets hold ${H.fmtPct(t10)} of circulating supply.`);
        if (st.holders.exact && st.holders.count < 50) add('med', `<b>Few holders</b> — only ${st.holders.count} wallets hold this token.`);
        if (!st.lp.size) add('info', `<b>No AMM pair</b> found among the top holders.`);
        else add('ok', `<b>Liquidity pair${st.lp.size > 1 ? 's' : ''} found</b>: ${[...st.lp.entries()].map(([p, x]) => H.addr(p)).join(' ')}`);
      }
      if (st.sim) add(st.sim.ok ? 'ok' : 'high', st.sim.ok ? `<b>Transfer simulation passed</b> — a holder can move tokens (eth_call from ${H.addr(st.sim.from)}).` : `<b>Transfer simulation failed</b> — ${H.esc(st.sim.msg)}. Transfers may be restricted (honeypot risk).`);
      if (a.verified === false) add('med', `<b>Unverified source</b> on the explorer.`);
      if (a.verified === true) add('ok', `<b>Verified source</b> on the explorer.`);
      const b = burned();
      if (b > 0n) add('ok', `<b>${H.fmtPct(H.pct(b, st.meta.totalSupply))} burned</b> — permanently out of circulation.`);
      const pen = { high: 25, med: 10, low: 4, info: 0, ok: 0 };
      const score = Math.max(0, 100 - flags.reduce((s, f) => s + pen[f.sev], 0));
      const grade = score >= 80 ? ['Low risk', 'green'] : score >= 50 ? ['Caution', 'amber'] : ['High risk', 'red'];
      const order = { high: 0, med: 1, low: 2, info: 3, ok: 4 };
      flags.sort((x, y) => order[x.sev] - order[y.sev]);
      const fc = H.cap(flags, (C.PREVIEW && C.PREVIEW.riskFlags) || 3);
      body.innerHTML = `
        <div class="gauge"><div class="score ${grade[1]}">${score}</div><div><div class="${grade[1]}" style="font-weight:700;font-size:15px">${grade[0]}</div><div class="muted">Safety score out of 100${st.scanning ? ' · updating while holders load…' : ''}</div></div></div>
        <div class="flags" style="margin-top:14px">${fc.rows.map((f) => `<div class="flag"><span class="badge ${f.sev === 'ok' ? '' : f.sev}">${f.sev === 'ok' ? 'OK' : f.sev}</span><p>${f.html}</p></div>`).join('')}${fc.hidden ? H.lockMsg(`<b>${fc.hidden} more risk flag${fc.hidden > 1 ? 's' : ''}</b>${st.sim || H.preview() ? ' and the live transfer simulation' : ''}`) : ''}</div>`;
    }

    return () => { st.alive = false; st.ctl.abort(); };
  };
})();
