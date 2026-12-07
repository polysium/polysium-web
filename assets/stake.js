// HYPE staking on Elysium. Users stake HYPE in Polysium's staking contract and earn every reward
// that is running: HYPE, the Polysium token, or both at once. Rates and APR are read from the chain.
window.STAKE = (() => {
  const C = window.APP_CONFIG || {};
  const S = C.staking || {};
  const EL = C.elysium || {};
  const RPC = EL.rpcUrl || "https://rpc.elysium.kinetiq.xyz";
  const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a || "");
  const ADDR = isAddr(S.address) ? S.address : "";
  const ZERO = "0x0000000000000000000000000000000000000000";
  const YEAR = 31536000;
  const ABI = [
    "function overview(address) view returns (uint256 staked, uint256 total, address[] tokens, uint256[] rates, uint256[] finishes, uint256[] claimable)",
    "function owner() view returns (address)",
    "function stakingPaused() view returns (bool)",
    "function rewardData(address) view returns (bool listed, uint64 duration, uint64 periodFinish, uint64 lastUpdate, uint256 rate, uint256 perTokenStored, uint256 owed, uint256 idle)",
    "function stake() payable",
    "function withdraw(uint256)",
    "function getReward()",
    "function exit()",
    "function addRewardToken(address,uint256)",
    "function setRewardDuration(address,uint256)",
    "function notifyRewardAmount(address,uint256) payable",
    "function stopReward(address)",
    "function recoverIdle(address)",
    "function setStakingPaused(bool)"
  ];

  let h = null;
  const K = { side: "stake", busy: "", data: null, owner: "", paused: false, hype: null, info: {}, px: {}, loading: null, timer: null };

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
  const read = async (fn, args = []) => {
    await lib();
    const r = await prov.call({ to: ADDR, data: iface.encodeFunctionData(fn, args) });
    return iface.decodeFunctionResult(fn, r);
  };
  const fmt = (v, d = 4) => (+v).toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 2 : d });
  const units = (w, dec) => window.SWAP.fromWei(w, dec);
  const left = s => {
    const d = s - Date.now() / 1000;
    if (d <= 0) return "Ended";
    if (d < 3600) return Math.ceil(d / 60) + "m left";
    if (d < 172800) return Math.round(d / 3600) + "h left";
    return Math.round(d / 86400) + "d left";
  };
  function msg(t, kind) { const el = h.$("sk-msg"); el.hidden = !t; el.innerHTML = t || ""; el.className = "note" + (kind ? " " + kind : ""); }
  function omsg(t, kind) { const el = h.$("sk-omsg"); el.hidden = !t; el.innerHTML = t || ""; el.className = "note" + (kind ? " " + kind : ""); }
  function nice(e) {
    const t = (e && (e.shortMessage || e.message || String(e))) || "";
    if (/user (rejected|denied)|rejected|denied|4001/i.test(t)) return "Cancelled in your wallet. Nothing was sent.";
    if (/insufficient funds/i.test(t)) return "Not enough HYPE on Elysium to cover this and the network fee.";
    return h.esc(t.length > 160 ? t.slice(0, 160) + "…" : t || "Something went wrong. Try again.");
  }

  async function token(a) {
    a = a.toLowerCase();
    if (a === ZERO) return { symbol: "HYPE", dec: 18 };
    if (!K.info[a]) K.info[a] = await window.SWAP.tokenInfo(a).catch(() => ({ symbol: "TOKEN", dec: 18 }));
    return K.info[a];
  }
  // Price of one reward token in HYPE, from the best Elysium route. Cached for five minutes.
  async function priceInHype(a, dec) {
    a = a.toLowerCase();
    if (a === ZERO) return 1;
    const c = K.px[a];
    if (c && Date.now() - c.at < 300000) return c.v;
    let v = null;
    try {
      const q = await window.SWAP.quote(a, window.SWAP.NATIVE, 10n ** BigInt(dec));
      v = units(q.routeSummary.amountOut, 18) || null;
    } catch (e) {}
    K.px[a] = { v, at: Date.now() };
    return v;
  }

  // ---------- data ----------
  async function load() {
    if (!ADDR) return;
    const user = h.addr() || ZERO;
    // A load for another wallet may be running: let it finish, then load again for this one.
    if (K.loading) return K.loadingFor === user ? K.loading : K.loading.catch(() => {}).then(load);
    K.loadingFor = user;
    K.loading = (async () => {
      const [o, owner, paused] = await Promise.all([read("overview", [user]), read("owner"), read("stakingPaused")]);
      const rows = [];
      for (let i = 0; i < o.tokens.length; i++) {
        const a = o.tokens[i].toLowerCase(), t = await token(a);
        const rate = units(o.rates[i], t.dec);
        const px = rate > 0 ? await priceInHype(a, t.dec) : null;
        rows.push({ a, ...t, rate, finish: Number(o.finishes[i]), claim: units(o.claimable[i], t.dec), px });
      }
      if ((h.addr() || ZERO) !== user) return;
      const total = units(o.total, 18);
      K.data = { staked: units(o.staked, 18), total, rows };
      K.owner = String(owner[0]).toLowerCase(); K.paused = !!paused[0];
      if (h.addr()) K.hype = await window.SWAP.balance(h.addr(), window.SWAP.NATIVE).catch(() => K.hype);
      if (h.addr() && h.addr() === K.owner) await loadOwner();
    })().finally(() => { K.loading = null; });
    return K.loading;
  }
  async function loadOwner() {
    for (const r of K.data.rows) {
      const d = await read("rewardData", [r.a]);
      r.idle = units(d.idle, r.dec); r.duration = Number(d.duration);
    }
  }
  const aprOf = (r, total) => r.rate > 0 && total > 0 && r.px != null ? r.rate * YEAR * r.px / total * 100 : null;

  // ---------- render ----------
  function render() {
    if (!h) return;
    const live = !!ADDR;
    h.$("sk-soon").hidden = live;
    h.$("sk-live").hidden = !live;
    renderDeploy();
    if (!live) return;
    const d = K.data, me = h.addr();
    if (!d) { h.$("sk-stats").innerHTML = `<span>Loading…</span>`; return; }
    const running = d.rows.filter(r => r.rate > 0);
    const aprs = running.map(r => aprOf(r, d.total));
    const known = aprs.filter(x => x != null);
    const totalApr = known.length ? known.reduce((a, b) => a + b, 0) : null;
    h.$("sk-stats").innerHTML = `
      <span>Total staked<b>${fmt(d.total, 2)} HYPE</b></span>
      <span>APR<b class="up">${totalApr != null ? fmt(totalApr, 2) + "%" + (known.length < running.length ? "+" : "") : running.length ? "–" : "0%"}</b></span>
      <span>Rewards running<b>${running.length ? running.map(r => h.esc(r.symbol)).join(" + ") : "None"}</b></span>
      ${me ? `<span>Your stake<b>${fmt(d.staked)} HYPE</b></span>` : ""}`;
    h.$("sk-rows").innerHTML = d.rows.length ? d.rows.map(r => {
      const apr = aprOf(r, d.total);
      const perYear = r.rate > 0 && d.total > 0 ? r.rate * YEAR / d.total : 0;
      return `<tr><td>${h.esc(r.symbol)}</td>
        <td class="r mono">${r.rate > 0 ? (apr != null ? fmt(apr, 2) + "%" : d.total > 0 ? `<span title="${h.esc(r.symbol)} per HYPE staked, per year">${fmt(perYear)} / HYPE / yr</span>` : "–") : "–"}</td>
        <td class="r">${r.rate > 0 ? `<span class="up">Active</span> <span class="note">${left(r.finish)}</span>` : `<span class="note">Off</span>`}</td>
        ${me ? `<td class="r mono">${fmt(r.claim, 6)}</td>` : ""}</tr>`;
    }).join("") : `<tr><td colspan="4" class="note">No rewards yet.</td></tr>`;
    h.$("sk-you-h").hidden = !me;
    renderTicket();
    renderOwner();
  }
  function renderTicket() {
    const d = K.data, me = h.addr(), stake = K.side === "stake";
    const avail = !me ? null : stake ? (K.hype != null ? units(K.hype, 18) : null) : d ? d.staked : null;
    h.$("sk-avail-l").textContent = stake ? "Available on Elysium" : "Staked";
    h.$("sk-avail").textContent = avail == null ? "–" : fmt(avail) + " HYPE";
    const amt = parseFloat(h.$("sk-amt").value) || 0;
    let label = stake ? "Stake" : "Unstake", dis = false;
    if (K.busy) { label = K.busy; dis = true; }
    else if (!me) label = "Connect wallet";
    else if (stake && K.paused) { label = "Staking is paused"; dis = true; }
    else if (!amt) { label = "Enter an amount"; dis = true; }
    else if (avail != null && amt > avail + 1e-12) { label = stake ? "Not enough HYPE" : "More than you staked"; dis = true; }
    h.$("sk-go").textContent = label; h.$("sk-go").disabled = dis;
    const claim = d ? d.rows.filter(r => r.claim > 0) : [];
    h.$("sk-claim").hidden = !me || !claim.length;
    h.$("sk-claim").disabled = !!K.busy;
    h.$("sk-claim").textContent = "Claim " + claim.map(r => fmt(r.claim, 4) + " " + r.symbol).join(" + ");
  }
  function renderOwner() {
    const me = h.addr(), box = h.$("sk-owner");
    box.hidden = !(me && K.owner && me === K.owner);
    if (box.hidden || !K.data) return;
    const rows = K.data.rows;
    h.$("sk-o-token").innerHTML = rows.map(r => `<option value="${r.a}">${h.esc(r.symbol)}</option>`).join("");
    h.$("sk-o-list").innerHTML = rows.length ? rows.map(r => `<div><span>${h.esc(r.symbol)} · ${r.duration ? Math.round(r.duration / 86400) + "d period" : ""}${r.idle >= 1e-6 ? ` · ${fmt(r.idle, 6)} unused` : ""}</span>
      <span>${r.idle >= 1e-6 ? `<button type="button" class="link" data-sk-idle="${r.a}">Take back unused</button> ` : ""}${r.rate > 0 ? `<button type="button" class="link" data-sk-stop="${r.a}">Stop</button>` : ""}</span></div>`).join("") : `<div><span>No rewards added yet.</span></div>`;
    h.$("sk-o-pause").textContent = K.paused ? "Resume new stakes" : "Pause new stakes";
  }
  function renderDeploy() {
    const me = h.addr();
    h.$("sk-deploy").hidden = !!ADDR || !me || !isAddr(S.owner) || me !== S.owner.toLowerCase();
  }

  // ---------- transactions ----------
  async function send(to, data, value = 0n) {
    const eth = window.ethereum;
    if (!eth) throw new Error("No wallet found in this browser.");
    await window.SWAP.ensureChain(eth);
    await lib();
    const from = h.addr();
    const tx = { from, data, value: "0x" + BigInt(value).toString(16) };
    if (to) tx.to = to;
    const est = await prov.estimateGas(tx);
    tx.gas = "0x" + (est * 13n / 10n).toString(16);
    const hash = await window.SWAP.send(eth, tx);
    const rc = await window.SWAP.wait(hash);
    return { hash, rc };
  }
  const link = hash => `<a href="${window.SWAP.txUrl(hash)}" target="_blank" rel="noopener">View ↗</a>`;
  async function run(label, fn, out = msg) {
    if (K.busy) return;
    K.busy = label; renderTicket(); out("");
    try { await fn(); } catch (e) { out(nice(e), "err"); }
    K.busy = ""; await load().catch(() => {}); render();
  }

  function bind() {
    const $ = h.$;
    document.querySelectorAll("[data-skside]").forEach(b => b.addEventListener("click", () => {
      K.side = b.dataset.skside;
      document.querySelectorAll("[data-skside]").forEach(x => x.setAttribute("aria-pressed", x === b));
      $("sk-amt").value = ""; msg(""); renderTicket();
    }));
    $("sk-amt").addEventListener("input", renderTicket);
    $("sk-max").addEventListener("click", e => {
      e.preventDefault();
      if (!h.addr() || !K.data) return;
      // Keep a little HYPE for network fees when staking everything.
      const v = K.side === "stake" ? Math.max(0, units(K.hype || 0n, 18) - 0.01) : K.data.staked;
      $("sk-amt").value = v > 0 ? String(Math.floor(v * 1e6) / 1e6) : ""; renderTicket();
    });
    $("sk-go").addEventListener("click", () => {
      if (!h.addr()) return h.connect();
      const amt = $("sk-amt").value.trim();
      const stake = K.side === "stake";
      run(stake ? "Staking…" : "Unstaking…", async () => {
        const wei = window.SWAP.toWei(amt, 18);
        // Unstaking everything also claims rewards, in one transaction.
        const all = !stake && K.data && Math.abs(+amt - K.data.staked) < 1e-12;
        const { hash } = await send(ADDR, stake ? iface.encodeFunctionData("stake") : all ? iface.encodeFunctionData("exit") : iface.encodeFunctionData("withdraw", [wei]), stake ? wei : 0n);
        $("sk-amt").value = "";
        msg(stake ? `Staked ${h.esc(amt)} HYPE. Rewards start now. ${link(hash)}` : `Unstaked ${h.esc(amt)} HYPE${all ? " and claimed your rewards" : ""}. ${link(hash)}`, "ok");
      });
    });
    $("sk-claim").addEventListener("click", () => run("Claiming…", async () => {
      await lib();
      const { hash } = await send(ADDR, iface.encodeFunctionData("getReward"));
      msg(`Rewards claimed. ${link(hash)}`, "ok");
    }));

    // owner
    $("sk-o-add").addEventListener("click", () => {
      const raw = $("sk-o-new").value.trim(), days = +$("sk-o-days").value;
      const a = /^hype$/i.test(raw) ? ZERO : raw;
      if (!isAddr(a)) return omsg("Enter HYPE or a token address.", "err");
      if (!(days > 0 && days <= 730)) return omsg("Period must be 1 to 730 days.", "err");
      run("Adding…", async () => {
        await lib();
        const { hash } = await send(ADDR, iface.encodeFunctionData("addRewardToken", [a, BigInt(Math.round(days * 86400))]));
        $("sk-o-new").value = ""; omsg(`Reward added. Fund it to turn it on. ${link(hash)}`, "ok");
      }, omsg);
    });
    $("sk-o-fund").addEventListener("click", () => {
      const a = $("sk-o-token").value, amt = $("sk-o-amt").value.trim();
      const r = K.data && K.data.rows.find(x => x.a === a);
      if (!r || !(+amt > 0)) return omsg("Pick a reward and an amount.", "err");
      run("Funding…", async () => {
        await lib();
        const wei = window.SWAP.toWei(amt, r.dec);
        if (a !== ZERO) {
          const have = await window.SWAP.allowance(h.addr(), a, ADDR);
          if (have < wei) { omsg(`Approve ${h.esc(r.symbol)} in your wallet first.`); await window.SWAP.approve(window.ethereum, h.addr(), a, ADDR, wei); }
        }
        const { hash } = await send(ADDR, iface.encodeFunctionData("notifyRewardAmount", [a, wei]), a === ZERO ? wei : 0n);
        $("sk-o-amt").value = "";
        omsg(`${h.esc(amt)} ${h.esc(r.symbol)} is now streaming to stakers. ${link(hash)}`, "ok");
      }, omsg);
    });
    $("sk-o-list").addEventListener("click", e => {
      const stop = e.target.closest("[data-sk-stop]"), idle = e.target.closest("[data-sk-idle]");
      if (stop) run("Stopping…", async () => {
        await lib();
        const { hash } = await send(ADDR, iface.encodeFunctionData("stopReward", [stop.dataset.skStop]));
        omsg(`Reward stopped. What wasn't handed out went back to your wallet. ${link(hash)}`, "ok");
      }, omsg);
      if (idle) run("Taking back…", async () => {
        await lib();
        const { hash } = await send(ADDR, iface.encodeFunctionData("recoverIdle", [idle.dataset.skIdle]));
        omsg(`Unused rewards sent to your wallet. ${link(hash)}`, "ok");
      }, omsg);
    });
    $("sk-o-pause").addEventListener("click", () => run("Saving…", async () => {
      await lib();
      const { hash } = await send(ADDR, iface.encodeFunctionData("setStakingPaused", [!K.paused]));
      omsg(`${K.paused ? "New stakes are open again." : "New stakes are paused. Unstaking and claiming still work."} ${link(hash)}`, "ok");
    }, omsg));
    $("sk-d-go").addEventListener("click", () => run("Deploying…", async () => {
      const E2 = await lib();
      if (!window.STAKE_CODE) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "/assets/stake-code.js"; s.onload = ok; s.onerror = () => no(new Error("Couldn't load the contract code.")); document.head.appendChild(s); });
      const data = window.STAKE_CODE + E2.AbiCoder.defaultAbiCoder().encode(["address"], [h.addr()]).slice(2);
      const { hash, rc } = await send(null, data);
      h.$("sk-d-msg").innerHTML = `Deployed at <span class="mono">${h.esc(rc.contractAddress)}</span>. Put this address in config.js under staking.address to open staking. ${link(hash)}`;
      h.$("sk-d-msg").className = "note ok"; h.$("sk-d-msg").hidden = false;
    }, t => { if (t) { h.$("sk-d-msg").innerHTML = t; h.$("sk-d-msg").className = "note err"; h.$("sk-d-msg").hidden = false; } }));
  }

  // ---------- public ----------
  function show() {
    render();
    if (!ADDR) return;
    load().then(render).catch(() => { if (!K.data) h.$("sk-stats").innerHTML = `<span>Couldn't reach Elysium right now. Try again in a minute.</span>`; });
    clearInterval(K.timer);
    K.timer = setInterval(() => {
      if (!h.$("view-stake").classList.contains("on")) return clearInterval(K.timer);
      if (!document.hidden && !K.busy) load().then(render).catch(() => {});
    }, 15000);
  }
  function wallet() {
    if (!h) return;
    K.hype = null;
    if (h.$("view-stake").classList.contains("on")) show(); else renderDeploy();
  }
  function init(helpers) { h = helpers; bind(); }

  return { init, show, wallet, live: !!ADDR };
})();
