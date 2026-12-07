// Hyperliquid public data + shared helpers. No API key needed.
window.HL = (() => {
  const API = (window.APP_CONFIG && APP_CONFIG.hyperliquid.api) || "https://api.hyperliquid.xyz/info";

  async function post(body) {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // Shown only when the live feed cannot be reached (e.g. inside a sandboxed preview).
  const SAMPLE = [
    ["BTC", 98420, 1.84, 0.0000125, 2.41e9, 3.9e9, 40],
    ["ETH", 3512.4, -0.92, 0.0000098, 1.22e9, 1.7e9, 25],
    ["HYPE", 41.27, 4.61, 0.0000173, 6.1e8, 4.4e8, 10],
    ["SOL", 211.8, 2.37, 0.0000121, 4.2e8, 6.3e8, 20],
    ["XRP", 2.214, -1.48, 0.0000087, 1.9e8, 2.1e8, 20],
    ["DOGE", 0.3921, 3.05, 0.0000141, 1.4e8, 1.6e8, 10],
    ["SUI", 4.183, -2.66, 0.0000104, 9.8e7, 1.1e8, 10],
    ["AVAX", 44.92, 0.71, 0.0000092, 6.2e7, 7.5e7, 10],
    ["LINK", 23.61, 1.12, 0.0000079, 5.1e7, 5.8e7, 10],
    ["ENA", 1.042, 6.38, 0.0000215, 4.7e7, 6.9e7, 10],
    ["PUMP", 0.00612, -4.11, 0.0000301, 3.3e7, 5.2e7, 5],
    ["AAVE", 356.2, -0.37, 0.0000088, 2.9e7, 3.4e7, 10]
  ].map(([coin, px, chg, funding, oi, vol, maxLev]) => ({ coin, px, chg, funding, oi, vol, maxLev }));

  async function markets() {
    try {
      const [meta, ctxs] = await post({ type: "metaAndAssetCtxs" });
      const rows = [];
      meta.universe.forEach((u, i) => {
        const c = ctxs[i];
        if (!c || u.isDelisted) return;
        const px = +(c.markPx || c.midPx || 0);
        const prev = +c.prevDayPx;
        rows.push({
          coin: u.name,
          px,
          chg: prev ? ((px - prev) / prev) * 100 : 0,
          funding: +c.funding,
          oi: +c.openInterest * px,
          vol: +c.dayNtlVlm,
          maxLev: u.maxLeverage,
          asset: i,
          szDec: u.szDecimals
        });
      });
      return { live: true, rows };
    } catch (e) {
      return { live: false, rows: SAMPLE.map(r => ({ ...r })) };
    }
  }

  function sampleCandles(coin, hours) {
    const base = (SAMPLE.find(s => s.coin === coin) || SAMPLE[0]).px;
    let seed = [...coin].reduce((a, ch) => a + ch.charCodeAt(0), 7);
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const out = [];
    let p = base * 0.97;
    const now = Date.now() - (Date.now() % 3600e3);
    for (let i = hours; i > 0; i--) {
      const o = p;
      const c = o * (1 + (rnd() - 0.48) * 0.012);
      const h = Math.max(o, c) * (1 + rnd() * 0.004);
      const l = Math.min(o, c) * (1 - rnd() * 0.004);
      out.push({ t: now - i * 3600e3, o, h, l, c, v: rnd() * 1e6 });
      p = c;
    }
    const k = base / out[out.length - 1].c;
    return out.map(r => ({ ...r, o: r.o * k, h: r.h * k, l: r.l * k, c: r.c * k }));
  }

  // ---------- Hyperliquid spot ----------
  async function spotMarkets() {
    const [meta, ctxs] = await post({ type: "spotMetaAndAssetCtxs" });
    const tok = new Map(meta.tokens.map(t => [t.index, t]));
    const ctx = new Map(ctxs.map(c => [c.coin, c]));
    const rows = [];
    meta.universe.forEach(u => {
      const b = tok.get(u.tokens[0]), q = tok.get(u.tokens[1]), c = ctx.get(u.name);
      if (!b || !q || !c || u.tokens[1] !== 0) return;
      const px = +(c.midPx || c.markPx || 0), prev = +c.prevDayPx;
      if (!px || !+c.dayNtlVlm) return;
      rows.push({
        coin: u.name, name: b.name + "/" + q.name, base: b.name, spot: true,
        px, chg: prev ? ((px - prev) / prev) * 100 : 0,
        vol: +c.dayNtlVlm, mcap: +c.circulatingSupply * px,
        asset: 10000 + u.index, szDec: b.szDecimals, maxLev: 1
      });
    });
    return rows.sort((a, b) => b.vol - a.vol);
  }
  const spotBalances = user => post({ type: "spotClearinghouseState", user }).then(d => d.balances || []);

  async function candles(coin, interval = "1h", hours = 96) {
    const end = Date.now();
    const start = end - hours * 3600e3;
    try {
      const d = await post({ type: "candleSnapshot", req: { coin, interval, startTime: start, endTime: end } });
      return { live: true, rows: d.map(k => ({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v })) };
    } catch (e) {
      return { live: false, rows: sampleCandles(coin, hours) };
    }
  }

  async function account(user) {
    const [state, fills] = await Promise.all([
      post({ type: "clearinghouseState", user }),
      post({ type: "userFills", user })
    ]);
    return { state, fills: (fills || []).slice(0, 25) };
  }

  // ---------- formatting ----------
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function price(n) {
    if (!isFinite(n)) return "–";
    const a = Math.abs(n);
    if (a > 0 && a < 0.01) return n.toPrecision(4);
    const d = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : 5;
    return n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function usd(n) {
    if (!isFinite(n)) return "–";
    const a = Math.abs(n), s = n < 0 ? "-$" : "$";
    if (a >= 1e9) return s + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return s + (a / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return s + (a / 1e3).toFixed(1) + "K";
    return s + a.toFixed(2);
  }
  function age(iso) {
    const m = (Date.now() - Date.parse(iso)) / 60000;
    if (!isFinite(m)) return "–";
    if (m < 60) return Math.max(1, Math.round(m)) + "m";
    if (m < 1440) return Math.round(m / 60) + "h";
    return Math.round(m / 1440) + "d";
  }
  const pct = (n, d = 2) => (isFinite(n) ? (n > 0 ? "+" : "") + n.toFixed(d) + "%" : "–");
  const fundingHr = f => (f * 100).toFixed(4) + "%";
  const fundingApr = f => (f * 24 * 365 * 100).toFixed(1) + "%";
  const short = a => a.slice(0, 6) + "…" + a.slice(-4);

  // ---------- candle chart ----------
  function drawCandles(canvas, rows) {
    const box = canvas.parentElement;
    const draw = () => {
      const W = box.clientWidth, H = box.clientHeight;
      if (!W || !H || !rows.length) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = W * dpr; canvas.height = H * dpr;
      const g = canvas.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const probe = document.createElement("span");
      box.appendChild(probe);
      const col = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
      const up = col("--up"), dn = col("--down"), grid = col("--line"), muted = col("--muted");
      probe.remove();
      const padR = W < 420 ? 8 : 90, padT = 10, padB = 18;
      const hi = Math.max(...rows.map(r => r.h)), lo = Math.min(...rows.map(r => r.l));
      const Y = v => padT + (hi - v) / (hi - lo || 1) * (H - padT - padB);
      const step = (W - padR) / rows.length;
      g.strokeStyle = grid; g.lineWidth = 1; g.fillStyle = muted;
      g.font = "11px 'Geist Mono', ui-monospace, monospace";
      for (let i = 0; i <= 4; i++) {
        const v = lo + (hi - lo) * i / 4, y = Math.round(Y(v)) + 0.5;
        g.beginPath(); g.moveTo(0, y); g.lineTo(W - padR, y); g.stroke();
        if (padR > 20) g.fillText(price(v), W - padR + 8, y + 4);
      }
      rows.forEach((r, i) => {
        const x = i * step + step / 2;
        const col = r.c >= r.o ? up : dn;
        g.strokeStyle = col; g.fillStyle = col;
        g.beginPath(); g.moveTo(Math.round(x) + 0.5, Y(r.h)); g.lineTo(Math.round(x) + 0.5, Y(r.l)); g.stroke();
        const bw = Math.max(1, step * 0.62);
        const y1 = Y(Math.max(r.o, r.c)), y2 = Y(Math.min(r.o, r.c));
        g.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
      });
    };
    if (canvas._ro) canvas._ro.disconnect();
    canvas._ro = new ResizeObserver(draw);
    canvas._ro.observe(box);
    draw();
  }

  // ---------- Elysium on-chain market data (GeckoTerminal public API) ----------
  const GT = "https://api.geckoterminal.com/api/v2/networks/elysium";
  const DEX = {
    "montra": "Montra", "uniswap-v4-elysium": "Uniswap v4", "uniswap-v3-elysium": "Uniswap v3",
    "uniswap-v2-elysium": "Uniswap v2", "aero-slipstream-elysium": "Aerodrome CL", "aero-volatile-elysium": "Aerodrome",
    "aero-stable-elysium": "Aerodrome Stable", "ramses-legacy-elysium": "Ramses", "ramses-dlmm-elysium": "Ramses DLMM",
    "ramses-v3-elysium": "Ramses v3"
  };
  const cache = new Map();
  async function gt(path, ttl = 60000) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.t < ttl) return hit.v;
    const r = await fetch(GT + path, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const v = await r.json();
    cache.set(path, { t: Date.now(), v });
    return v;
  }
  function poolRows(d) {
    const tokens = new Map((d.included || []).filter(i => i.type === "token").map(i => [i.id, i.attributes]));
    return (d.data || []).map(p => {
      const a = p.attributes, rel = p.relationships || {};
      const base = tokens.get(rel.base_token && rel.base_token.data.id) || {};
      const tx = (a.transactions && a.transactions.h24) || {};
      const dexId = rel.dex ? rel.dex.data.id : "";
      return {
        pool: a.address,
        name: a.name,
        symbol: base.symbol || a.name.split(" / ")[0],
        token: base.address || "",
        dec: base.decimals == null ? null : +base.decimals,
        px: +a.base_token_price_usd,
        chg: +(a.price_change_percentage && a.price_change_percentage.h24),
        vol: +(a.volume_usd && a.volume_usd.h24),
        liq: +a.reserve_in_usd,
        fdv: +(a.market_cap_usd || a.fdv_usd),
        buys: tx.buys || 0, sells: tx.sells || 0,
        dexId, dex: DEX[dexId] || dexId,
        created: a.pool_created_at
      };
    });
  }
  // Full list (up to 200 pools) from our cached /api/pools; falls back to GeckoTerminal's first page.
  async function elyPools(kind = "top", net = "elysium") {
    const key = "pools:" + net + ":" + kind, hit = cache.get(key);
    if (hit && Date.now() - hit.t < 60000) return hit.v;
    try {
      const r = await fetch(`/api/pools?net=${net}&kind=${kind}`);
      const j = await r.json();
      if (!r.ok || !j.rows) throw new Error(j.error || "HTTP " + r.status);
      const v = j.rows.map(x => ({ ...x, dex: DEX[x.dexId] || x.dexId.replace(/-(elysium|hyperevm)$/, "").split("-").map(w => w[0].toUpperCase() + w.slice(1)).join(" ") }));
      cache.set(key, { t: Date.now(), v });
      return v;
    } catch (e) {
      const base = "https://api.geckoterminal.com/api/v2/networks/" + net;
      const path = kind === "new" ? "/new_pools?page=1&include=base_token,dex" : "/pools?page=1&sort=h24_volume_usd_desc&include=base_token,dex";
      const r = await fetch(base + path, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return poolRows(await r.json());
    }
  }
  // Pools for one token, for a contract address pasted into search.
  async function tokenPools(addr, net = "elysium") {
    const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/${net}/tokens/${addr}/pools?include=base_token,dex`, { headers: { Accept: "application/json" } });
    if (!r.ok) return [];
    return poolRows(await r.json()).filter(p => p.token && p.token.toLowerCase() === addr.toLowerCase());
  }
  async function elyPool(addr) {
    const d = await gt("/pools/" + addr + "?include=base_token,dex", 30000);
    return poolRows({ data: [d.data], included: d.included })[0];
  }
  const OHLCV = { "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4], "1d": ["day", 1] };
  async function elyCandles(addr, iv = "1h") {
    const [tf, agg] = OHLCV[iv] || OHLCV["1h"];
    const d = await gt(`/pools/${addr}/ohlcv/${tf}?aggregate=${agg}&limit=120&currency=usd`, 30000);
    return d.data.attributes.ohlcv_list.map(([t, o, h, l, c, v]) => ({ t: t * 1000, o, h, l, c, v })).sort((a, b) => a.t - b.t);
  }

  // ---------- Polymarket (public Gamma API) ----------
  const PM = "https://gamma-api.polymarket.com";
  const J = v => { try { return typeof v === "string" ? JSON.parse(v) : (v || []); } catch (e) { return []; } };
  async function pmEvents(tag = "") {
    const q = "/events?active=true&closed=false&archived=false&order=volume24hr&ascending=false&limit=30" + (tag ? "&tag_slug=" + encodeURIComponent(tag) : "");
    const hit = cache.get("pm" + q);
    if (hit && Date.now() - hit.t < 60000) return hit.v;
    const r = await fetch(PM + q);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const v = (await r.json()).map(e => {
      const ms = (e.markets || []).filter(m => !m.closed && m.active !== false && m.acceptingOrders !== false).map(m => ({
        label: m.groupItemTitle || m.question,
        outcomes: J(m.outcomes),
        prices: J(m.outcomePrices).map(Number),
        vol: +m.volumeNum || +m.volume || 0
      })).filter(m => m.prices.length);
      const neg = !!(e.negRisk || e.enableNegRisk);
      if (!neg) { const open = ms.filter(m => m.prices.some(x => x > 0.005 && x < 0.995)); if (open.length) ms.splice(0, ms.length, ...open); }
      return { neg, title: e.title, slug: e.slug, vol24: +e.volume24hr || 0, vol: +e.volume || 0, end: e.endDate, markets: ms };
    }).filter(e => e.markets.length);
    cache.set("pm" + q, { t: Date.now(), v });
    return v;
  }

  return { spotMarkets, spotBalances, pmEvents, elyPools, tokenPools, elyPool, elyCandles, age, post, markets, candles, account, esc, price, usd, pct, fundingHr, fundingApr, short, drawCandles };
})();
