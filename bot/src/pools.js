// Pool id -> PoolKey, learned from the PoolManager's Initialize events. Only pools the copy accounts
// can trade are kept: HYPE (native or wrapped) on one side and a hook the factory approves.
const { ethers, pm, ERC20_ABI } = require('./chain');

const INIT = pm.getEvent('Initialize').topicHash;

class Pools {
  constructor(c, cfg, store, log) {
    this.c = c; this.cfg = cfg; this.store = store; this.log = log;
    if (!store.data.pools) store.data.pools = {};
    if (!store.data.tokens) store.data.tokens = {};
    this.hooks = new Map(); // hook -> allowed, re-read every few minutes
    this.inflight = new Map();
  }

  async hookAllowed(h) {
    const k = h.toLowerCase(), hit = this.hooks.get(k);
    if (hit && Date.now() - hit.t < 300000) return hit.ok;
    const ok = await this.c.factory.hookAllowed(h);
    this.hooks.set(k, { ok, t: Date.now() });
    return ok;
  }

  /// Turns an Initialize log into a usable key, or null if the bot can't trade that pool.
  fromLog(l) {
    const e = pm.parseLog(l).args;
    const key = { currency0: e.currency0, currency1: e.currency1, fee: Number(e.fee), tickSpacing: Number(e.tickSpacing), hooks: e.hooks };
    const w = this.cfg.whype.toLowerCase();
    const c0 = key.currency0.toLowerCase(), c1 = key.currency1.toLowerCase();
    let hypeIs0, token;
    if (c0 === ethers.ZeroAddress || c0 === w) { hypeIs0 = true; token = key.currency1; }
    else if (c1 === w) { hypeIs0 = false; token = key.currency0; }
    else return null;
    return { key, hypeIs0, token: token.toLowerCase() };
  }

  learn(l) {
    const id = l.topics[1];
    if (id in this.store.data.pools) return;
    this.store.data.pools[id] = this.fromLog(l);
    this.store.save();
  }

  /// Pool info for a pool id, or null. Looks it up on-chain the first time.
  async get(id) {
    let p = this.store.data.pools[id];
    if (p === undefined) {
      if (!this.inflight.has(id)) {
        this.inflight.set(id, this.c.http.getLogs({ address: this.cfg.poolManager, topics: [INIT, id], fromBlock: 0, toBlock: 'latest' })
          .then(ls => { if (ls.length) this.learn(ls[0]); else { this.store.data.pools[id] = null; this.store.save(); } })
          .finally(() => this.inflight.delete(id)));
      }
      await this.inflight.get(id);
      p = this.store.data.pools[id];
    }
    if (!p || !(await this.hookAllowed(p.key.hooks))) return null;
    return p;
  }

  async token(addr) {
    const a = addr.toLowerCase();
    if (this.store.data.tokens[a]) return this.store.data.tokens[a];
    const t = new ethers.Contract(a, ERC20_ABI, this.c.http);
    const [symbol, decimals] = await Promise.all([t.symbol().catch(() => '?'), t.decimals().then(Number).catch(() => 18)]);
    this.store.data.tokens[a] = { symbol: String(symbol).slice(0, 16), decimals };
    this.store.save();
    return this.store.data.tokens[a];
  }
}

module.exports = { Pools, INIT };
