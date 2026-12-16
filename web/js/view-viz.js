/* HOODARCH Flow Visualizer: force-directed transfer graph on canvas with animated green flow lines. */
(() => {
  'use strict';
  const H = window.HA, C = H.C, W = H.wallet;

  const COLORS = { center: '#e9edf2', eoa: '#9aa5b4', contract: '#6aa8ff', lp: '#a78bfa', burn: '#f26d7d', token: '#f2b84b' };

  H.views.viz = (root, params) => {
    const center = params[0] ? params[0].toLowerCase() : null;
    const st = {
      alive: true, ctl: new AbortController(), nodes: new Map(), edges: [], cache: new Map(), expanded: [], kinds: new Map(),
      token: 'all', maxNodes: H.preview() ? ((C.PREVIEW && C.PREVIEW.graphNodes) || 30) : H.store.get('vizMax', 60), zoom: 1, panX: 0, panY: 0, sel: null, hover: null, alpha: 1, raf: 0, loading: 0, t0: performance.now(),
    };

    root.innerHTML = `
    <div class="page" style="padding-bottom:16px">
      <div class="page-head" style="margin-bottom:12px">
        <div><div class="eyebrow">Visualizer</div><h1>Flow Graph</h1><p class="sub">Who sends what to whom. Double-click a node to expand it; drag to rearrange; scroll to zoom.</p></div>
        <form class="row" id="v-form">
          <input class="in mono" id="v-addr" style="width:360px;max-width:70vw" placeholder="0x… address to map" value="${center || ''}" spellcheck="false">
          <button class="btn primary">Map flows</button>
        </form>
      </div>
      <section class="panel">
        <header>
          <h2 id="v-title">${center ? 'Mapping ' + H.esc(H.short(center, 6)) : 'Choose an address'}</h2>
          <div class="tools">
            <select class="in" id="v-token" style="height:28px"><option value="all">All tokens</option></select>
            <select class="in" id="v-max" style="height:28px" ${H.preview() ? 'disabled title="Full access: up to 160 nodes"' : ''}>${(H.preview() ? [st.maxNodes] : [30, 60, 100, 160]).map((n) => `<option value="${n}" ${n === st.maxNodes ? 'selected' : ''}>${n} nodes max</option>`).join('')}</select>
            <button class="btn sm" id="v-fit">Fit</button>
            <button class="btn sm ghost" id="v-png">Export PNG</button>
          </div>
        </header>
        <div class="viz-wrap" id="v-wrap">
          <canvas id="v-cv"></canvas>
          <div class="viz-hint" id="v-hint"></div>
          <div class="viz-side hidden" id="v-side"></div>
          <div class="viz-legend"><span><i style="background:${COLORS.center}"></i>Wallet</span><span><i style="background:${COLORS.contract}"></i>Contract</span><span><i style="background:${COLORS.lp}"></i>Liquidity pair</span><span><i style="background:${COLORS.burn}"></i>Burn</span><span>Moving dots = direction of value</span></div>
        </div>
      </section>
    </div>`;

    const cv = H.$('#v-cv', root), wrap = H.$('#v-wrap', root);
    const ctx = cv.getContext('2d');
    let W_ = 0, H_ = 0, dpr = 1;
    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W_ = wrap.clientWidth; H_ = wrap.clientHeight;
      cv.width = W_ * dpr; cv.height = H_ * dpr;
    }
    const ro = new ResizeObserver(() => { resize(); });
    ro.observe(wrap);
    resize();

    H.$('#v-form', root).onsubmit = (e) => {
      e.preventDefault();
      const a = H.$('#v-addr', root).value.trim();
      if (!H.isAddr(a)) return H.toast('Enter a valid address', 'warn');
      location.hash = '#/visualizer/' + a.toLowerCase();
    };
    H.$('#v-token', root).onchange = (e) => { st.token = e.target.value; rebuild(); };
    H.$('#v-max', root).onchange = (e) => { st.maxNodes = +e.target.value; H.store.set('vizMax', st.maxNodes); rebuild(); };
    H.$('#v-fit', root).onclick = fit;
    H.$('#v-png', root).onclick = () => {
      if (!H.requireFull('PNG export')) return;
      const a = document.createElement('a');
      a.href = cv.toDataURL('image/png');
      a.download = `hoodarch-graph-${(center || 'empty').slice(0, 10)}.png`;
      a.click();
    };

    if (!center) {
      const sugg = [W.account, C.DEPLOYER && C.DEPLOYER.toLowerCase(), H.isAddr(C.TOKEN_ADDRESS) ? C.TOKEN_ADDRESS.toLowerCase() : null].filter(Boolean);
      H.$('#v-hint', root).innerHTML = `<div class="notice" style="max-width:420px">Enter an address above to map its token flows.${sugg.length ? `<div class="row" style="margin-top:8px">${sugg.map((a) => `<a class="btn sm" href="#/visualizer/${a}">${H.esc((H.labels.get(a) || {}).name || H.short(a))}</a>`).join('')}</div>` : ''}</div>`;
    }

    // ---------------------------------------------------------------- data
    async function transfersOf(a) {
      if (st.cache.has(a)) return st.cache.get(a);
      st.loading++; hint();
      try {
        const fromIndex = async () => {
          const r = await H.bs.pages(`/addresses/${a}/token-transfers`, { type: 'ERC-20' }, 3);
          return r.items.map((it) => H.bs.transfer(it)).filter(Boolean);
        };
        let list;
        // The explorer index answers in one or two requests; a raw log scan from block 0 takes dozens.
        // Scan logs only with the visitor's own RPC, or when the index is unreachable.
        if (!H.rpc.hasCustom() && (await H.bs.available())) list = await fromIndex();
        else {
          try {
            const head = H.head.n || (await H.initAnchor());
            const t = H.topicAddr(a);
            const res = await H.scanLogs({ topicsList: [[H.T_TRANSFER, t], [H.T_TRANSFER, null, t]], from: 0, to: head, backward: true, maxRequests: 36, signal: st.ctl.signal });
            list = res.logs.map(H.decodeTransfer).filter(Boolean);
          } catch (e) {
            if ((e && e.name === 'AbortError') || !st.alive || !(await H.bs.available())) throw e;
            list = await fromIndex();
          }
        }
        st.cache.set(a, list);
        await H.tokens([...new Set(list.map((x) => x.token))].slice(0, 60));
        return list;
      } finally { st.loading--; hint(); }
    }
    function hint() {
      const el = H.$('#v-hint', root);
      if (!el || !center) return;
      el.innerHTML = st.loading ? `<div class="scanline"><span class="live-dot"></span>Loading transfers…</div>` : `${st.nodes.size} nodes · ${st.edges.length} links`;
    }
    function passes(t) { return st.token === 'all' || t.token === st.token; }

    async function expand(a) {
      if (!st.expanded.includes(a)) st.expanded.push(a);
      await transfersOf(a);
      if (st.alive) rebuild();
    }

    function rebuild() {
      const keep = new Set();
      const per = Math.max(6, Math.floor(st.maxNodes / Math.max(1, st.expanded.length)));
      for (const e of st.expanded) {
        keep.add(e);
        const list = (st.cache.get(e) || []).filter(passes);
        const cnt = new Map();
        for (const t of list) { const cp = t.from === e ? t.to : t.from; if (cp !== e) cnt.set(cp, (cnt.get(cp) || 0) + 1); }
        [...cnt.entries()].sort((x, y) => y[1] - x[1]).slice(0, per).forEach(([cp]) => { if (keep.size < st.maxNodes) keep.add(cp); });
      }
      // nodes
      const parentPos = (id) => { for (const e of st.expanded) { const n = st.nodes.get(e); if (n) return n; } return { x: 0, y: 0 }; };
      for (const id of keep) {
        if (!st.nodes.has(id)) {
          const p = parentPos(id), ang = Math.random() * Math.PI * 2, d = 60 + Math.random() * 80;
          st.nodes.set(id, { id, x: id === center ? 0 : p.x + Math.cos(ang) * d, y: id === center ? 0 : p.y + Math.sin(ang) * d, vx: 0, vy: 0, inN: 0, outN: 0, r: 8, fixed: id === center });
        }
      }
      for (const id of [...st.nodes.keys()]) if (!keep.has(id)) st.nodes.delete(id);
      // edges from every cached transfer between two visible nodes
      const em = new Map();
      for (const n of st.nodes.values()) { n.inN = 0; n.outN = 0; }
      const seen = new Set();
      for (const list of st.cache.values()) {
        for (const t of list) {
          if (!passes(t) || !st.nodes.has(t.from) || !st.nodes.has(t.to) || t.from === t.to) continue;
          const k = t.tx + t.logIndex;
          if (seen.has(k)) continue;
          seen.add(k);
          const key = t.from + '>' + t.to;
          let e = em.get(key);
          if (!e) em.set(key, (e = { s: t.from, t: t.to, n: 0, tokens: new Map() }));
          e.n++;
          e.tokens.set(t.token, (e.tokens.get(t.token) || 0n) + t.value);
          st.nodes.get(t.from).outN++; st.nodes.get(t.to).inN++;
        }
      }
      st.edges = [...em.values()];
      for (const n of st.nodes.values()) n.r = n.id === center ? 18 : Math.min(26, 6 + Math.sqrt(n.inN + n.outN) * 1.9);
      tokenOptions();
      classify();
      st.alpha = 1;
      hint();
      if (st.sel && !st.nodes.has(st.sel)) { st.sel = null; side(); }
    }

    function tokenOptions() {
      const sel = H.$('#v-token', root);
      const counts = new Map();
      for (const list of st.cache.values()) for (const t of list) counts.set(t.token, (counts.get(t.token) || 0) + 1);
      const opts = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
      sel.innerHTML = `<option value="all">All tokens</option>` + opts.map(([t, n]) => { const m = H.tokenCached(t); return `<option value="${t}" ${st.token === t ? 'selected' : ''}>${H.esc(m ? m.symbol : H.short(t))} (${n})</option>`; }).join('');
    }

    async function classify() {
      const ids = [...st.nodes.keys()].filter((id) => !st.kinds.has(id));
      if (!ids.length) return;
      ids.forEach((id) => st.kinds.set(id, id === H.DEAD || id === H.ZERO ? 'burn' : 'eoa'));
      const look = ids.filter((id) => id !== H.DEAD && id !== H.ZERO).slice(0, 80);
      const codes = await H.rpc.batch(look.map((a) => ['eth_getCode', [a, 'latest']])).catch(() => []);
      const contracts = look.filter((_, i) => codes[i] && codes[i].result && codes[i].result !== '0x');
      contracts.forEach((c) => st.kinds.set(c, H.tokenCached(c) ? 'token' : 'contract'));
      if (contracts.length) {
        const r = await H.rpc.batch(contracts.map((c) => ['eth_call', [{ to: c, data: H.SEL.getReserves }, 'latest']])).catch(() => []);
        contracts.forEach((c, i) => { if (r[i] && r[i].result && r[i].result.length >= 194) st.kinds.set(c, 'lp'); });
      }
    }

    // ---------------------------------------------------------------- physics
    function step() {
      const nodes = [...st.nodes.values()];
      const a = st.alpha;
      if (a < 0.01) return;
      for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const q = nodes[j];
          let dx = p.x - q.x, dy = p.y - q.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 0.5; }
          const f = (2600 * a) / d2;
          const d = Math.sqrt(d2);
          const fx = (dx / d) * f, fy = (dy / d) * f;
          p.vx += fx; p.vy += fy; q.vx -= fx; q.vy -= fy;
        }
      }
      for (const e of st.edges) {
        const s = st.nodes.get(e.s), t = st.nodes.get(e.t);
        if (!s || !t) continue;
        const dx = t.x - s.x, dy = t.y - s.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
        const L = 70 + s.r + t.r;
        const f = (d - L) * 0.02 * a;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        s.vx += fx; s.vy += fy; t.vx -= fx; t.vy -= fy;
      }
      for (const n of nodes) {
        n.vx -= n.x * 0.004 * a; n.vy -= n.y * 0.004 * a;
        if (n.fixed || n === drag.node) { n.vx = 0; n.vy = 0; continue; }
        n.vx *= 0.82; n.vy *= 0.82;
        n.x += Math.max(-30, Math.min(30, n.vx));
        n.y += Math.max(-30, Math.min(30, n.vy));
      }
      st.alpha *= 0.992;
    }

    // ---------------------------------------------------------------- render
    const toScreen = (x, y) => [W_ / 2 + st.panX + x * st.zoom, H_ / 2 + st.panY + y * st.zoom];
    const toWorld = (sx, sy) => [(sx - W_ / 2 - st.panX) / st.zoom, (sy - H_ / 2 - st.panY) / st.zoom];
    function nodeColor(n) { return n.id === center ? COLORS.center : COLORS[st.kinds.get(n.id) || 'eoa']; }
    function draw(now) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W_, H_);
      // grid
      ctx.strokeStyle = 'rgba(255,255,255,0.03)';
      ctx.lineWidth = 1;
      const g = 40 * st.zoom, ox = (W_ / 2 + st.panX) % g, oy = (H_ / 2 + st.panY) % g;
      ctx.beginPath();
      for (let x = ox; x < W_; x += g) { ctx.moveTo(x, 0); ctx.lineTo(x, H_); }
      for (let y = oy; y < H_; y += g) { ctx.moveTo(0, y); ctx.lineTo(W_, y); }
      ctx.stroke();
      if (!st.nodes.size) return;
      const focus = st.hover || st.sel;
      const maxN = Math.max(1, ...st.edges.map((e) => e.n));
      const tsec = (now - st.t0) / 1000;
      // edges
      for (const e of st.edges) {
        const s = st.nodes.get(e.s), t = st.nodes.get(e.t);
        if (!s || !t) continue;
        const [x1, y1] = toScreen(s.x, s.y), [x2, y2] = toScreen(t.x, t.y);
        const hot = focus && (e.s === focus || e.t === focus);
        const w = 0.5 + Math.log2(e.n + 1) * 0.6;
        ctx.strokeStyle = hot ? 'rgba(52,211,153,0.9)' : focus ? 'rgba(52,211,153,0.08)' : `rgba(52,211,153,${0.16 + 0.3 * (e.n / maxN)})`;
        ctx.lineWidth = w * Math.min(1.6, Math.max(0.6, st.zoom));
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        if (st.edges.length < 400 && (!focus || hot)) {
          const dots = Math.min(3, 1 + Math.floor(e.n / 5));
          for (let k = 0; k < dots; k++) {
            const p = (tsec * 0.35 + k / dots + (e.s.charCodeAt(5) % 10) / 10) % 1;
            const px = x1 + (x2 - x1) * p, py = y1 + (y2 - y1) * p;
            ctx.fillStyle = hot ? '#e9edf2' : 'rgba(233,237,242,0.55)';
            ctx.beginPath(); ctx.arc(px, py, hot ? 2.4 : 1.7, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
      // nodes
      for (const n of st.nodes.values()) {
        const [x, y] = toScreen(n.x, n.y);
        const r = n.r * Math.max(0.6, Math.min(1.5, st.zoom));
        const col = nodeColor(n);
        const dim = focus && focus !== n.id && !st.edges.some((e) => (e.s === focus && e.t === n.id) || (e.t === focus && e.s === n.id));
        ctx.globalAlpha = dim ? 0.3 : 1;
        ctx.fillStyle = n.id === center ? '#1a2029' : '#10141a';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = n.id === st.sel ? 2.5 : n.id === center ? 2 : 1.3;
        ctx.strokeStyle = col;
        ctx.stroke();
        {
          ctx.fillStyle = col; ctx.globalAlpha *= n.id === center ? 0.9 : 0.35;
          ctx.beginPath(); ctx.arc(x, y, r * 0.45, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = dim ? 0.3 : 1;
        }
        if (st.expanded.includes(n.id) && n.id !== center) {
          ctx.strokeStyle = 'rgba(52,211,153,.5)'; ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        }
        const showLabel = n.id === center || n.id === focus || r > 11 || st.zoom > 1.35 || H.labels.get(n.id);
        if (showLabel && !dim) {
          const l = H.labels.get(n.id);
          const m = H.tokenCached(n.id);
          const text = l ? l.name : m ? m.symbol : H.short(n.id, 4);
          ctx.font = `${n.id === center ? 600 : 500} 11px Inter, system-ui, sans-serif`;
          const tw = ctx.measureText(text).width;
          ctx.fillStyle = 'rgba(9,11,15,.85)';
          ctx.fillRect(x - tw / 2 - 5, y + r + 5, tw + 10, 16);
          ctx.fillStyle = l || m ? '#e9edf2' : '#9aa5b4';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(text, x, y + r + 13);
        }
        ctx.globalAlpha = 1;
      }
    }
    function loop(now) {
      if (!st.alive) return;
      step();
      draw(now);
      st.raf = requestAnimationFrame(loop);
    }
    st.raf = requestAnimationFrame(loop);

    function fit() {
      if (!st.nodes.size) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of st.nodes.values()) { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); maxX = Math.max(maxX, n.x); maxY = Math.max(maxY, n.y); }
      const w = maxX - minX + 120, h = maxY - minY + 120;
      st.zoom = Math.max(0.25, Math.min(2.2, Math.min(W_ / w, H_ / h)));
      st.panX = -((minX + maxX) / 2) * st.zoom; st.panY = -((minY + maxY) / 2) * st.zoom;
    }

    // ---------------------------------------------------------------- interaction
    const drag = { node: null, pan: false, x: 0, y: 0, moved: false };
    function pick(sx, sy) {
      const [wx, wy] = toWorld(sx, sy);
      let best = null, bd = Infinity;
      for (const n of st.nodes.values()) {
        const d = Math.hypot(n.x - wx, n.y - wy);
        const r = (n.r * Math.max(0.6, Math.min(1.5, st.zoom))) / st.zoom + 4 / st.zoom;
        if (d < r && d < bd) { best = n; bd = d; }
      }
      return best;
    }
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('mousedown', (e) => {
      const [x, y] = pos(e);
      const n = pick(x, y);
      drag.x = x; drag.y = y; drag.moved = false;
      if (n) drag.node = n; else drag.pan = true;
      cv.classList.add('dragging');
    });
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    function onMove(e) {
      if (!st.alive) return;
      const [x, y] = pos(e);
      if (drag.node) {
        const [wx, wy] = toWorld(x, y);
        drag.node.x = wx; drag.node.y = wy; drag.moved = true; st.alpha = Math.max(st.alpha, 0.3);
      } else if (drag.pan) {
        st.panX += x - drag.x; st.panY += y - drag.y; drag.x = x; drag.y = y; drag.moved = true;
      } else if (e.target === cv) {
        const n = pick(x, y);
        const id = n ? n.id : null;
        if (id !== st.hover) { st.hover = id; cv.style.cursor = id ? 'pointer' : 'grab'; }
      }
    }
    function onUp() {
      if (!st.alive) return;
      if (drag.node && !drag.moved) { st.sel = drag.node.id; side(); }
      else if (drag.pan && !drag.moved) { st.sel = null; side(); }
      drag.node = null; drag.pan = false;
      cv.classList.remove('dragging');
    }
    cv.addEventListener('dblclick', (e) => {
      const [x, y] = pos(e);
      const n = pick(x, y);
      if (n) { st.sel = n.id; side(); if (n.id === center || H.requireFull('Expanding nodes')) expand(n.id); }
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [x, y] = pos(e);
      const [wx, wy] = toWorld(x, y);
      st.zoom = Math.max(0.2, Math.min(4, st.zoom * Math.exp(-e.deltaY * 0.0015)));
      st.panX = x - W_ / 2 - wx * st.zoom; st.panY = y - H_ / 2 - wy * st.zoom;
    }, { passive: false });
    cv.addEventListener('mouseleave', () => { st.hover = null; });

    function side() {
      const el = H.$('#v-side', root);
      if (!st.sel || !st.nodes.has(st.sel)) { el.classList.add('hidden'); return; }
      const n = st.nodes.get(st.sel);
      const l = H.labels.get(n.id);
      const kind = n.id === center ? 'center' : st.kinds.get(n.id) || 'eoa';
      const links = st.edges.filter((e) => e.s === n.id || e.t === n.id).sort((a, b) => b.n - a.n).slice(0, 8);
      el.classList.remove('hidden');
      el.innerHTML = `
        <div style="padding:12px 14px;border-bottom:1px solid var(--line)" class="row">${H.avatar(n.id, 34)}<div style="min-width:0"><div style="font-weight:700">${l ? H.esc(l.name) : kind === 'contract' ? 'Contract' : kind === 'lp' ? 'Liquidity pair' : kind === 'burn' ? 'Burn address' : 'Wallet'}</div><div class="mono muted" style="font-size:11.5px">${H.short(n.id, 8)} ${H.copyBtn(n.id)}</div></div></div>
        <div style="padding:10px 14px" class="row"><span class="badge in">${n.inN} in</span><span class="badge out">${n.outN} out</span><span class="badge neutral">${kind}</span></div>
        <div style="padding:0 14px 10px" class="row">
          <button class="btn sm primary" id="vs-exp" ${st.expanded.includes(n.id) ? 'disabled' : ''}>${st.expanded.includes(n.id) ? 'Expanded' : 'Expand'}</button>
          <a class="btn sm" href="#/address/${n.id}">Profile</a>
          ${n.id !== center ? `<a class="btn sm ghost" href="#/visualizer/${n.id}">Re-center</a>` : ''}
          <button class="btn sm ghost" id="vs-lbl">Label</button>
        </div>
        <div style="border-top:1px solid var(--line)">${links.map((e) => {
          const other = e.s === n.id ? e.t : e.s;
          const out = e.s === n.id;
          const toks = [...e.tokens.entries()].slice(0, 2).map(([t, v]) => { const m = H.tokenCached(t); return m ? `${H.amt(v, m.decimals)} ${H.esc(m.symbol)}` : ''; }).join(', ');
          return `<div style="padding:8px 14px;border-bottom:1px solid var(--line)"><div class="row" style="justify-content:space-between"><span class="badge ${out ? 'out' : 'in'}">${out ? 'sent' : 'received'} ×${e.n}</span>${H.addr(other)}</div><div class="muted" style="font-size:11.5px;margin-top:3px">${toks}</div></div>`;
        }).join('') || '<div class="empty">No links in view.</div>'}</div>`;
      H.$('#vs-exp', el).onclick = () => H.requireFull('Expanding nodes') && expand(n.id).then(side);
      H.$('#vs-lbl', el).onclick = () => H.requireFull('Custom labels') && H.labelDialog(n.id);
    }

    const offLabels = H.on('labels', () => side());
    if (center) {
      H.$('#v-hint', root).innerHTML = `<div class="scanline"><span class="live-dot"></span>Loading transfers…</div>`;
      expand(center).then(() => { setTimeout(fit, 900); setTimeout(fit, 2200); }).catch((e) => { H.$('#v-hint', root).innerHTML = `<div class="notice err">${H.esc(e.message)}</div>`; });
    }

    return () => {
      st.alive = false; st.ctl.abort(); cancelAnimationFrame(st.raf); ro.disconnect(); offLabels();
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
    };
  };
})();
