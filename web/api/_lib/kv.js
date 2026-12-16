// Shared helpers for the X bot functions (api/_lib is not a route: Vercel skips underscore folders).
//
// KV: Upstash Redis over its REST API, fetch only. Env (either pair, as the Vercel Marketplace
// integration names them): KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN.
const crypto = require('crypto');

function kvCfg() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return url && token ? { url, token } : null;
}

/** Runs one Redis command, e.g. kv('SET', 'k', 'v', 'EX', 60). Returns the result field. */
async function kv(...cmd) {
  const c = kvCfg();
  if (!c) throw new Error('kv_not_configured');
  const r = await fetch(c.url, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' },
    body: JSON.stringify(cmd.map(String)),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('kv_error: ' + (j.error || r.status));
  return j.result;
}

// ---- Robinhood Chain RPC (latest state only: the public endpoints serve eth_call, getCode and storage reads)
const RPCS = ['https://robinhood-rpc.publicnode.com', 'https://rpc.mainnet.chain.robinhood.com', 'https://robinhood.drpc.org'];
class RevertError extends Error {}

/** One JSON-RPC call with endpoint fallback. A contract revert is final (no fallback) and throws RevertError. */
async function rpc(method, params) {
  let last;
  for (const url of RPCS) {
    try {
      const r = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(7000),
      });
      const j = await r.json();
      if (j.error) {
        const m = String(j.error.message || 'rpc_error');
        if (j.error.code === 3 || /revert/i.test(m)) throw new RevertError(m);
        last = new Error(m);
        continue;
      }
      return j.result;
    } catch (e) {
      if (e instanceof RevertError) throw e;
      last = e;
    }
  }
  throw last || new Error('rpc_unreachable');
}
const ethCall = (to, data, from, overrides) => rpc('eth_call', overrides ? [{ from, to, data }, 'latest', overrides] : [{ from, to, data }, 'latest']);

const TOKEN = '0x02e1d57e312d2471eb1b2990f11e83d222f1ed95';
const MIN_HOLD = 100000n * 10n ** 18n;
const pad = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
async function hoodBalance(addr) {
  const r = await ethCall(TOKEN, '0x70a08231' + pad(addr));
  return r && r !== '0x' ? BigInt(r) : 0n;
}

const isAddr = (a) => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const linkMessage = (address, code) => `HOODARCH: link wallet ${address.toLowerCase()} to X (code ${code})`;
const newCode = () => crypto.randomBytes(9).toString('base64url');

/** Timing-safe check of CRON_SECRET from "authorization: Bearer …" or ?key=. */
function hasSecret(req) {
  const want = (process.env.CRON_SECRET || '').trim();
  const h = String(req.headers.authorization || '');
  const given = h.startsWith('Bearer ') ? h.slice(7) : String(query(req).key || '');
  if (!given || !want) return false;
  const a = Buffer.from(given), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  let n = 0;
  for await (const ch of req) { n += ch.length; if (n > 16e3) throw new Error('too_large'); chunks.push(ch); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
function query(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  try { return Object.fromEntries(new URL(req.url, 'http://x').searchParams); } catch { return {}; }
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'ip';

module.exports = { kv, kvCfg, rpc, ethCall, RevertError, hoodBalance, TOKEN, MIN_HOLD, pad, isAddr, short, linkMessage, newCode, hasSecret, send, body, query, clientIp };
