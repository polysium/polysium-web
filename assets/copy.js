// Copy trading on Elysium. Each user has a copy account (a contract only they can withdraw from).
// Limits and funds live on-chain; the wallets a user follows live on the copy bot, which the user
// signs in to with a free message signature.
window.COPY = (() => {
  const C = window.APP_CONFIG || {};
  const CP = C.copy || {};
  const EL = C.elysium || {};
  const RPC = EL.rpcUrl || "https://rpc.elysium.kinetiq.xyz";
  const EXPLORER = EL.explorer || "https://elyscan.live";
  const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a || "");
  const FACTORY = isAddr(CP.factory) ? CP.factory : "";
  const BOT = /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)/.test(CP.bot || "") ? CP.bot.replace(/\/+$/, "") : "";
  const OWNER = C.staking && isAddr(C.staking.owner) ? C.staking.owner.toLowerCase() : "";
  const LIVE = !!(FACTORY && BOT);
  const ZERO = "0x0000000000000000000000000000000000000000";
  const PM = "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1";
  const WHYPE = "0xba876237b0f021a6c6d852d6c26e107997cc5e81";
  const HOOKS = ["0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC", "0xe0dEF4221b9840a610D4e7d55812a79A6431a8eC"]; // Montra, v4 launchpad
  const WEEK = 7 * 86400;
  const ABI = [
    "function accountOf(address) view returns (address)",
    "function feeBps() view returns (uint16)",
    "function createAccount() returns (address)",
    "function copyOn() view returns (bool)",
    "function maxPerTrade() view returns (uint128)",
    "function dailyLimit() view returns (uint128)",
    "function leftToday() view returns (uint256)",
    "function setCopy(bool,uint128,uint128)",
    "function withdraw(address,uint256,address)"
  ];

  let h = null, E = null, iface = null, prov = null;
  const K = { acct: null, side: "deposit", busy: "", bal: null, wbal: null, on: false, per: 0n, day: 0n, left: 0n, fee: CP.feeBps || 80, bot: null, timer: null, loading: null };

  async function lib() {
    if (!E) {
      E = await window.TRADE.lib();
      iface = new E.Interface(ABI);
      prov = new E.JsonRpcProvider(RPC, EL.chainId || 99901, { staticNetwork: true });
    }
    return E;
  }
  // Raw RPC calls: ethers would reuse an identical request's answer for 250 ms, which shows stale
  // numbers right after a transaction.
  const read = async (to, fn, args = []) => { await lib(); return iface.decodeFunctionResult(fn, await prov.send("eth_call", [{ to, data: iface.encodeFunctionData(fn, args) }, "latest"]))[0]; };
  const balanceOf = async a => { await lib(); return BigInt(await prov.send("eth_getBalance", [a, "latest"])); };
  const enc = (fn, args = []) => iface.encodeFunctionData(fn, args);
  const hype = w => window.SWAP.fromWei(BigInt(w || 0), 18);
  const fmt = (v, d = 4) => (+v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 1000 ? 2 : d });
  const fmtTok = v => (+v).toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 0 : v >= 1 ? 2 : 6 });
  const short = a => a.slice(0, 6) + "…" + a.slice(-4);
  const addrUrl = a => EXPLORER + "/address/" + a;
  const link = hash => `<a href="${window.SWAP.txUrl(hash)}" target="_blank" rel="noopener">View ↗</a>`;
  const setMsg = id => (t, kind) => { const el = h.$(id); el.hidden = !t; el.innerHTML = t || ""; el.className = "note" + (kind ? " " + kind : ""); };
  let msg, fmsg, lmsg, dmsg;
  function nice(e) {
    const t = (e && (e.shortMessage || e.message || String(e))) || "";
    if (/user (rejected|denied)|rejected|denied|4001/i.test(t)) return "Cancelled in your wallet. Nothing was sent.";
    if (/insufficient funds/i.test(t)) return "Not enough HYPE on Elysium to cover this and the network fee.";
    return h.esc(t.length > 160 ? t.slice(0, 160) + "…" : t || "Something went wrong. Try again.");
  }

  // ---------- bot session ----------
  // One signature works for 7 days. It proves you own the wallet; it can't move anything.
  const sessKey = a => "copy-sess-" + a;
  const session = a => { try { const s = JSON.parse(localStorage.getItem(sessKey(a))); return s && s.t > Date.now() / 1000 - WEEK + 3600 ? s : null; } catch (e) { return null; } };
  const message = (a, t) => `Polysium copy\nOwner: ${E.getAddress(a)}\nTime: ${t}`;
  async function signIn() {
    const me = h.addr(); await lib();
    const t = Math.floor(Date.now() / 1000);
    const sig = await window.ethereum.request({ method: "personal_sign", params: [E.hexlify(E.toUtf8Bytes(message(me, t))), me] });
    localStorage.setItem(sessKey(me), JSON.stringify({ t, sig }));
  }
  async function bot(method, path, body) {
    const me = h.addr(), s = session(me);
    if (!s) throw Object.assign(new Error("Sign in first."), { code: 401 });
    const r = await fetch(`${BOT}/copy/${me}${path || ""}`, { method, headers: { "content-type": "application/json", "x-polysium-auth": s.t + "." + s.sig }, body: body && JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) localStorage.removeItem(sessKey(me));
    if (!r.ok) throw Object.assign(new Error(j.error || "The copy bot didn't answer. Try again in a minute."), { code: r.status });
    return j;
  }

  // ---------- data ----------
  async function load(fresh) {
    const me = h.addr();
    if (!LIVE || !me) { K.acct = null; return; }
    // After a transaction, a read that started before it may still be running: wait, then read again.
    if (K.loading) return fresh ? K.loading.catch(() => {}).then(() => load()) : K.loading;
    K.loading = (async () => {
      const [acct, fee, wbal] = await Promise.all([read(FACTORY, "accountOf", [me]), read(FACTORY, "feeBps"), balanceOf(me)]);
      if (h.addr() !== me) return;
      K.fee = Number(fee); K.wbal = wbal;
      K.acct = acct === ZERO ? "" : acct.toLowerCase();
      if (K.acct) {
        [K.on, K.per, K.day, K.left, K.bal] = await Promise.all([read(K.acct, "copyOn"), read(K.acct, "maxPerTrade"), read(K.acct, "dailyLimit"), read(K.acct, "leftToday"), balanceOf(K.acct)]);
        if (session(me)) K.bot = await bot("GET").catch(e => { if (e.code === 401) return null; return K.bot; });
        else K.bot = null;
      }
    })().finally(() => { K.loading = null; });
    return K.loading;
  }

  // ---------- render ----------
  function render() {
    if (!h) return;
    const me = h.addr();
    const owner = !!(me && OWNER && me === OWNER);
    // Visitors see "Soon" until both the factory and the bot are set. The owner can deploy the factory.
    h.$("cp-soon").hidden = LIVE;
    h.$("cp-live").hidden = !LIVE;
    h.$("cp-fee-s").textContent = fmt(K.fee / 100, 2) + "%";
    h.$("cp-deploy").hidden = !!FACTORY || !owner;
    if (!LIVE) return;
    renderAccount();
    renderBot();
  }

  function renderAccount() {
    const me = h.addr(), has = !!K.acct;
    const rows = [];
    if (!me) rows.push(`<div><span>Connect a wallet to start. ${`<button type="button" class="link" data-cp-connect>Connect</button>`}</span></div>`);
    else if (K.acct === null) rows.push(`<div><span>Loading…</span></div>`);
    else if (!has) rows.push(`<div><span>No copy account yet. Creating one costs only the network fee.</span></div>`);
    else {
      rows.push(`<div><span>Address</span><a href="${addrUrl(K.acct)}" target="_blank" rel="noopener">${short(K.acct)} ↗</a></div>`);
      rows.push(`<div><span>Balance</span><b>${fmt(hype(K.bal))} HYPE</b></div>`);
      rows.push(`<div><span>Copying</span>${K.on ? `<span class="up">On</span>` : `<span>Off</span>`}</div>`);
      rows.push(`<div><span>Left today</span><span>${fmt(hype(K.left))} / ${fmt(hype(K.day))} HYPE</span></div>`);
      rows.push(`<div><span>Fee</span><span>${fmt(K.fee / 100, 2)}% per trade</span></div>`);
    }
    h.$("cp-acct").innerHTML = rows.join("");
    h.$("cp-create").hidden = !me || K.acct !== "";
    h.$("cp-create").disabled = !!K.busy;
    h.$("cp-create").textContent = K.busy && !has ? K.busy : "Create copy account";
    h.$("cp-funds").hidden = !has;
    h.$("cp-limits").hidden = !has;
    if (has) {
      const inputs = ["cp-on", "cp-per", "cp-day"].map(h.$);
      if (!inputs.some(i => i === document.activeElement) && !K.dirty) {
        h.$("cp-on").checked = K.on;
        h.$("cp-per").value = K.per ? String(hype(K.per)) : "";
        h.$("cp-day").value = K.day ? String(hype(K.day)) : "";
      }
      h.$("cp-save").disabled = !!K.busy;
      renderTicket();
    }
  }

  function renderTicket() {
    const dep = K.side === "deposit";
    const avail = dep ? (K.wbal != null ? hype(K.wbal) : null) : (K.bal != null ? hype(K.bal) : null);
    h.$("cp-avail-l").textContent = dep ? "In your wallet" : "In your copy account";
    h.$("cp-avail").textContent = avail == null ? "–" : fmt(avail) + " HYPE";
    const amt = parseFloat(h.$("cp-amt").value) || 0;
    let label = dep ? "Deposit" : "Withdraw", dis = false;
    if (K.busy) { label = K.busy; dis = true; }
    else if (!amt) { label = "Enter an amount"; dis = true; }
    else if (avail != null && amt > avail + 1e-12) { label = "Not enough HYPE"; dis = true; }
    h.$("cp-go").textContent = label; h.$("cp-go").disabled = dis;
  }

  function renderBot() {
    const me = h.addr(), has = !!K.acct, signed = !!(me && session(me) && K.bot);
    // The sign-in box also explains what to do first.
    h.$("cp-signin").hidden = signed;
    h.$("cp-sign").hidden = !has;
    h.$("cp-sign-t").textContent = !me ? "Connect a wallet to see the wallets you copy." : K.acct === null ? "Loading…" : !has ? "Create your copy account first. Then follow any wallet on Elysium." : "Sign a message in your wallet to load your copy settings. It's free and doesn't send a transaction.";
    h.$("cp-follow-box").hidden = !has || !signed;
    h.$("cp-session").textContent = signed ? "Signed in" : "";
    const st = K.bot && K.bot.settings || { follows: [], tp: 0, sl: 0 };
    h.$("cp-follows").innerHTML = st.follows.length ? st.follows.map((f, i) => `<tr>
        <td><a href="${addrUrl(f.wallet)}" target="_blank" rel="noopener" class="mono">${f.label ? h.esc(f.label) + " · " : ""}${short(f.wallet)}</a></td>
        <td class="r mono">${fmt(f.buy)} HYPE</td>
        <td class="r">${f.sells ? "Copied" : "Not copied"}</td>
        <td class="r mono">${fmt(f.slippage, 1)}%</td>
        <td class="r">${f.on ? `<span class="up">Copying</span>` : `<span class="note">Paused</span>`}</td>
        <td class="r"><button type="button" class="link" data-cp-toggle="${i}">${f.on ? "Pause" : "Resume"}</button> <button type="button" class="link" data-cp-del="${i}">Remove</button></td>
      </tr>`).join("") : `<tr><td colspan="6" class="note">Not following anyone yet. Add a wallet below.</td></tr>`;
    if (document.activeElement !== h.$("cp-tp") && document.activeElement !== h.$("cp-sl")) {
      h.$("cp-tp").value = st.tp ? String(st.tp) : "";
      h.$("cp-sl").value = st.sl ? String(st.sl) : "";
    }
    const pos = K.bot && K.bot.positions || [];
    h.$("cp-pos").innerHTML = !signed ? `<tr><td colspan="6" class="note">${has ? "Sign in to see your positions." : "No positions yet."}</td></tr>` : pos.length ? pos.map(p => {
      const cost = hype(p.cost), val = p.value != null ? hype(p.value) : null, pnl = val != null && cost > 0 ? (val - cost) / cost * 100 : null;
      return `<tr>
        <td><a href="${addrUrl(p.token)}" target="_blank" rel="noopener"><b>${h.esc(p.symbol || "TOKEN")}</b></a></td>
        <td class="r mono">${fmtTok(window.SWAP.fromWei(BigInt(p.tokens), p.decimals || 18))}</td>
        <td class="r mono">${fmt(cost)}</td>
        <td class="r mono">${val != null ? fmt(val) : "–"}</td>
        <td class="r mono ${pnl == null ? "" : pnl >= 0 ? "up" : "down"}">${pnl == null ? "–" : (pnl >= 0 ? "+" : "") + fmt(pnl, 2) + "%"}</td>
        <td class="r"><button type="button" class="btn-x" data-cp-sell="${p.token}"${K.busy ? " disabled" : ""}>Sell now</button> <button type="button" class="link" data-cp-out="${p.token}" data-dec="${p.decimals || 18}" data-sym="${h.esc(p.symbol || "TOKEN")}">Withdraw</button></td>
      </tr>`;
    }).join("") : `<tr><td colspan="6" class="note">No positions yet.</td></tr>`;
    const KIND = { trade: "Trade", buy: "Copy buy", sell: "Copy sell", tp: "Take profit", sl: "Stop loss", manual: "Sold by you" };
    const trades = K.bot && K.bot.trades || [];
    h.$("cp-trades").innerHTML = signed && trades.length ? trades.slice(0, 50).map(t => {
      const res = t.status === "ok" ? `<span class="up">Done</span>` : t.status === "sent" ? "Pending" : t.status === "skipped" ? `<span class="note">Skipped: ${h.esc(t.reason || "")}</span>` : `<span class="down">Failed${t.reason ? ": " + h.esc(t.reason) : ""}</span>`;
      return `<tr>
        <td class="mono note">${new Date(t.t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
        <td>${KIND[t.kind] || h.esc(t.kind)}${t.target ? ` <a class="note" href="${addrUrl(t.target)}" target="_blank" rel="noopener">${short(t.target)}</a>` : ""}</td>
        <td>${t.token ? `<a href="${addrUrl(t.token)}" target="_blank" rel="noopener">${h.esc(t.symbol || short(t.token))}</a>` : "–"}</td>
        <td class="r mono">${t.hype ? fmt(hype(t.hype)) : "–"}</td>
        <td>${res}${t.hash ? " " + link(t.hash) : t.tx ? " " + link(t.tx) : ""}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="5" class="note">Copied trades show up here.</td></tr>`;
  }

  // ---------- transactions ----------
  async function send(to, data, value = 0n) {
    const eth = window.ethereum;
    if (!eth) throw new Error("No wallet found in this browser.");
    await window.SWAP.ensureChain(eth);
    await lib();
    const tx = { from: h.addr(), data, value: "0x" + BigInt(value).toString(16) };
    if (to) tx.to = to;
    const est = await prov.estimateGas(tx);
    tx.gas = "0x" + (est * 13n / 10n).toString(16);
    const hash = await window.SWAP.send(eth, tx);
    return { hash, rc: await window.SWAP.wait(hash) };
  }
  async function run(label, fn, out) {
    if (K.busy) return;
    K.busy = label; render(); out("");
    try { await lib(); await fn(); } catch (e) { out(nice(e), "err"); }
    K.busy = ""; await load(true).catch(() => {}); render();
  }
  async function saveSettings(next, ok) {
    try {
      K.bot = await bot("POST", "", next);
      fmsg(ok, "ok");
    } catch (e) { fmsg(h.esc(e.message), "err"); }
    render();
  }
  const current = () => {
    const st = K.bot && K.bot.settings || { follows: [], tp: 0, sl: 0 };
    return { follows: st.follows.map(f => ({ ...f })), tp: st.tp || 0, sl: st.sl || 0 };
  };

  function bind() {
    const $ = h.$;
    h.$("cp-acct").addEventListener("click", e => { if (e.target.closest("[data-cp-connect]")) h.connect(); });
    msg = setMsg("cp-msg"); fmsg = setMsg("cp-f-msg"); lmsg = setMsg("cp-l-msg"); dmsg = setMsg("cp-d-msg");

    $("cp-create").addEventListener("click", () => {
      if (!h.addr()) return h.connect();
      run("Creating…", async () => {
        const { hash } = await send(FACTORY, enc("createAccount"));
        msg(`Copy account created. Deposit HYPE and set your limits to start. ${link(hash)}`, "ok");
      }, msg);
    });

    document.querySelectorAll("[data-cpside]").forEach(b => b.addEventListener("click", () => {
      K.side = b.dataset.cpside; K.all = false;
      document.querySelectorAll("[data-cpside]").forEach(x => x.setAttribute("aria-pressed", x === b));
      $("cp-amt").value = ""; msg(""); renderTicket();
    }));
    $("cp-amt").addEventListener("input", () => { K.all = false; renderTicket(); });
    $("cp-max").addEventListener("click", e => {
      e.preventDefault();
      // A deposit keeps 0.01 HYPE back for the network fee.
      const v = K.side === "deposit" ? Math.max(0, hype(K.wbal || 0n) - 0.01) : hype(K.bal || 0n);
      $("cp-amt").value = v > 0 ? String(Math.floor(v * 1e6) / 1e6) : "";
      K.all = K.side === "withdraw"; // withdraw the exact balance, not the rounded number shown
      renderTicket();
    });
    $("cp-go").addEventListener("click", () => {
      const amt = $("cp-amt").value.trim(), dep = K.side === "deposit";
      run(dep ? "Depositing…" : "Withdrawing…", async () => {
        const wei = !dep && K.all ? K.bal : window.SWAP.toWei(amt, 18);
        const { hash } = dep ? await send(K.acct, "0x", wei) : await send(K.acct, enc("withdraw", [ZERO, wei, h.addr()]));
        $("cp-amt").value = ""; K.all = false;
        msg(`${dep ? "Deposited" : "Withdrew"} ${fmt(hype(wei), 6)} HYPE. ${link(hash)}`, "ok");
      }, msg);
    });

    ["cp-on", "cp-per", "cp-day"].forEach(id => $(id).addEventListener("input", () => { K.dirty = true; }));
    $("cp-save").addEventListener("click", () => {
      const per = $("cp-per").value.trim() || "0", day = $("cp-day").value.trim() || "0", on = $("cp-on").checked;
      if (on && !(+per > 0 && +day > 0)) return lmsg("Set both limits above 0 to turn copying on.", "err");
      if (+per > +day) return lmsg("The per-trade limit can't be above the daily limit.", "err");
      run("Saving…", async () => {
        const { hash } = await send(K.acct, enc("setCopy", [on, window.SWAP.toWei(per, 18), window.SWAP.toWei(day, 18)]));
        K.dirty = false;
        lmsg(`${on ? "Copying is on" : "Copying is off"}. ${link(hash)}`, "ok");
      }, lmsg);
    });

    $("cp-sign").addEventListener("click", async () => {
      try { await signIn(); await load(); render(); } catch (e) { msg(nice(e), "err"); }
    });

    $("cp-f-add").addEventListener("click", () => {
      const wallet = $("cp-f-wallet").value.trim(), buy = $("cp-f-buy").value.trim(), slip = +$("cp-f-slip").value || 15;
      if (!isAddr(wallet)) return fmsg("Enter a wallet address: 0x followed by 40 characters.", "err");
      if (K.acct && wallet.toLowerCase() === K.acct) return fmsg("That's your own copy account.", "err");
      if (!(+buy > 0)) return fmsg("Enter how much HYPE to spend on each copied buy.", "err");
      if (K.per && +buy > hype(K.per)) return fmsg(`That's above your per-trade limit of ${fmt(hype(K.per))} HYPE. Raise the limit first.`, "err");
      const next = current();
      next.follows = next.follows.filter(f => f.wallet.toLowerCase() !== wallet.toLowerCase());
      next.follows.push({ wallet, label: $("cp-f-label").value.trim(), buy, slippage: Math.min(50, Math.max(1, slip)), sells: $("cp-f-sells").checked, on: true });
      saveSettings(next, "Following. Their next trade will be copied.").then(() => { $("cp-f-wallet").value = ""; $("cp-f-label").value = ""; });
    });
    $("cp-follows").addEventListener("click", e => {
      const t = e.target.closest("[data-cp-toggle]"), d = e.target.closest("[data-cp-del]");
      if (!t && !d) return;
      const next = current();
      if (t) { const f = next.follows[+t.dataset.cpToggle]; f.on = !f.on; saveSettings(next, f.on ? "Copying again." : "Paused. Nothing from this wallet is copied until you resume."); }
      else { next.follows.splice(+d.dataset.cpDel, 1); saveSettings(next, "Removed. Positions you already hold stay in your account."); }
    });
    $("cp-tpsl").addEventListener("click", () => {
      const tp = +$("cp-tp").value || 0, sl = +$("cp-sl").value || 0;
      if (tp < 0 || sl < 0 || sl >= 100) return fmsg("Stop loss must be between 0 and 99%.", "err");
      const next = current(); next.tp = tp; next.sl = sl;
      saveSettings(next, tp || sl ? `Saved. Positions sell at ${tp ? "+" + tp + "%" : "no take profit"} / ${sl ? "-" + sl + "%" : "no stop loss"}.` : "Take profit and stop loss are off.");
    });

    $("cp-pos").addEventListener("click", e => {
      const s = e.target.closest("[data-cp-sell]"), o = e.target.closest("[data-cp-out]");
      if (s) {
        s.disabled = true;
        bot("POST", "/sell", { token: s.dataset.cpSell })
          .then(() => { fmsg("Selling now. It shows in Activity in a few seconds.", "ok"); setTimeout(() => load().then(render), 4000); })
          .catch(err => { s.disabled = false; fmsg(h.esc(err.message), "err"); });
      }
      if (o) run("Withdrawing…", async () => {
        const tok = o.dataset.cpOut;
        const bal = await window.SWAP.balance(K.acct, tok);
        const { hash } = await send(K.acct, enc("withdraw", [tok, bal, h.addr()]));
        msg(`Sent ${fmtTok(window.SWAP.fromWei(bal, +o.dataset.dec))} ${h.esc(o.dataset.sym)} to your wallet. ${link(hash)}`, "ok");
      }, msg);
    });

    $("cp-d-go").addEventListener("click", () => {
      const op = $("cp-d-op").value.trim();
      if (!isAddr(op)) return dmsg("Enter the bot address your server printed.", "err");
      run("Deploying…", async () => {
        if (!window.COPY_CODE) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "/assets/copy-code.js"; s.onload = ok; s.onerror = () => no(new Error("Couldn't load the contract code.")); document.head.appendChild(s); });
        const me = h.addr();
        const args = E.AbiCoder.defaultAbiCoder().encode(["address", "address", "address", "address", "address", "uint16", "address[]"], [me, PM, WHYPE, op, me, CP.feeBps || 80, HOOKS]);
        const { hash, rc } = await send(null, window.COPY_CODE + args.slice(2));
        dmsg(`Deployed at <span class="mono">${h.esc(rc.contractAddress)}</span>. Put it in config.js under copy.factory. ${link(hash)}`, "ok");
      }, dmsg);
    });
  }

  // ---------- public ----------
  function show() {
    render();
    if (!LIVE) return;
    load().then(render).catch(() => {});
    clearInterval(K.timer);
    K.timer = setInterval(() => {
      if (!h.$("view-copy").classList.contains("on")) return clearInterval(K.timer);
      if (!document.hidden && !K.busy) load().then(render).catch(() => {});
    }, 10000);
  }
  function wallet() {
    if (!h) return;
    K.acct = null; K.bot = null; K.bal = null; K.wbal = null; K.dirty = false;
    if (h.$("view-copy").classList.contains("on")) show(); else render();
  }
  function init(helpers) { h = helpers; bind(); }

  return { init, show, wallet, live: LIVE };
})();
