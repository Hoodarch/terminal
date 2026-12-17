// Token screening for the X bot and /api/x-card: indicators from data that is reachable server-side,
// one screening score, and a 1200x675 PNG card. Nothing is guessed: an indicator without data is "n/a"
// and is left out of the score.
//
// Sources: Robinhood Chain RPC (code, owner(), EIP-1967 slot, name/symbol, a simulated transfer with an
// eth_call state override) and OffRouter's Locksley tools (get_token, check_token_risk, check_tech).
// Holder concentration and LP have no server-side source (the Blockscout API refuses server requests).
const { keccak256, encodeAbiParameters } = require('viem');
const { kv, kvCfg, rpc, ethCall, RevertError, pad, short } = require('./kv');

const TOOLS = 'https://offrouter.org/v1/locksley/tools';
const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const ZERO32 = /^0x0*$/;

// ------------------------------------------------------------------ scoring (documented in README)
// Each indicator is pass (1), warn (0.5) or fail (0); the score is the weighted share, 0–100.
// n/a indicators are left out. Fewer than 4 scored indicators: no score. "Contract code" is shown, not scored.
// Caps: a failed transfer simulation caps the score at 20, a "high" rug-risk check at 30, a likely LARP at 40.
// Bands: 75+ Solid, 50–74 Mixed, under 50 Weak.
const WEIGHTS = { launch: 1, age: 1, buyers: 2, flow: 1, price: 2, dev: 1.5, rug: 2, tech: 2, transfer: 1.5, owner: 0.5, proxy: 0.5, holders: 1.5, code: 0 };
const VALUE = { pass: 1, warn: 0.5, fail: 0 };
function scoreOf(inds) {
  const scored = inds.filter((i) => i.status !== 'na' && WEIGHTS[i.key]);
  if (scored.length < 4) return { score: null, band: 'n/a', scored: scored.length };
  const w = scored.reduce((a, i) => a + WEIGHTS[i.key], 0);
  let score = Math.round((100 * scored.reduce((a, i) => a + WEIGHTS[i.key] * VALUE[i.status], 0)) / w);
  const get = (k) => inds.find((i) => i.key === k);
  if (get('transfer') && get('transfer').status === 'fail') score = Math.min(score, 20);
  if (get('rug') && get('rug').status === 'fail') score = Math.min(score, 30);
  if (get('tech') && get('tech').status === 'fail') score = Math.min(score, 40);
  return { score, band: score >= 75 ? 'Solid' : score >= 50 ? 'Mixed' : 'Weak', scored: scored.length };
}

// ------------------------------------------------------------------ data
async function tool(name, args) {
  try {
    const r = await fetch(`${TOOLS}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(12000) });
    if (!r.ok) return null;
    const j = await r.json();
    const res = j && j.result;
    return res && typeof res === 'object' && !res.error ? res : null;
  } catch { return null; }
}
function decString(hex) {
  if (!hex || hex === '0x') return '';
  const b = hex.slice(2);
  try {
    if (b.length >= 128) { const len = parseInt(b.slice(64, 128), 16); return Buffer.from(b.slice(128, 128 + len * 2), 'hex').toString('utf8'); }
    return Buffer.from(b, 'hex').toString('utf8').replace(/\0+$/, '');
  } catch { return ''; }
}
const opt = (p) => p.then((v) => ({ v }), (e) => ({ e, revert: e instanceof RevertError }));

/**
 * Simulates a wallet-to-wallet transfer: gives a fresh address a balance through an eth_call state override
 * (balances mapping found by probing the usual slots: 0–9 and the OpenZeppelin v5 namespaced slot),
 * then calls transfer() from it. ok: true/false, or null when the balance slot could not be found.
 */
async function simulateTransfer(addr) {
  const sender = '0x00000000000000000000000000000000000a11ce';
  const to = '0x00000000000000000000000000000000000b0b00';
  const amt = 10n ** 27n;
  const hex = '0x' + amt.toString(16).padStart(64, '0');
  const slots = [...Array(10).keys()].map(BigInt).concat([0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00n]);
  const ovFor = (s) => ({ [addr]: { stateDiff: { [keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [sender, s]))]: hex } } });
  const probes = await Promise.all(slots.map((s) => opt(ethCall(addr, '0x70a08231' + pad(sender), undefined, ovFor(s)))));
  const i = probes.findIndex((p) => p.v && p.v !== '0x' && BigInt(p.v) === amt);
  if (i < 0) return null;
  const r = await opt(ethCall(addr, '0xa9059cbb' + pad(to) + (amt / 1000n).toString(16).padStart(64, '0'), sender, ovFor(slots[i])));
  if (r.revert) return { ok: false, note: 'transfer reverts' };
  if (r.e) return null;
  return { ok: r.v === '0x' || (r.v && BigInt(r.v) !== 0n), note: r.v && r.v !== '0x' && BigInt(r.v) === 0n ? 'transfer returns false' : 'wallet transfer OK' };
}

const PADS = { 'pons-v3': 'Pons v3', 'pons-v2': 'Pons v2', pons: 'Pons' };
const age = (m) => (m < 60 ? Math.round(m) + 'm' : m < 1440 ? (m / 60).toFixed(1) + 'h' : (m / 1440).toFixed(1) + 'd');
const num = (v) => Number(v).toLocaleString('en-US');
const usd = (v) => '$' + (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : Number(v).toFixed(0));
const clean = (s, n) => String(s || '').replace(/[^\x20-\x7EÀ-ɏ]/g, '').replace(/[@#]/g, '').trim().slice(0, n);

// quote tokens of Robinhood Chain pools: a pool address resolves to its other token
const QUOTES = new Set(['0x0bd7d308f8e1639fab988df18a8011f41eacad73', '0x5fc5360d0400a0fd4f2af552add042d716f1d168']); // WETH, USDG
const word = (v) => (v && /^0x[0-9a-fA-F]{64}$/.test(v) ? '0x' + v.slice(-40).toLowerCase() : null);

/** For an address that is not an ERC-20 but a pool (token0/token1), the launched token of that pool. */
async function poolToken(addr) {
  const [t0, t1] = await Promise.all([opt(ethCall(addr, '0x0dfe1681')), opt(ethCall(addr, '0xd21220a7'))]);
  const a = word(t0.v), b = word(t1.v);
  if (!a || !b) return null;
  if (QUOTES.has(a) && !QUOTES.has(b)) return b;
  if (QUOTES.has(b) && !QUOTES.has(a)) return a;
  return null;
}

// Tech claims: words that mean the token says it is a product, not only a meme.
const TECH_RE = /\b(ai|agents?|agentic|protocol|infra(structure)?|platform|terminal|intelligence|app|bot|gpu|compute|layer|sdk|api|tools?|analytics|defi|vaults?|oracle|bridge|dex|exchange|engine|network|models?|llm|zk|privacy|quantum|settlement|payments?|launchpad|staking|yield|gaming|game|wallet|scanner|automation|onchain|on-chain)\b/i;

/**
 * LARP check from Locksley check_tech. n/a when no tech is claimed (a meme is not punished for having no code).
 * fail = negative evidence (a claim contradicted, the site down, the app broken); pass = positive evidence
 * (a working app, active code or a supported claim); warn = tech claimed with no evidence either way.
 */
function techVerdict(tech) {
  if (!tech) return null;
  const w = tech.website || {}, g = tech.github || {}, c = tech.contract || {};
  const checked = Array.isArray(tech.claims_checked) ? tech.claims_checked : [];
  const claims = [].concat(tech.claims || [], checked.map((x) => x && x.claim)).filter(Boolean).join(' ');
  const code = g.exists && !/no public repo/i.test(g.note || '') && (g.commits_30d == null || g.commits_30d > 0);
  const claimsTech = TECH_RE.test(claims) || w.kind === 'app' || !!g.exists;
  if (!claimsTech) return { status: 'na', value: 'no tech claimed' };
  if (checked.some((x) => x && x.evidence === 'contradicted')) return { status: 'fail', value: 'likely LARP · claim contradicted' };
  if (w.url && w.loads === false) return { status: 'fail', value: 'likely LARP · site down' };
  if (w.app_works === false) return { status: 'fail', value: 'likely LARP · app broken' };
  if (w.app_works === true) return { status: 'pass', value: 'real · app works' };
  if (code) return { status: 'pass', value: 'real · active code' };
  if (checked.some((x) => x && (x.evidence === 'supported' || x.evidence === 'verified'))) return { status: 'pass', value: 'real · claim supported' };
  if (c.source_verified === true) return { status: 'warn', value: 'unproven · source verified' };
  return { status: 'warn', value: 'unproven · no app or code' };
}

/** The evidence behind the tech verdict, kept small for the cache and the /larp reply. */
function techFacts(tech) {
  if (!tech) return null;
  const w = tech.website || {}, g = tech.github || {}, c = tech.contract || {};
  const claims = (Array.isArray(tech.claims_checked) ? tech.claims_checked : []).filter((x) => x && x.claim).slice(0, 4)
    .map((x) => ({ claim: clean(x.claim, 40), evidence: clean(x.evidence, 14).toLowerCase() }));
  const none = !g.exists || /no public repo/i.test(g.note || '');
  return {
    site: w.url ? { loads: w.loads == null ? null : !!w.loads, app: w.app_works == null ? null : !!w.app_works } : null,
    code: none ? { none: true } : { none: false, commits: g.commits_30d == null ? null : Number(g.commits_30d), fork: !!g.forked_from },
    verified: c.source_verified == null ? null : !!c.source_verified,
    claims,
  };
}

async function screenFresh(addr, depth = 0) {
  const [code, nm, sym, tok, risk, tech] = await Promise.all([
    opt(rpc('eth_getCode', [addr, 'latest'])),
    opt(ethCall(addr, '0x06fdde03')), opt(ethCall(addr, '0x95d89b41')),
    tool('get_token', { address: addr }), tool('check_token_risk', { address: addr }), tool('check_tech', { address: addr }),
  ]);
  const s = { addr, at: new Date().toISOString(), contract: code.v ? code.v !== '0x' : null };
  s.name = clean(decString(nm.v) || (tok && tok.name), 32);
  s.symbol = clean(decString(sym.v) || (tok && tok.ticker), 16).replace(/\s+/g, '');
  if (s.contract === false) return { ...s, indicators: [], score: null, band: 'n/a', scored: 0 };
  // name() and symbol() both revert and Locksley does not know it: not an ERC-20. A pool resolves to its token.
  if (s.contract && nm.revert && sym.revert && !tok) {
    const t = depth === 0 ? await poolToken(addr).catch(() => null) : null;
    if (t) return { ...(await screenFresh(t, 1)), via: addr };
    return { ...s, notToken: true, indicators: [], score: null, band: 'n/a', scored: 0 };
  }

  const [owner, impl, sim] = await Promise.all([
    opt(ethCall(addr, '0x8da5cb5b')), opt(rpc('eth_getStorageAt', [addr, IMPL_SLOT, 'latest'])), simulateTransfer(addr).catch(() => null),
  ]);
  const L = [];
  const add = (key, label, status, value) => L.push({ key, label, status, value });
  const na = (key, label) => add(key, label, 'na', 'n/a');

  if (tok && (tok.launchpad || tok.bonded != null)) add('launch', 'Launch', tok.bonded ? 'pass' : 'warn', [PADS[tok.launchpad] || clean(tok.launchpad, 14) || null, tok.bonded == null ? null : tok.bonded ? 'bonded' : 'on curve'].filter(Boolean).join(' · '));
  else na('launch', 'Launch');
  if (tok && tok.age_minutes != null) add('age', 'Age', tok.age_minutes >= 60 ? 'pass' : 'warn', age(tok.age_minutes));
  else na('age', 'Age');
  if (tok && tok.unique_buyers != null) add('buyers', 'Unique buyers', tok.unique_buyers >= 250 ? 'pass' : tok.unique_buyers >= 50 ? 'warn' : 'fail', num(tok.unique_buyers));
  else na('buyers', 'Unique buyers');
  if (tok && tok.buys != null && tok.sells != null && tok.buys + tok.sells > 0) {
    const r = tok.sells ? tok.buys / tok.sells : Infinity;
    add('flow', 'Buys / sells', r >= 1 ? 'pass' : r >= 0.6 ? 'warn' : 'fail', `${num(tok.buys)} / ${num(tok.sells)}`);
  } else na('flow', 'Buys / sells');
  if (tok && tok.price_change_pct != null) {
    const ch = Number(tok.price_change_pct);
    add('price', 'Price change', ch >= -25 ? 'pass' : ch >= -60 ? 'warn' : 'fail', (ch > 0 ? '+' : '') + ch.toFixed(1) + '%');
  } else na('price', 'Price change');
  if (tok && tok.dev_sold_usd != null) add('dev', 'Dev sold', tok.dev_sold_usd <= 0 ? 'pass' : tok.dev_sold_usd < 500 ? 'warn' : 'fail', usd(tok.dev_sold_usd));
  else na('dev', 'Dev sold');
  if (risk && risk.level) {
    const lvl = String(risk.level).toLowerCase();
    add('rug', 'Rug-risk check', lvl === 'low' ? 'pass' : lvl === 'high' ? 'fail' : 'warn', lvl + (risk.score != null ? ` · ${num(risk.score)} signs` : ''));
  } else na('rug', 'Rug-risk check');
  const tv = techVerdict(tech);
  if (tv) add('tech', 'Tech check (LARP?)', tv.status, tv.value);
  else na('tech', 'Tech check (LARP?)');
  if (sim) add('transfer', 'Transfer simulation', sim.ok ? 'pass' : 'fail', sim.note);
  else na('transfer', 'Transfer simulation');
  if (s.contract) add('code', 'Contract code', 'pass', `deployed · ${Math.round((code.v.length - 2) / 2 / 102.4) / 10} KB`);
  else na('code', 'Contract code');
  if (owner.revert) add('owner', 'Owner', 'pass', 'no owner()');
  else if (owner.v && owner.v.length >= 66) add('owner', 'Owner', ZERO32.test(owner.v) ? 'pass' : 'warn', ZERO32.test(owner.v) ? 'renounced' : short('0x' + owner.v.slice(-40)));
  else na('owner', 'Owner');
  if (impl.v != null) add('proxy', 'Upgradeable', ZERO32.test(impl.v) ? 'pass' : 'warn', ZERO32.test(impl.v) ? 'no (EIP-1967)' : 'proxy');
  else na('proxy', 'Upgradeable');
  return { ...s, indicators: L, ...scoreOf(L), tech: techFacts(tech) };
}

/** Screening for a token, cached in KV for 5 minutes when KV is configured. */
async function screenToken(addr) {
  addr = addr.toLowerCase();
  const key = 'xscreen:v4:' + addr;
  if (kvCfg()) { try { const hit = await kv('GET', key); if (hit) return JSON.parse(hit); } catch { /* no cache */ } }
  const s = await screenFresh(addr);
  if (kvCfg() && s.contract !== null) await kv('SET', key, JSON.stringify(s), 'EX', 300).catch(() => {});
  return s;
}

const headOf = (s) => [s.symbol ? '$' + s.symbol : null, s.name || null].filter(Boolean).join(' · ') || short(s.addr);
const viaOf = (s) => (s.via ? `\n(${short(s.via)} is a pool; screened its token)` : '');
const scoreLine = (s) => (s.score == null ? 'Screening score: n/a (not enough data yet)' : `Screening score ${s.score}/100 · ${s.band} (${s.scored} checks)`);
const linkLine = (s) => `Full read: hoodarch.app/#/token/${s.addr}`;
/** Length as X counts it: every link is 23, Latin and general punctuation 1, anything else (…, emoji, CJK) 2. */
const X1 = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const xLen = (str) => [...String(str).replace(/(https?:\/\/)?hoodarch\.app\/\S*/g, 'x'.repeat(23))]
  .reduce((n, ch) => { const c = ch.codePointAt(0); return n + (X1.some(([lo, hi]) => c >= lo && c <= hi) ? 1 : 2); }, 0);
function noTokenText(s, cmd) {
  if (s.contract === false) return `${short(s.addr)} has no contract code on Robinhood Chain.`;
  if (s.notToken) return `${short(s.addr)} is a contract but not a token, so there is nothing to screen. Send the token's contract address: /${cmd} 0x…`;
  return null;
}
function larpVerdict(s) {
  const t = (s.indicators || []).find((i) => i.key === 'tech');
  if (!t || t.value === 'n/a') return 'n/a (no tech data yet)';
  if (t.status === 'na') return 'n/a, no tech claimed';
  return t.value;
}

/** /token reply: symbol, score, the LARP verdict, the link. */
function replyText(s) {
  const no = noTokenText(s, 'token');
  if (no) return no;
  return `${headOf(s)}${viaOf(s)}\n${scoreLine(s)}\nLARP check: ${larpVerdict(s)}\n${linkLine(s)}`;
}

/** /larp reply: the LARP verdict with its evidence first, then the token screening score and the link. */
function larpText(s) {
  const no = noTokenText(s, 'larp');
  if (no) return no;
  const f = s.tech;
  // evidence lines, each with a keep-priority: when the reply is too long the lowest goes first
  const ev = [];
  if (f) {
    ev.push({ p: 2, t: 'Site: ' + (!f.site ? 'none found' : f.site.loads === false ? 'down' : f.site.loads ? 'loads' : 'not checked')
      + (f.site && f.site.app === true ? ', app works' : f.site && f.site.app === false ? ', app broken' : '') });
    ev.push({ p: 1, t: 'Code: ' + (f.code.none ? 'no public repo' : (f.code.fork ? 'fork, ' : '') + (f.code.commits == null ? 'repo found' : `${f.code.commits} commits in 30d`)) });
    const bad = f.claims.find((x) => x.evidence === 'contradicted');
    const good = f.claims.find((x) => x.evidence === 'supported' || x.evidence === 'verified');
    const cl = (c, word) => ({ p: 3, claim: c, word, get t() { return `Claim "${this.claim}": ${this.word}`; } });
    if (bad) ev.push(cl(bad.claim, 'contradicted'));
    else if (good) ev.push(cl(good.claim, 'supported'));
  }
  const build = () => [`${headOf(s)}${viaOf(s)}`, `LARP check: ${larpVerdict(s)}`, ...ev.map((x) => x.t), scoreLine(s), linkLine(s)].join('\n');
  let out = build();
  while (xLen(out) > 280 && ev.length) {
    const low = ev.reduce((a, b) => (b.p < a.p ? b : a));
    const cut = low.claim ? low.claim.length - (xLen(out) - 280) - 2 : 0;
    if (low.claim && cut >= 12) low.claim = low.claim.slice(0, cut).trimEnd() + '…'; // shorten the claim before dropping it
    else ev.splice(ev.indexOf(low), 1);
    out = build();
  }
  return out;
}

// ------------------------------------------------------------------ card (satori via @vercel/og, plain element objects)
const LOGO = 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="174 148 900 900"><rect x="174" y="148" width="900" height="900" rx="200" fill="#03070a"/><path d="M330 944V598a294 294 0 0 1 588 0v346" fill="none" stroke="#d3ebe7" stroke-width="102"/><path d="M624 572 486 767M624 572l139 195" stroke="#32d3a0" stroke-width="24" stroke-linecap="round"/><circle cx="624" cy="572" r="67" fill="#32d3a0" stroke="#03070a" stroke-width="10"/><circle cx="486" cy="767" r="39" fill="#32d3a0"/><circle cx="763" cy="767" r="39" fill="#32d3a0"/></svg>`).toString('base64');
const K = { bg: '#05070a', panel: '#0a0f14', edge: 'rgba(46,230,140,0.24)', line: 'rgba(255,255,255,0.07)', text: '#e9edf2', text2: '#b6bfcb', muted: '#7d8796', faint: '#535c69', green: '#34d399', amber: '#f5b94a', red: '#f26d7d' };
const DOT = { pass: K.green, warn: K.amber, fail: K.red, na: K.faint };
const BAND = { Solid: K.green, Mixed: K.amber, Weak: K.red, 'n/a': K.muted };
const el = (style, ...children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children } });

function cardTree(s, mode) {
  const col = BAND[s.band] || K.muted;
  const rows = s.indicators.length ? s.indicators : [{ label: 'Contract code', status: 'fail', value: 'none at this address' }];
  return el({ width: 1200, height: 675, backgroundColor: K.bg, backgroundImage: 'radial-gradient(circle at 0% 0%, rgba(52,211,153,0.12), rgba(5,7,10,0) 55%)', color: K.text },
   el({ flex: 1, flexDirection: 'column', margin: '30px 44px 24px' },
    el({ alignItems: 'center', justifyContent: 'space-between', paddingBottom: 16, borderBottom: `1px solid ${K.edge}` },
      el({ alignItems: 'center' },
        { type: 'img', props: { src: LOGO, width: 46, height: 46 } },
        el({ flexDirection: 'column', marginLeft: 14 },
          el({ fontSize: 26, letterSpacing: 5 }, 'HOODARCH'),
          el({ fontSize: 15, color: K.muted, letterSpacing: 1 }, mode === 'larp' ? 'LARP check + token screening · Robinhood Chain' : 'Token screening · Robinhood Chain'))),
      el({ fontSize: 18, color: K.text2 }, '@TryHoodArch')),
    el({ flex: 1, marginTop: 20 },
      el({ width: 420, flexDirection: 'column', marginRight: 26 },
        el({ fontSize: 50, lineHeight: 1.1 }, s.symbol ? '$' + s.symbol : short(s.addr)),
        el({ fontSize: 23, color: K.text2, marginTop: 4 }, s.name || 'Unnamed token'),
        el({ fontSize: 18, color: K.muted, marginTop: 6 }, s.addr.slice(0, 10) + '…' + s.addr.slice(-8)),
        el({ flexDirection: 'column', marginTop: 22, padding: '20px 24px', border: `1px solid ${K.edge}`, borderRadius: 18, backgroundColor: K.panel },
          el({ fontSize: 14, letterSpacing: 3, color: K.muted }, 'SCREENING SCORE'),
          el({ alignItems: 'flex-end', marginTop: 4 },
            el({ fontSize: 118, lineHeight: 1, color: col }, s.score == null ? '—' : String(s.score)),
            el({ fontSize: 30, color: K.muted, marginLeft: 8, marginBottom: 12 }, '/100')),
          el({ marginTop: 12, alignItems: 'center' },
            el({ fontSize: 20, color: col, border: `1px solid ${col}`, borderRadius: 999, padding: '4px 16px' }, s.score == null ? 'Not enough data' : s.band)),
          el({ marginTop: 16, width: 370, height: 8, borderRadius: 8, backgroundColor: K.line },
            el({ width: Math.round(3.7 * (s.score || 0)), height: 8, borderRadius: 8, backgroundColor: col })),
          el({ fontSize: 15, color: K.faint, marginTop: 12 }, `${s.scored} indicators scored · n/a left out`))),
      el({ flex: 1, flexDirection: 'column', padding: '6px 22px', border: `1px solid ${K.edge}`, borderRadius: 18, backgroundColor: K.panel },
        ...rows.map((r, i) => el({ height: 39, alignItems: 'center', justifyContent: 'space-between', borderBottom: i === rows.length - 1 ? 'none' : `1px solid ${K.line}` },
          el({ alignItems: 'center' },
            el({ width: 11, height: 11, borderRadius: 6, backgroundColor: DOT[r.status] || K.faint }),
            el({ fontSize: 18, color: K.text2, marginLeft: 13 }, r.label)),
          el({ fontSize: 18, color: r.status === 'na' ? K.faint : K.text }, String(r.value)))))),
    el({ marginTop: 14, justifyContent: 'space-between', fontSize: 15, color: K.faint },
      el({}, 'Screening only · not financial advice · hoodarch.app'),
      el({}, s.at.slice(0, 16).replace('T', ' ') + ' UTC'))));
}

async function renderCard(s, mode) {
  const { ImageResponse } = await import('@vercel/og');
  const r = new ImageResponse(cardTree(s, mode), { width: 1200, height: 675 });
  return Buffer.from(await r.arrayBuffer());
}

module.exports = { screenToken, screenFresh, scoreOf, WEIGHTS, replyText, larpText, xLen, renderCard, simulateTransfer, techVerdict, techFacts };
