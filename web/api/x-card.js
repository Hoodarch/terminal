// Vercel Function: GET /api/x-card?ca=0x… -> the same 1200x675 screening card the X bot attaches (PNG).
// Rate limited per IP (6 a minute with KV, else per instance); the CDN caches each card for 5 minutes.
const { kv, kvCfg, isAddr, send, query, clientIp } = require('./_lib/kv');
const { screenToken, renderCard } = require('./_lib/screen');

const PER_MIN = 6;
const mem = new Map();

async function limited(ip) {
  const minute = Math.floor(Date.now() / 60e3);
  if (kvCfg()) {
    try {
      const k = `xcard:ip:${ip}:${minute}`;
      const n = Number(await kv('INCR', k));
      if (n === 1) await kv('EXPIRE', k, 70);
      return n > PER_MIN;
    } catch { /* fall back to memory */ }
  }
  const k = ip + ':' + minute;
  const n = (mem.get(k) || 0) + 1;
  mem.set(k, n);
  if (mem.size > 5000) mem.clear();
  return n > PER_MIN;
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return send(res, 405, { error: 'method_not_allowed' });
  const ca = String(query(req).ca || '').trim();
  if (!isAddr(ca)) return send(res, 400, { error: 'bad_address' });
  if (await limited(clientIp(req))) { res.setHeader('Retry-After', '60'); return send(res, 429, { error: 'rate_limited' }); }
  try {
    const s = await screenToken(ca);
    if (s.contract === false) return send(res, 404, { error: 'no_contract' });
    if (s.notToken) return send(res, 404, { error: 'not_a_token' });
    const png = await renderCard(s);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    res.setHeader('X-Screening-Score', s.score == null ? 'na' : String(s.score));
    return res.end(png);
  } catch (e) {
    return send(res, 502, { error: String(e.message || e).slice(0, 80) });
  }
};
