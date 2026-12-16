/* HOODARCH core: utils, ABI helpers, RPC client, log scanner, token metadata, labels, UI helpers. */
(() => {
  'use strict';
  const H = (window.HA = window.HA || {});

  // ------------------------------------------------------------------ config (+ localhost dev overrides)
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.protocol === 'file:';
  H.isLocal = isLocal;
  const base = window.HOODARCH_CONFIG;
  let dev = {};
  if (isLocal) {
    try { dev = JSON.parse(localStorage.getItem('hoodarch:devConfig') || '{}'); } catch { dev = {}; }
  }
  const C = (H.C = {
    ...base,
    ...dev,
    CHAIN: { ...base.CHAIN, ...(dev.CHAIN || {}) },
    SCAN: { ...base.SCAN, ...(dev.SCAN || {}) },
  });
  H.devActive = Object.keys(dev).length > 0;

  // ------------------------------------------------------------------ constants
  H.T_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  H.T_ACCESS_BURN = '0x0cd0a046d80118a9d455576b11940c9c79079932eaec63e8522cbca3f255db60';
  H.T_ACCESS_GRANTED = '0xb4c6779ceb4a20f448e76a0e11f39bd183cff9c9dbac53df6bfcc202e2eb32f1';
  H.ZERO = '0x0000000000000000000000000000000000000000';
  H.DEAD = C.DEAD.toLowerCase();
  H.SEL = {
    name: '0x06fdde03', symbol: '0x95d89b41', decimals: '0x313ce567', totalSupply: '0x18160ddd',
    balanceOf: '0x70a08231', transfer: '0xa9059cbb', owner: '0x8da5cb5b', getOwner: '0x893d20e8',
    token0: '0x0dfe1681', token1: '0xd21220a7', getReserves: '0x0902f1ac', factory: '0xc45a0155',
    burnForAccess: '0x250746f7', hasAccess: '0x95a078e8', accessBurned: '0xf70f5c5b',
    totalBurned: '0xd89135cd', circulatingSupply: '0x9358928b',
  };
  // Selectors whose presence in bytecode is worth flagging in token analysis.
  H.RISKY = [
    { sel: '40c10f19', name: 'mint(address,uint256)', sev: 'high', tag: 'Mintable' },
    { sel: 'a0712d68', name: 'mint(uint256)', sev: 'high', tag: 'Mintable' },
    { sel: '8456cb59', name: 'pause()', sev: 'high', tag: 'Pausable' },
    { sel: 'f9f92be4', name: 'blacklist(address)', sev: 'high', tag: 'Blacklist' },
    { sel: '44337ea1', name: 'addToBlacklist(address)', sev: 'high', tag: 'Blacklist' },
    { sel: '153b0d1e', name: 'setBlacklist(address,bool)', sev: 'high', tag: 'Blacklist' },
    { sel: '9c0db5f3', name: 'setBots(address[],bool)', sev: 'high', tag: 'Blacklist' },
    { sel: '69fe0e2d', name: 'setFee(uint256)', sev: 'med', tag: 'Fee control' },
    { sel: 'c4081a4c', name: 'setTaxFee(uint256)', sev: 'med', tag: 'Fee control' },
    { sel: '0cc835a3', name: 'setBuyFee(uint256)', sev: 'med', tag: 'Fee control' },
    { sel: '8b4cee08', name: 'setSellFee(uint256)', sev: 'med', tag: 'Fee control' },
    { sel: '0b78f9c0', name: 'setFees(uint256,uint256)', sev: 'med', tag: 'Fee control' },
    { sel: '437823ec', name: 'excludeFromFee(address)', sev: 'low', tag: 'Fee exemptions' },
    { sel: 'ec28438a', name: 'setMaxTxAmount(uint256)', sev: 'med', tag: 'Max tx limit' },
    { sel: '5d0044ca', name: 'setMaxWallet(uint256)', sev: 'med', tag: 'Max wallet limit' },
    { sel: 'c2e5ec04', name: 'setTradingEnabled(bool)', sev: 'med', tag: 'Trading switch' },
    { sel: '8a8c523c', name: 'enableTrading()', sev: 'low', tag: 'Trading switch' },
    { sel: '3659cfe6', name: 'upgradeTo(address)', sev: 'high', tag: 'Upgradeable' },
    { sel: '4f1ef286', name: 'upgradeToAndCall(address,bytes)', sev: 'high', tag: 'Upgradeable' },
    { sel: 'f2fde38b', name: 'transferOwnership(address)', sev: 'info', tag: 'Ownable' },
  ];
  H.METHODS = {
    a9059cbb: 'transfer', '095ea7b3': 'approve', '23b872dd': 'transferFrom', ac9650d8: 'multicall', '5ae401dc': 'multicall',
    '3593564c': 'execute', '24856bc3': 'execute', '7ff36ab5': 'swapExactETHForTokens', '18cbafe5': 'swapExactTokensForETH',
    '38ed1739': 'swapExactTokensForTokens', d0e30db0: 'deposit', '2e1a7d4d': 'withdraw', '414bf389': 'exactInputSingle',
    '04e45aaf': 'exactInputSingle', c04b8d59: 'exactInput', f305d719: 'addLiquidityETH', e8e33700: 'addLiquidity',
    '02751cec': 'removeLiquidityETH', '40c10f19': 'mint', '42966c68': 'burn', a22cb465: 'setApprovalForAll',
    '42842e0e': 'safeTransferFrom', d505accf: 'permit', '4e71d92d': 'claim', a694fc3a: 'stake', '022c0d9f': 'swap',
    '82ad56cb': 'aggregate3', f6326fb3: 'depositETH', '7b3a3c8b': 'outboundTransfer', '25e16063': 'withdrawEth',
    '250746f7': 'burnForAccess',
  };
  /** Human label for a tx's calldata. */
  H.method = (tx) => {
    if (!tx.to) return 'Contract create';
    const inp = tx.input || tx.data || '0x';
    if (inp === '0x') return 'Transfer';
    const sel = inp.slice(2, 10);
    return H.METHODS[sel] || '0x' + sel;
  };
  /** Arbitrum internal / system transactions (type 0x6a etc.) are hidden from feeds. */
  H.isSystemTx = (tx) => /^0x6[a-f]$/i.test(tx.type || '') || (tx.from || '').toLowerCase() === '0x00000000000000000000000000000000000a4b05';
  H.EIP1967_IMPL = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

  // ------------------------------------------------------------------ small utils
  H.$ = (s, r = document) => r.querySelector(s);
  H.$$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  H.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  H.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  H.isAddr = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s || '').trim());
  H.isHash = (s) => /^0x[0-9a-fA-F]{64}$/.test(String(s || '').trim());
  H.short = (a, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : '');
  H.big = (h) => (h && h !== '0x' ? BigInt(h) : 0n);
  H.hex = (n) => '0x' + BigInt(n).toString(16);
  H.num = (h) => Number(H.big(h));
  H.pad32 = (hex) => String(hex).replace(/^0x/, '').padStart(64, '0');
  H.topicAddr = (a) => '0x' + H.pad32(a.toLowerCase());
  H.addrFromTopic = (t) => ('0x' + t.slice(-40)).toLowerCase();
  H.sameAddr = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

  const pow10 = (d) => 10n ** BigInt(d);
  H.formatUnits = (v, dec = 18, maxFrac = 4) => {
    v = BigInt(v);
    const neg = v < 0n; if (neg) v = -v;
    const p = pow10(dec);
    const whole = v / p;
    let frac = (v % p).toString().padStart(dec, '0').slice(0, maxFrac).replace(/0+$/, '');
    const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + w + (frac ? '.' + frac : '');
  };
  H.parseUnits = (s, dec = 18) => {
    s = String(s).trim().replace(/,/g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('Invalid amount');
    const [w, f = ''] = s.split('.');
    return BigInt(w) * pow10(dec) + BigInt((f + '0'.repeat(dec)).slice(0, dec) || '0');
  };
  /** BigInt amount → JS number (approx) for charts and compact display. */
  H.toFloat = (v, dec = 18) => {
    v = BigInt(v);
    const shift = Math.max(0, dec - 6);
    return Number(v / pow10(shift)) / 10 ** Math.min(dec, 6);
  };
  const cf = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  H.compact = (n) => (Math.abs(n) < 10000 ? nf.format(n) : cf.format(n));
  H.amt = (v, dec = 18) => {
    const f = H.toFloat(v, dec);
    if (f === 0 && BigInt(v) > 0n) return '<0.000001';
    if (Math.abs(f) < 1) return f.toPrecision(3).replace(/\.?0+$/, '');
    return H.compact(f);
  };
  H.pct = (n, d) => (d && d > 0n ? Number((BigInt(n) * 1000000n) / BigInt(d)) / 10000 : 0);
  H.fmtPct = (p) => (p >= 10 ? p.toFixed(1) : p >= 1 ? p.toFixed(2) : p >= 0.01 ? p.toFixed(3) : p > 0 ? '<0.01' : '0') + '%';
  H.ago = (ts) => {
    if (!ts) return '—';
    const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  };
  H.dateStr = (ts) => (ts ? new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '—');

  // ------------------------------------------------------------------ storage + events
  H.store = {
    get(k, d) { try { const v = localStorage.getItem('hoodarch:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('hoodarch:' + k, JSON.stringify(v)); } catch { /* quota */ } },
    del(k) { localStorage.removeItem('hoodarch:' + k); },
  };
  const bus = new EventTarget();
  H.on = (ev, fn) => { const h = (e) => fn(e.detail); bus.addEventListener(ev, h); return () => bus.removeEventListener(ev, h); };
  H.emit = (ev, detail) => bus.dispatchEvent(new CustomEvent(ev, { detail }));

  // ------------------------------------------------------------------ ABI helpers
  H.abi = {
    addr: (a) => H.pad32(a.toLowerCase()),
    uint: (n) => H.pad32(BigInt(n).toString(16)),
    word: (hex, i = 0) => (hex || '0x').slice(2 + i * 64, 2 + (i + 1) * 64),
    decUint: (hex, i = 0) => { const w = H.abi.word(hex, i); return w ? BigInt('0x' + w) : 0n; },
    decAddr: (hex, i = 0) => { const w = H.abi.word(hex, i); return w ? ('0x' + w.slice(24)).toLowerCase() : null; },
    decString(hex) {
      if (!hex || hex === '0x') return '';
      const body = hex.slice(2);
      try {
        if (body.length >= 128) {
          const off = Number(BigInt('0x' + body.slice(0, 64)));
          const len = Number(BigInt('0x' + body.slice(off * 2, off * 2 + 64)));
          if (off === 32 && len < 4096) return utf8(body.slice(off * 2 + 64, off * 2 + 64 + len * 2));
        }
      } catch { /* fall through */ }
      return utf8(body.slice(0, 64)).replace(/\0+$/, ''); // bytes32 tokens
    },
  };
  function utf8(hex) {
    const bytes = new Uint8Array((hex.match(/.{1,2}/g) || []).map((b) => parseInt(b, 16)));
    return new TextDecoder().decode(bytes).replace(/\0/g, '').trim();
  }

  // ------------------------------------------------------------------ RPC client
  class RpcError extends Error {
    constructor(msg, code, data) { super(msg); this.code = code; this.data = data; }
  }
  H.RpcError = RpcError;
  const isRevert = (e) => e && (e.code === 3 || /revert|invalid opcode|execution/i.test(e.message || ''));
  const isRangeErr = (e) => e && /range|too many|limit|exceed|10000|response size|timeout|block range|query returned/i.test(e.message || '');

  const rpc = (H.rpc = {
    idx: 0,
    inflight: 0,
    waiters: [],
    max: 6,
    stats: { ok: 0, fail: 0, last: null, via: null },
    urls() {
      const custom = H.store.get('rpcCustom', []).filter(Boolean);
      return [...new Set([...custom, ...C.RPC_URLS])];
    },
    async slot() {
      if (this.inflight < this.max) { this.inflight++; return; }
      await new Promise((r) => this.waiters.push(r));
      this.inflight++;
    },
    release() { this.inflight--; const w = this.waiters.shift(); if (w) w(); },
    /** True when the visitor added their own RPC endpoint in Settings. */
    hasCustom() { return H.store.get('rpcCustom', []).filter(Boolean).length > 0; },
    async post(url, body, timeout = 20000) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
        if (res.status === 429) throw Object.assign(new Error('rate limited'), { retry: true, rate: true });
        if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { retry: true });
        return await res.json();
      } catch (e) {
        if (e.name === 'AbortError') throw Object.assign(new Error('timeout'), { retry: true });
        if (e.retry) throw e;
        throw Object.assign(new Error('network: ' + e.message), { retry: true, net: true });
      } finally { clearTimeout(t); }
    },
    async walletCall(method, params) {
      const w = H.wallet;
      if (!C.USE_WALLET_RPC_FALLBACK || !w || !w.provider || w.chainId !== C.CHAIN.id) return undefined;
      try {
        const r = await w.provider.request({ method, params });
        this.stats.via = 'wallet';
        return { ok: true, result: r };
      } catch (e) {
        return { ok: false, error: new RpcError(e.message || String(e), e.code, e.data) };
      }
    },
    async call(method, params = []) {
      await this.slot();
      try {
        const urls = this.urls();
        let lastErr;
        for (let attempt = 0; attempt < urls.length * 2; attempt++) {
          const url = urls[this.idx % urls.length];
          try {
            const j = await this.post(url, { jsonrpc: '2.0', id: Date.now(), method, params });
            if (j.error) throw new RpcError(j.error.message || 'RPC error', j.error.code, j.error.data);
            this.stats.ok++; this.stats.last = url; this.stats.via = 'rpc';
            H.emit('rpc-status', { ok: true, url });
            return j.result;
          } catch (e) {
            lastErr = e;
            if (e instanceof RpcError) throw e; // node answered: do not rotate
            this.stats.fail++;
            this.idx++;
            if (e.rate) await H.sleep(600 * (attempt + 1));
          }
        }
        const w = await this.walletCall(method, params);
        if (w) { if (w.ok) { H.emit('rpc-status', { ok: true, url: 'wallet' }); return w.result; } throw w.error; }
        H.emit('rpc-status', { ok: false, error: lastErr && lastErr.message });
        throw lastErr || new Error('No RPC available');
      } finally { this.release(); }
    },
    /** JSON-RPC batch with automatic fallback to individual calls. Returns [{result}|{error}] in order. */
    async batch(calls) {
      if (!calls.length) return [];
      const parts = [];
      for (let i = 0; i < calls.length; i += 40) parts.push(calls.slice(i, i + 40));
      // parts go out in parallel (still capped by the request slots), not one after another
      return (await Promise.all(parts.map((part) => this.batchPart(part)))).flat();
    },
    async batchPart(part) {
      {
        let res = null;
        if (!this.noBatch) {
          await this.slot();
          try {
            const body = part.map((c, k) => ({ jsonrpc: '2.0', id: k + 1, method: c[0], params: c[1] }));
            const urls = this.urls();
            const j = await this.post(urls[this.idx % urls.length], body);
            if (Array.isArray(j)) {
              const byId = new Map(j.map((r) => [r.id, r]));
              res = part.map((_, k) => { const r = byId.get(k + 1); return r ? (r.error ? { error: new RpcError(r.error.message, r.error.code) } : { result: r.result }) : { error: new Error('missing') }; });
              if (res.every((r) => r.error && !isRevert(r.error))) res = null;
            } else this.noBatch = true;
          } catch (e) { if (!e.retry) this.noBatch = true; } finally { this.release(); }
        }
        if (!res) {
          res = await Promise.all(part.map((c) => this.call(c[0], c[1]).then((result) => ({ result }), (error) => ({ error }))));
        }
        return res;
      }
    },
  });

  // ------------------------------------------------------------------ eth helpers
  const eth = (H.eth = {
    blockNumber: async () => H.num(await rpc.call('eth_blockNumber')),
    block: (n, full = false) => rpc.call('eth_getBlockByNumber', [n === 'latest' ? 'latest' : H.hex(n), full]),
    balance: async (a) => H.big(await rpc.call('eth_getBalance', [a, 'latest'])),
    nonce: async (a) => H.num(await rpc.call('eth_getTransactionCount', [a, 'latest'])),
    code: (a, tag = 'latest') => rpc.call('eth_getCode', [a, tag]),
    storage: (a, slot) => rpc.call('eth_getStorageAt', [a, slot, 'latest']),
    gasPrice: async () => H.big(await rpc.call('eth_gasPrice')),
    chainId: async () => H.num(await rpc.call('eth_chainId')),
    tx: (h) => rpc.call('eth_getTransactionByHash', [h]),
    receipt: (h) => rpc.call('eth_getTransactionReceipt', [h]),
    call: (to, data, from) => rpc.call('eth_call', [from ? { to, data, from } : { to, data }, 'latest']),
    logs: (f) => rpc.call('eth_getLogs', [f]),
  });

  // ------------------------------------------------------------------ block timestamps
  const tsCache = new Map();
  let anchor = null; // {n, ts, n0, ts0}
  H.blockTimes = async (nums) => {
    const need = [...new Set(nums)].filter((n) => !tsCache.has(n)).slice(0, 60);
    if (need.length) {
      const res = await rpc.batch(need.map((n) => ['eth_getBlockByNumber', [H.hex(n), false]]));
      res.forEach((r, i) => { if (r.result) tsCache.set(need[i], H.num(r.result.timestamp)); });
    }
    return nums.map((n) => tsCache.get(n));
  };
  H.setAnchor = (n, ts) => { if (!anchor || n > anchor.n) anchor = { ...(anchor || { n0: n, ts0: ts }), n, ts }; tsCache.set(n, ts); };
  H.estTime = (n) => {
    if (tsCache.has(n)) return tsCache.get(n);
    if (!anchor) return null;
    const rate = anchor.n !== anchor.n0 ? (anchor.ts - anchor.ts0) / (anchor.n - anchor.n0) : 0.25;
    return Math.round(anchor.ts - (anchor.n - n) * Math.max(rate, 0.05));
  };
  H.initAnchor = async () => {
    const latest = await eth.block('latest');
    const n = H.num(latest.number), ts = H.num(latest.timestamp);
    const back = Math.max(0, n - 20000);
    const old = await eth.block(back).catch(() => null);
    anchor = { n, ts, n0: old ? back : n, ts0: old ? H.num(old.timestamp) : ts };
    tsCache.set(n, ts);
    return n;
  };

  // ------------------------------------------------------------------ adaptive log scanner
  /**
   * Scans eth_getLogs over [from, to] in adaptive chunks.
   * topicsList: array of topic filters; each chunk queries all of them (OR) and dedupes.
   * backward=true walks from `to` down to `from` (newest first).
   */
  H.scanLogs = async ({ address, topicsList = [null], from, to, backward = true, maxRequests = C.SCAN.maxRequests, onChunk, signal, chunk }) => {
    let size = chunk || C.SCAN.initialChunk;
    let hi = to, lo = from, req = 0, failsAtMin = 0;
    const seen = new Set();
    const logs = [];
    while ((backward ? hi >= from : lo <= to) && req < maxRequests) {
      if (signal && signal.aborted) break;
      const a = backward ? Math.max(from, hi - size + 1) : lo;
      const b = backward ? hi : Math.min(to, lo + size - 1);
      try {
        const parts = await Promise.all(topicsList.map((topics) => {
          const f = { fromBlock: H.hex(a), toBlock: H.hex(b) };
          if (address) f.address = address;
          if (topics) f.topics = topics;
          return eth.logs(f);
        }));
        req += topicsList.length;
        const fresh = [];
        for (const l of parts.flat()) {
          const k = l.transactionHash + ':' + l.logIndex;
          if (!seen.has(k)) { seen.add(k); fresh.push(l); }
        }
        fresh.sort((x, y) => H.num(y.blockNumber) - H.num(x.blockNumber) || H.num(y.logIndex) - H.num(x.logIndex));
        logs.push(...fresh);
        if (backward) hi = a - 1; else lo = b + 1;
        failsAtMin = 0;
        if (onChunk) onChunk(fresh, { a, b, req, done: backward ? hi < from : lo > to, size });
        if (fresh.length < 1500) size = Math.min(C.SCAN.maxChunk, size * 2);
        else if (fresh.length > 6000) size = Math.max(C.SCAN.minChunk, Math.floor(size / 2));
      } catch (e) {
        req++;
        if (e instanceof RpcError && !isRangeErr(e) && size <= C.SCAN.minChunk) throw e;
        const m = /\[\s*0x([0-9a-f]+)\s*,\s*0x([0-9a-f]+)\s*\]/i.exec(e.message || '');
        if (m) size = Math.max(C.SCAN.minChunk, parseInt(m[2], 16) - parseInt(m[1], 16) + 1);
        else size = Math.max(C.SCAN.minChunk, Math.floor(size / 4));
        if (size === C.SCAN.minChunk && ++failsAtMin > 3) throw e;
        await H.sleep(150);
      }
    }
    return {
      logs,
      requests: req,
      scannedFrom: backward ? hi + 1 : from,
      scannedTo: backward ? to : lo - 1,
      complete: backward ? hi < from : lo > to,
      nextChunk: size,
    };
  };

  /** Decodes ERC-20 Transfer logs (3 topics + 32-byte data); ignores ERC-721. */
  H.decodeTransfer = (l) => {
    if (!l.topics || l.topics.length !== 3 || l.topics[0] !== H.T_TRANSFER) return null;
    if (!l.data || l.data.length !== 66) return null;
    return {
      token: l.address.toLowerCase(),
      from: H.addrFromTopic(l.topics[1]),
      to: H.addrFromTopic(l.topics[2]),
      value: H.big(l.data),
      block: H.num(l.blockNumber),
      tx: l.transactionHash,
      logIndex: H.num(l.logIndex),
      ts: l.blockTimestamp ? H.num(l.blockTimestamp) : null,
    };
  };

  // ------------------------------------------------------------------ token metadata
  const tokCache = new Map(Object.entries(H.store.get('tokens', {})).map(([k, v]) => [k, { ...v, totalSupply: BigInt(v.totalSupply) }]));
  const saveTok = () => {
    const o = {};
    for (const [k, v] of tokCache) if (v) o[k] = { ...v, totalSupply: v.totalSupply.toString() };
    H.store.set('tokens', o);
  };
  let saveT = null;
  const saveTokSoon = () => { if (!saveT) saveT = setTimeout(() => { saveT = null; saveTok(); }, 1500); };
  const tokPending = new Map();
  /** Returns {address,name,symbol,decimals,totalSupply} or null if not an ERC-20. totalSupply refreshed each call when fresh=true. */
  const tokCalls = (addr) => [H.SEL.decimals, H.SEL.symbol, H.SEL.name, H.SEL.totalSupply].map((data) => ['eth_call', [{ to: addr, data }, 'latest']]);
  /** Parses the four tokCalls answers. Returns the token, null (not a token), or undefined (RPC trouble). */
  const tokFrom = (addr, r) => {
    if (r[0].error || !r[0].result || r[0].result === '0x' || r[3].error || !r[3].result || r[3].result === '0x') {
      if (r.some((x) => x.error && !isRevert(x.error))) return undefined;
      tokCache.set(addr, null); return null;
    }
    const dec = Number(H.abi.decUint(r[0].result));
    const t = {
      address: addr,
      decimals: dec > 77 ? 18 : dec,
      symbol: ((r[1].result && H.abi.decString(r[1].result)) || '???').slice(0, 24),
      name: ((r[2].result && H.abi.decString(r[2].result)) || 'Unknown token').slice(0, 64),
      totalSupply: H.abi.decUint(r[3].result),
    };
    const prev = tokCache.get(addr);
    const merged = prev ? { ...prev, ...t } : t;
    tokCache.set(addr, merged); saveTokSoon();
    return merged;
  };
  H.token = async (addr, fresh = false) => {
    addr = addr.toLowerCase();
    if (!fresh && tokCache.has(addr)) return tokCache.get(addr);
    if (tokPending.has(addr)) return tokPending.get(addr);
    const p = (async () => {
      const r = await rpc.batch(tokCalls(addr));
      const t = tokFrom(addr, r);
      if (t !== undefined) return t;
      // RPC unreachable (e.g. DNS-blocked network): fall back to the explorer API.
      if (!H.devActive) { const b = await H.bs.get('/tokens/' + addr); if (b && b.symbol != null) return H.bs.token(b); }
      throw r.find((x) => x.error).error;
    })();
    tokPending.set(addr, p);
    try { return await p; } finally { tokPending.delete(addr); }
  };
  H.tokenCached = (a) => tokCache.get(String(a).toLowerCase());
  H.tokens = async (addrs) => {
    const out = new Map();
    const uniq = [...new Set(addrs)];
    // unknown tokens: one combined batch (10 tokens per request) instead of one request per token
    const need = [...new Set(uniq.map((a) => String(a).toLowerCase()))].filter((a) => !tokCache.has(a) && !tokPending.has(a));
    if (need.length > 1) {
      const r = await rpc.batch(need.flatMap(tokCalls)).catch(() => null);
      if (r) need.forEach((a, i) => tokFrom(a, r.slice(i * 4, i * 4 + 4)));
    }
    await Promise.all(uniq.map(async (a) => { try { out.set(a, await H.token(a)); } catch { out.set(a, null); } }));
    return out;
  };
  H.balanceOf = async (token, who) => H.abi.decUint(await eth.call(token, H.SEL.balanceOf + H.abi.addr(who)));

  // ------------------------------------------------------------------ $HOODARCH access burns
  // Access = ACCESS_BURN_AMOUNT of $HOODARCH sent (in total) from a wallet to the burn address with a
  // plain ERC-20 transfer. The launchpad token has no burn hook, so the record is its Transfer log.
  H.SINKS = [H.DEAD, H.ZERO];
  const tokOf = (x) => String((x.token && (x.token.address_hash || x.token.address)) || '').toLowerCase();
  /**
   * Burn transfers of $HOODARCH, newest first: { list: [{ from, to, value, hash, block, ts }], complete }.
   * `from` narrows to one wallet. Explorer index first (fast, works where robinhood.com is DNS-filtered),
   * then a ranged RPC log scan. Burns this browser confirmed but the index has not caught up with are added.
   * Throws when no source answers.
   */
  H.hoodBurns = async (from, maxPages = 10) => {
    const t = C.TOKEN_ADDRESS.toLowerCase();
    from = from ? from.toLowerCase() : null;
    const out = new Map();
    const put = (k, b) => { if (!out.has(k)) out.set(k, b); };
    let ok = false, complete = true;
    if (await H.bs.available().catch(() => false)) {
      const paths = from ? [['/addresses/' + from + '/token-transfers', { type: 'ERC-20', filter: 'from', token: t }]]
        : H.SINKS.map((s) => ['/addresses/' + s + '/token-transfers', { type: 'ERC-20', filter: 'to', token: t }]);
      ok = true;
      for (const [path, q] of paths) {
        let next = null, i = 0;
        for (; i < maxPages; i++) {
          const r = await H.bs.get(path, { ...q, ...(next || {}) });
          if (!r) { ok = false; break; }
          for (const x of r.items || []) {
            const to = x.to && x.to.hash ? x.to.hash.toLowerCase() : '', fr = x.from && x.from.hash ? x.from.hash.toLowerCase() : '';
            if (!H.SINKS.includes(to) || (tokOf(x) && tokOf(x) !== t) || (from && fr !== from)) continue;
            put(String(x.transaction_hash).toLowerCase() + ':' + Number(x.log_index), { from: fr, to, value: BigInt((x.total && x.total.value) || 0), hash: String(x.transaction_hash).toLowerCase(), block: Number(x.block_number), ts: Math.floor(Date.parse(x.timestamp) / 1000) || null });
          }
          next = r.next_page_params;
          if (!next) break;
        }
        if (!ok) break;
        if (next && i >= maxPages) complete = false;
      }
    }
    if (!ok) {
      out.clear();
      try {
        const head = await eth.blockNumber();
        const scan = await H.scanLogs({ address: t, topicsList: [[H.T_TRANSFER, from ? '0x' + H.abi.addr(from) : null, H.SINKS.map((s) => '0x' + H.abi.addr(s))]], from: C.TOKEN_DEPLOY_BLOCK || 0, to: head, backward: true, maxRequests: 80 });
        for (const l of scan.logs) put(l.transactionHash.toLowerCase() + ':' + H.num(l.logIndex), { from: H.addrFromTopic(l.topics[1]), to: H.addrFromTopic(l.topics[2]), value: H.abi.decUint(l.data), hash: l.transactionHash.toLowerCase(), block: H.num(l.blockNumber), ts: null });
        ok = true; complete = scan.complete;
      } catch (e) {
        throw new Error('Could not read burns: the explorer and the RPC are both unreachable (' + (e.message || e) + ')');
      }
    }
    const locals = from ? [[from, H.store.get('burns:' + from, [])]] : Object.keys(localStorage).filter((k) => k.startsWith('hoodarch:burns:')).map((k) => [k.slice(15), H.store.get(k.slice(9), [])]);
    for (const [who, arr] of locals) for (const b of arr || []) put(b.key, { from: who, to: b.to, value: BigInt(b.value), hash: b.hash, block: b.block, ts: b.ts });
    return { list: [...out.values()].sort((a, b) => b.block - a.block), complete };
  };
  /** Total $HOODARCH a wallet has sent to the burn address. */
  H.burnedBy = async (acct) => (await H.hoodBurns(acct)).list.reduce((s, b) => s + b.value, 0n);
  /** Tokens held by the burn addresses, and total supply. */
  H.hoodSupply = async () => {
    const t = C.TOKEN_ADDRESS;
    const r = await H.rpc.batch([
      ['eth_call', [{ to: t, data: H.SEL.balanceOf + H.abi.addr(H.DEAD) }, 'latest']],
      ['eth_call', [{ to: t, data: H.SEL.balanceOf + H.abi.addr(H.ZERO) }, 'latest']],
      ['eth_call', [{ to: t, data: H.SEL.totalSupply }, 'latest']],
    ]);
    if (!r[2].result || r[2].result === '0x') throw (r[2].error || new Error('token unreachable'));
    return { burned: H.abi.decUint(r[0].result) + H.abi.decUint(r[1].result), supply: H.abi.decUint(r[2].result) };
  };
  H.balancesOf = async (token, holders) => {
    const r = await rpc.batch(holders.map((h) => ['eth_call', [{ to: token, data: H.SEL.balanceOf + H.abi.addr(h) }, 'latest']]));
    return r.map((x) => (x.result ? H.abi.decUint(x.result) : null));
  };

  // ------------------------------------------------------------------ Blockscout explorer API (primary indexed data on mainnet)
  const LP_RE = /pool|pair|\blp\b|amm|vault|router|swap/i;
  H.bs = {
    dead: false,
    checked: null,
    q: [],
    active: 0,
    lastAt: 0,
    url(path, params) {
      const u = new URL(C.BLOCKSCOUT_API + path);
      if (params) for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
      if (C.BLOCKSCOUT_API_KEY) u.searchParams.set('apikey', C.BLOCKSCOUT_API_KEY);
      return u.toString();
    },
    async slot() {
      while (this.active >= 3) await new Promise((r) => this.q.push(r));
      this.active++;
      const wait = this.lastAt + 130 - Date.now();
      if (wait > 0) await H.sleep(wait);
      this.lastAt = Date.now();
    },
    release() { this.active--; const n = this.q.shift(); if (n) n(); },
    /** GET with throttling (~7 req/s) and 429 retry. Returns parsed JSON or null. */
    async get(path, params) {
      if (this.dead || !C.BLOCKSCOUT_API) return null;
      for (let attempt = 0; attempt < 4; attempt++) {
        await this.slot();
        let r;
        try {
          const ctl = new AbortController();
          const t = setTimeout(() => ctl.abort(), 12000);
          r = await fetch(this.url(path, params), { signal: ctl.signal, headers: { accept: 'application/json' } });
          clearTimeout(t);
        } catch {
          this.release();
          if (attempt === 1) { this.dead = true; return null; }
          continue;
        }
        this.release();
        if (r.status === 429) { await H.sleep(Math.min(4000, Number(r.headers.get('x-ratelimit-reset')) || 900) + attempt * 400); continue; }
        if (r.status === 403 || r.status === 402) { this.dead = true; return null; }
        if (!r.ok) return null;
        try { return await r.json(); } catch { return null; }
      }
      return null;
    },
    /** True when the explorer API serves this chain (never in localhost dev overrides). */
    available() {
      if (H.devActive || !C.BLOCKSCOUT_API) return Promise.resolve(false);
      if (!this.checked) this.checked = this.get('/stats').then((r) => { this.stats = r; return !!r; });
      return this.checked;
    },
    /** Follows next_page_params up to `pages` pages. */
    async pages(path, params = {}, pages = 1, from = null) {
      let next = from, items = [];
      for (let i = 0; i < pages; i++) {
        const r = await this.get(path, { ...params, ...(next || {}) });
        if (!r) break;
        items = items.concat(r.items || []);
        next = r.next_page_params || null;
        if (!next) break;
      }
      return { items, next };
    },
    addr(o) {
      if (!o || !o.hash) return null;
      const a = o.hash.toLowerCase();
      const tags = (o.metadata && o.metadata.tags) || [];
      const tag = tags.find((t) => t.tagType === 'name') || tags.find((t) => t.tagType === 'generic' || t.tagType === 'classifier');
      const pub = (o.public_tags || [])[0];
      const name = o.name || (pub && (pub.display_name || pub.label)) || (tag && tag.name) || o.ens_domain_name;
      if (name) H.labels.auto_(a, String(name).slice(0, 48), o.is_contract ? (LP_RE.test(name) ? 'lp' : 'contract') : 'entity');
      if (o.is_contract) H.contractSet.add(a);
      if (o.is_scam) H.labels.auto_(a, 'Flagged scam', 'burn');
      return a;
    },
    token(t) {
      if (!t) return null;
      const address = (t.address_hash || t.address || '').toLowerCase();
      if (!address) return null;
      const prev = tokCache.get(address) || {};
      const tok = {
        ...prev,
        address,
        name: (t.name || prev.name || 'Unknown token').slice(0, 64),
        symbol: (t.symbol || prev.symbol || '???').slice(0, 24),
        decimals: t.decimals != null ? Number(t.decimals) : prev.decimals ?? 18,
        totalSupply: t.total_supply != null ? BigInt(t.total_supply) : prev.totalSupply ?? 0n,
        price: t.exchange_rate != null ? Number(t.exchange_rate) : prev.price ?? null,
        icon: t.icon_url || prev.icon || null,
        holders: t.holders_count != null ? Number(t.holders_count) : prev.holders ?? null,
        mcap: t.circulating_market_cap != null ? Number(t.circulating_market_cap) : prev.mcap ?? null,
        vol24: t.volume_24h != null ? Number(t.volume_24h) : prev.vol24 ?? null,
        at: Date.now(),
      };
      tokCache.set(address, tok);
      saveTokSoon();
      return tok;
    },
    /** Blockscout token-transfer item → HOODARCH transfer shape. */
    transfer(it) {
      if (!it || !it.token || !it.total || it.total.value == null || !it.from || !it.to) return null;
      const tok = this.token(it.token);
      return {
        token: tok.address,
        from: this.addr(it.from),
        to: this.addr(it.to),
        value: BigInt(it.total.value),
        block: Number(it.block_number),
        tx: it.transaction_hash || it.tx_hash,
        logIndex: Number(it.log_index || 0),
        ts: it.timestamp ? Math.floor(Date.parse(it.timestamp) / 1000) : null,
      };
    },
  };
  H.contractSet = new Set();

  // ------------------------------------------------------------------ Locksley tools (OffRouter)
  /** Calls one Locksley tool. Resolves to its `result` object, or null when the tool is off or fails. */
  H.locksley = {
    cache: new Map(),
    on: () => !!C.LOCKSLEY_TOOLS,
    tool(name, args = {}) {
      if (!C.LOCKSLEY_TOOLS) return Promise.resolve(null);
      const key = name + JSON.stringify(args);
      const hit = this.cache.get(key);
      if (hit && Date.now() - hit.at < 60e3) return hit.p;
      const p = (async () => {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 12000);
        try {
          const r = await fetch(`${C.LOCKSLEY_TOOLS}/${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args), signal: ctl.signal });
          if (!r.ok) return null; // includes 402: HOODARCH never pays for a lookup
          const j = await r.json();
          return j && j.result != null ? j.result : null;
        } catch { return null; } finally { clearTimeout(t); }
      })();
      this.cache.set(key, { at: Date.now(), p });
      return p;
    },
    ok: (r) => !!r && typeof r === 'object' && !r.error,
    launchpad: (s) => String(s || '').replace(/-v(\d+)$/i, ' v$1').replace(/^./, (c) => c.toUpperCase()),
    age: (min) => (min == null ? '—' : min < 60 ? Math.round(min) + 'm' : min < 2880 ? (min / 60).toFixed(1) + 'h' : (min / 1440).toFixed(1) + 'd'),
  };
  /** USD value of a raw token amount when the explorer knows the price. */
  H.usdOf = (v, tok) => (tok && tok.price ? H.toFloat(v, tok.decimals) * tok.price : null);
  H.fmtUsd = (n) => {
    if (n == null || !isFinite(n)) return '—';
    if (n === 0) return '$0';
    if (n < 0.01) return '<$0.01';
    if (n < 1000) return '$' + n.toFixed(2);
    return '$' + cf.format(n);
  };
  H.fmtPrice = (p) => (p == null ? '—' : p >= 1 ? '$' + nf.format(p) : '$' + Number(p).toPrecision(3));

  // ------------------------------------------------------------------ labels
  const BUILTIN = {
    [H.ZERO]: { name: 'Null Address', type: 'burn' },
    [H.DEAD]: { name: 'Burn Address', type: 'burn' },
    '0x0000000000000000000000000000000000000064': { name: 'ArbSys Precompile', type: 'system' },
    '0x000000000000000000000000000000000000006e': { name: 'ArbRetryableTx Precompile', type: 'system' },
    '0x000000000000000000000000000000000000006c': { name: 'ArbGasInfo Precompile', type: 'system' },
    '0x0000000000000000000000000000000000000070': { name: 'ArbOwner Precompile', type: 'system' },
    '0x00000000000000000000000000000000000a4b05': { name: 'ArbOS', type: 'system' },
  };
  if (C.DEPLOYER) BUILTIN[C.DEPLOYER.toLowerCase()] = { name: 'HOODARCH Deployer', type: 'team' };
  if (C.TOKEN_ADDRESS) BUILTIN[C.TOKEN_ADDRESS.toLowerCase()] = { name: 'HOODARCH Token', type: 'token' };
  H.labels = {
    custom: H.store.get('labels', {}),
    auto: {},
    get(a) {
      if (!a) return null;
      a = a.toLowerCase();
      return this.custom[a] || BUILTIN[a] || this.auto[a] || null;
    },
    set(a, name, type = 'custom') {
      a = a.toLowerCase();
      if (!name) delete this.custom[a]; else this.custom[a] = { name: String(name).slice(0, 48), type };
      H.store.set('labels', this.custom);
      H.emit('labels');
    },
    auto_(a, name, type) { a = a.toLowerCase(); if (!this.custom[a] && !BUILTIN[a]) this.auto[a] = { name, type }; },
    export() { return JSON.stringify(this.custom, null, 2); },
    import(json) {
      const o = JSON.parse(json);
      let n = 0;
      for (const [k, v] of Object.entries(o)) if (H.isAddr(k) && v && v.name) { this.custom[k.toLowerCase()] = { name: String(v.name).slice(0, 48), type: v.type || 'custom' }; n++; }
      H.store.set('labels', this.custom); H.emit('labels');
      return n;
    },
  };

  // ------------------------------------------------------------------ UI helpers
  H.explorer = (kind, v) => `${C.CHAIN.explorer}/${kind}/${v}`;
  /** Deterministic gradient avatar for an address. */
  H.avatar = (a, size = 28) => {
    const h = (a || '0x0').toLowerCase().slice(2);
    const h1 = parseInt(h.slice(0, 6), 16) % 360, h2 = (h1 + 40 + (parseInt(h.slice(6, 8), 16) % 80)) % 360;
    const id = 'g' + h.slice(0, 10);
    const cells = [];
    for (let i = 0; i < 9; i++) {
      if (parseInt(h[10 + i], 16) % 2) { const x = i % 3, y = Math.floor(i / 3); cells.push(`<rect x="${4 + x * 7}" y="${4 + y * 7}" width="6" height="6" rx="1" fill="rgba(0,0,0,.28)"/>`); }
    }
    return `<svg class="avatar" width="${size}" height="${size}" viewBox="0 0 29 29" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h1} 70% 52%)"/><stop offset="1" stop-color="hsl(${h2} 75% 38%)"/></linearGradient></defs><rect width="29" height="29" rx="7" fill="url(#${id})"/>${cells.join('')}</svg>`;
  };
  H.copyBtn = (v) => `<button class="icon-btn copy" data-copy="${H.esc(v)}" title="Copy" aria-label="Copy"><svg viewBox="0 0 24 24" width="13" height="13"><path fill="currentColor" d="M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h3Zm2 0h4a2 2 0 0 1 2 2v4h3V5h-9v3Zm-5 2v9h9v-9H5Z"/></svg></button>`;
  /** Address chip: label (if any) + short address, linking to the profiler. */
  H.addr = (a, opt = {}) => {
    if (!a) return '<span class="muted">—</span>';
    const l = H.labels.get(a);
    const cls = l ? ' t-' + H.esc(l.type) : '';
    const name = l ? `<span class="lbl${cls}">${H.esc(l.name)}</span>` : '';
    const s = opt.full ? a : H.short(a, opt.n || 4);
    return `<span class="addr-chip"><a class="addr" href="#/address/${a}" title="${a}">${name}<span class="mono">${s}</span></a>${opt.copy ? H.copyBtn(a) : ''}</span>`;
  };
  const okIcon = (u) => typeof u === 'string' && /^https:\/\/[^\s"'<>\\]+$/.test(u);
  H.tok = (t) => {
    if (!t) return '<span class="muted">?</span>';
    const ico = okIcon(t.icon)
      ? `<img class="tok-ico" src="${H.esc(t.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
      : H.logos.on() ? `<span class="tok-ico-slot" data-logo="${t.address}"></span>` : '';
    return `<a class="tok" href="#/token/${t.address}" title="${H.esc(t.name)}">${ico}${H.esc(t.symbol)}</a>`;
  };
  /** Big token/entity mark: explorer or GMGN logo when known, generated avatar otherwise. */
  H.tokenMark = (addr, size = 56) => {
    const t = H.tokenCached(addr);
    if (t && okIcon(t.icon)) return `<span class="logo-slot" style="width:${size}px;height:${size}px"><img class="ent-ico" src="${H.esc(t.icon)}" width="${size}" height="${size}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(document.createRange().createContextualFragment(HA.avatar('${addr}', ${size})))"></span>`;
    return `<span class="logo-slot" style="width:${size}px;height:${size}px" ${H.logos.on() ? `data-logo="${addr}" data-size="${size}"` : ''}>${H.avatar(addr, size)}</span>`;
  };

  // ------------------------------------------------------------------ logos (explorer → GMGN → avatar)
  H.logos = {
    mem: H.store.get('logos', {}), // addr -> [url | '', savedAt]
    q: [], busy: 0, waiting: new Map(), off: false, t: null,
    on() { return !!C.LOGO_API && !this.off && !H.devActive; },
    cached(a) {
      const e = this.mem[a];
      if (!e) return undefined;
      return Date.now() - e[1] < (e[0] ? 7 : 1) * 864e5 ? e[0] : undefined;
    },
    put(a, url) {
      this.mem[a] = [url, Date.now()];
      if (url) { const t = tokCache.get(a); if (t && !okIcon(t.icon)) { t.icon = url; t.iconSrc = 'gmgn'; saveTokSoon(); } }
      clearTimeout(this.t);
      this.t = setTimeout(() => {
        const keep = Object.entries(this.mem).sort((x, y) => y[1][1] - x[1][1]).slice(0, 3000);
        this.mem = Object.fromEntries(keep);
        H.store.set('logos', this.mem);
      }, 1500);
    },
    /** Resolves to an https logo URL or '' (none). Two lookups at a time; the edge cache does the rest. */
    resolve(a) {
      a = String(a).toLowerCase();
      const c = this.cached(a);
      if (c !== undefined) return Promise.resolve(c);
      if (this.waiting.has(a)) return this.waiting.get(a);
      const p = new Promise((done) => { this.q.push([a, done]); this.pump(); });
      this.waiting.set(a, p);
      return p;
    },
    async pump() {
      while (this.busy < 2 && this.q.length) {
        const [a, done] = this.q.shift();
        this.busy++;
        let url = '';
        try {
          if (!this.on()) throw new Error('off');
          const r = await fetch(C.LOGO_API + '?address=' + a, { headers: { accept: 'application/json' } });
          if (r.status === 404 || r.status === 503) { const j = await r.json().catch(() => ({})); if (r.status === 404 || j.error === 'not_configured') this.off = true; throw new Error('unavailable'); }
          if (!r.ok) throw new Error('http ' + r.status);
          const j = await r.json();
          url = okIcon(j.logo) ? j.logo : '';
          this.put(a, url);
        } catch { /* leave uncached; try again on a later page view */ }
        this.busy--;
        this.waiting.delete(a);
        done(url);
        await H.sleep(120);
      }
    },
    /** Fills [data-logo] slots inside `root` with logos as they resolve. */
    hydrate(root) {
      if (!this.on()) return;
      const els = root.matches && root.matches('[data-logo]') ? [root] : [];
      if (root.querySelectorAll) els.push(...root.querySelectorAll('[data-logo]'));
      for (const el of els) {
        if (el.dataset.logoDone) continue;
        el.dataset.logoDone = '1';
        this.resolve(el.dataset.logo).then((url) => {
          if (!url || !el.isConnected) return;
          const img = new Image();
          img.alt = ''; img.referrerPolicy = 'no-referrer';
          img.onload = () => {
            if (!el.isConnected) return;
            if (el.classList.contains('tok-ico-slot')) { img.className = 'tok-ico'; el.replaceWith(img); }
            else { img.className = 'ent-ico'; img.width = img.height = Number(el.dataset.size) || 56; el.replaceChildren(img); }
          };
          img.src = url;
        });
      }
    },
  };
  if (typeof MutationObserver !== 'undefined') {
    // MutationObserver callbacks are already batched per task, so slots are filled right away.
    const mo = new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) H.logos.hydrate(n);
    });
    const start = () => mo.observe(document.body, { childList: true, subtree: true });
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  }
  H.txLink = (h) => `<a class="mono dim-link" href="#/tx/${h}" title="${h}">${H.short(h, 5)}</a>`;
  H.blockLink = (n) => `<a class="mono dim-link" href="#/block/${n}">${Number(n).toLocaleString('en-US')}</a>`;

  H.toast = (msg, kind = 'info', ms = 4200) => {
    let wrap = H.$('#toasts');
    if (!wrap) { wrap = document.createElement('div'); wrap.id = 'toasts'; document.body.appendChild(wrap); }
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.innerHTML = msg;
    wrap.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    navigator.clipboard.writeText(b.dataset.copy).then(() => H.toast('Copied to clipboard', 'ok', 1500), () => H.toast('Copy failed', 'err'));
  });

  // ------------------------------------------------------------------ SVG mini charts
  H.donut = (segs, size = 150, stroke = 18) => {
    const total = segs.reduce((s, x) => s + x.v, 0) || 1;
    const r = (size - stroke) / 2, c = 2 * Math.PI * r;
    let off = 0;
    const arcs = segs.map((s) => {
      const len = (s.v / total) * c;
      const el = `<circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${s.color}" stroke-width="${stroke}" stroke-dasharray="${Math.max(0, len - 1.5)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size / 2} ${size / 2})"><title>${H.esc(s.label)}: ${s.v.toFixed(2)}%</title></circle>`;
      off += len;
      return el;
    });
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="rgba(255,255,255,.05)" stroke-width="${stroke}"/>${arcs.join('')}</svg>`;
  };
  /** Mirrored in/out bar chart. series: [{in, out, label}] */
  H.flowBars = (series, w = 720, h = 180) => {
    const max = Math.max(1, ...series.map((s) => Math.max(s.in, s.out)));
    const bw = w / Math.max(1, series.length), mid = h / 2;
    const bars = series.map((s, i) => {
      const x = i * bw + 1, bwi = Math.max(1, bw - 2);
      const hi = (s.in / max) * (mid - 6), ho = (s.out / max) * (mid - 6);
      return `<g><title>${H.esc(s.label)} — in ${s.in}, out ${s.out}</title><rect x="${x}" y="${mid - hi}" width="${bwi}" height="${hi}" fill="var(--green)" opacity=".7"/><rect x="${x}" y="${mid}" width="${bwi}" height="${ho}" fill="var(--red)" opacity=".6"/></g>`;
    });
    return `<svg class="flowbars" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" width="100%" height="${h}"><line x1="0" x2="${w}" y1="${mid}" y2="${mid}" stroke="rgba(255,255,255,.12)"/>${bars.join('')}</svg>`;
  };
  H.spark = (vals, w = 120, h = 28) => {
    if (!vals.length) return '';
    const max = Math.max(...vals), min = Math.min(...vals), span = max - min || 1;
    const pts = vals.map((v, i) => `${(i / Math.max(1, vals.length - 1)) * w},${h - 2 - ((v - min) / span) * (h - 4)}`).join(' ');
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="var(--bar)" stroke-width="1.3"/></svg>`;
  };
})();
