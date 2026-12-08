{
  const C = window.APP_CONFIG;
  const { esc, price, pct, usd, fundingHr, fundingApr, short, age } = HL;
  const $ = id => document.getElementById(id);

  document.querySelectorAll("[data-brand]").forEach(el => el.textContent = C.brand);
  document.title = C.brand + " App";

  const state = { el: { kind: "top", rows: [], montra: false, failed: false, sortK: "", sortDir: -1, prev: {} }, pool: null, tiv: "1h", rows: [], live: true, sortK: "vol", sortDir: -1, coin: "BTC", iv: "1h", side: "long", addr: null };

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };

  // ---------- dialog ----------
  const dlg = $("dlg");
  function say(title, text) {
    $("dlg-t").textContent = title;
    $("dlg-p").textContent = text;
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }
  $("dlg-x").addEventListener("click", () => dlg.close ? dlg.close() : dlg.removeAttribute("open"));

  // ---------- routing ----------
  const VIEWS = ["markets", "token", "spot-hl", "swap", "copy", "stake", "vaults", "perps", "perp-markets", "wallets", "predict", "pevent", "pport"];
  const MODE = { vault: "perps", markets: "spot", token: "spot", "spot-hl": "spot", swap: "spot", copy: "spot", stake: "spot", vaults: "perps", perps: "perps", "perp-markets": "perps", wallets: "perps", predict: "predict", pevent: "predict", pport: "predict" };
  const TABS = {
    spot: [["markets", "Elysium"], ["spot-hl", "Hyperliquid"], ["swap", "Swap"], ["copy", "Copy", COPY.live ? "" : "Soon"], ["stake", "Stake", STAKE.live ? "" : "Soon"]],
    perps: [["perps", "Trade"], ["perp-markets", "Markets"], ["vaults", "Vaults"], ["wallets", "Wallets"]],
    predict: [["predict", "Markets"], ["pport", "Portfolio"]]
  };
  const HOME = { spot: "markets", perps: "perps", predict: "predict" };
  // Clean URLs: /spot, /spot/hyperliquid, /swap, /copy, /stake, /vaults, /perps, /perps/markets, /wallets, /predict, /token/<pool>
  const PATH = { markets: "/spot", "spot-hl": "/spot/hyperliquid", swap: "/swap", copy: "/copy", stake: "/stake", vaults: "/vaults", perps: "/perps", "perp-markets": "/perps/markets", wallets: "/wallets", predict: "/predict", pport: "/predict/portfolio" };
  const pathOf = v => v === "token" ? "/token/" + (state.pool || "") : v === "vault" ? "/vaults/" + (state.vault || "") : v === "pevent" ? "/predict/" + (state.pslug || "") : PATH[v] || "/spot";
  function viewOf(path) {
    const p = path.replace(/\/+$/, "") || "/";
    const t = p.match(/^\/token\/(0x[0-9a-fA-F]{40,64})$/);
    if (t) { state.pool = t[1].toLowerCase(); store.set("pool", state.pool); return "token"; }
    const vm = p.match(/^\/vaults\/(0x[0-9a-fA-F]{40})$/);
    if (vm) { state.vault = vm[1].toLowerCase(); return "vault"; }
    const sk = p.match(/^\/stake\/(0x[0-9a-fA-F]{40})$/);
    if (sk) { state.spool = sk[1].toLowerCase(); return "stake"; }
    const pe = p.match(/^\/predict\/([A-Za-z0-9._-]+)$/);
    if (pe && pe[1] !== "portfolio") { state.pslug = pe[1]; return "pevent"; }
    return Object.keys(PATH).find(k => PATH[k] === p) || "markets";
  }
  function go(v, replace) {
    const p = pathOf(v);
    if (location.pathname !== p) history[replace ? "replaceState" : "pushState"](null, "", p);
    route();
    window.scrollTo(0, 0);
  }
  window.addEventListener("popstate", route);
  document.addEventListener("click", e => {
    const a = e.target.closest("a[href^='/']");
    if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    const p = a.getAttribute("href");
    if (p === "/" || p.startsWith("/docs") || p.startsWith("/assets")) return;
    e.preventDefault();
    if (location.pathname !== p) history.pushState(null, "", p);
    route(); window.scrollTo(0, 0);
  });
  { // old links like /app#perps
    const h = location.hash.slice(1);
    if (VIEWS.includes(h)) history.replaceState(null, "", h === "token" ? "/token/" + (store.get("pool", "") || "") : PATH[h] || "/spot");
  }
  document.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => {
    const m = b.dataset.mode;
    go(store.get("last-" + m, HOME[m]));
  }));
  function route() {
    const v = viewOf(location.pathname);
    const mode = MODE[v];
    if (v !== "token" && v !== "vault" && v !== "pevent") store.set("last-" + mode, v);
    document.querySelectorAll("[data-mode]").forEach(b => b.setAttribute("aria-pressed", b.dataset.mode === mode));
    const bn = v === "swap" ? "swap" : v === "stake" ? "stake" : v === "copy" ? "copy" : mode;
    document.querySelectorAll("[data-bn]").forEach(a => { if (a.dataset.bn === bn) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("subtabs").innerHTML = TABS[mode].map(([h, n, t]) => `<a href="${PATH[h]}">${n}${t ? ` <span class="tag soon">${t}</span>` : ""}</a>`).join("");
    $("subtabs").style.display = TABS[mode].length < 2 ? "none" : "";
    const shown = v === "perp-markets" ? "markets" : v === "spot-hl" ? "perps" : v === "vault" ? "vaults" : v;
    if (v === "perps" || v === "spot-hl") setKind(v === "spot-hl" ? "spot" : "perp");
    VIEWS.filter(n => n !== "perp-markets" && n !== "spot-hl").forEach(n => $("view-" + n).classList.toggle("on", n === shown));
    if (shown === "markets") {
      const perps = v === "perp-markets";
      $("mk-perps").hidden = !perps;
      $("mk-elysium").hidden = perps;
      $("mk-title").textContent = perps ? "Hyperliquid perps" : "Elysium tokens";
    }
    if (mode === "predict") PREDICT.show(v, state.pslug); else document.title = C.brand + " App";
    if (v === "vaults" || v === "vault") showVaults(v === "vault");
    if (v === "copy") COPY.show();
    if (v === "stake") STAKE.show(location.pathname.startsWith("/stake/") ? state.spool : "");
    const cur = v === "token" ? "markets" : v === "vault" ? "vaults" : v === "pevent" ? "predict" : v;
    document.querySelectorAll("#subtabs a").forEach(a => {
      if (a.getAttribute("href") === PATH[cur]) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (v === "perps" || v === "spot-hl") loadChart();
    if (v === "token") loadToken();
  }

  // ---------- markets ----------
  const sortRows = rows => rows.slice().sort((a, b) => {
    const x = a[state.sortK], y = b[state.sortK];
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * state.sortDir;
  });

  function renderMarkets() {
    const q = $("mk-search").value.trim().toUpperCase();
    const rows = sortRows(state.rows).filter(r => !q || r.coin.toUpperCase().includes(q));
    $("mk-body").innerHTML = rows.length ? rows.map(r => `
      <tr data-coin="${esc(r.coin)}">
        <td><b>${esc(r.coin)}</b><span class="muted">-USD</span></td>
        <td class="r num">${price(r.px)}</td>
        <td class="r num ${r.chg >= 0 ? "up" : "down"}">${pct(r.chg)}</td>
        <td class="r num">${usd(r.vol)}</td>
        <td class="r num">${usd(r.oi)}</td>
        <td class="r num ${r.funding >= 0 ? "" : "down"}" title="${fundingApr(r.funding)} a year">${fundingHr(r.funding)}</td>
        <td class="r num">${esc(r.maxLev)}x</td>
      </tr>`).join("") : `<tr><td colspan="7" class="muted">No market matches “${esc(q)}”.</td></tr>`;
  }

  document.querySelectorAll("th[data-k]").forEach(th => th.addEventListener("click", () => {
    const k = th.dataset.k;
    state.sortDir = state.sortK === k ? -state.sortDir : (k === "coin" ? 1 : -1);
    state.sortK = k;
    renderMarkets();
  }));
  $("mk-search").addEventListener("input", () => { renderMarkets(); renderEly(); });
  $("mk-body").addEventListener("click", e => {
    const tr = e.target.closest("tr[data-coin]");
    if (!tr) return;
    selectCoin(tr.dataset.coin);
    go("perps");
  });

  document.querySelectorAll("[data-mt]").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("[data-mt]").forEach(x => x.setAttribute("aria-pressed", x === b));
    const perps = b.dataset.mt === "perps";
    $("mk-perps").hidden = !perps;
    $("mk-elysium").hidden = perps;
  }));

  // ---------- Elysium tokens ----------
  function renderEly() {
    const body = $("el-body");
    if (state.el.failed && !state.el.rows.length) {
      body.innerHTML = `<tr><td colspan="9" class="muted">Couldn't reach the Elysium data feed. Retrying in a minute.</td></tr>`;
      return;
    }
    const q = $("mk-search").value.trim().toUpperCase();
    const ca = /^0X[0-9A-F]{40}$/.test(q) ? q.toLowerCase() : "";
    // A pasted contract address matches the token or the pool; if it's not in the list, look it up.
    if (ca && !state.el.rows.some(r => (r.token || "").toLowerCase() === ca || (r.pool || "").toLowerCase() === ca) && state.el.lookup !== ca) {
      state.el.lookup = ca;
      HL.tokenPools(ca).then(found => {
        found.forEach(f => { if (!state.el.rows.some(r => r.pool === f.pool)) state.el.rows.push(f); });
        if (!found.length) state.el.missing = ca;
        renderEly();
      }).catch(() => {});
    }
    const k = state.el.kind, move = !ca && (k === "gainers" || k === "losers");
    let rows = state.el.rows.filter(r => (!state.el.montra || r.dexId === "montra") && (ca ? (r.token || "").toLowerCase() === ca || (r.pool || "").toLowerCase() === ca
      : !q || r.name.toUpperCase().includes(q) || (r.tname || "").toUpperCase().includes(q)));
    // Movers skip thin pools, where one small trade swings the price.
    if (move) rows = rows.filter(r => r.liq >= 5000 && r.vol >= 1000 && isFinite(r.chg) && (k === "gainers" ? r.chg > 0 : r.chg < 0));
    const val = (r, key) => key === "txs" ? (r.buys || 0) + (r.sells || 0) : key === "created" ? -Date.parse(r.created || 0) : +r[key] || 0;
    const sk = state.el.sortK || (move ? "chg" : ""), sd = state.el.sortK ? state.el.sortDir : k === "losers" ? 1 : -1;
    if (sk) rows = rows.slice().sort((a, b) => (val(a, sk) - val(b, sk)) * sd);
    document.querySelectorAll("th[data-ek]").forEach(th => { th.classList.toggle("on", th.dataset.ek === sk); th.classList.toggle("asc", th.dataset.ek === sk && sd > 0); });
    const prev = state.el.prev, fl = r => { const o = prev[r.pool]; return o == null || o === r.px ? "" : r.px > o ? " fl-up" : " fl-dn"; };
    body.innerHTML = rows.length ? rows.map(r => `
      <tr data-pool="${esc(r.pool)}" style="cursor:pointer">
        <td><b>${esc(r.name)}</b></td>
        <td class="muted">${esc(r.dex)}</td>
        <td class="r num${fl(r)}">$${price(r.px)}</td>
        <td class="r num ${r.chg >= 0 ? "up" : "down"}">${pct(r.chg)}</td>
        <td class="r num">${usd(r.vol)}</td>
        <td class="r num">${usd(r.liq)}</td>
        <td class="r num">${r.fdv ? usd(r.fdv) : "–"}</td>
        <td class="r num"><span class="up">${esc(r.buys)}</span> / <span class="down">${esc(r.sells)}</span></td>
        <td class="r num muted">${age(r.created)}</td>
      </tr>`).join("") : `<tr><td colspan="9" class="muted">${ca ? (state.el.missing === ca ? "No Elysium pool found for this address." : "Looking up this address…") : state.el.rows.length ? "No pair matches this filter." : "Loading Elysium pools…"}</td></tr>`;
    state.el.prev = Object.fromEntries(state.el.rows.map(r => [r.pool, r.px]));
  }
  async function loadEly() {
    try {
      state.el.rows = await HL.elyPools(state.el.kind === "new" ? "new" : "top");
      state.el.failed = false;
      buildSwapTokens();
    } catch (e) { state.el.failed = true; }
    renderEly();
  }
  document.querySelectorAll("[data-el]").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("[data-el]").forEach(x => x.setAttribute("aria-pressed", x === b));
    const was = state.el.kind === "new", now = b.dataset.el === "new";
    state.el.kind = b.dataset.el; state.el.sortK = "";
    if (was !== now) { state.el.rows = []; state.el.prev = {}; renderEly(); loadEly(); } else renderEly();
  }));
  // Click a column to sort by it; click again to flip the order.
  document.querySelectorAll("th[data-ek]").forEach(th => th.addEventListener("click", () => {
    const k = th.dataset.ek, mv = state.el.kind === "gainers" || state.el.kind === "losers";
    const cur = state.el.sortK || (mv ? "chg" : ""), dir = state.el.sortK ? state.el.sortDir : state.el.kind === "losers" ? 1 : -1;
    state.el.sortDir = cur === k ? -dir : -1; state.el.sortK = k;
    renderEly();
  }));
  $("el-montra").addEventListener("change", e => { state.el.montra = e.target.checked; renderEly(); });
  $("el-body").addEventListener("click", e => {
    const tr = e.target.closest("tr[data-pool]");
    if (!tr) return;
    state.pool = tr.dataset.pool; store.set("pool", state.pool);
    go("token");
  });

  // ---------- token terminal ----------
  let tokReq = 0, curTok = null;
  async function loadToken() {
    if (!state.pool) { go("markets", true); return; }
    const id = ++tokReq;
    try {
      const [t, c] = await Promise.all([HL.elyPool(state.pool), HL.elyCandles(state.pool, state.tiv)]);
      if (id !== tokReq) return;
      curTok = t;
      $("tk-name").textContent = t.name;
      $("tk-px").textContent = "$" + price(t.px);
      $("tk-chg").textContent = pct(t.chg); $("tk-chg").className = "mono " + (t.chg >= 0 ? "up" : "down");
      $("tk-dex").textContent = t.dex;
      $("tk-stats").innerHTML = `
        <span>24h volume<b>${usd(t.vol)}</b></span><span>Liquidity<b>${usd(t.liq)}</b></span>
        <span>Market cap<b>${t.fdv ? usd(t.fdv) : "–"}</b></span>
        <span>24h buys / sells<b><span class="up">${esc(t.buys)}</span> / <span class="down">${esc(t.sells)}</span></b></span>
        <span>Pair age<b>${age(t.created)}</b></span>`;
      $("tk-addr").textContent = t.token;
      $("tk-ds").href = "https://dexscreener.com/elysium/" + encodeURIComponent(t.pool);
      if (c.length) HL.drawCandles($("tk-chart"), c);
    } catch (e) {
      $("tk-stats").innerHTML = `<span>Couldn't load this pair right now. Try again in a minute.</span>`;
    }
  }
  document.querySelectorAll("[data-tiv]").forEach(b => b.addEventListener("click", () => {
    state.tiv = b.dataset.tiv;
    document.querySelectorAll("[data-tiv]").forEach(x => x.setAttribute("aria-pressed", x === b));
    loadToken();
  }));
  $("tk-copy").addEventListener("click", async () => {
    if (!curTok) return;
    try { await navigator.clipboard.writeText(curTok.token); $("tk-copy").textContent = "Copied"; }
    catch (e) { $("tk-copy").textContent = "Select and copy"; }
    setTimeout(() => { $("tk-copy").textContent = "Copy address"; }, 1500);
  });
  $("tk-swap").addEventListener("click", e => {
    e.preventDefault();
    if (curTok && curTok.token) swapTo(curTok.token, curTok.symbol, curTok.dec);
    go("swap");
  });


  // ---------- perps ----------
  state.kind = "perp"; state.spot = []; state.bal = [];
  const list = () => state.kind === "spot" ? state.spot : state.rows;
  const spot = () => state.kind === "spot";
  const cur = () => list().find(r => r.coin === state.coin) || list()[0];
  const nameOf = c => { const r = state.spot.find(x => x.coin === c); return r ? r.name : c; };
  const balOf = coin => { const b = state.bal.find(x => x.coin === coin); return b ? Math.max(0, +b.total - +b.hold) : 0; };
  function setKind(k) {
    const changed = state.kind !== k;
    state.kind = k;
    state.coin = store.get(k === "spot" ? "spotCoin" : "coin", k === "spot" ? "@107" : "BTC");
    if (list().length && !list().find(r => r.coin === state.coin)) state.coin = list()[0].coin;
    const S = k === "spot";
    $("t-long").textContent = S ? "Buy" : "Long";
    $("t-short").textContent = S ? "Sell" : "Short";
    $("t-size-l").textContent = S ? "Amount (USDC)" : "Margin (USDC)";
    $("t-lev-f").style.display = S ? "none" : "";
    $("t-tpsl-l").style.display = S ? "none" : "";
    $("t-tpsl-f").style.display = !S && $("t-tpsl").checked ? "" : "none";
    $("t-pos-l").textContent = S ? "Total" : "Position size";
    $("t-coin-l").textContent = S ? "Amount in coin" : "Size in coin";
    $("acct-pos-l").textContent = S ? "Balances" : "Positions";
    
    if (changed) { $("t-size").value = ""; $("t-limit").value = ""; msg(""); }
    renderPicker(); renderHead(); loadPositions();
  }

  function renderPicker() {
    const q = $("pk-search").value.trim().toUpperCase();
    const rows = list().slice().sort((a, b) => b.vol - a.vol).filter(r => !q || (r.name || r.coin).toUpperCase().includes(q));
    $("pk-list").innerHTML = rows.map(r =>
      `<button type="button" data-coin="${esc(r.coin)}" aria-pressed="${r.coin === state.coin}"><span>${esc(r.spot ? r.base : r.coin)}</span><span class="${r.chg >= 0 ? "up" : "down"}">${pct(r.chg)}</span></button>`).join("");
  }
  $("pk-search").addEventListener("input", renderPicker);
  $("pk-list").addEventListener("click", e => {
    const b = e.target.closest("button[data-coin]");
    if (b) selectCoin(b.dataset.coin);
  });

  function renderHead() {
    const r = cur();
    if (!r) return;
    $("pp-coin").textContent = r.spot ? r.name : r.coin + "-USD";
    $("pp-px").textContent = price(r.px);
    $("pp-chg").textContent = pct(r.chg);
    $("pp-chg").className = "mono " + (r.chg >= 0 ? "up" : "down");
    if (r.spot) {
      $("pp-stats").innerHTML = `<span>24h volume<b>${usd(r.vol)}</b></span><span>Market cap<b>${r.mcap ? usd(r.mcap) : "–"}</b></span><span>Market<b>Hyperliquid spot</b></span>`;
      updateTicket();
      return;
    }
    $("pp-stats").innerHTML = `
      <span>24h volume<b>${usd(r.vol)}</b></span>
      <span>Open interest<b>${usd(r.oi)}</b></span>
      <span>Funding 1h<b>${fundingHr(r.funding)}</b></span>
      <span>Funding APR<b>${fundingApr(r.funding)}</b></span>
      <span>Max leverage<b>${esc(r.maxLev)}x</b></span>`;
    const lev = $("t-lev");
    lev.max = r.maxLev;
    if (+lev.value > r.maxLev) lev.value = r.maxLev;
    updateTicket();
  }

  function selectCoin(coin) {
    state.coin = coin;
    store.set(spot() ? "spotCoin" : "coin", coin);
    renderPicker();
    renderHead();
    loadChart();
  }

  const HOURS = { "15m": 24, "1h": 96, "4h": 24 * 20, "1d": 24 * 120 };
  let chartReq = 0;
  async function loadChart() {
    const r = cur();
    if (!r || !$("view-perps").classList.contains("on")) return;
    const id = ++chartReq;
    const c = await HL.candles(r.coin, state.iv, HOURS[state.iv]);
    if (id !== chartReq) return;
    HL.drawCandles($("pp-chart"), c.rows);
  }
  document.querySelectorAll("[data-iv]").forEach(b => b.addEventListener("click", () => {
    state.iv = b.dataset.iv;
    document.querySelectorAll("[data-iv]").forEach(x => x.setAttribute("aria-pressed", x === b));
    loadChart();
  }));

  // ticket
  document.querySelectorAll("[data-side]").forEach(b => b.addEventListener("click", () => {
    state.side = b.dataset.side;
    document.querySelectorAll("[data-side]").forEach(x => x.setAttribute("aria-pressed", x === b));
    updateTicket();
  }));
  function updateTicket() {
    const r = cur();
    const m = parseFloat($("t-size").value) || 0;
    const lev = spot() ? 1 : +$("t-lev").value;
    const isLim = state.ot === "limit";
    const lp = parseFloat($("t-limit").value) || 0;
    const ref = isLim && lp ? lp : r ? r.px : 0;
    $("t-px-l").textContent = isLim ? "Mark price" : "Est. fill near";
    tpslHint("t-tp", "t-tp-r", ref, lev, m);
    tpslHint("t-sl", "t-sl-r", ref, lev, m);
    $("t-lev-v").textContent = lev + "x";
    $("t-px").textContent = r ? price(r.px) : "–";
    $("t-pos").textContent = m ? usd(m * lev) : "–";
    $("t-coin").textContent = m && ref ? (m * lev / ref).toPrecision(5) + " " + (r.spot ? r.base : r.coin) : "–";
    if (spot()) {
      const sell = state.side === "short";
      $("t-avail").textContent = !state.addr ? "–" : sell && r ? `${+balOf(r.base).toPrecision(6)} ${r.base}` : usd(balOf("USDC"));
      const need = !sell && m > balOf("USDC") ? m - balOf("USDC") : 0;
      $("t-move").style.display = state.addr && need > 0 && state.avail > 0 ? "" : "none";
      $("t-move").textContent = "Move " + usd(Math.min(need, state.avail || 0)) + " USDC from perps";
    } else {
      $("t-move").style.display = "none";
      $("t-avail").textContent = state.avail == null ? "–" : usd(state.avail);
    }
    $("t-fee-row").style.display = TRADE.builder && (!state.addr || !TRADE.ready(state.addr) || TRADE.charging(state.addr)) ? "" : "none";
    $("t-fee").textContent = m ? TRADE.feeRate + " · " + usd(m * lev * parseFloat(TRADE.feeRate) / 100) : TRADE.feeRate;
    const go = $("t-go");
    const on = state.addr && TRADE.ready(state.addr);
    go.disabled = !!state.busy;
    go.textContent = state.busy ? state.busy : !state.addr ? "Connect wallet" : !on ? "Enable trading" : spot() ? (state.side === "long" ? "Buy " : "Sell ") + (r ? r.base : "") : (state.side === "long" ? "Long " : "Short ") + (r ? r.coin : "");
    go.style.background = state.addr ? (state.side === "long" ? "var(--up)" : "var(--down)") : "";
    go.style.color = state.addr ? "#fff" : "";
  }
  state.ot = "market";
  function tpslHint(inp, out, ref, lev, m) {
    const v = parseFloat($(inp).value), el = $(out);
    if (!v || !ref) { el.textContent = ""; el.className = "mono"; return; }
    const move = (v - ref) / ref * (state.side === "long" ? 1 : -1);
    el.textContent = (move >= 0 ? "+" : "") + (move * lev * 100).toFixed(1) + "% · " + (move >= 0 ? "+" : "-") + usd(Math.abs(move * lev * m)).replace("-", "");
    el.className = "mono " + (move >= 0 ? "up" : "down");
  }
  document.querySelectorAll("[data-ot]").forEach(b => b.addEventListener("click", () => {
    state.ot = b.dataset.ot;
    document.querySelectorAll("[data-ot]").forEach(x => x.setAttribute("aria-pressed", x === b));
    $("t-limit-f").style.display = state.ot === "limit" ? "" : "none";
    const r = cur();
    if (state.ot === "limit" && r && !$("t-limit").value) $("t-limit").value = +(+r.px).toPrecision(5);
    updateTicket();
  }));
  $("t-tpsl").addEventListener("change", () => { $("t-tpsl-f").style.display = $("t-tpsl").checked ? "" : "none"; updateTicket(); });
  ["t-limit", "t-tp", "t-sl"].forEach(id => $(id).addEventListener("input", updateTicket));
  $("t-size").addEventListener("input", updateTicket);
  $("t-lev").addEventListener("input", updateTicket);
  function msg(text, kind) {
    const el = $("t-msg");
    el.hidden = !text; el.textContent = text || ""; el.className = "note" + (kind ? " " + kind : "");
  }
  const DEPOSIT = "Your Hyperliquid account has no funds yet. Deposit first, then try again.";
  function niceErr(e) {
    const t = (e && (e.message || e.toString())) || "";
    if (/user (rejected|denied)|rejected|denied|4001/i.test(t)) return "Cancelled in your wallet. Nothing was sent.";
    if (/Must deposit/i.test(t)) { setTimeout(() => FUND.hyperliquid(refreshAcct), 300); return DEPOSIT; }
    if (/does not exist/i.test(t)) return "Your trading key is no longer approved. Press Enable trading again.";
    if (/Insufficient margin|insufficient/i.test(t)) return "Not enough available margin for this order.";
    if (/minimum value|\$10/i.test(t)) return "Orders must be worth at least $10.";
    return t.length > 160 ? t.slice(0, 160) + "…" : t || "Something went wrong. Try again.";
  }
  async function busy(label, fn) {
    state.busy = label; updateTicket();
    try { return await fn(); } finally { state.busy = null; updateTicket(); }
  }
  async function enableTrading() {
    msg("Approve in your wallet. This key can open and close positions, never withdraw.");
    try {
      await busy("Waiting for wallet…", () => TRADE.enable(window.ethereum, state.addr));
      msg("Trading enabled on this device.", "ok");
    } catch (e) { msg(niceErr(e), "err"); }
  }
  $("t-go").addEventListener("click", async () => {
    if (state.busy) return;
    if (!state.addr) return connect();
    if (!TRADE.ready(state.addr)) return enableTrading();
    const r = cur();
    if (!r || r.asset == null) return msg("Live prices are needed to trade. Try again in a moment.", "err");
    if (r.spot) return spotOrder(r);
    const margin = parseFloat($("t-size").value) || 0;
    const lev = Math.min(+$("t-lev").value, r.maxLev);
    if (margin * lev < 10) return msg("Orders must be worth at least $10.", "err");
    if (state.avail != null && margin > state.avail) return msg("That's more than your available margin (" + usd(state.avail) + ").", "err");
    const isBuy = state.side === "long";
    const isLim = state.ot === "limit";
    const lp = parseFloat($("t-limit").value) || 0;
    if (isLim && !lp) return msg("Enter a limit price.", "err");
    const ref = isLim ? lp : r.px;
    const useT = $("t-tpsl").checked;
    const tp = useT ? parseFloat($("t-tp").value) || null : null;
    const sl = useT ? parseFloat($("t-sl").value) || null : null;
    if (useT && !tp && !sl) return msg("Enter a take profit or stop loss price, or untick it.", "err");
    if (tp && (isBuy ? tp <= ref : tp >= ref)) return msg(`Take profit must be ${isBuy ? "above" : "below"} ${price(ref)} for a ${isBuy ? "long" : "short"}.`, "err");
    if (sl && (isBuy ? sl >= ref : sl <= ref)) return msg(`Stop loss must be ${isBuy ? "below" : "above"} ${price(ref)} for a ${isBuy ? "long" : "short"}.`, "err");
    msg("");
    try {
      const st = await busy("Sending…", async () => {
        await TRADE.setLeverage(state.addr, r.asset, lev, true);
        return TRADE.place(state.addr, { asset: r.asset, szDec: r.szDec, isBuy, sz: margin * lev / ref, mark: r.px, kind: state.ot, limitPx: lp, tp, sl });
      });
      const f = st && st.filled;
      const extra = tp || sl ? " TP/SL set." : "";
      msg(f ? `${isBuy ? "Bought" : "Sold"} ${f.totalSz} ${r.coin} at ${price(+f.avgPx)}.${extra}`
        : st && st.resting ? `Limit order placed at ${price(lp)}.${extra}` : "Order sent." + extra, "ok");
      $("t-size").value = ""; $("t-tp").value = ""; $("t-sl").value = ""; updateTicket();
      setTimeout(loadPositions, 1200);
    } catch (e) {
      msg(niceErr(e), "err");
      updateTicket();
    }
  });
  async function spotOrder(r) {
    const amt = parseFloat($("t-size").value) || 0;
    const isBuy = state.side === "long";
    const isLim = state.ot === "limit";
    const lp = parseFloat($("t-limit").value) || 0;
    if (isLim && !lp) return msg("Enter a limit price.", "err");
    if (amt < 10) return msg("Orders must be worth at least $10.", "err");
    const ref = isLim ? lp : r.px;
    let sz = amt / ref;
    if (isBuy && amt > balOf("USDC")) return msg(`You have ${usd(balOf("USDC"))} USDC in spot. Move USDC from perps or lower the amount.`, "err");
    if (!isBuy) {
      const have = balOf(r.base);
      if (sz > have * 1.0001) return msg(`You have ${+have.toPrecision(6)} ${r.base}.`, "err");
      const f = Math.pow(10, r.szDec);
      sz = Math.floor(Math.min(sz, have) * f) / f;
    }
    msg("");
    try {
      const st = await busy("Sending…", () => TRADE.place(state.addr, { asset: r.asset, szDec: r.szDec, isBuy, sz, mark: r.px, kind: state.ot, limitPx: lp, spot: true }));
      const f = st && st.filled;
      msg(f ? `${isBuy ? "Bought" : "Sold"} ${f.totalSz} ${r.base} at ${price(+f.avgPx)}.` : st && st.resting ? `Limit order placed at ${price(lp)}.` : "Order sent.", "ok");
      $("t-size").value = ""; updateTicket();
      setTimeout(loadPositions, 1200);
    } catch (e) { msg(niceErr(e), "err"); updateTicket(); }
  }
  $("t-max").addEventListener("click", e => {
    e.preventDefault();
    const r = cur();
    if (!state.addr || !r) return;
    let v = spot() ? (state.side === "long" ? balOf("USDC") : balOf(r.base) * r.px) : state.avail || 0;
    $("t-size").value = v > 0 ? Math.floor(v * 100) / 100 : "";
    updateTicket();
  });
  $("t-dep").addEventListener("click", e => { e.preventDefault(); FUND.hyperliquid(refreshAcct); });
  $("t-move").addEventListener("click", async () => {
    const need = Math.min((parseFloat($("t-size").value) || 0) - balOf("USDC"), state.avail || 0);
    if (!(need > 0)) return;
    msg("Approve the transfer in your wallet.");
    try {
      await busy("Waiting for wallet…", () => TRADE.transfer(window.ethereum, state.addr, need, false));
      msg("USDC moved to your spot balance.", "ok");
      setTimeout(loadPositions, 800);
    } catch (e) { msg(niceErr(e), "err"); }
  });

  async function closePosition(coin, szi) {
    const r = state.rows.find(x => x.coin === coin);
    if (!r || r.asset == null || !TRADE.ready(state.addr)) return say("Enable trading first", "Open the Perps tab and press Enable trading, then you can close positions here.");
    try {
      await TRADE.market(state.addr, { asset: r.asset, szDec: r.szDec, isBuy: szi < 0, sz: Math.abs(szi), mark: r.px, reduceOnly: true });
      setTimeout(loadPositions, 1200);
    } catch (e) { say("Couldn't close " + coin, niceErr(e)); }
  }
  // ---------- open orders ----------
  const OT = { "Limit": "Limit", "Stop Market": "Stop loss", "Take Profit Market": "Take profit", "Stop Limit": "Stop limit", "Take Profit Limit": "TP limit" };
  async function loadOrders() {
    const out = $("ord-body");
    if (!state.addr) { state.orders = []; out.innerHTML = `<div class="empty"><p>Connect a wallet to see your open orders.</p></div>`; $("ord-n").textContent = ""; $("ord-all").hidden = true; return; }
    try {
      const list = (await HL.post({ type: "frontendOpenOrders", user: state.addr })).filter(o => spot() ? state.spot.some(x => x.coin === o.coin) : state.rows.some(x => x.coin === o.coin));
      state.orders = list;
      $("ord-n").textContent = list.length ? list.length : "";
      $("ord-all").hidden = !list.length || state.acct !== "ord";
      out.innerHTML = !list.length ? `<div class="empty"><p>No open orders.</p></div>` :
        `<table><thead><tr><th>Market</th><th>Type</th><th class="r">Size</th><th class="r">Price</th><th class="r">Trigger</th><th class="r">Placed</th><th></th></tr></thead><tbody>` +
        list.map(o => `<tr><td><b>${esc(nameOf(o.coin))}</b> <span class="${o.side === "B" ? "up" : "down"}">${o.side === "B" ? "Buy" : "Sell"}</span></td>
          <td>${esc(OT[o.orderType] || o.orderType || "Limit")}${o.reduceOnly ? ' <span class="note">reduce</span>' : ""}</td>
          <td class="r num">${esc(+o.sz === 0 && o.origSz ? o.origSz : o.sz)}</td>
          <td class="r num">${o.isTrigger && /Market/.test(o.orderType || "") ? "Market" : price(+o.limitPx)}</td>
          <td class="r num">${o.isTrigger ? esc(o.triggerCondition || price(+o.triggerPx)) : "–"}</td>
          <td class="r num muted">${new Date(o.timestamp).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
          <td class="r"><button type="button" class="btn-x" data-cancel="${esc(o.oid)}" data-coin="${esc(o.coin)}">Cancel</button></td></tr>`).join("") + `</tbody></table>`;
    } catch (e) {
      out.innerHTML = `<div class="empty"><p>Couldn't load open orders. Try again in a moment.</p></div>`;
    }
  }
  async function cancelOrders(list) {
    if (!TRADE.ready(state.addr)) return say("Enable trading first", "Press Enable trading in the order panel, then you can cancel orders here.");
    const assetOf = c => (list().find(x => x.coin === c) || {}).asset;
    const items = list.map(o => ({ a: assetOf(o.coin), o: +o.oid })).filter(x => x.a != null);
    try { await TRADE.cancel(state.addr, items); }
    catch (e) { say("Couldn't cancel", niceErr(e)); }
    setTimeout(loadOrders, 800);
  }
  $("ord-body").addEventListener("click", e => {
    const b = e.target.closest("button[data-cancel]");
    if (!b) return;
    b.disabled = true; b.textContent = "Cancelling…";
    cancelOrders([{ coin: b.dataset.coin, oid: b.dataset.cancel }]);
  });
  $("ord-all").addEventListener("click", () => { $("ord-all").disabled = true; cancelOrders(state.orders || []).finally(() => { $("ord-all").disabled = false; }); });
  state.acct = "pos";
  document.querySelectorAll("[data-acct]").forEach(b => b.addEventListener("click", () => {
    state.acct = b.dataset.acct;
    document.querySelectorAll("[data-acct]").forEach(x => x.setAttribute("aria-pressed", x === b));
    $("pos-body").hidden = state.acct !== "pos";
    $("ord-body").hidden = state.acct !== "ord";
    $("pos-note").style.visibility = state.acct === "pos" ? "" : "hidden";
    $("ord-all").hidden = state.acct !== "ord" || !(state.orders || []).length;
  }));
  setInterval(() => { if (state.addr && $("view-perps").classList.contains("on") && !document.hidden) loadPositions(); }, 20000);

  $("pos-body").addEventListener("click", e => {
    const b = e.target.closest("button[data-close]");
    if (!b) return;
    b.disabled = true; b.textContent = "Closing…";
    closePosition(b.dataset.close, +b.dataset.szi);
  });

  // ---------- wallet ----------
  async function connect() {
    const eth = window.ethereum;
    if (!eth) {
      say("No wallet found", "Install Rabby or MetaMask in this browser, then try again. On phones, use the mobile app once it's out: it has a wallet built in.");
      return;
    }
    try {
      const [a] = await eth.request({ method: "eth_requestAccounts" });
      setAddr(a);
    } catch (e) {
      say("Wallet not connected", "The request was rejected or closed. Nothing was signed.");
    }
  }
  function setAddr(a) {
    state.addr = a ? a.toLowerCase() : null;
    $("connect").textContent = state.addr ? short(state.addr) : "Connect wallet";
    updateTicket();
    loadPositions();
    swapBalances(); renderSwap();
    if (vt.det) { loadVault(); loadMine(); }
    PREDICT.wallet();
    STAKE.wallet();
    COPY.wallet();
  }
  $("connect").addEventListener("click", () => {
    if (!state.addr) return connect();
    $("track-addr").value = state.addr;
    go("wallets");
    track(state.addr);
  });
  if (window.ethereum && window.ethereum.on) {
    window.ethereum.on("accountsChanged", a => setAddr(a[0]));
    window.ethereum.request({ method: "eth_accounts" }).then(a => a[0] && setAddr(a[0])).catch(() => {});
  }

  function positionsTable(st, own) {
    const ps = (st.assetPositions || []).map(p => p.position).filter(p => +p.szi !== 0);
    if (!ps.length) return `<div class="empty"><p>No open positions.</p></div>`;
    return `<table><thead><tr><th>Market</th><th class="r">Size</th><th class="r">Value</th><th class="r">Entry</th><th class="r">Liq. price</th><th class="r">Lev.</th><th class="r">Unrealised PnL</th>${own ? "<th></th>" : ""}</tr></thead><tbody>` +
      ps.map(p => {
        const sz = +p.szi, pnl = +p.unrealizedPnl;
        return `<tr><td><b>${esc(p.coin)}</b> <span class="${sz > 0 ? "up" : "down"}">${sz > 0 ? "Long" : "Short"}</span></td>
          <td class="r num">${esc(Math.abs(sz))}</td><td class="r num">${usd(+p.positionValue)}</td>
          <td class="r num">${price(+p.entryPx)}</td><td class="r num">${p.liquidationPx ? price(+p.liquidationPx) : "–"}</td>
          <td class="r num">${esc(p.leverage ? p.leverage.value : "–")}x</td>
          <td class="r num ${pnl >= 0 ? "up" : "down"}">${pnl >= 0 ? "+" : ""}${usd(pnl)}</td>${own ? `<td class="r"><button type="button" class="btn-x" data-close="${esc(p.coin)}" data-szi="${sz}">Close</button></td>` : ""}</tr>`;
      }).join("") + `</tbody></table>`;
  }

  // Deposits take about a minute to reach Hyperliquid: check a few times.
  const refreshAcct = () => [20e3, 60e3, 120e3].forEach(t => setTimeout(() => { if (state.addr) loadPositions().then(updateTicket).catch(() => {}); }, t));
  async function loadPositions() {
    const out = $("pos-body");
    if (!state.addr) { state.avail = null; out.innerHTML = `<div class="empty"><p>Connect a wallet to see your Hyperliquid positions.</p></div>`; $("pos-note").textContent = ""; return; }
    out.innerHTML = `<div class="empty"><p>Loading…</p></div>`;
    try {
      const [{ state: st }, bal] = await Promise.all([HL.account(state.addr), HL.spotBalances(state.addr).catch(() => [])]);
      state.bal = bal;
      if (spot()) {
        state.avail = +st.withdrawable;
        const rows = bal.filter(b => +b.total > 0).map(b => {
          const m = state.spot.find(x => x.base === b.coin);
          return { ...b, px: b.coin === "USDC" ? 1 : m ? m.px : 0 };
        }).sort((a, b) => b.total * b.px - a.total * a.px);
        const total = rows.reduce((s, b) => s + b.total * b.px, 0);
        $("pos-note").textContent = "Spot value " + usd(total);
        $("pos-n").textContent = rows.length ? rows.length : "";
        out.innerHTML = !rows.length ? `<div class="empty"><p>No spot balances. Move USDC from perps to start trading spot.</p></div>` :
          `<table><thead><tr><th>Coin</th><th class="r">Total</th><th class="r">Available</th><th class="r">Value</th></tr></thead><tbody>` +
          rows.map(b => `<tr><td><b>${esc(b.coin)}</b></td><td class="r num">${esc(+(+b.total).toPrecision(8))}</td><td class="r num">${esc(+(b.total - b.hold).toPrecision(8))}</td><td class="r num">${b.px ? usd(b.total * b.px) : "–"}</td></tr>`).join("") + `</tbody></table>`;
        updateTicket();
        loadOrders();
        return;
      }
      $("pos-note").textContent = "Account value " + usd(+st.marginSummary.accountValue);
      state.avail = +st.withdrawable;
      updateTicket();
      out.innerHTML = positionsTable(st, true);
      const n = (st.assetPositions || []).filter(p => +p.position.szi !== 0).length;
      $("pos-n").textContent = n ? n : "";
      loadOrders();
    } catch (e) {
      out.innerHTML = `<div class="empty"><p>Couldn't reach Hyperliquid. Try again in a moment.</p></div>`;
    }
  }

  // ---------- wallet tracker ----------
  const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a);
  let watch = store.get("watch", []);
  function renderWatch() {
    $("watch").innerHTML = watch.map(a => `<button type="button" data-a="${esc(a)}">${esc(short(a))}</button>`).join("");
  }
  $("watch").addEventListener("click", e => {
    const b = e.target.closest("button[data-a]");
    if (b) { $("track-addr").value = b.dataset.a; track(b.dataset.a); }
  });
  $("track-form").addEventListener("submit", e => {
    e.preventDefault();
    const a = $("track-addr").value.trim();
    if (!isAddr(a)) { $("track-out").innerHTML = `<div class="card" style="margin-top:14px"><div class="empty"><p>That doesn't look like a wallet address. It should start with 0x and be 42 characters long.</p></div></div>`; return; }
    track(a);
  });

  async function track(a) {
    a = a.toLowerCase();
    watch = [a, ...watch.filter(x => x !== a)].slice(0, 8);
    store.set("watch", watch);
    renderWatch();
    const out = $("track-out");
    out.innerHTML = `<div class="card" style="margin-top:14px"><div class="empty"><p>Loading ${esc(short(a))}…</p></div></div>`;
    try {
      const { state: st, fills } = await HL.account(a);
      const ms = st.marginSummary;
      const fillRows = fills.length ? `<table><thead><tr><th>Time</th><th>Market</th><th>Side</th><th class="r">Price</th><th class="r">Size</th><th class="r">Closed PnL</th></tr></thead><tbody>` +
        fills.map(f => {
          const pnl = +f.closedPnl;
          return `<tr><td class="num muted">${esc(new Date(f.time).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }))}</td>
            <td><b>${esc(f.coin)}</b></td><td class="${f.side === "B" ? "up" : "down"}">${f.side === "B" ? "Buy" : "Sell"}</td>
            <td class="r num">${price(+f.px)}</td><td class="r num">${esc(f.sz)}</td>
            <td class="r num ${pnl > 0 ? "up" : pnl < 0 ? "down" : "muted"}">${pnl ? usd(pnl) : "–"}</td></tr>`;
        }).join("") + `</tbody></table>` : `<div class="empty"><p>No fills yet.</p></div>`;
      out.innerHTML = `
        <div class="card" style="margin-top:14px">
          <div class="card-h"><h2 class="mono">${esc(short(a))}</h2><span class="note">Hyperliquid account</span></div>
          <div class="kpis mono">
            <div>Account value<b>${usd(+ms.accountValue)}</b></div>
            <div>Position value<b>${usd(+ms.totalNtlPos)}</b></div>
            <div>Margin used<b>${usd(+ms.totalMarginUsed)}</b></div>
            <div>Withdrawable<b>${usd(+st.withdrawable)}</b></div>
          </div>
          <div class="scroll">${positionsTable(st)}</div>
        </div>
        <div class="card" style="margin-top:14px">
          <div class="card-h"><h2>Recent fills</h2><span class="note">Last 25</span></div>
          <div class="scroll">${fillRows}</div>
        </div>`;
    } catch (e) {
      out.innerHTML = `<div class="card" style="margin-top:14px"><div class="empty"><p>Couldn't load this wallet from Hyperliquid. Try again in a moment.</p></div></div>`;
    }
  }

  // ---------- swap (Elysium, best route via KyberSwap) ----------
  const NAT = SWAP.NATIVE.toLowerCase();
  const S = () => SWAP.net(sw.net);
  const sw = { net: "elysium", tokens: new Map(), q: null, qid: 0, slip: 50, busy: null, err: "", bal: {}, loading: false, pools: {} };
  // Tokens shown first on each network. More come from the network's top pools.
  const DEFS = {
    elysium: [
      { address: NAT, symbol: "HYPE", name: "Hyperliquid", dec: 18, liq: 3e12 },
      { address: "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65", symbol: "USDC", name: "USD Coin", dec: 6, liq: 2e12 },
      { address: "0xba876237b0f021a6c6d852d6c26e107997cc5e81", symbol: "WHYPE", name: "Wrapped HYPE", dec: 18, liq: 1e12 }
    ],
    hyperevm: [
      { address: NAT, symbol: "HYPE", name: "Hyperliquid", dec: 18, liq: 3e12 },
      { address: "0xb88339cb7199b77e23db6e890353e22632ba630f", symbol: "USDC", name: "USD Coin", dec: 6, liq: 2e12 },
      { address: "0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb", symbol: "USDT0", name: "USD₮0", dec: 6, liq: 1.5e12 },
      { address: "0x5555555555555555555555555555555555555555", symbol: "WHYPE", name: "Wrapped HYPE", dec: 18, liq: 1e12 },
      { address: "0x9fdbda0a5e284c32744d2f17ee5c74b284993463", symbol: "UBTC", name: "Unit Bitcoin", dec: 8, liq: 9e11 },
      { address: "0xbe6727b535545c67d5caa73dea54865b92cf7907", symbol: "UETH", name: "Unit Ethereum", dec: 18, liq: 8e11 }
    ]
  };
  const DEF = new Proxy([], { get: (_, k) => DEFS[sw.net][k], has: (_, k) => k in DEFS[sw.net] });
  const tokAddr = a => /^0x0{40}$/i.test(a) ? NAT : a.toLowerCase();
  function addTok(t) {
    const a = tokAddr(t.address), cur = sw.tokens.get(a);
    if (!cur) sw.tokens.set(a, { ...t, address: a });
    else { if (t.liq > (cur.liq || 0)) cur.liq = t.liq; if (cur.dec == null && t.dec != null) cur.dec = t.dec; if (!cur.name && t.name) cur.name = t.name; }
    return sw.tokens.get(a);
  }
  function renderSwapOptions() {
    const keep = [$("s-from").value, $("s-to").value];
    const list = [...sw.tokens.values()].sort((x, y) => (y.liq || 0) - (x.liq || 0));
    const seen = {}; list.forEach(t => { seen[t.symbol] = (seen[t.symbol] || 0) + 1; });
    const opts = list.map(t => `<option value="${esc(t.address)}">${esc(t.symbol)}${seen[t.symbol] > 1 && t.address !== NAT ? " · " + esc(t.address.slice(0, 6)) : ""}</option>`).join("");
    $("s-from").innerHTML = opts; $("s-to").innerHTML = opts;
    $("s-from").value = sw.tokens.has(keep[0]) ? keep[0] : DEF[1].address;
    $("s-to").value = sw.tokens.has(keep[1]) ? keep[1] : NAT;
    tokLabels();
  }
  function tokLabels() {
    const f = sw.tokens.get($("s-from").value), t = sw.tokens.get($("s-to").value);
    $("s-from-b").textContent = f ? f.symbol : "Select";
    $("s-to-b").textContent = t ? t.symbol : "Select";
  }
  function addPoolTokens(rows) {
    rows.forEach(r => {
      if (r.token && r.symbol) addTok({ address: r.token, symbol: r.symbol, name: r.tname, dec: r.dec, liq: r.liq });
      if (r.quote && r.qsymbol) addTok({ address: r.quote, symbol: r.qsymbol, dec: r.qdec, liq: r.liq });
    });
  }
  function buildSwapTokens() {
    if (sw.net !== "elysium") return;
    DEF.forEach(addTok);
    addPoolTokens(state.el.rows);
    renderSwapOptions();
    if (!sw.q) quoteSoon();
  }
  async function loadNetTokens() {
    const net = sw.net;
    try {
      const rows = sw.pools[net] || (sw.pools[net] = await HL.elyPools("top", net));
      if (net !== sw.net) return;
      addPoolTokens(rows); renderSwapOptions();
    } catch (e) {}
  }
  function setNet(net) {
    if (net === sw.net || sw.busy) return;
    sw.net = net; sw.tokens = new Map(); sw.bal = {}; sw.q = null; sw.err = "";
    document.querySelectorAll("[data-snet]").forEach(b => b.setAttribute("aria-pressed", b.dataset.snet === net));
    $("s-foot").textContent = `Best route across every ${S().name} DEX. Swaps go straight from your wallet.`;
    $("s-from").innerHTML = $("s-to").innerHTML = "";
    DEF.forEach(addTok);
    if (net === "elysium") addPoolTokens(state.el.rows);
    renderSwapOptions(); smsg("");
    loadNetTokens(); quoteSoon(); swapBalances();
  }
  document.querySelectorAll("[data-snet]").forEach(b => b.addEventListener("click", () => setNet(b.dataset.snet)));
  async function needDec(t) {
    if (t.dec == null) { const i = await S().tokenInfo(t.address); t.dec = i.dec; if (t.symbol === "TOKEN") t.symbol = i.symbol; }
    return t;
  }
  async function swapTo(addr, symbol, dec) {
    setNet("elysium");
    const t = addTok({ address: addr, symbol: symbol || "TOKEN", dec: dec == null ? null : dec, liq: 0 });
    renderSwapOptions();
    $("s-to").value = t.address;
    if ($("s-from").value === t.address) $("s-from").value = DEF[1].address;
    sw.q = null; quoteSoon(); swapBalances();
  }
  const DEXN = { "ramses-v3": "Ramses v3", "ramses-v2": "Ramses", "uniswap-v4": "Uniswap v4", "uniswapv3": "Uniswap v3", "uniswap-v3": "Uniswap v3", "uniswap-v2": "Uniswap v2", "uniswap": "Uniswap", "aerodrome": "Aerodrome", "aerodrome-cl": "Aerodrome CL", "montra": "Montra", "uniswap-v4-fee": "Uniswap v4", "metric-propamm": "Metric" };
  const dexName = x => DEXN[x] || x.split("-").map(w => /^v\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1)).join(" ");
  const fmtAmt = v => !isFinite(v) ? "–" : v === 0 ? "0" : v < 0.0001 ? "<0.0001" : v >= 1 ? (+v.toFixed(v >= 1000 ? 2 : 4)).toLocaleString("en-US", { maximumFractionDigits: 4 }) : (+v.toPrecision(4)).toString();

  let qTimer = 0;
  function quoteSoon() { clearTimeout(qTimer); qTimer = setTimeout(getQuote, 350); sw.loading = !!parseFloat($("s-in").value); renderSwap(); }
  async function getQuote() {
    const id = ++sw.qid;
    const fi = sw.tokens.get($("s-from").value), to = sw.tokens.get($("s-to").value);
    const amt = $("s-in").value.trim();
    sw.err = ""; sw.q = null;
    if (!fi || !to || !(parseFloat(amt) > 0)) { sw.loading = false; renderSwap(); return; }
    if (fi.address === to.address) { sw.loading = false; sw.err = "Pick two different tokens."; renderSwap(); return; }
    try {
      await Promise.all([needDec(fi), needDec(to)]);
      const wei = S().toWei(amt, fi.dec);
      const d = await S().quote(fi.address === NAT ? S().NATIVE : fi.address, to.address === NAT ? S().NATIVE : to.address, wei);
      if (id !== sw.qid) return;
      sw.q = { d, fi, to, wei, at: Date.now() };
    } catch (e) { if (id !== sw.qid) return; sw.err = e.message || "Couldn't get a quote."; }
    sw.loading = false;
    renderSwap();
  }
  function renderSwap() {
    const fi = sw.tokens.get($("s-from").value), to = sw.tokens.get($("s-to").value);
    const q = sw.q, rs = q && q.d.routeSummary;
    const outV = rs ? S().fromWei(rs.amountOut, q.to.dec) : 0;
    const inV = q ? S().fromWei(q.wei, q.fi.dec) : 0;
    $("s-out").value = rs ? fmtAmt(outV) : "";
    $("s-rate").textContent = rs && inV ? `1 ${q.fi.symbol} = ${fmtAmt(outV / inV)} ${q.to.symbol}` : "–";
    $("s-route").textContent = rs ? [...new Set(rs.route.flat().map(h => dexName(h.exchange)))].join(" + ") : "–";
    $("s-min").textContent = rs ? `${fmtAmt(outV * (1 - sw.slip / 10000))} ${q.to.symbol}` : "–";
    $("s-gas").textContent = rs && rs.gasUsd ? "$" + (+rs.gasUsd < 0.01 ? "<0.01" : (+rs.gasUsd).toFixed(2)) : "–";
    $("s-fee-row").style.display = S().feeBps ? "" : "none";
    $("s-fee").textContent = (S().feeBps / 100) + "%";
    // balances
    const bi = fi && sw.bal[fi.address], bo = to && sw.bal[to.address];
    $("s-bal-in").hidden = !(state.addr && fi && bi != null && fi.dec != null);
    if (!$("s-bal-in").hidden) $("s-bal-in").textContent = "Balance " + fmtAmt(S().fromWei(bi, fi.dec)) + " · Max";
    $("s-bal-out").textContent = state.addr && to && bo != null && to.dec != null ? "Balance " + fmtAmt(S().fromWei(bo, to.dec)) : "";
    // button
    const go = $("s-go");
    let label = "Swap", dis = false;
    if (sw.busy) { label = sw.busy; dis = true; }
    else if (!state.addr) label = "Connect wallet";
    else if (!(parseFloat($("s-in").value) > 0)) { label = "Enter an amount"; dis = true; }
    else if (sw.loading) { label = "Finding the best route…"; dis = true; }
    else if (!q) { label = sw.err ? "No route" : "Enter an amount"; dis = true; }
    else if (bi != null && bi < q.wei) { label = "Not enough " + q.fi.symbol; dis = true; }
    go.textContent = label; go.disabled = dis;
    const m = $("s-msg");
    if (sw.err && !sw.busy) { m.textContent = sw.err; m.className = "note err"; }
    else if (m.className.includes("err") && !sw.err) { m.textContent = ""; m.className = "note"; }
  }
  async function swapBalances() {
    if (!state.addr) { sw.bal = {}; return renderSwap(); }
    const ids = [$("s-from").value, $("s-to").value].filter(Boolean);
    await Promise.all(ids.map(async a => {
      try { sw.bal[a] = await S().balance(state.addr, a === NAT ? S().NATIVE : a); } catch (e) {}
    }));
    renderSwap();
  }
  function smsg(t, kind) { $("s-msg").innerHTML = t; $("s-msg").className = "note" + (kind ? " " + kind : ""); }
  async function doSwap() {
    const q = sw.q;
    if (!q) return;
    const eth = window.ethereum;
    if (!eth) return say("No wallet found", "Install Rabby or MetaMask in this browser, then try again.");
    const fi = q.fi, to = q.to, owner = state.addr;
    try {
      sw.busy = `Switch to ${S().name} in your wallet…`; renderSwap(); smsg("");
      await S().ensureChain(eth);
      sw.busy = "Preparing…"; renderSwap();
      const tx = await S().build(q.d.routeSummary, owner, sw.slip);
      if (fi.address !== NAT) {
        const have = await S().allowance(owner, fi.address, tx.routerAddress);
        if (have < q.wei) {
          sw.busy = `Approve ${fi.symbol} in your wallet…`; renderSwap();
          smsg(`One-time approval so the swap can use your ${esc(fi.symbol)}. Only this amount is approved.`);
          await S().approve(eth, owner, fi.address, tx.routerAddress, q.wei);
        }
      }
      sw.busy = "Confirm the swap in your wallet…"; renderSwap();
      const hash = await S().send(eth, { from: owner, to: tx.routerAddress, data: tx.data, value: "0x" + BigInt(tx.transactionValue || 0).toString(16) });
      sw.busy = "Swapping…"; renderSwap();
      smsg(`Sent. <a href="${S().txUrl(hash)}" target="_blank" rel="noopener">View transaction ↗</a>`);
      await S().wait(hash);
      smsg(`Swapped ${esc(fmtAmt(S().fromWei(q.wei, fi.dec)))} ${esc(fi.symbol)} for about ${esc(fmtAmt(S().fromWei(tx.amountOut, to.dec)))} ${esc(to.symbol)}. <a href="${S().txUrl(hash)}" target="_blank" rel="noopener">View ↗</a>`, "ok");
      $("s-in").value = ""; sw.q = null;
    } catch (e) {
      const t = (e && e.message) || "";
      smsg(/rejected|denied|4001/i.test(t + (e && e.code)) ? "Cancelled in your wallet." : esc(t || "Swap failed. Try again."), "err");
    } finally {
      sw.busy = null; renderSwap(); swapBalances();
    }
  }
  $("s-go").addEventListener("click", () => {
    if (sw.busy) return;
    if (!state.addr) return connect();
    if (sw.q && Date.now() - sw.q.at > 30000) { getQuote(); return smsg("Price updated. Check the new quote and press Swap again."); }
    doSwap();
  });
  $("s-flip").addEventListener("click", () => {
    const f = $("s-from").value; $("s-from").value = $("s-to").value; $("s-to").value = f;
    tokLabels(); sw.q = null; quoteSoon(); swapBalances();
  });
  $("s-in").addEventListener("input", quoteSoon);
  ["s-from", "s-to"].forEach(id => $(id).addEventListener("change", () => { sw.q = null; quoteSoon(); swapBalances(); }));
  $("s-bal-in").addEventListener("click", () => {
    const fi = sw.tokens.get($("s-from").value), b = sw.bal[fi && fi.address];
    if (b == null) return;
    let v = S().fromWei(b, fi.dec);
    if (fi.address === NAT) v = Math.max(0, v - 0.01); // leave HYPE for gas
    $("s-in").value = v > 0 ? +v.toPrecision(10) : ""; quoteSoon();
  });
  document.querySelectorAll("[data-slip]").forEach(b => b.addEventListener("click", () => {
    sw.slip = +b.dataset.slip;
    document.querySelectorAll("[data-slip]").forEach(x => x.setAttribute("aria-pressed", x === b));
    renderSwap();
  }));
  // ---------- token picker: search by name or symbol, or paste a contract address ----------
  const tp = { side: "s-from", look: "", found: null };
  function tpOpen(side) {
    tp.side = side; tp.found = null; tp.look = "";
    $("tp-q").value = ""; $("tp-note").textContent = "";
    $("tp-title").textContent = side === "s-from" ? "You pay" : "You get";
    $("tp-pop").innerHTML = DEFS[sw.net].slice(0, 5).map(t => `<button type="button" data-tp="${esc(t.address)}">${esc(t.symbol)}</button>`).join("");
    const d = $("tp"); if (d.showModal) d.showModal(); else d.setAttribute("open", "");
    tpRender(); setTimeout(() => $("tp-q").focus(), 30);
    if (!sw.pools[sw.net] && sw.net !== "elysium") loadNetTokens().then(tpRender);
  }
  function tpClose() { const d = $("tp"); if (d.close) d.close(); else d.removeAttribute("open"); }
  function tpRender() {
    const q = $("tp-q").value.trim().toLowerCase(), isCa = S().isAddr(q);
    let list = [...sw.tokens.values()];
    if (isCa) list = list.filter(t => t.address === q);
    else if (q) list = list.filter(t => t.symbol.toLowerCase().includes(q) || (t.name || "").toLowerCase().includes(q));
    list.sort((x, y) => {
      if (q && !isCa) { const ex = (x.symbol.toLowerCase() === q) - (y.symbol.toLowerCase() === q); if (ex) return -ex; }
      return (y.liq || 0) - (x.liq || 0);
    });
    list = list.slice(0, 80);
    $("tp-note").textContent = "";
    if (isCa && !list.length) {
      if (tp.found && tp.found.address === q) list = [tp.found];
      else if (tp.look !== q) {
        tp.look = q; $("tp-note").textContent = "Looking up this address…";
        S().tokenInfo(q).then(i => { if (tp.look !== q) return; tp.found = { address: i.address, symbol: i.symbol, dec: i.dec, unlisted: true }; tpRender(); })
          .catch(e => { if (tp.look === q) $("tp-note").textContent = e.message; });
      }
    }
    const other = $(tp.side === "s-from" ? "s-to" : "s-from").value;
    $("tp-list").innerHTML = list.length ? list.map(t => `<button type="button" class="tp-row" role="option" data-tp="${esc(t.address)}">
      <span class="ic">${esc(t.symbol.slice(0, 3))}</span>
      <span><b>${esc(t.symbol)}</b><small>${esc(t.name || (t.address === NAT ? "Native token" : short(t.address)))}</small></span>
      <span class="note mono">${t.unlisted ? "Not listed" : t.address === other ? "Selected" : t.address === NAT ? "" : short(t.address)}</span></button>`).join("")
      : (q && !isCa ? `<p class="note" style="padding:10px 8px">No token matches "${esc(q)}". Paste its contract address instead.</p>` : "");
    if (list.some(t => t.unlisted)) $("tp-note").textContent = "This token isn't in the top pools. Anyone can create a token, so check the address with the project before you buy. Taxed tokens may need 3% slippage.";
  }
  function tpPick(addr) {
    let t = sw.tokens.get(addr);
    if (!t && tp.found && tp.found.address === addr) { t = addTok({ ...tp.found, liq: 0 }); renderSwapOptions(); }
    if (!t) return;
    const side = tp.side, other = side === "s-from" ? "s-to" : "s-from";
    if ($(other).value === t.address) $(other).value = $(side).value; // picking the other side's token swaps them
    $(side).value = t.address;
    tokLabels(); tpClose();
    sw.q = null; quoteSoon(); swapBalances();
  }
  $("s-from-b").addEventListener("click", () => tpOpen("s-from"));
  $("s-to-b").addEventListener("click", () => tpOpen("s-to"));
  $("tp-x").addEventListener("click", tpClose);
  $("tp-q").addEventListener("input", tpRender);
  $("tp").addEventListener("click", e => {
    const b = e.target.closest("[data-tp]");
    if (b) return tpPick(b.dataset.tp);
    if (e.target === $("tp")) tpClose(); // click on the backdrop
  });
  DEF.forEach(addTok); renderSwapOptions();
  setInterval(() => { if (!sw.busy && $("view-swap").classList.contains("on") && parseFloat($("s-in").value) > 0 && !document.hidden) getQuote(); }, 20000);


  // ---------- vaults (Hyperliquid) ----------
  const vt = { rows: [], at: 0, sort: "tvl", tab: "all", mine: [], det: null, side: "deposit", range: "month", req: 0, failed: false };
  const sparkSvg = (pts, w = 88, h = 26) => {
    if (!pts || pts.length < 2) return "";
    const lo = Math.min(...pts), hi = Math.max(...pts), k = hi - lo || 1;
    const d = pts.map((v, i) => `${(i / (pts.length - 1) * w).toFixed(1)},${(h - 2 - (v - lo) / k * (h - 4)).toFixed(1)}`).join(" ");
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${d}" fill="none" stroke="var(${pts[pts.length - 1] >= pts[0] ? "--up" : "--down"})" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  };
  const ageOf = ms => { if (!ms) return "–"; const d = Math.floor((Date.now() - ms) / 864e5); return d < 1 ? "today" : d < 60 ? d + "d" : d < 730 ? Math.floor(d / 30) + "mo" : Math.floor(d / 365) + "y"; };
  const pctS = x => (x >= 0 ? "+" : "") + (x * 100).toFixed(1) + "%";
  const signUsd = x => (x >= 0 ? "+" : "-") + usd(Math.abs(x));

  async function showVaults(detail) {
    $("vt-list").hidden = detail; $("vt-detail").hidden = !detail;
    if (!vt.rows.length || Date.now() - vt.at > 600000) {
      try {
        const r = await fetch("/api/vaults");
        const j = await r.json();
        if (!j.vaults) throw new Error(j.error);
        vt.rows = j.vaults; vt.at = Date.now(); vt.failed = false;
      } catch (e) { vt.failed = true; }
    }
    loadMine();
    renderVaults();
    if (detail) loadVault();
  }
  async function loadMine() {
    if (!state.addr) { vt.mine = []; return; }
    try { vt.mine = await HL.post({ type: "userVaultEquities", user: state.addr }); } catch (e) { vt.mine = []; }
    $("vt-mine-n").textContent = vt.mine.length ? vt.mine.length : "";
    if (vt.tab === "mine") renderVaults();
  }
  function renderVaults() {
    const body = $("vt-body");
    if (vt.failed && !vt.rows.length) { body.innerHTML = `<tr><td colspan="7" class="muted">Couldn't load vaults right now. Try again in a minute.</td></tr>`; return; }
    if (!vt.rows.length) { body.innerHTML = `<tr><td colspan="7" class="muted">Loading vaults…</td></tr>`; return; }
    const q = $("vt-search").value.trim().toLowerCase();
    const mine = new Map(vt.mine.map(m => [m.vaultAddress.toLowerCase(), +m.equity]));
    let rows = vt.rows.filter(v => (!q || v.name.toLowerCase().includes(q) || v.address.includes(q)) && (vt.tab !== "mine" || mine.has(v.address)));
    const key = { tvl: v => v.tvl, apr: v => v.apr, pnl30: v => v.pnl30 }[vt.sort];
    rows = rows.slice().sort((a, b) => key(b) - key(a));
    $("vt-you-h").hidden = vt.tab !== "mine";
    if (!rows.length) { body.innerHTML = `<tr><td colspan="7" class="muted">${vt.tab === "mine" ? (state.addr ? "You haven't deposited into a vault yet." : "Connect a wallet to see your vault deposits.") : "No vault matches your search."}</td></tr>`; return; }
    body.innerHTML = rows.map(v => `<tr data-vault="${esc(v.address)}" style="cursor:pointer">
      <td><b class="vt-name">${esc(v.name)}</b><span class="note mono">${esc(short(v.leader))}</span></td>
      ${vt.tab === "mine" ? `<td class="r num"><b>${usd(mine.get(v.address) || 0)}</b></td>` : ""}
      <td class="r num">${usd(v.tvl)}</td>
      <td class="r num ${v.apr >= 0 ? "up" : "down"}">${pctS(v.apr)}</td>
      <td class="r num ${v.pnl30 >= 0 ? "up" : "down"}">${signUsd(v.pnl30)}</td>
      <td class="r vt-spark">${sparkSvg(v.spark)}</td>
      <td class="r num muted">${ageOf(v.created)}</td></tr>`).join("");
  }
  $("vt-body").addEventListener("click", e => {
    const tr = e.target.closest("tr[data-vault]");
    if (!tr) return;
    state.vault = tr.dataset.vault; go("vault");
  });
  $("vt-search").addEventListener("input", renderVaults);
  document.querySelectorAll("[data-vsort]").forEach(b => b.addEventListener("click", () => {
    vt.sort = b.dataset.vsort;
    document.querySelectorAll("[data-vsort]").forEach(x => x.setAttribute("aria-pressed", x === b));
    renderVaults();
  }));
  document.querySelectorAll("[data-vtab]").forEach(b => b.addEventListener("click", () => {
    vt.tab = b.dataset.vtab;
    document.querySelectorAll("[data-vtab]").forEach(x => x.setAttribute("aria-pressed", x === b));
    renderVaults();
  }));

  // detail
  async function loadVault() {
    const addr = state.vault, id = ++vt.req;
    const row = vt.rows.find(v => v.address === addr);
    $("vd-name").textContent = row ? row.name : "Loading…";
    $("vd-body").style.opacity = ".5";
    try {
      const q = { type: "vaultDetails", vaultAddress: addr };
      if (state.addr) q.user = state.addr;
      const [d, acct] = await Promise.all([HL.post(q), state.addr ? HL.account(state.addr).catch(() => null) : null]);
      if (id !== vt.req) return;
      if (acct) state.avail = +acct.state.withdrawable;
      vt.det = { ...d, row };
      renderVault();
    } catch (e) {
      if (id !== vt.req) return;
      $("vd-name").textContent = "Couldn't load this vault";
      $("vd-desc").textContent = "Try again in a moment.";
    }
    $("vd-body").style.opacity = "";
  }
  function vaultSeries(d) {
    const p = (d.portfolio || []).find(x => x[0] === vt.range);
    return p ? p[1].pnlHistory.map(([t, v]) => [t, +v]) : [];
  }
  function drawVaultChart(pts) {
    const box = $("vd-chart"), W = box.clientWidth || 600, H = 180;
    if (pts.length < 2) { box.innerHTML = `<p class="muted" style="padding:60px 0;text-align:center">Not enough history yet.</p>`; return; }
    const ys = pts.map(p => p[1]), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), k = hi - lo || 1;
    const t0 = pts[0][0], t1 = pts[pts.length - 1][0] || t0 + 1;
    const X = t => ((t - t0) / (t1 - t0 || 1)) * (W - 8) + 4, Y = v => H - 10 - ((v - lo) / k) * (H - 20);
    const line = pts.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ");
    const up = ys[ys.length - 1] >= ys[0];
    box.innerHTML = `<svg width="100%" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Vault PnL chart">
      <line x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line)" stroke-dasharray="4 4"/>
      <polygon points="4,${Y(0)} ${line} ${X(t1)},${Y(0)}" fill="var(${up ? "--up" : "--down"})" opacity=".08"/>
      <polyline points="${line}" fill="none" stroke="var(${up ? "--up" : "--down"})" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function renderVault() {
    const d = vt.det; if (!d) return;
    const f = d.followerState, row = d.row || {};
    const hist = ((d.portfolio || []).find(x => x[0] === "allTime") || [0, { accountValueHistory: [] }])[1].accountValueHistory;
    const tvl = row.tvl || (hist.length ? +hist[hist.length - 1][1] : 0);
    $("vd-name").textContent = d.name.trim();
    $("vd-leader").textContent = "Leader " + short(d.leader);
    $("vd-desc").textContent = (d.description || "").trim() || "No description from the leader.";
    $("vd-stats").innerHTML = `
      <span>TVL<b>${usd(tvl)}</b></span>
      <span>APR<b class="${d.apr >= 0 ? "up" : "down"}">${pctS(+d.apr || 0)}</b></span>
      <span>30d PnL<b class="${(row.pnl30 || 0) >= 0 ? "up" : "down"}">${row.pnl30 != null ? signUsd(row.pnl30) : "–"}</b></span>
      <span>Leader share of profit<b>${((+d.leaderCommission || 0) * 100).toFixed(0)}%</b></span>
      <span>Age<b>${ageOf(row.created)}</b></span>`;
    const pnl = vaultSeries(d);
    $("vd-chart-l").textContent = "Vault PnL " + (pnl.length ? signUsd(pnl[pnl.length - 1][1] - pnl[0][1]) : "");
    drawVaultChart(pnl);
    $("vd-you").innerHTML = !state.addr ? `<p class="muted">Connect a wallet to see your deposit.</p>` : !f ? `<p class="muted">You have no deposit in this vault.</p>` :
      `<div class="sum mono"><div><span>Your balance</span><span>${usd(+f.vaultEquity)}</span></div>
        <div><span>Your PnL</span><span class="${+f.pnl >= 0 ? "up" : "down"}">${signUsd(+f.pnl)}</span></div>
        <div><span>All-time PnL</span><span class="${+f.allTimePnl >= 0 ? "up" : "down"}">${signUsd(+f.allTimePnl)}</span></div>
        ${f.lockupUntil && f.lockupUntil > Date.now() ? `<div><span>Withdrawals unlock</span><span>${new Date(f.lockupUntil).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span></div>` : ""}</div>`;
    const hlp = /^hyperliquidity provider/i.test(d.name);
    $("vd-note").textContent = `This vault is run by its leader, not Polysium. Deposits are locked for ${hlp ? "4 days" : "1 day"}. ${hlp ? "" : `The leader keeps ${((+d.leaderCommission || 0) * 100).toFixed(0)}% of the profit you make. `}Past returns don't guarantee future ones.`;
    renderVaultTicket();
  }
  function renderVaultTicket() {
    const d = vt.det; if (!d) return;
    const dep = vt.side === "deposit";
    const avail = dep ? state.avail : +d.maxWithdrawable || 0;
    $("vd-avail").textContent = !state.addr ? "–" : avail == null ? "–" : usd(avail);
    $("vd-avail-l").textContent = dep ? "Available to deposit" : "Available to withdraw";
    const go = $("vd-go"), on = state.addr && TRADE.ready(state.addr);
    const amt = parseFloat($("vd-amt").value) || 0;
    let label = dep ? "Deposit" : "Withdraw", dis = false;
    if (vt.busy) { label = vt.busy; dis = true; }
    else if (!state.addr) label = "Connect wallet";
    else if (!on) label = "Enable trading";
    else if (dep && d.allowDeposits === false) { label = "Not taking deposits"; dis = true; }
    else if (!amt) { label = "Enter an amount"; dis = true; }
    go.textContent = label; go.disabled = dis;
  }
  function vmsg(t, kind) { const el = $("vd-msg"); el.hidden = !t; el.textContent = t || ""; el.className = "note" + (kind ? " " + kind : ""); }
  document.querySelectorAll("[data-vside]").forEach(b => b.addEventListener("click", () => {
    vt.side = b.dataset.vside;
    document.querySelectorAll("[data-vside]").forEach(x => x.setAttribute("aria-pressed", x === b));
    $("vd-amt").value = ""; vmsg(""); renderVaultTicket();
  }));
  document.querySelectorAll("[data-vrange]").forEach(b => b.addEventListener("click", () => {
    vt.range = b.dataset.vrange;
    document.querySelectorAll("[data-vrange]").forEach(x => x.setAttribute("aria-pressed", x === b));
    renderVault();
  }));
  $("vd-amt").addEventListener("input", renderVaultTicket);
  $("vd-max").addEventListener("click", e => {
    e.preventDefault();
    const d = vt.det; if (!d || !state.addr) return;
    const v = vt.side === "deposit" ? state.avail || 0 : +d.maxWithdrawable || 0;
    $("vd-amt").value = v > 0 ? Math.floor(v * 100) / 100 : ""; renderVaultTicket();
  });
  $("vd-go").addEventListener("click", async () => {
    const d = vt.det;
    if (!d || vt.busy) return;
    if (!state.addr) return connect();
    if (!TRADE.ready(state.addr)) {
      vmsg("Approve in your wallet. This key can trade and move funds between your Hyperliquid account and vaults, never withdraw.");
      vt.busy = "Waiting for wallet…"; renderVaultTicket();
      try { await TRADE.enable(window.ethereum, state.addr); vmsg("Trading enabled on this device.", "ok"); }
      catch (e) { vmsg(niceErr(e), "err"); }
      vt.busy = null; renderVaultTicket(); updateTicket(); return;
    }
    const dep = vt.side === "deposit", amt = parseFloat($("vd-amt").value) || 0;
    if (dep && amt < 5) return vmsg("The minimum deposit is $5.", "err");
    const max = dep ? state.avail : +d.maxWithdrawable;
    if (max != null && amt > max + 0.005) return vmsg(`You can ${dep ? "deposit" : "withdraw"} up to ${usd(max)}.`, "err");
    vt.busy = dep ? "Depositing…" : "Withdrawing…"; renderVaultTicket(); vmsg("");
    try {
      await TRADE.vault(state.addr, d.vaultAddress, dep, Math.min(amt, max != null ? max : amt));
      vmsg(dep ? `Deposited ${usd(amt)} into ${d.name}.` : `Withdrew ${usd(amt)} from ${d.name}. It's back in your Hyperliquid account.`, "ok");
      $("vd-amt").value = "";
      setTimeout(() => { loadVault(); loadMine(); }, 1200);
    } catch (e) { vmsg(niceErr(e), "err"); }
    vt.busy = null; renderVaultTicket();
  });

  // ---------- boot ----------
  FUND.init({ esc, say, connect, addr: () => state.addr });
  STAKE.init({ $, esc, connect, addr: () => state.addr, nav: p => { if (location.pathname !== p) history.pushState(null, "", p); route(); } });
  COPY.init({ $, esc, connect, addr: () => state.addr });
  // Once copy trading opens it takes Stake's place in the phone tab bar; Stake stays under Tokens.
  if (COPY.live) { const a = document.querySelector('[data-bn="stake"]'); if (a) { a.href = "/copy"; a.dataset.bn = "copy"; a.querySelector("span").textContent = "Copy"; a.querySelector("svg").innerHTML = '<circle cx="8" cy="8" r="3"/><circle cx="16" cy="16" r="3"/><path d="M11 8h5a2 2 0 0 1 2 2v3M13 16H8a2 2 0 0 1-2-2v-3"/>'; const sw = document.querySelector('.bnav [data-bn="swap"]'); if (sw) sw.after(a); } }
  PREDICT.init({ $, esc, usd, short, say, connect, addr: () => state.addr, nav: p => { if (location.pathname !== p) history.pushState(null, "", p); route(); window.scrollTo(0, 0); } });
  async function boot() {
    renderWatch();
    state.pool = store.get("pool", null);
    loadEly();
    setInterval(loadEly, 60000);
    state.coin = store.get("coin", "BTC");
    route();
    const { live, rows } = await HL.markets();
    state.live = live; state.rows = rows;
    $("sample-banner").classList.toggle("on", !live);
    if (!rows.find(r => r.coin === state.coin)) state.coin = "BTC";
    renderMarkets(); renderPicker(); renderHead(); loadChart();
    const loadSpot = async () => {
      try {
        state.spot = await HL.spotMarkets();
        if (spot()) {
          if (!state.spot.find(r => r.coin === state.coin)) state.coin = (state.spot[0] || {}).coin;
          renderPicker(); renderHead(); loadChart();
        }
      } catch (e) {}
    };
    loadSpot();
    setInterval(loadSpot, 15000);
    setInterval(async () => {
      const m = await HL.markets();
      if (!m.live) return;
      state.rows = m.rows; renderMarkets(); if (!spot()) renderHead();
    }, 15000);
  }
  boot();
}
