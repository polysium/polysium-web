// Staking on Elysium. One pool per token (HYPE or any Elysium token), created by Polysium's pool
// factory. Each pool pays the rewards that are running: HYPE now, the Polysium token after launch.
// Rates and APR are read from the chain.
window.STAKE = (() => {
  const C = window.APP_CONFIG || {};
  const S = C.staking || {};
  const EL = C.elysium || {};
  const RPC = EL.rpcUrl || "https://rpc.elysium.kinetiq.xyz";
  const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a || "");
  const FACTORY = isAddr(S.factory) ? S.factory : "";
  const OWNER = isAddr(S.owner) ? S.owner.toLowerCase() : "";
  const POLY = C.token && isAddr(C.token.contract) ? C.token.contract.toLowerCase() : "";
  const ZERO = "0x0000000000000000000000000000000000000000";
  const YEAR = 31536000;
  const ABI = [
    "function pools() view returns (address[])",
    "function createPool(address) returns (address)",
    "function stakingToken() view returns (address)",
    "function overview(address) view returns (uint256 staked, uint256 total, address[] tokens, uint256[] rates, uint256[] finishes, uint256[] claimable)",
    "function owner() view returns (address)",
    "function stakingPaused() view returns (bool)",
    "function rewardData(address) view returns (bool listed, uint64 duration, uint64 periodFinish, uint64 lastUpdate, uint256 rate, uint256 perTokenStored, uint256 owed, uint256 idle)",
    "function stake(uint256) payable",
    "function withdraw(uint256)",
    "function getReward()",
    "function exit()",
    "function addRewardToken(address,uint256)",
    "function notifyRewardAmount(address,uint256) payable",
    "function stopReward(address)",
    "function recoverIdle(address)",
    "function setStakingPaused(bool)"
  ];

  let h = null;
  const K = { side: "stake", busy: "", pools: null, sel: "", want: "", owner: "", bal: null, info: {}, px: {}, loading: null, loadingFor: "", timer: null };

  // ---------- helpers ----------
  let E = null, iface = null, prov = null;
  async function lib() {
    if (!E) {
      E = await window.TRADE.lib();
      iface = new E.Interface(ABI);
      prov = new E.JsonRpcProvider(RPC, EL.chainId || 99901, { staticNetwork: true });
    }
    return E;
  }
  const read = async (to, fn, args = []) => {
    await lib();
    return iface.decodeFunctionResult(fn, await prov.call({ to, data: iface.encodeFunctionData(fn, args) }));
  };
  const enc = (fn, args = []) => iface.encodeFunctionData(fn, args);
  const fmt = (v, d = 4) => (+v).toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 2 : d });
  const units = (w, dec) => window.SWAP.fromWei(w, dec);
  const left = s => {
    const d = s - Date.now() / 1000;
    if (d <= 0) return "Ended";
    if (d < 3600) return Math.ceil(d / 60) + "m left";
    if (d < 172800) return Math.round(d / 3600) + "h left";
    return Math.round(d / 86400) + "d left";
  };
  const setMsg = id => (t, kind) => { const el = h.$(id); el.hidden = !t; el.innerHTML = t || ""; el.className = "note" + (kind ? " " + kind : ""); };
  let msg, omsg;
  function nice(e) {
    const t = (e && (e.shortMessage || e.message || String(e))) || "";
    if (/user (rejected|denied)|rejected|denied|4001/i.test(t)) return "Cancelled in your wallet. Nothing was sent.";
    if (/insufficient funds/i.test(t)) return "Not enough HYPE on Elysium to cover this and the network fee.";
    return h.esc(t.length > 160 ? t.slice(0, 160) + "…" : t || "Something went wrong. Try again.");
  }
  const pool = () => K.pools && K.pools.find(p => p.addr === K.sel);
  const nativeTok = a => a === ZERO;

  async function token(a) {
    a = a.toLowerCase();
    if (nativeTok(a)) return { symbol: "HYPE", dec: 18 };
    if (!K.info[a]) K.info[a] = await window.SWAP.tokenInfo(a).catch(() => ({ symbol: "TOKEN", dec: 18 }));
    return K.info[a];
  }
  // Price of one token in HYPE, from the best Elysium route. Cached for five minutes.
  async function priceInHype(a, dec) {
    a = a.toLowerCase();
    if (nativeTok(a)) return 1;
    const c = K.px[a];
    if (c && Date.now() - c.at < 300000) return c.v;
    let v = null;
    try { v = units((await window.SWAP.quote(a, window.SWAP.NATIVE, 10n ** BigInt(dec))).routeSummary.amountOut, 18) || null; } catch (e) {}
    K.px[a] = { v, at: Date.now() };
    return v;
  }

  // ---------- data ----------
  async function loadPool(addr, user) {
    const [st, o] = await Promise.all([read(addr, "stakingToken"), read(addr, "overview", [user])]);
    const ta = String(st[0]).toLowerCase(), t = await token(ta);
    const rows = [];
    for (let i = 0; i < o.tokens.length; i++) {
      const a = o.tokens[i].toLowerCase(), rt = await token(a);
      const rate = units(o.rates[i], rt.dec);
      rows.push({ a, ...rt, rate, finish: Number(o.finishes[i]), claim: units(o.claimable[i], rt.dec), px: rate > 0 ? await priceInHype(a, rt.dec) : null });
    }
    const total = units(o.total, t.dec);
    const spx = rows.some(r => r.rate > 0) && total > 0 ? await priceInHype(ta, t.dec) : null;
    return { addr, token: ta, symbol: t.symbol, dec: t.dec, staked: units(o.staked, t.dec), total, spx, rows };
  }
  async function load() {
    if (!FACTORY) return;
    const user = h.addr() || ZERO;
    // A load for another wallet may be running: let it finish, then load again for this one.
    if (K.loading) return K.loadingFor === user ? K.loading : K.loading.catch(() => {}).then(load);
    K.loadingFor = user;
    K.loading = (async () => {
      const [list, own] = await Promise.all([read(FACTORY, "pools"), read(FACTORY, "owner")]);
      const pools = await Promise.all(list[0].map(a => loadPool(String(a).toLowerCase(), user)));
      if ((h.addr() || ZERO) !== user) return;
      K.pools = pools; K.owner = String(own[0]).toLowerCase();
      if (!pools.find(p => p.addr === K.sel)) K.sel = (pools.find(p => p.addr === K.want) || pools.find(p => nativeTok(p.token)) || pools[0] || {}).addr || "";
      const p = pool();
      if (p) {
        p.paused = !!(await read(p.addr, "stakingPaused"))[0];
        if (h.addr()) K.bal = await window.SWAP.balance(h.addr(), nativeTok(p.token) ? window.SWAP.NATIVE : p.token).catch(() => K.bal);
        if (h.addr() && h.addr() === K.owner) for (const r of p.rows) { const d = await read(p.addr, "rewardData", [r.a]); r.idle = units(d.idle, r.dec); r.duration = Number(d.duration); }
      }
    })().finally(() => { K.loading = null; });
    return K.loading;
  }
  const aprOf = (r, p) => r.rate > 0 && p.total > 0 && r.px != null && p.spx ? r.rate * YEAR * r.px / (p.total * p.spx) * 100 : null;
  function poolApr(p) {
    const run = p.rows.filter(r => r.rate > 0), known = run.map(r => aprOf(r, p)).filter(x => x != null);
    if (!run.length) return { text: "0%", n: 0 };
    if (!known.length) return { text: "–", n: run.length };
    return { text: fmt(known.reduce((a, b) => a + b, 0), 2) + "%" + (known.length < run.length ? "+" : ""), n: run.length };
  }

  // ---------- render ----------
  function render() {
    if (!h) return;
    const isOwner = !!(h.addr() && K.owner && h.addr() === K.owner);
    // Until the factory is set, or while it has no pools, visitors see "Soon". The owner sees the tools.
    const soon = !FACTORY || (K.pools && !K.pools.length && !isOwner);
    h.$("sk-soon").hidden = !soon;
    h.$("sk-live").hidden = soon;
    h.$("sk-deploy").hidden = !!FACTORY || !h.addr() || h.addr() !== OWNER;
    if (!FACTORY) return;
    if (!K.pools) { h.$("sk-pools").innerHTML = `<tr><td colspan="5" class="note">Loading pools…</td></tr>`; return; }
    const me = h.addr();
    h.$("sk-pools-you").hidden = !me;
    h.$("sk-pools").innerHTML = K.pools.length ? K.pools.map(p => {
      const a = poolApr(p);
      return `<tr data-pool="${p.addr}" style="cursor:pointer"${p.addr === K.sel ? ' aria-current="true"' : ""}>
        <td><b>${h.esc(p.symbol)}</b></td>
        <td class="r mono">${fmt(p.total, 2)}</td>
        <td class="r mono up">${a.text}</td>
        <td class="r">${p.rows.filter(r => r.rate > 0).map(r => h.esc(r.symbol)).join(" + ") || `<span class="note">None yet</span>`}</td>
        ${me ? `<td class="r mono">${p.staked > 0 ? fmt(p.staked) : "–"}</td>` : ""}</tr>`;
    }).join("") : `<tr><td colspan="5" class="note">No pools yet. Create the first one below.</td></tr>`;
    renderPool();
    renderOwner();
  }
  function renderPool() {
    const p = pool(), me = h.addr();
    h.$("sk-detail").hidden = !p;
    if (!p) return;
    const a = poolApr(p);
    h.$("sk-title").textContent = "Stake " + p.symbol;
    h.$("sk-unit").textContent = "Amount (" + p.symbol + ")";
    h.$("sk-stats").innerHTML = `
      <span>Total staked<b>${fmt(p.total, 2)} ${h.esc(p.symbol)}</b></span>
      <span>APR<b class="up">${a.text}</b></span>
      <span>Rewards running<b>${p.rows.filter(r => r.rate > 0).map(r => h.esc(r.symbol)).join(" + ") || "None"}</b></span>
      ${me ? `<span>Your stake<b>${fmt(p.staked)} ${h.esc(p.symbol)}</b></span>` : ""}`;
    h.$("sk-you-h").hidden = !me;
    h.$("sk-rows").innerHTML = p.rows.length ? p.rows.map(r => {
      const apr = aprOf(r, p);
      const per = r.rate > 0 && p.total > 0 ? r.rate * YEAR / p.total : 0;
      return `<tr><td>${h.esc(r.symbol)}</td>
        <td class="r mono">${r.rate > 0 ? (apr != null ? fmt(apr, 2) + "%" : p.total > 0 ? `<span title="${h.esc(r.symbol)} per ${h.esc(p.symbol)} staked, per year">${fmt(per)} / ${h.esc(p.symbol)} / yr</span>` : "–") : "–"}</td>
        <td class="r">${r.rate > 0 ? `<span class="up">Active</span> <span class="note">${left(r.finish)}</span>` : `<span class="note">Off</span>`}</td>
        ${me ? `<td class="r mono">${fmt(r.claim, 6)}</td>` : ""}</tr>`;
    }).join("") : `<tr><td colspan="4" class="note">Rewards start soon.</td></tr>`;
    renderTicket();
  }
  function renderTicket() {
    const p = pool(); if (!p) return;
    const me = h.addr(), stake = K.side === "stake";
    const avail = !me ? null : stake ? (K.bal != null ? units(K.bal, p.dec) : null) : p.staked;
    h.$("sk-avail-l").textContent = stake ? "Available on Elysium" : "Staked";
    h.$("sk-avail").textContent = avail == null ? "–" : fmt(avail) + " " + p.symbol;
    const amt = parseFloat(h.$("sk-amt").value) || 0;
    let label = stake ? "Stake" : "Unstake", dis = false;
    if (K.busy) { label = K.busy; dis = true; }
    else if (!me) label = "Connect wallet";
    else if (stake && p.paused) { label = "Staking is paused"; dis = true; }
    else if (!amt) { label = "Enter an amount"; dis = true; }
    else if (avail != null && amt > avail + 1e-12) { label = stake ? "Not enough " + p.symbol : "More than you staked"; dis = true; }
    h.$("sk-go").textContent = label; h.$("sk-go").disabled = dis;
    const claim = p.rows.filter(r => r.claim > 0);
    h.$("sk-claim").hidden = !me || !claim.length;
    h.$("sk-claim").disabled = !!K.busy;
    h.$("sk-claim").textContent = "Claim " + claim.map(r => fmt(r.claim, 4) + " " + r.symbol).join(" + ");
  }
  // Rewards are HYPE and the Polysium token. The Polysium token unlocks once its contract is in config.js.
  function rewardChoices(p) {
    const have = new Set(p ? p.rows.map(r => r.a) : []);
    return [
      { a: ZERO, label: "HYPE", ok: !have.has(ZERO) },
      { a: POLY, label: POLY ? "Polysium" : "Polysium (after launch)", ok: !!POLY && !have.has(POLY) }
    ];
  }
  function renderOwner() {
    const me = h.addr(), isOwner = !!(me && K.owner && me === K.owner);
    h.$("sk-create").hidden = !isOwner;
    const p = pool(), box = h.$("sk-owner");
    box.hidden = !isOwner || !p;
    if (box.hidden) return;
    h.$("sk-o-title").textContent = "Manage " + p.symbol + " pool";
    h.$("sk-o-token").innerHTML = p.rows.map(r => `<option value="${r.a}">${h.esc(r.symbol)}</option>`).join("") || `<option value="">Add a reward first</option>`;
    const choices = rewardChoices(p), first = choices.find(c => c.ok);
    h.$("sk-o-new").innerHTML = choices.map(c => `<option value="${c.a}"${c.ok ? "" : " disabled"}>${c.label}${!c.ok && c.a ? " (added)" : ""}</option>`).join("");
    if (first) h.$("sk-o-new").value = first.a;
    h.$("sk-o-add").disabled = !first;
    h.$("sk-o-list").innerHTML = p.rows.length ? p.rows.map(r => `<div><span>${h.esc(r.symbol)}${r.duration ? " · " + Math.round(r.duration / 86400) + "d period" : ""}${r.idle >= 1e-6 ? ` · ${fmt(r.idle, 6)} unused` : ""}</span>
      <span>${r.idle >= 1e-6 ? `<button type="button" class="link" data-sk-idle="${r.a}">Take back unused</button> ` : ""}${r.rate > 0 ? `<button type="button" class="link" data-sk-stop="${r.a}">Stop</button>` : ""}</span></div>`).join("") : `<div><span>No rewards in this pool yet.</span></div>`;
    h.$("sk-o-pause").textContent = p.paused ? "Resume new stakes" : "Pause new stakes";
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
  async function approveIfNeeded(tok, spender, wei, sym, out) {
    if (nativeTok(tok)) return;
    const have = await window.SWAP.allowance(h.addr(), tok, spender);
    if (have >= wei) return;
    out(`Approve ${h.esc(sym)} in your wallet first.`);
    await window.SWAP.ensureChain(window.ethereum);
    await window.SWAP.approve(window.ethereum, h.addr(), tok, spender, wei);
  }
  const link = hash => `<a href="${window.SWAP.txUrl(hash)}" target="_blank" rel="noopener">View ↗</a>`;
  async function run(label, fn, out) {
    if (K.busy) return;
    K.busy = label; renderTicket(); out("");
    try { await lib(); await fn(); } catch (e) { out(nice(e), "err"); }
    K.busy = ""; await load().catch(() => {}); render();
  }

  function bind() {
    const $ = h.$;
    msg = setMsg("sk-msg"); omsg = setMsg("sk-omsg");
    $("sk-pools").addEventListener("click", e => {
      const tr = e.target.closest("tr[data-pool]"); if (!tr || tr.dataset.pool === K.sel) return;
      K.sel = K.want = tr.dataset.pool; K.bal = null; $("sk-amt").value = ""; msg(""); omsg("");
      h.nav("/stake/" + K.sel);
    });
    document.querySelectorAll("[data-skside]").forEach(b => b.addEventListener("click", () => {
      K.side = b.dataset.skside;
      document.querySelectorAll("[data-skside]").forEach(x => x.setAttribute("aria-pressed", x === b));
      $("sk-amt").value = ""; msg(""); renderTicket();
    }));
    $("sk-amt").addEventListener("input", renderTicket);
    $("sk-max").addEventListener("click", e => {
      e.preventDefault();
      const p = pool(); if (!h.addr() || !p) return;
      // Staking all your HYPE would leave nothing for the network fee: keep 0.01 back.
      const v = K.side === "stake" ? Math.max(0, units(K.bal || 0n, p.dec) - (nativeTok(p.token) ? 0.01 : 0)) : p.staked;
      $("sk-amt").value = v > 0 ? String(Math.floor(v * 1e6) / 1e6) : ""; renderTicket();
    });
    $("sk-go").addEventListener("click", () => {
      if (!h.addr()) return h.connect();
      const p = pool(); if (!p) return;
      const amt = $("sk-amt").value.trim(), stake = K.side === "stake";
      run(stake ? "Staking…" : "Unstaking…", async () => {
        const wei = window.SWAP.toWei(amt, p.dec);
        if (stake) {
          await approveIfNeeded(p.token, p.addr, wei, p.symbol, msg);
          const { hash } = await send(p.addr, enc("stake", [wei]), nativeTok(p.token) ? wei : 0n);
          $("sk-amt").value = "";
          return msg(`Staked ${h.esc(amt)} ${h.esc(p.symbol)}. Rewards start now. ${link(hash)}`, "ok");
        }
        // Unstaking everything also claims rewards, in one transaction.
        const all = Math.abs(+amt - p.staked) < 1e-12;
        const { hash } = await send(p.addr, all ? enc("exit") : enc("withdraw", [wei]));
        $("sk-amt").value = "";
        msg(`Unstaked ${h.esc(amt)} ${h.esc(p.symbol)}${all ? " and claimed your rewards" : ""}. ${link(hash)}`, "ok");
      }, msg);
    });
    $("sk-claim").addEventListener("click", () => run("Claiming…", async () => {
      const { hash } = await send(pool().addr, enc("getReward"));
      msg(`Rewards claimed. ${link(hash)}`, "ok");
    }, msg));

    // owner
    const cmsg = setMsg("sk-c-msg");
    $("sk-c-go").addEventListener("click", () => {
      const raw = $("sk-c-token").value.trim(), a = /^hype$/i.test(raw) ? ZERO : raw;
      if (!isAddr(a)) return cmsg("Enter HYPE or a token address on Elysium.", "err");
      run("Creating…", async () => {
        const { hash } = await send(FACTORY, enc("createPool", [a]));
        $("sk-c-token").value = "";
        cmsg(`Pool created. Open it and add a reward to start paying stakers. ${link(hash)}`, "ok");
      }, cmsg);
    });
    $("sk-o-add").addEventListener("click", () => {
      const p = pool(), a = $("sk-o-new").value, days = +$("sk-o-days").value;
      if (!p || !rewardChoices(p).some(c => c.ok && c.a === a)) return omsg("Pick a reward to add.", "err");
      if (!(days > 0 && days <= 730)) return omsg("Period must be 1 to 730 days.", "err");
      run("Adding…", async () => {
        const { hash } = await send(p.addr, enc("addRewardToken", [a, BigInt(Math.round(days * 86400))]));
        omsg(`Reward added. Fund it to turn it on. ${link(hash)}`, "ok");
      }, omsg);
    });
    $("sk-o-fund").addEventListener("click", () => {
      const p = pool(), a = $("sk-o-token").value, amt = $("sk-o-amt").value.trim();
      const r = p && p.rows.find(x => x.a === a);
      if (!r || !(+amt > 0)) return omsg("Pick a reward and an amount.", "err");
      run("Funding…", async () => {
        const wei = window.SWAP.toWei(amt, r.dec);
        await approveIfNeeded(a, p.addr, wei, r.symbol, omsg);
        const { hash } = await send(p.addr, enc("notifyRewardAmount", [a, wei]), nativeTok(a) ? wei : 0n);
        $("sk-o-amt").value = "";
        omsg(`${h.esc(amt)} ${h.esc(r.symbol)} is now streaming to ${h.esc(p.symbol)} stakers. ${link(hash)}`, "ok");
      }, omsg);
    });
    $("sk-o-list").addEventListener("click", e => {
      const p = pool(), stop = e.target.closest("[data-sk-stop]"), idle = e.target.closest("[data-sk-idle]");
      if (stop) run("Stopping…", async () => {
        const { hash } = await send(p.addr, enc("stopReward", [stop.dataset.skStop]));
        omsg(`Reward stopped. What wasn't handed out went back to your wallet. ${link(hash)}`, "ok");
      }, omsg);
      if (idle) run("Taking back…", async () => {
        const { hash } = await send(p.addr, enc("recoverIdle", [idle.dataset.skIdle]));
        omsg(`Unused rewards sent to your wallet. ${link(hash)}`, "ok");
      }, omsg);
    });
    $("sk-o-pause").addEventListener("click", () => run("Saving…", async () => {
      const p = pool();
      const { hash } = await send(p.addr, enc("setStakingPaused", [!p.paused]));
      omsg(`${p.paused ? "New stakes are open again." : "New stakes are paused. Unstaking and claiming still work."} ${link(hash)}`, "ok");
    }, omsg));
    const dmsg = setMsg("sk-d-msg");
    $("sk-d-go").addEventListener("click", () => run("Deploying…", async () => {
      if (!window.STAKE_CODE) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "/assets/stake-code.js"; s.onload = ok; s.onerror = () => no(new Error("Couldn't load the contract code.")); document.head.appendChild(s); });
      const data = window.STAKE_CODE + E.AbiCoder.defaultAbiCoder().encode(["address"], [h.addr()]).slice(2);
      const { hash, rc } = await send(null, data);
      dmsg(`Deployed at <span class="mono">${h.esc(rc.contractAddress)}</span>. Put this address in config.js under staking.factory to open staking. ${link(hash)}`, "ok");
    }, dmsg));
  }

  // ---------- public ----------
  function show(sel) {
    if (sel && sel !== K.sel) { K.want = K.sel = sel; K.bal = null; }
    render();
    if (!FACTORY) return;
    load().then(render).catch(() => { if (!K.pools) h.$("sk-pools").innerHTML = `<tr><td colspan="5" class="note">Couldn't reach Elysium right now. Try again in a minute.</td></tr>`; });
    clearInterval(K.timer);
    K.timer = setInterval(() => {
      if (!h.$("view-stake").classList.contains("on")) return clearInterval(K.timer);
      if (!document.hidden && !K.busy) load().then(render).catch(() => {});
    }, 15000);
  }
  function wallet() {
    if (!h) return;
    K.bal = null;
    if (h.$("view-stake").classList.contains("on")) show(); else render();
  }
  function init(helpers) { h = helpers; bind(); }

  return { init, show, wallet, live: !!FACTORY };
})();
