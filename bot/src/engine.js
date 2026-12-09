// Watches every swap on Elysium's Uniswap v4 PoolManager, and when a followed wallet buys or sells,
// sends the same trade from each follower's copy account. Also sells positions at take-profit or stop-loss.
const { ethers, pm, account: ACC, ERC20_ABI, errName } = require('./chain');
const { INIT } = require('./pools');

const SWAP = pm.getEvent('Swap').topicHash;
const BPS = 10000n;
const abs = x => (x < 0n ? -x : x);
const pct = (x, p) => (x * BigInt(Math.round((100 - p) * 100))) / 10000n; // x minus p percent

class Engine {
  constructor(c, cfg, users, pools, sender, log) {
    this.c = c; this.cfg = cfg; this.users = users; this.pools = pools; this.sender = sender; this.log = log;
    this.targets = new Map(); // followed wallet -> [owner]
    this.state = new Map();   // owner -> cached account state
    this.seen = new Map();    // log id -> block, so overlapping polls never copy twice
    this.selling = new Map(); // owner|token -> the sell in flight; later sells for it queue behind
    this.feeBps = 0n; this.last = 0; this.head = 0;
    this.erc = a => new ethers.Contract(a, ERC20_ABI, c.http);
    this.reindex();
  }

  reindex() {
    this.targets.clear();
    for (const [owner, u] of Object.entries(this.users.data.users)) {
      for (const f of (u.settings && u.settings.follows) || []) {
        if (f.on === false) continue;
        const w = f.wallet.toLowerCase();
        if (!this.targets.has(w)) this.targets.set(w, []);
        this.targets.get(w).push(owner);
      }
    }
  }

  async start() {
    this.feeBps = BigInt(await this.c.factory.feeBps());
    setInterval(() => this.c.factory.feeBps().then(b => { this.feeBps = BigInt(b); }).catch(() => {}), 60000);
    this.last = this.head = await this.c.http.getBlockNumber();
    // The first round only marks recent swaps as seen, so a restart never copies a trade twice.
    this.priming = true;
    await this.poll();
    this.priming = false;
    this.loop();
    setInterval(() => this.tpsl().catch(e => this.log('tpsl', e.message)), this.cfg.tpslMs);
  }

  async loop() {
    for (;;) {
      const t = Date.now();
      let wait = this.cfg.pollMs;
      try { await this.poll(); this.limited = 0; }
      catch (e) {
        // The public RPC limits requests: back off for longer each time it says so.
        const limited = /rate limit|-32017|429/i.test(JSON.stringify(e.info || '') + (e.message || ''));
        if (limited) { this.limited = Math.min((this.limited || 0) + 1, 6); wait = 500 * 2 ** this.limited; }
        this.log('poll', limited ? 'RPC rate limit, waiting ' + wait + ' ms' : e.shortMessage || e.message);
      }
      await new Promise(r => setTimeout(r, Math.max(20, wait - (Date.now() - t))));
    }
  }

  /// One round: new Swap and Initialize logs. Each round reads up to 'latest' and also re-reads the
  /// last few blocks, so a block that reached the node between two calls (or a node that is a little
  /// behind) is never skipped. Logs already handled are ignored.
  async poll() {
    const safe = this.head; // known before this request, so this round's logs surely reach it
    const from = Math.max(0, this.last - 20);
    const [head, logs] = await Promise.all([
      this.c.http.getBlockNumber(),
      this.c.http.getLogs({ address: this.cfg.poolManager, topics: [[SWAP, INIT]], fromBlock: from, toBlock: 'latest' })
    ]);
    const top = Math.max(head, this.head);
    const byTx = new Map();
    for (const l of logs) {
      const k = l.transactionHash + ':' + l.index;
      if (this.seen.has(k)) continue;
      this.seen.set(k, l.blockNumber);
      if (l.topics[0] === INIT) { this.pools.learn(l); continue; }
      if (this.priming || !this.targets.size || top - l.blockNumber > this.cfg.maxLag) continue;
      if (!byTx.has(l.transactionHash)) byTx.set(l.transactionHash, []);
      byTx.get(l.transactionHash).push(l);
    }
    this.last = Math.max(this.last, safe);
    this.head = top;
    for (const [k, b] of this.seen) if (b < top - 1000) this.seen.delete(k);
    // Each transaction is handled on its own, so a slow lookup never holds up the next poll.
    for (const [hash, ls] of byTx) this.onTx(hash, ls).catch(e => this.log('tx', hash, e.message));
  }

  async onTx(hash, logs) {
    const tx = await this.c.http.getTransaction(hash);
    if (!tx) return;
    const owners = this.targets.get(tx.from.toLowerCase());
    if (!owners) return;
    let copyable = 0;
    for (const l of logs) {
      const p = await this.pools.get(l.topics[1]);
      if (!p) continue;
      copyable++;
      const e = pm.parseLog(l).args;
      // Amounts are the trader's side: negative is what they paid in.
      const hype = p.hypeIs0 ? e.amount0 : e.amount1;
      const tok = p.hypeIs0 ? e.amount1 : e.amount0;
      const buy = hype < 0n;
      this.log(buy ? 'BUY ' : 'SELL', tx.from, p.token, ethers.formatEther(abs(hype)), 'HYPE', 'block', l.blockNumber);
      for (const owner of owners) {
        const f = this.users.data.users[owner].settings.follows.find(x => x.wallet.toLowerCase() === tx.from.toLowerCase());
        if (!f) continue;
        const src = { target: tx.from, tx: hash };
        const job = buy ? this.copyBuy(owner, f, p, abs(hype), abs(tok), src) : f.sells !== false ? this.copySell(owner, f, p, abs(tok), abs(hype), src) : null;
        if (job) job.catch(err => this.log('copy', owner, err.message));
      }
    }
    // A trade the account can't make (a token paired with something other than HYPE, or a pool
    // outside the approved launchpads) is shown in the follower's activity, so they know why.
    if (!copyable) {
      this.log('SKIP', tx.from, hash, 'no HYPE pool on an approved launchpad');
      for (const owner of owners) {
        const f = this.users.data.users[owner].settings.follows.find(x => x.wallet.toLowerCase() === tx.from.toLowerCase());
        if (f) this.record(owner, { kind: 'trade', status: 'skipped', reason: 'Token isn\'t paired with HYPE on an approved launchpad', target: tx.from, tx: hash });
      }
    }
  }

  // ------------------------------------------------------------------ account state

  async readState(owner) {
    const u = this.users.data.users[owner];
    const a = new ethers.Contract(u.account, ACC, this.c.http);
    const [on, per, left, bal] = await Promise.all([a.copyOn(), a.maxPerTrade(), a.leftToday(), this.c.http.getBalance(u.account)]);
    const s = { on, per, left, bal, t: Date.now() };
    this.state.set(owner, s);
    return s;
  }
  async stateOf(owner) {
    const s = this.state.get(owner);
    return s && Date.now() - s.t < 3000 ? s : this.readState(owner);
  }

  // ------------------------------------------------------------------ trades

  async copyBuy(owner, f, p, hypeIn, tokOut, src) {
    const u = this.users.data.users[owner];
    const amt = ethers.parseEther(String(f.buy));
    const s = await this.stateOf(owner);
    const why = !s.on ? 'Copying is off' : amt > s.per ? 'Over your per-trade limit' : amt > s.left ? 'Over your daily limit' : amt > s.bal ? 'Not enough HYPE' : null;
    if (why) return this.record(owner, { kind: 'buy', token: p.token, hype: amt.toString(), status: 'skipped', reason: why, ...src });
    // Spend is counted at once so several quick copies can't overrun the limits before receipts arrive.
    s.left -= amt; s.bal -= amt;
    const net = amt - (amt * this.feeBps) / BPS;
    const minOut = pct((net * tokOut) / hypeIn, Number(f.slippage) || 15);
    return this.send(owner, ACC.encodeFunctionData('buy', [p.key, amt, minOut]), { kind: 'buy', token: p.token, key: p.key, hype: amt.toString(), ...src });
  }

  copySell(owner, f, p, tokIn, hypeOut, src) {
    // Sells of one position run one after another, each sized from the balance the last one left.
    return this.queue(owner + '|' + p.token, () => this.copySellNow(owner, f, p, tokIn, hypeOut, src));
  }

  queue(lock, fn) {
    const prev = this.selling.get(lock) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    this.selling.set(lock, tail);
    tail.then(() => { if (this.selling.get(lock) === tail) this.selling.delete(lock); });
    return run;
  }

  async copySellNow(owner, f, p, tokIn, hypeOut, src) {
    const u = this.users.data.users[owner];
    const [held, left] = await Promise.all([this.erc(p.token).balanceOf(u.account), this.erc(p.token).balanceOf(src.target)]);
    if (held === 0n) return;
    // Sell the same share of the position the target sold.
    const share = (tokIn * 10000n) / (left + tokIn);
    const amount = share >= 9800n ? held : (held * share) / 10000n;
    if (amount === 0n) return;
    const gross = (amount * hypeOut) / tokIn;
    const minOut = pct(gross - (gross * this.feeBps) / BPS, Number(f.slippage) || 15);
    return this.sellNow(owner, p, amount, minOut, { kind: 'sell', ...src });
  }

  /// Sells now and waits for the receipt. Callers outside the copy path go through the queue.
  sellNow(owner, p, amount, minOut, meta) {
    return this.send(owner, ACC.encodeFunctionData('sell', [p.key, amount, minOut]), { token: p.token, key: p.key, tokens: amount.toString(), ...meta }, true);
  }
  sell(owner, p, amount, minOut, meta) {
    return this.queue(owner + '|' + p.token, () => this.sellNow(owner, p, amount, minOut, meta));
  }

  /// Sends the trade, records it, and updates the position once the receipt is in.
  async send(owner, data, meta, wait) {
    const u = this.users.data.users[owner];
    let hash;
    try { hash = await this.sender.send(u.account, data); }
    catch (e) { this.state.delete(owner); return this.record(owner, { ...meta, key: undefined, status: 'failed', reason: errName(e) }); }
    const tr = this.record(owner, { ...meta, key: undefined, hash, status: 'sent' });
    this.log('sent', meta.kind, owner, hash);
    const done = this.settle(owner, hash, tr, meta);
    if (wait) await done; else done.catch(e => this.log('receipt', hash, e.message));
  }

  async settle(owner, hash, tr, meta) {
    const u = this.users.data.users[owner];
    const r = await this.receipt(hash);
    this.state.delete(owner);
    if (!r || r.status !== 1) {
      tr.status = 'failed';
      tr.reason = r ? await this.why(u.account, meta, r.blockNumber) : 'Not mined';
      return this.users.save();
    }
    tr.status = 'ok';
    for (const l of r.logs) {
      if (l.address.toLowerCase() !== u.account.toLowerCase()) continue;
      let e; try { e = ACC.parseLog(l); } catch (x) { continue; }
      if (!e) continue;
      const tok = e.args.token.toLowerCase();
      const pos = u.positions[tok] || (u.positions[tok] = { key: meta.key, cost: '0', tokens: '0', opened: Date.now() });
      if (e.name === 'Bought') {
        tr.hype = e.args.hypeIn.toString(); tr.tokens = e.args.tokensOut.toString(); tr.fee = e.args.fee.toString();
        pos.cost = (BigInt(pos.cost) + e.args.hypeIn).toString();
        pos.tokens = (BigInt(pos.tokens) + e.args.tokensOut).toString();
      } else if (e.name === 'Sold') {
        tr.hype = e.args.hypeOut.toString(); tr.tokens = e.args.tokensIn.toString(); tr.fee = e.args.fee.toString();
        const had = BigInt(pos.tokens), sold = e.args.tokensIn;
        pos.cost = had > sold ? (BigInt(pos.cost) - (BigInt(pos.cost) * sold) / had).toString() : '0';
        pos.tokens = had > sold ? (had - sold).toString() : '0';
        const left = await this.erc(tok).balanceOf(u.account);
        if (left === 0n) delete u.positions[tok]; else pos.tokens = left.toString();
      }
    }
    this.users.save();
  }

  /// Checks for the receipt every 300 ms (Elysium blocks are 0.1 s), for up to 2 minutes.
  async receipt(hash) {
    for (let i = 0; i < 400; i++) {
      const r = await this.c.http.getTransactionReceipt(hash).catch(() => null);
      if (r) return r;
      await new Promise(ok => setTimeout(ok, 300));
    }
    return null;
  }

  /// Replays a failed trade to read its error.
  async why(acct, meta, block) {
    try {
      const data = meta.kind === 'buy' ? ACC.encodeFunctionData('buy', [meta.key, meta.hype, 0]) : ACC.encodeFunctionData('sell', [meta.key, meta.tokens, 0]);
      await this.c.http.call({ to: acct, from: this.c.wallet.address, data, blockTag: block - 1 });
      return 'Price moved past your slippage';
    } catch (e) { return errName(e); }
  }

  record(owner, t) {
    const u = this.users.data.users[owner];
    const tr = { t: Date.now(), ...t };
    delete tr.key;
    u.trades.unshift(tr);
    if (u.trades.length > 200) u.trades.length = 200;
    this.users.save();
    return tr;
  }

  // ------------------------------------------------------------------ take-profit and stop-loss

  /// What the whole position would sell for now, after the fee.
  async value(acct, key, amount) {
    const out = await this.c.http.call({ to: acct, from: this.c.wallet.address, data: ACC.encodeFunctionData('sell', [key, amount, 0]) });
    return ACC.decodeFunctionResult('sell', out)[0];
  }

  async tpsl() {
    for (const [owner, u] of Object.entries(this.users.data.users)) {
      const { tp = 0, sl = 0 } = u.settings || {};
      for (const [tok, pos] of Object.entries(u.positions)) {
        if (this.selling.has(owner + '|' + tok)) continue;
        try {
          const held = await this.erc(tok).balanceOf(u.account);
          if (held === 0n) { delete u.positions[tok]; this.users.save(); continue; }
          pos.tokens = held.toString();
          const v = await this.value(u.account, pos.key, held);
          pos.value = v.toString(); pos.checked = Date.now();
          const cost = BigInt(pos.cost);
          if (cost === 0n) continue;
          const pnl = Number(((v - cost) * 10000n) / cost) / 100;
          const hit = tp > 0 && pnl >= tp ? 'tp' : sl > 0 && pnl <= -sl ? 'sl' : null;
          if (hit) {
            this.log(hit.toUpperCase(), owner, tok, pnl + '%');
            await this.sell(owner, { key: pos.key, token: tok }, held, pct(v, 10), { kind: hit });
          }
        } catch (e) { this.log('tpsl', owner, tok, errName(e)); }
      }
    }
    this.users.save();
  }
}

module.exports = { Engine };
