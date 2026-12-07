// Predict mode: Polymarket markets with Polysium's own screens. Trading goes through POLY.
window.PREDICT = (() => {
  const CFG = (window.APP_CONFIG && window.APP_CONFIG.polymarket) || {};
  const BUILDER_BPS = Math.max(0, Math.min(100, +CFG.builderTakerBps || 0));
  let h = null, $ = null, esc = null, usd = null;
  const P = {
    cat: "", rows: [], off: 0, more: false, q: "", failed: false,
    ev: null, mi: 0, oi: 0, side: "BUY", kind: "market", range: "1w", book: null, pick: null,
    acct: null, cash: null, geo: false, relay: false, pos: [], orders: [], tab: "pos", busy: "", loadingAcct: null
  };

  // ---------- formatting ----------
  const cents = p => {
    if (!(p > 0)) return "–";
    const c = p * 100;
    return (c < 1 ? c.toFixed(1) : c >= 99.5 && c < 100 ? c.toFixed(1) : +c.toFixed(c % 1 ? 1 : 0)) + "¢";
  };
  const chance = p => p * 100 < 1 && p > 0 ? "<1%" : p * 100 > 99 && p < 1 ? ">99%" : Math.round(p * 100) + "%";
  const endDay = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined }); };
  const num = (x, d = 2) => (+x).toLocaleString("en-US", { maximumFractionDigits: d });
  const yesNo = m => m.outcomes.length === 2 && m.outcomes[0] === "Yes" && m.outcomes[1] === "No";
  const buyPx = (m, i) => i === 0 ? (m.ask > 0 && m.ask < 1 ? m.ask : m.prices[0]) : (m.bid > 0 && m.bid < 1 ? 1 - m.bid : m.prices[1]);
  const img = (src, s) => src ? `<img src="${esc(src)}" alt="" width="${s}" height="${s}" loading="lazy" style="width:${s}px;height:${s}px">` : `<span style="width:${s}px;height:${s}px;display:inline-block;border-radius:8px;background:var(--panel2)"></span>`;
  const visible = id => $(id) && $(id).classList.contains("on") && !document.hidden;

  // ---------- market list ----------
  function card(e) {
    const m = e.markets[0];
    // Events whose markets aren't Yes/No (games, matchups) show their main market, like a single question.
    const single = e.markets.length === 1 || (!e.neg && !yesNo(m));
    const head = `<div class="pm-h">${img(e.img, 40)}<h3>${esc(e.title)}</h3>${single && yesNo(m) ? `<div class="pm-gauge">${chance(m.prices[0])}<small>chance</small></div>` : "<span></span>"}</div>`;
    let body;
    if (single) {
      body = `<div class="pm-yn">${m.outcomes.slice(0, 2).map((o, i) => `<button type="button" class="${i ? "no" : "yes"}" data-buy="${esc(e.slug)}|0|${i}">${esc(yesNo(m) ? "Buy " + o : o)} ${cents(buyPx(m, i))}</button>`).join("")}</div>`;
    } else {
      const top = e.markets.slice(0, 3);
      body = `<div class="pm-rows">${top.map((x, k) => `<div class="pm-row"><span title="${esc(x.label)}">${esc(x.label)}</span><b>${chance(x.prices[0])}</b>
        <button type="button" class="yes" data-buy="${esc(e.slug)}|${k}|0" aria-label="Buy ${esc(x.outcomes[0])} on ${esc(x.label)}">${esc(yesNo(x) ? "Yes" : x.outcomes[0])}</button>
        <button type="button" class="no" data-buy="${esc(e.slug)}|${k}|1" aria-label="Buy ${esc(x.outcomes[1])} on ${esc(x.label)}">${esc(yesNo(x) ? "No" : x.outcomes[1])}</button></div>`).join("")}
        ${e.markets.length > 3 ? `<span class="note">+${e.markets.length - 3} more</span>` : ""}</div>`;
    }
    return `<article class="pm" data-slug="${esc(e.slug)}">${head}${body}
      <div class="pm-f"><span>${usd(e.vol)} vol</span>${e.end ? `<span>Ends ${esc(endDay(e.end))}</span>` : ""}</div></article>`;
  }
  function renderList() {
    const grid = $("pm-grid");
    $("pm-more").hidden = !P.more || !!P.q;
    if (P.failed && !P.rows.length) { grid.innerHTML = `<p class="muted pm-msg">Couldn't reach Polymarket right now. Try again in a minute.</p>`; return; }
    if (!P.rows.length) { grid.innerHTML = `<p class="muted pm-msg">${P.loaded ? (P.q ? "No market matches your search." : "No markets here right now.") : "Loading markets…"}</p>`; return; }
    grid.innerHTML = P.rows.map(card).join("");
  }
  let listReq = 0;
  async function loadList(append) {
    const id = ++listReq;
    if (!append) { P.off = 0; P.loaded = false; }
    try {
      const rows = P.q.length > 1 ? await POLY.search(P.q) : await POLY.events(P.cat, P.off);
      if (id !== listReq) return;
      const seen = new Set(append ? P.rows.map(e => e.slug) : []);
      P.rows = (append ? P.rows : []).concat(rows.filter(e => !seen.has(e.slug)));
      P.more = !P.q && rows.length >= 20; P.failed = false;
    } catch (e) { if (id !== listReq) return; P.failed = true; }
    P.loaded = true;
    renderList();
  }

  // ---------- event page ----------
  const mk = () => P.ev && P.ev.markets[P.mi];
  const token = () => { const m = mk(); return m && m.ids[P.oi]; };
  let evReq = 0;
  async function openEvent(slug) {
    const id = ++evReq;
    if (!P.ev || P.ev.slug !== slug) {
      P.ev = null; P.book = null;
      $("pe-title").textContent = "Loading…"; $("pe-meta").textContent = ""; $("pe-img").removeAttribute("src");
      $("pe-out").innerHTML = ""; $("pe-book").innerHTML = ""; $("pe-chart").innerHTML = ""; $("pe-rules").textContent = ""; $("pt-mk").innerHTML = "";
      $("pe-pct").textContent = "–"; $("pe-chg").textContent = "";
    }
    try {
      const ev = await POLY.eventBySlug(slug);
      if (id !== evReq) return;
      const same = P.ev && P.ev.slug === slug;
      const prev = same && mk() ? mk().id : null;
      P.ev = ev;
      if (P.pick) { P.mi = Math.min(P.pick.mi, ev.markets.length - 1); P.oi = P.pick.oi; if (P.pick.side) P.side = P.pick.side; P.pick = null; }
      else if (prev) { const k = ev.markets.findIndex(m => m.id === prev); P.mi = k < 0 ? 0 : k; }
      else { P.mi = 0; P.oi = 0; }
      if (!ev.markets.length) {
        $("pe-title").textContent = ev.title;
        $("pe-meta").textContent = "This market has closed.";
        $("pt-go").disabled = true; $("pt-go").textContent = "Market closed";
        return;
      }
      renderEvent(); loadHistory(); loadBook(); renderTicket();
    } catch (e) {
      if (id !== evReq) return;
      $("pe-title").textContent = "Market not found";
      $("pe-meta").textContent = "It may have ended or the link is wrong.";
    }
  }
  function renderEvent() {
    const ev = P.ev; if (!ev) return;
    document.title = ev.title + " · " + (window.APP_CONFIG.brand || "");
    if (ev.img) $("pe-img").src = ev.img;
    $("pe-title").textContent = ev.title;
    $("pe-meta").textContent = [usd(ev.vol) + " vol", ev.end ? "Ends " + endDay(ev.end) : "", ev.tags.slice(0, 2).join(" · ")].filter(Boolean).join(" · ");
    $("pe-rules").textContent = (mk() && mk().desc) || ev.desc || "";
    const multi = ev.markets.length > 1;
    $("pe-out-card").hidden = !multi;
    if (multi) {
      $("pe-out").innerHTML = ev.markets.map((m, k) => `<div class="po" data-mi="${k}" aria-current="${k === P.mi}">
        <div class="l"><span>${esc(m.label)}</span><small class="note">${usd(m.vol)} vol</small></div>
        <b>${chance(m.prices[0])}</b>
        <button type="button" class="yes" data-mi="${k}" data-oi="0" aria-pressed="${k === P.mi && P.oi === 0 && P.side === "BUY"}">${esc(yesNo(m) ? "Yes" : m.outcomes[0])} ${cents(buyPx(m, 0))}</button>
        <button type="button" class="no" data-mi="${k}" data-oi="1" aria-pressed="${k === P.mi && P.oi === 1 && P.side === "BUY"}">${esc(yesNo(m) ? "No" : m.outcomes[1])} ${cents(buyPx(m, 1))}</button></div>`).join("");
    }
    const m = mk();
    $("pe-pct").textContent = chance(m.prices[0]);
    $("pe-pct-l").textContent = multi ? esc(m.label) + " · chance" : yesNo(m) ? "chance" : m.outcomes[0];
    $("pe-book-tabs").innerHTML = m.outcomes.map((o, i) => `<button type="button" data-boi="${i}" aria-pressed="${i === P.oi}">${yesNo(m) ? "Trade " + esc(o) : esc(o)}</button>`).join("");
  }

  async function loadHistory() {
    const m = mk(); if (!m) return;
    const tid = m.ids[0], id = m.id;
    let pts = [];
    try { pts = await POLY.history(tid, P.range); } catch (e) {}
    if (!mk() || mk().id !== id) return;
    drawChart(pts);
    if (pts.length > 1) {
      const d = (pts[pts.length - 1].p - pts[0].p) * 100;
      $("pe-chg").textContent = Math.abs(d) >= 0.5 ? (d > 0 ? "▲ " : "▼ ") + Math.abs(d).toFixed(0) + "%" : "";
      $("pe-chg").className = "mono " + (d > 0 ? "up" : "down");
    }
  }
  function drawChart(pts) {
    const box = $("pe-chart"), W = box.clientWidth || 640, H = 220;
    if (pts.length < 2) { box.innerHTML = `<p class="muted" style="padding:80px 0;text-align:center">No trades in this range yet.</p>`; return; }
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
    const X = t => ((t - t0) / (t1 - t0 || 1)) * (W - 44) + 4, Y = p => H - 14 - p * (H - 28);
    const line = pts.map(p => `${X(p.t).toFixed(1)},${Y(p.p).toFixed(1)}`).join(" ");
    const grid = [0, .25, .5, .75, 1].map(g => `<line x1="0" x2="${W - 40}" y1="${Y(g)}" y2="${Y(g)}" stroke="var(--line)" stroke-dasharray="3 5"/><text x="${W - 34}" y="${Y(g) + 4}" font-size="11" fill="var(--muted)" font-family="var(--mono)">${g * 100}%</text>`).join("");
    box.innerHTML = `<svg width="100%" height="${H}" viewBox="0 0 ${W} ${H}" aria-label="Chance over time">${grid}
      <polyline points="${line}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="${X(pts[pts.length - 1].t)}" cy="${Y(pts[pts.length - 1].p)}" r="3.5" fill="var(--accent)"/></svg>`;
  }

  let bookReq = 0;
  async function loadBook() {
    const t = token(); if (!t) return;
    const id = ++bookReq;
    try {
      const b = await POLY.book(t);
      if (id !== bookReq) return;
      P.book = b; renderBook(); renderTicket();
    } catch (e) { if (id === bookReq) $("pe-book").innerHTML = `<p class="muted" style="padding:16px">Order book unavailable right now.</p>`; }
  }
  function renderBook() {
    const b = P.book; if (!b) return;
    const asks = b.asks.slice(0, 6).reverse(), bids = b.bids.slice(0, 6);
    const row = (l, c) => `<tr class="${c}"><td>${cents(l.p)}</td><td>${num(l.s)}</td><td>${usd(l.p * l.s)}</td></tr>`;
    const spread = b.asks.length && b.bids.length ? b.asks[0].p - b.bids[0].p : null;
    $("pe-book").innerHTML = !asks.length && !bids.length ? `<p class="muted" style="padding:16px">No open orders on this side yet.</p>` :
      `<table class="bk"><thead><tr><th>Price</th><th>Shares</th><th>Total</th></tr></thead><tbody>
        ${asks.map(l => row(l, "a")).join("")}
        <tr class="sp"><td>Spread</td><td colspan="2">${spread != null ? cents(spread) : "–"}</td></tr>
        ${bids.map(l => row(l, "b")).join("")}</tbody></table>`;
  }

  // ---------- ticket ----------
  function held() {
    const t = token();
    const p = P.pos.find(x => String(x.token_id) === String(t));
    return p ? +p.current_size : 0;
  }
  function quote() {
    const m = mk(), b = P.book;
    if (!m) return null;
    const side = P.side, kind = P.kind;
    const fee = m.fees ? +m.fees.rate || 0 : 0;
    if (kind === "market") {
      if (!b) return null;
      if (side === "BUY") {
        const amt = +$("pt-usd").value || 0;
        if (!amt) return { side, kind };
        const s = POLY.sweep(b.asks, amt, true);
        const platform = amt * fee * (1 - s.avg);
        return { side, kind, amt, shares: s.filled, avg: s.avg, full: s.full, fee: platform + amt * BUILDER_BPS / 1e4 };
      }
      const sh = +$("pt-sh").value || 0;
      if (!sh) return { side, kind };
      const s = POLY.sweep(b.bids, sh, false);
      return { side, kind, shares: sh, avg: s.avg, full: s.full, get: s.cost, fee: s.cost * BUILDER_BPS / 1e4 };
    }
    const px = (+$("pt-px").value || 0) / 100, sh = +$("pt-sh").value || 0;
    return { side, kind, px, shares: sh, cost: px * sh };
  }
  function renderSummary() {
    const q = quote(), out = $("pt-sum");
    if (!q || !(q.shares || q.amt)) { out.innerHTML = ""; return; }
    const rows = [];
    if (q.kind === "market" && q.side === "BUY") {
      rows.push(["Avg price", cents(q.avg)], ["Shares", num(q.shares)]);
      if (q.fee > 0.005) rows.push(["Fees", "≈ " + usd(q.fee)]);
      rows.push(["To win", `<b class="up">${usd(q.shares)}</b>`]);
      if (!q.full) rows.push(["", `<span class="down">Not enough sellers for the full amount</span>`]);
    } else if (q.kind === "market") {
      rows.push(["Avg price", cents(q.avg)]);
      if (q.fee > 0.005) rows.push(["Fees", "≈ " + usd(q.fee)]);
      rows.push(["You'll receive", `<b>${usd(q.get - (q.fee || 0))}</b>`]);
      if (!q.full) rows.push(["", `<span class="down">Not enough buyers for all shares</span>`]);
    } else {
      rows.push([q.side === "BUY" ? "Total" : "You'll receive", usd(q.cost)]);
      if (q.side === "BUY") rows.push(["To win", `<b class="up">${usd(q.shares)}</b>`]);
    }
    out.innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><span>${v}</span></div>`).join("");
  }
  function renderTicket() {
    const m = mk();
    if (!m) return;
    const multi = P.ev.markets.length > 1;
    $("pt-mk").innerHTML = multi ? `${img(m.img || P.ev.img, 32)}<span>${esc(m.label)}</span>` : "";
    document.querySelectorAll("[data-pside]").forEach(b => b.setAttribute("aria-pressed", b.dataset.pside === P.side));
    document.querySelectorAll("[data-pkind]").forEach(b => b.setAttribute("aria-pressed", b.dataset.pkind === P.kind));
    $("pt-oc").innerHTML = m.outcomes.slice(0, 2).map((o, i) => {
      const px = P.side === "BUY" ? buyPx(m, i) : (i === 0 ? m.bid : (m.ask ? 1 - m.ask : 0));
      return `<button type="button" class="${i ? "no" : "yes"}" data-oc="${i}" aria-pressed="${i === P.oi}">${esc(o)} ${cents(px)}</button>`;
    }).join("");
    const mb = P.kind === "market" && P.side === "BUY";
    $("pt-usd-f").hidden = !mb; $("pt-usd-chips").hidden = !mb;
    $("pt-px-f").hidden = P.kind !== "limit";
    $("pt-sh-f").hidden = mb;
    $("pt-sh-chips").hidden = mb || P.side !== "SELL";
    const hs = held();
    $("pt-held").textContent = P.side === "SELL" && h.addr() ? `You hold ${num(hs)}` : "";
    $("pt-cash").textContent = h.addr() && P.cash ? "Cash " + usd(P.cash.pusd) : "";
    if (P.kind === "limit" && !$("pt-px").value && P.book) {
      const ref = P.side === "BUY" ? (P.book.bids[0] || P.book.asks[0]) : (P.book.asks[0] || P.book.bids[0]);
      if (ref) $("pt-px").value = +(ref.p * 100).toFixed(2);
    }
    renderSummary();
    renderButton();
    renderAcct();
  }
  function renderButton() {
    const go = $("pt-go"), m = mk(), a = h.addr();
    let label, dis = false;
    const oc = m ? m.outcomes[P.oi] : "";
    if (P.busy) { label = P.busy; dis = true; }
    else if (!a) label = "Connect wallet";
    else if (!m || !m.open) { label = "Market closed"; dis = true; }
    else if (P.geo) { label = "Not available in your region"; dis = true; }
    else if (!P.acct) { label = "Loading account…"; dis = true; }
    else if (!POLY.creds(a)) label = "Sign in to trade";
    else if (!P.acct.deployed) { label = P.relay ? "Create trading account" : "New accounts open soon"; dis = !P.relay; }
    else if (P.needSetup) label = "Finish account setup";
    else if (P.side === "BUY" && P.cash && P.cash.pusd < 0.5) label = "Deposit to trade";
    else label = (P.side === "BUY" ? "Buy " : "Sell ") + oc;
    go.textContent = label; go.disabled = dis;
    const trade = a && P.acct && POLY.creds(a) && P.acct.deployed && !P.needSetup && !P.busy && !/Deposit/.test(label) && !dis;
    go.style.background = trade ? `var(${P.oi === 0 ? "--up" : "--down"})` : "";
    go.style.color = trade ? "#fff" : "";
  }
  function msg(text, cls) {
    const el = $("pt-msg");
    el.hidden = !text; el.textContent = text || ""; el.className = "note " + (cls || "");
  }
  function renderAcct() {
    const box = $("pt-acct"), a = h.addr();
    if (!a) { box.innerHTML = `<p class="note">Connect a wallet to trade. Orders are signed in your wallet and sent straight to Polymarket.</p>`; return; }
    if (!P.acct) { box.innerHTML = `<p class="note">Loading your Polymarket account…</p>`; return; }
    const kind = { deposit: "Polymarket wallet", safe: "Polymarket wallet (Safe)", proxy: "Polymarket wallet (email login)" }[P.acct.kind];
    box.innerHTML = `<div class="sum mono">
      <div><span>${kind}</span><span>${P.acct.deployed ? h.short(P.acct.wallet) : "Not created yet"}</span></div>
      <div><span>Cash</span><span>${P.cash ? usd(P.cash.pusd) : "–"}</span></div></div>
      <p style="margin-top:12px;display:flex;gap:8px"><a href="/predict/portfolio" class="btn-x">Portfolio</a>${P.acct.deployed ? `<button type="button" class="btn-x" data-deposit>Deposit</button>` : ""}</p>`;
  }

  async function act() {
    const a = h.addr();
    if (!a) return h.connect();
    const eth = window.ethereum;
    msg("");
    try {
      if (!POLY.creds(a)) {
        await busy("Check your wallet…", () => POLY.login(eth, a));
        msg("Signed in. You can trade now.", "ok");
        return;
      }
      if (!P.acct.deployed || P.needSetup) {
        await busy("Setting up…", () => POLY.setup(eth, P.acct));
        P.needSetup = false;
        msg("Your trading account is ready. Deposit to start.", "ok");
        refreshAcct();
        return;
      }
      if (P.side === "BUY" && P.cash && P.cash.pusd < 0.5) { h.nav("/predict/portfolio"); setTimeout(() => openDeposit(), 50); return; }
      const m = mk(), q = quote();
      const args = { tokenId: token(), side: P.side, kind: P.kind };
      if (P.kind === "market" && P.side === "BUY") {
        if (!(q && q.amt > 0)) return msg("Enter an amount.", "err");
        if (P.cash && q.amt + (q.fee || 0) > P.cash.pusd + 1e-6) return msg(`You have ${usd(P.cash.pusd)} cash. Lower the amount or deposit more.`, "err");
        args.usd = q.amt;
      } else {
        if (!(q && q.shares > 0)) return msg("Enter the number of shares.", "err");
        if (P.side === "SELL" && q.shares > held() + 1e-6) return msg(`You hold ${num(held())} shares of ${m.outcomes[P.oi]}.`, "err");
        args.size = q.shares;
        if (P.kind === "limit") { if (!(q.px > 0 && q.px < 1)) return msg("Enter a price between 0.1¢ and 99.9¢.", "err"); args.price = q.px; }
      }
      const r = await busy("Check your wallet…", () => POLY.place(eth, P.acct, args));
      const filled = r.status === "matched";
      msg(filled ? `${P.side === "BUY" ? "Bought" : "Sold"} ${m.outcomes[P.oi]}. It settles on Polygon in a few seconds.` : r.status === "live" ? "Order placed. It stays on the book until it fills or you cancel it." : "Order sent.", "ok");
      $("pt-usd").value = ""; $("pt-sh").value = "";
      setTimeout(() => { refreshAcct(); loadBook(); }, 2500);
    } catch (e) {
      if (e && (e.code === 4001 || /rejected|denied/i.test(e.message || ""))) return msg("Cancelled in your wallet. Nothing was sent.", "err");
      if (/balance|allowance/i.test(e.message || "") && P.acct && P.acct.kind === "deposit" && P.relay) {
        const calls = await POLY.missingApprovals(P.acct).catch(() => []);
        if (calls.length) { P.needSetup = true; renderButton(); return msg("Your account needs a one-time setup before this trade. No gas needed.", "err"); }
      }
      msg(e.message || "Something went wrong.", "err");
    }
  }
  async function busy(label, fn) {
    P.busy = label; renderButton();
    try { return await fn(); } finally { P.busy = ""; renderButton(); }
  }

  // ---------- account ----------
  async function refreshAcct() {
    const a = h.addr();
    if (!a) { P.acct = null; P.cash = null; P.pos = []; P.orders = []; return renderAll(); }
    if (!P.acct || P.acct.signer !== a) {
      P.acct = null; P.cash = null;
      const job = P.loadingAcct = Promise.all([POLY.account(a), POLY.geoblock(), POLY.gasless()]);
      try {
        const [acct, geo, relay] = await job;
        if (job !== P.loadingAcct || h.addr() !== a) return;
        P.acct = acct; P.geo = geo; P.relay = relay;
      } catch (e) { return renderAll(); }
    }
    const acct = P.acct;
    const [cash, pos] = await Promise.all([
      POLY.cash(acct).catch(() => P.cash),
      acct.deployed ? POLY.positions(acct.wallet).catch(() => P.pos) : []
    ]);
    if (P.acct !== acct) return;
    P.cash = cash; P.pos = pos || [];
    if (POLY.creds(a)) P.orders = await POLY.openOrders(a).catch(e => { if (e.auth) renderButton(); return P.orders; });
    renderAll();
  }
  function renderAll() {
    if (P.ev) renderTicket(); else { renderButton(); renderAcct(); }
    renderPort();
  }

  // ---------- portfolio ----------
  function renderPort() {
    const a = h.addr(), sum = $("pp-sum");
    if (!a) { sum.innerHTML = `<p class="muted">Connect a wallet to see your Polymarket account.</p>`; $("pp-body").innerHTML = `<div class="empty"><p>Connect a wallet to see your positions.</p></div>`; $("pp-pos-n").textContent = $("pp-ord-n").textContent = ""; $("pp-ord-all").hidden = true; return; }
    if (!P.acct) { sum.innerHTML = `<p class="muted">Loading your account…</p>`; return; }
    const value = P.pos.reduce((s, p) => s + (+p.current_value || 0), 0);
    const pnl = P.pos.reduce((s, p) => s + (+p.unrealized_pnl || 0), 0);
    sum.innerHTML = `
      <div><div class="k">Cash</div><div class="v">${P.cash ? usd(P.cash.pusd) : "–"}</div></div>
      <div><div class="k">Positions</div><div class="v">${usd(value)}</div></div>
      <div><div class="k">Open P&amp;L</div><div class="v ${pnl >= 0 ? "up" : "down"}">${pnl >= 0 ? "+" : ""}${usd(pnl)}</div></div>
      <div><div class="k">Account</div><div class="mono" style="font-size:14px;margin-top:6px">${P.acct.deployed ? `<a href="https://polygonscan.com/address/${P.acct.wallet}" target="_blank" rel="noopener">${h.short(P.acct.wallet)}</a>` : "Not created yet"}</div></div>
      <div class="pp-act">${P.acct.deployed ? `<button type="button" class="btn btn-primary" data-deposit>Deposit</button><button type="button" class="btn-x" data-withdraw style="min-height:40px">Withdraw${P.relay ? "" : ` <span class="tag soon">Soon</span>`}</button>`
        : P.relay ? `<button type="button" class="btn btn-primary" data-setup>Create trading account</button>` : `<span class="tag soon">New accounts open soon</span>`}</div>`;
    $("pp-pos-n").textContent = P.pos.length || "";
    $("pp-ord-n").textContent = P.orders.length || "";
    $("pp-ord-all").hidden = P.tab !== "ord" || !P.orders.length;
    document.querySelectorAll("[data-pp]").forEach(b => b.setAttribute("aria-pressed", b.dataset.pp === P.tab));
    const body = $("pp-body");
    if (P.tab === "pos") {
      body.innerHTML = !P.pos.length ? `<div class="empty"><p>No positions yet.</p><p><a href="/predict">Browse markets</a></p></div>` :
        `<table><thead><tr><th>Market</th><th class="r">Shares</th><th class="r">Avg</th><th class="r">Now</th><th class="r">Value</th><th class="r">P&amp;L</th><th></th></tr></thead><tbody>${P.pos.map(p => {
          const pl = +p.unrealized_pnl || 0, yes = (p.outcome_index | 0) === 0;
          return `<tr><td><a href="/predict/${esc(p.event_slug || p.slug)}" style="display:flex;gap:10px;align-items:center;color:inherit;text-decoration:none">${img(p.icon, 32)}<span style="min-width:0"><b style="display:block;max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.title)}</b><span class="oc-tag ${yes ? "y" : "n"}">${esc(p.outcome)}</span>${p.redeemable ? ` <span class="tag">Resolved</span>` : ""}</span></a></td>
            <td class="r num">${num(p.current_size)}</td><td class="r num">${cents(+p.avg_price)}</td><td class="r num">${cents(+p.current_price)}</td><td class="r num">${usd(+p.current_value)}</td>
            <td class="r num ${pl >= 0 ? "up" : "down"}">${pl >= 0 ? "+" : ""}${usd(pl)}</td>
            <td class="r">${p.redeemable ? "" : `<button type="button" class="btn-x" data-sell="${esc(p.event_slug || p.slug)}|${esc(p.token_id)}">Sell</button>`}</td></tr>`;
        }).join("")}</tbody></table>`;
    } else {
      body.innerHTML = !POLY.creds(a) ? `<div class="empty"><p>Sign in on any market to see your open orders.</p></div>` : !P.orders.length ? `<div class="empty"><p>No open orders.</p></div>` :
        `<table><thead><tr><th>Market</th><th>Side</th><th class="r">Price</th><th class="r">Filled</th><th class="r">Total</th><th></th></tr></thead><tbody>${P.orders.map(o => `<tr>
          <td>${esc(o.outcome || "")} <span class="muted mono">${esc(String(o.market || "").slice(0, 10))}…</span></td>
          <td class="${o.side === "BUY" ? "up" : "down"}">${o.side === "BUY" ? "Buy" : "Sell"}</td>
          <td class="r num">${cents(+o.price)}</td><td class="r num">${num(o.size_matched)} / ${num(o.original_size)}</td><td class="r num">${usd(+o.price * +o.original_size)}</td>
          <td class="r"><button type="button" class="btn-x" data-cancel="${esc(o.id)}">Cancel</button></td></tr>`).join("")}</tbody></table>`;
    }
  }
  async function openDeposit() {
    if (!P.acct || !P.acct.deployed) return;
    $("pp-wd").hidden = true;
    const box = $("pp-dep"), b = $("pp-dep-b");
    box.hidden = false; box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    b.innerHTML = `<p class="muted">Getting your deposit addresses…</p>`;
    try {
      const d = await POLY.depositAddresses(P.acct.wallet);
      const rows = [["EVM chains", d.evm, "USDC, USDT, ETH and more from Ethereum, Base, Arbitrum, Polygon, BNB Chain and other EVM networks"], ["Solana", d.svm, "USDC, SOL"], ["Bitcoin", d.btc, "BTC"], ["Tron", d.tron, "USDT"]].filter(r => r[1]);
      b.innerHTML = `<button type="button" class="btn btn-primary" data-fund="${esc(d.evm)}" style="width:100%;margin-bottom:14px">Deposit from this wallet</button>
        <p class="note" style="margin-bottom:10px">Or send from anywhere to your own deposit address:</p>
        <div class="dep">${rows.map(([n, v, t]) => `<div class="dep-row"><b>${n}</b><span><code>${esc(v)}</code><br><span class="note">${t}</span></span><button type="button" class="btn-x" data-copy="${esc(v)}">Copy</button></div>`).join("")}</div>
        <p class="note" style="margin-top:12px">Send from the matching network only. Deposits are converted to USD cash in your Polymarket account, usually within a few minutes. Small deposits under about $3 may not be processed.</p>`;
    } catch (e) { b.innerHTML = `<p class="down">${esc(e.message)}</p>`; }
  }
  function openWithdraw() {
    if (!P.relay) return h.say("Withdrawals are coming soon", "For now you can withdraw from the same account on polymarket.com, signed in with this wallet.");
    $("pp-dep").hidden = true; $("pp-wd").hidden = false;
    $("pp-wd-to").textContent = "Sent as USDC.e on Polygon to " + h.short(h.addr()) + ", the wallet you're connected with.";
  }

  // ---------- events ----------
  function bind() {
    document.querySelectorAll("[data-cat]").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("[data-cat]").forEach(x => x.setAttribute("aria-pressed", x === b));
      P.cat = b.dataset.cat; P.q = ""; $("pm-search").value = ""; P.rows = []; renderList(); loadList();
    }));
    let t;
    $("pm-search").addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(() => { P.q = $("pm-search").value.trim(); P.rows = []; renderList(); loadList(); }, 300);
    });
    $("pm-more").addEventListener("click", () => { P.off += 36; loadList(true); });
    $("pm-grid").addEventListener("click", e => {
      const b = e.target.closest("[data-buy]");
      if (b) { const [slug, mi, oi] = b.dataset.buy.split("|"); P.pick = { mi: +mi, oi: +oi, side: "BUY" }; P.kind = "market"; return h.nav("/predict/" + slug); }
      const c = e.target.closest("[data-slug]");
      if (c) h.nav("/predict/" + c.dataset.slug);
    });
    $("pe-out").addEventListener("click", e => {
      const row = e.target.closest("[data-mi]"); if (!row) return;
      const btn = e.target.closest("[data-oi]");
      const changed = +row.dataset.mi !== P.mi;
      P.mi = +row.dataset.mi;
      if (btn) { P.oi = +btn.dataset.oi; P.side = "BUY"; }
      if (changed) { P.book = null; $("pt-px").value = ""; loadHistory(); }
      renderEvent(); loadBook(); renderTicket();
    });
    $("pe-book-tabs").addEventListener("click", e => { const b = e.target.closest("[data-boi]"); if (!b) return; P.oi = +b.dataset.boi; $("pt-px").value = ""; renderEvent(); loadBook(); renderTicket(); });
    document.querySelectorAll("[data-prange]").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("[data-prange]").forEach(x => x.setAttribute("aria-pressed", x === b));
      P.range = b.dataset.prange; loadHistory();
    }));
    document.querySelectorAll("[data-pside]").forEach(b => b.addEventListener("click", () => { P.side = b.dataset.pside; $("pt-px").value = ""; msg(""); renderEvent(); renderTicket(); }));
    document.querySelectorAll("[data-pkind]").forEach(b => b.addEventListener("click", () => { P.kind = b.dataset.pkind; msg(""); renderTicket(); }));
    $("pt-oc").addEventListener("click", e => { const b = e.target.closest("[data-oc]"); if (!b) return; P.oi = +b.dataset.oc; $("pt-px").value = ""; renderEvent(); loadBook(); renderTicket(); });
    ["pt-usd", "pt-sh", "pt-px"].forEach(id => $(id).addEventListener("input", renderSummary));
    $("pt-usd-chips").addEventListener("click", e => {
      const b = e.target.closest("[data-add]"); if (!b) return;
      if (b.dataset.add === "max") {
        const m = mk(), fee = m && m.fees ? +m.fees.rate || 0 : 0, p = P.book && P.book.asks[0] ? P.book.asks[0].p : 0.5;
        const c = P.cash ? P.cash.pusd : 0;
        $("pt-usd").value = Math.max(0, Math.floor(c / (1 + fee * (1 - p) + BUILDER_BPS / 1e4) * 100) / 100) || "";
      } else $("pt-usd").value = +(((+$("pt-usd").value || 0) + +b.dataset.add).toFixed(2));
      renderSummary();
    });
    $("pt-sh-chips").addEventListener("click", e => {
      const b = e.target.closest("[data-frac]"); if (!b) return;
      $("pt-sh").value = Math.floor(held() * +b.dataset.frac * 100) / 100 || "";
      renderSummary();
    });
    document.querySelectorAll("[data-step]").forEach(b => b.addEventListener("click", () => {
      const tick = (P.book ? P.book.tick : 0.01) * 100;
      const v = Math.min(100 - tick, Math.max(tick, (+$("pt-px").value || 50) + tick * +b.dataset.step));
      $("pt-px").value = +v.toFixed(2); renderSummary();
    }));
    $("pt-go").addEventListener("click", act);
    document.addEventListener("click", e => {
      const fb = e.target.closest("[data-fund]");
      if (fb) return FUND.polymarket(fb.dataset.fund, () => [30e3, 90e3, 180e3].forEach(t => setTimeout(() => { if (h.addr()) refreshAcct(); }, t)));
      if (e.target.closest("[data-deposit]")) { if (!$("view-pport").classList.contains("on")) h.nav("/predict/portfolio"); setTimeout(openDeposit, 30); }
      else if (e.target.closest("[data-withdraw]")) openWithdraw();
      else if (e.target.closest("[data-setup]")) setupFromPort();
      else if (e.target.closest("[data-pp-close]")) e.target.closest(".card").hidden = true;
      const cp = e.target.closest("[data-copy]");
      if (cp) { navigator.clipboard && navigator.clipboard.writeText(cp.dataset.copy); cp.textContent = "Copied"; setTimeout(() => cp.textContent = "Copy", 1500); }
    });
    document.querySelectorAll("[data-pp]").forEach(b => b.addEventListener("click", () => { P.tab = b.dataset.pp; renderPort(); }));
    $("pp-body").addEventListener("click", async e => {
      const s = e.target.closest("[data-sell]");
      if (s) {
        const [slug, tid] = s.dataset.sell.split("|");
        try {
          const ev = await POLY.eventBySlug(slug);
          const mi = ev.markets.findIndex(m => m.ids.includes(tid));
          P.pick = { mi: Math.max(0, mi), oi: mi >= 0 ? ev.markets[mi].ids.indexOf(tid) : 0, side: "SELL" };
        } catch (err) { P.pick = { mi: 0, oi: 0, side: "SELL" }; }
        P.kind = "market";
        return h.nav("/predict/" + slug);
      }
      const c = e.target.closest("[data-cancel]");
      if (c) {
        c.disabled = true; c.textContent = "Cancelling…";
        try { await POLY.cancel(h.addr(), c.dataset.cancel); } catch (err) { h.say("Couldn't cancel", err.message); }
        refreshAcct();
      }
    });
    $("pp-ord-all").addEventListener("click", async () => {
      try { await POLY.cancelAll(h.addr()); } catch (err) { h.say("Couldn't cancel", err.message); }
      refreshAcct();
    });
    $("pp-wd-max").addEventListener("click", () => { $("pp-wd-amt").value = P.cash ? Math.floor(P.cash.pusd * 100) / 100 : ""; });
    $("pp-wd-go").addEventListener("click", async () => {
      const amt = +$("pp-wd-amt").value, el = $("pp-wd-msg"), btn = $("pp-wd-go");
      const say = (t, c) => { el.hidden = false; el.textContent = t; el.className = "note " + c; };
      if (!(amt > 0)) return say("Enter an amount.", "err");
      if (P.cash && amt > P.cash.pusd + 1e-6) return say(`You have ${usd(P.cash.pusd)} cash.`, "err");
      btn.disabled = true; btn.textContent = "Check your wallet…";
      try { await POLY.withdraw(window.ethereum, P.acct, amt, h.addr()); say("Sent. It arrives in your wallet on Polygon shortly.", "ok"); $("pp-wd-amt").value = ""; refreshAcct(); }
      catch (err) { say(err.code === 4001 ? "Cancelled in your wallet." : err.message, "err"); }
      btn.disabled = false; btn.textContent = "Withdraw";
    });
  }
  async function setupFromPort() {
    if (!h.addr() || !P.acct) return;
    try {
      if (!POLY.creds(h.addr())) await POLY.login(window.ethereum, h.addr());
      await POLY.setup(window.ethereum, P.acct);
      refreshAcct();
    } catch (e) { h.say("Setup didn't finish", e.code === 4001 ? "Cancelled in your wallet. Nothing was sent." : e.message); }
  }

  // ---------- public ----------
  function init(helpers) {
    h = helpers; $ = h.$; esc = h.esc; usd = h.usd;
    bind();
    setInterval(() => {
      if (visible("view-pevent") && P.ev) loadBook();
    }, 6000);
    setInterval(() => {
      if (visible("view-pevent") && P.ev) openEvent(P.ev.slug);
      if ((visible("view-pevent") || visible("view-pport")) && h.addr()) refreshAcct();
    }, 30000);
  }
  function show(v, slug) {
    if (v === "predict") { document.title = (window.APP_CONFIG.brand || "") + " Predict"; if (!P.rows.length || P.stale) loadList(); else renderList(); }
    if (v === "pevent" && slug) openEvent(slug);
    if (v === "pport") { document.title = (window.APP_CONFIG.brand || "") + " Portfolio"; renderPort(); }
    if ((v === "pevent" || v === "pport") && h.addr() && !P.acct) refreshAcct();
  }
  function wallet() { P.acct = null; P.cash = null; P.pos = []; P.orders = []; P.needSetup = false; refreshAcct(); }

  return { init, show, wallet };
})();
