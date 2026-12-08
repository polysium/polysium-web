// HTTP API for the site. A user signs one message in their wallet; the signature works as their
// session for 7 days. Signing costs nothing and gives the bot no access to the wallet.
const http = require('http');
const { ethers } = require('./chain');

const WEEK = 7 * 86400;
const message = (owner, t) => `Polysium copy\nOwner: ${ethers.getAddress(owner)}\nTime: ${t}`;

function checkSettings(b, cfg) {
  const out = { follows: [], tp: 0, sl: 0 };
  const n = (v, lo, hi) => { const x = Number(v); if (!Number.isFinite(x) || x < lo || x > hi) throw new Error('Bad number: ' + v); return x; };
  if (!Array.isArray(b.follows) || b.follows.length > cfg.maxFollows) throw new Error('Follow up to ' + cfg.maxFollows + ' wallets');
  const seen = new Set();
  for (const f of b.follows) {
    if (!ethers.isAddress(f.wallet)) throw new Error('Bad wallet: ' + f.wallet);
    const w = ethers.getAddress(f.wallet);
    if (seen.has(w)) continue;
    seen.add(w);
    const buy = n(f.buy, 0.0001, 100000);
    out.follows.push({
      wallet: w,
      label: String(f.label || '').slice(0, 32),
      buy: String(buy),
      sells: f.sells !== false,
      slippage: n(f.slippage ?? 15, 1, 50),
      on: f.on !== false
    });
  }
  out.tp = n(b.tp || 0, 0, 100000);
  out.sl = n(b.sl || 0, 0, 99);
  return out;
}

function serve(cfg, c, users, engine, pools, log) {
  const auth = async (req, owner) => {
    const [t, sig] = String(req.headers['x-polysium-auth'] || '').split('.');
    const now = Math.floor(Date.now() / 1000);
    if (!t || !sig || !(Number(t) > now - WEEK && Number(t) < now + 300)) throw Object.assign(new Error('Sign in again'), { code: 401 });
    if (ethers.verifyMessage(message(owner, t), sig).toLowerCase() !== owner) throw Object.assign(new Error('Wrong signature'), { code: 401 });
  };
  const body = req => new Promise((ok, no) => {
    let s = '';
    req.on('data', d => { s += d; if (s.length > 32768) { no(new Error('Too large')); req.destroy(); } });
    req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { no(new Error('Bad JSON')); } });
  });
  const view = async owner => {
    const u = users.data.users[owner];
    if (!u) return { account: null };
    const s = await engine.readState(owner).catch(() => null);
    const positions = await Promise.all(Object.entries(u.positions).map(async ([token, p]) => ({
      token, ...(await pools.token(token).catch(() => ({ symbol: '?', decimals: 18 }))), cost: p.cost, tokens: p.tokens, value: p.value || null, opened: p.opened
    })));
    const trades = await Promise.all(u.trades.slice(0, 100).map(async t => ({ ...t, symbol: t.token ? (await pools.token(t.token).catch(() => ({}))).symbol : undefined })));
    return {
      account: u.account, settings: u.settings, positions, trades,
      state: s && { copyOn: s.on, perTrade: s.per.toString(), leftToday: s.left.toString(), balance: s.bal.toString() }
    };
  };

  const srv = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const allow = origin && (cfg.cors.includes(origin) || cfg.cors.includes('*'));
    const head = { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'origin' };
    if (allow) Object.assign(head, { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type, x-polysium-auth', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '600' });
    const send = (code, obj) => { res.writeHead(code, head); res.end(JSON.stringify(obj)); };
    if (req.method === 'OPTIONS') return send(204, {});
    try {
      const url = new URL(req.url, 'http://x');
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] === 'health') return send(200, { ok: true, block: engine.head, operator: c.wallet.address, users: Object.keys(users.data.users).length, feeBps: Number(engine.feeBps) });
      if (parts[0] !== 'copy' || !parts[1] || !ethers.isAddress(parts[1])) return send(404, { error: 'Not found' });
      const owner = parts[1].toLowerCase();
      await auth(req, owner);

      if (req.method === 'GET' && parts.length === 2) return send(200, await view(owner));

      if (req.method === 'POST' && parts.length === 2) {
        const b = await body(req);
        const settings = checkSettings(b, cfg);
        let u = users.data.users[owner];
        if (!u) {
          const account = await c.factory.accountOf(owner);
          if (account === ethers.ZeroAddress) throw Object.assign(new Error('Create your copy account first'), { code: 400 });
          u = users.data.users[owner] = { account, settings, positions: {}, trades: [] };
        }
        u.settings = settings;
        users.save();
        engine.reindex();
        log('settings', owner, settings.follows.length, 'follows');
        return send(200, await view(owner));
      }

      // Sell a whole position now.
      if (req.method === 'POST' && parts[2] === 'sell') {
        const b = await body(req);
        const u = users.data.users[owner];
        const tok = String(b.token || '').toLowerCase();
        const pos = u && u.positions[tok];
        if (!pos) throw Object.assign(new Error('No such position'), { code: 400 });
        const held = await engine.erc(tok).balanceOf(u.account);
        const v = await engine.value(u.account, pos.key, held);
        const slip = Math.min(50, Math.max(1, Number(b.slippage) || 15));
        engine.sell(owner, { key: pos.key, token: tok }, held, (v * BigInt(Math.round((100 - slip) * 100))) / 10000n, { kind: 'manual' }).catch(e => log('manual', e.message));
        return send(200, { ok: true });
      }
      return send(404, { error: 'Not found' });
    } catch (e) {
      send(e.code || 400, { error: e.message });
    }
  });
  srv.listen(cfg.port, () => log('api on port', cfg.port));
  return srv;
}

module.exports = { serve, message, checkSettings };
