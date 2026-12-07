// One-click deposits from the connected wallet, without leaving Polysium.
// Hyperliquid: USDC from HyperEVM (Circle's CoreDepositWallet, straight to perps), USDC from Arbitrum
// (Hyperliquid's bridge), HYPE from HyperEVM (lands in spot).
// Polymarket: USDC or HYPE sent to the account's own bridge address, converted to cash by Polymarket.
window.FUND = (() => {
  const CHAINS = {
    999: { name: "HyperEVM", native: "HYPE", rpc: "https://rpc.hyperliquid.xyz/evm", explorer: "https://hyperevmscan.io" },
    42161: { name: "Arbitrum One", native: "ETH", rpc: "https://arb1.arbitrum.io/rpc", explorer: "https://arbiscan.io" },
    137: { name: "Polygon", native: "POL", rpc: "https://polygon-bor-rpc.publicnode.com", explorer: "https://polygonscan.com" },
    8453: { name: "Base", native: "ETH", rpc: "https://mainnet.base.org", explorer: "https://basescan.org" }
  };
  const USDC = {
    999: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
    42161: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    137: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    8453: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
  };
  // Verified on-chain: CoreDepositWallet.token() is HyperEVM USDC; Bridge2 is Hyperliquid's Arbitrum bridge.
  const CORE_DEPOSIT_WALLET = "0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24";
  const BRIDGE2 = "0x2Df1c51E09aECF9cacB7bc98cB1742757f163dF7";
  const HYPE_TO_CORE = "0x2222222222222222222222222222222222222222";
  const NATIVE = "native";

  const pad = h => String(h).replace(/^0x/, "").toLowerCase().padStart(64, "0");
  const hex = n => "0x" + BigInt(n).toString(16);
  const transferData = (to, wei) => "0xa9059cbb" + pad(to) + pad(hex(wei));
  const approveData = (to, wei) => "0x095ea7b3" + pad(to) + pad(hex(wei));
  const depositData = (wei, dex) => "0x2b2dfd2c" + pad(hex(wei)) + pad(hex(dex)); // deposit(uint256 amount, uint32 destinationDex); dex 0 = perps

  let h = null, cur = null, busy = false;

  async function rpc(chain, method, params) {
    const r = await fetch(CHAINS[chain].rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || "RPC error");
    return j.result;
  }
  async function balance(chain, token, owner) {
    if (token === NATIVE) return BigInt(await rpc(chain, "eth_getBalance", [owner, "latest"]));
    return BigInt(await rpc(chain, "eth_call", [{ to: token, data: "0x70a08231" + pad(owner) }, "latest"]) || "0x0");
  }
  async function allowance(chain, token, owner, spender) {
    return BigInt(await rpc(chain, "eth_call", [{ to: token, data: "0xdd62ed3e" + pad(owner) + pad(spender) }, "latest"]) || "0x0");
  }
  async function hlInfo(body) {
    const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return r.json();
  }

  // ---------- wallet ----------
  async function onChain(eth, chain) {
    const id = parseInt(await eth.request({ method: "eth_chainId" }), 16);
    if (id === chain) return;
    const c = CHAINS[chain];
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex(chain) }] });
    } catch (e) {
      if (e && (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ""))) {
        await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex(chain), chainName: c.name, nativeCurrency: { name: c.native, symbol: c.native, decimals: 18 }, rpcUrls: [c.rpc], blockExplorerUrls: [c.explorer] }] });
      } else throw e;
    }
  }
  async function send(eth, from, chain, tx) {
    await onChain(eth, chain);
    const hash = await eth.request({ method: "eth_sendTransaction", params: [{ from, ...tx }] });
    const end = Date.now() + 180000;
    while (Date.now() < end) {
      const r = await eth.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null);
      if (r) { if (r.status !== "0x1") throw new Error("The transaction failed on-chain. Nothing was sent."); return hash; }
      await new Promise(ok => setTimeout(ok, 1500));
    }
    throw new Error("Still pending. Check your wallet activity.");
  }
  async function approveFor(eth, from, chain, token, spender, wei) {
    if (await allowance(chain, token, from, spender).catch(() => 0n) >= wei) return;
    say(`Approve ${cur.route.sym} in your wallet first.`);
    await send(eth, from, chain, { to: token, data: approveData(spender, wei) });
  }
  const txLink = (chain, hash) => `<a href="${CHAINS[chain].explorer}/tx/${hash}" target="_blank" rel="noopener">View ↗</a>`;

  // ---------- routes ----------
  const usdc = (chain, extra) => ({ chain, token: USDC[chain], sym: "USDC", dec: 6, ...extra });
  function hyperliquidRoutes() {
    return [
      usdc(999, { id: "hl-hevm-usdc", label: "USDC on HyperEVM", min: 5, lands: "your perps balance",
        run: async (eth, from, wei) => { await approveFor(eth, from, 999, USDC[999], CORE_DEPOSIT_WALLET, wei); return send(eth, from, 999, { to: CORE_DEPOSIT_WALLET, data: depositData(wei, 0) }); } }),
      usdc(42161, { id: "hl-arb-usdc", label: "USDC on Arbitrum", min: 5, lands: "your perps balance",
        run: (eth, from, wei) => send(eth, from, 42161, { to: USDC[42161], data: transferData(BRIDGE2, wei) }) }),
      { id: "hl-hevm-hype", label: "HYPE on HyperEVM", chain: 999, token: NATIVE, sym: "HYPE", dec: 18, min: 0, lands: "your spot balance as HYPE", needsAccount: true,
        run: (eth, from, wei) => send(eth, from, 999, { to: HYPE_TO_CORE, value: hex(wei) }) }
    ];
  }
  function polymarketRoutes(to) {
    const t = (chain, label) => usdc(chain, { id: "pm-" + chain, label, minUsd: 3, lands: "your Polymarket cash", eta: "usually within a few minutes", run: (eth, from, wei) => send(eth, from, chain, { to: USDC[chain], data: transferData(to, wei) }) });
    return [
      t(999, "USDC on HyperEVM"),
      { id: "pm-hype", label: "HYPE on HyperEVM", chain: 999, token: NATIVE, sym: "HYPE", dec: 18, minUsd: 3, lands: "your Polymarket cash", eta: "usually within a few minutes", run: (eth, from, wei) => send(eth, from, 999, { to, value: hex(wei) }) },
      t(42161, "USDC on Arbitrum"),
      t(137, "USDC on Polygon"),
      t(8453, "USDC on Base")
    ];
  }

  // ---------- dialog ----------
  const $ = id => document.getElementById(id);
  function say(t, kind) { const m = $("fd-msg"); m.hidden = !t; m.innerHTML = t || ""; m.className = "note" + (kind ? " " + kind : ""); }
  const fromWei = (w, dec) => window.SWAP.fromWei(w, dec);
  const fmt = (v, d = 4) => (+v).toLocaleString("en-US", { maximumFractionDigits: d });
  async function hypePx() {
    try { const m = await hlInfo({ type: "allMids" }); return +m.HYPE || null; } catch (e) { return null; }
  }
  async function refresh() {
    const r = cur.route, from = h.addr();
    $("fd-unit").textContent = "Amount (" + r.sym + ")";
    $("fd-lands").textContent = `Arrives in ${r.lands}, ${r.eta || "usually within a minute"}.` + (r.chain === 42161 && r.id.startsWith("hl") ? " Hyperliquid's bridge needs at least 5 USDC." : "");
    $("fd-bal").textContent = "–";
    cur.bal = null;
    const id = cur.seq = (cur.seq || 0) + 1;
    try {
      const b = await balance(r.chain, r.token, from);
      if (id !== cur.seq) return;
      cur.bal = b;
      $("fd-bal").textContent = fmt(fromWei(b, r.dec)) + " " + r.sym + " on " + CHAINS[r.chain].name;
    } catch (e) {}
    check();
  }
  function check() {
    const r = cur.route, amt = parseFloat($("fd-amt").value) || 0;
    let label = "Deposit", dis = false;
    if (busy) { label = busy; dis = true; }
    else if (!amt) { label = "Enter an amount"; dis = true; }
    else if (cur.bal != null && amt > fromWei(cur.bal, r.dec) + 1e-12) { label = "Not enough " + r.sym; dis = true; }
    else if (r.min && amt < r.min) { label = `Minimum ${r.min} ${r.sym}`; dis = true; }
    $("fd-go").textContent = label; $("fd-go").disabled = dis;
  }
  function open(opts) {
    if (!h.addr()) return h.connect();
    if (!window.ethereum) return h.say("No wallet found", "Install Rabby or MetaMask in this browser, then try again.");
    cur = { ...opts, route: opts.routes[0] };
    $("fd-title").textContent = opts.title;
    $("fd-sub").textContent = opts.sub || "";
    $("fd-src").innerHTML = opts.routes.map(r => `<option value="${r.id}">${r.label}</option>`).join("");
    $("fd-amt").value = ""; say("");
    const d = $("fd"); if (d.showModal) d.showModal(); else d.setAttribute("open", "");
    refresh();
  }
  function close() { const d = $("fd"); if (d.close) d.close(); else d.removeAttribute("open"); }

  function bind() {
    $("fd-x").addEventListener("click", close);
    $("fd-src").addEventListener("change", () => { cur.route = cur.routes.find(r => r.id === $("fd-src").value); $("fd-amt").value = ""; say(""); refresh(); });
    $("fd-amt").addEventListener("input", check);
    $("fd-max").addEventListener("click", e => {
      e.preventDefault();
      if (cur.bal == null) return;
      // Sending all your HYPE would leave nothing for the network fee: keep 0.01 back.
      const v = fromWei(cur.bal, cur.route.dec) - (cur.route.token === NATIVE ? 0.01 : 0);
      $("fd-amt").value = v > 0 ? String(Math.floor(v * 1e6) / 1e6) : ""; check();
    });
    $("fd-go").addEventListener("click", async () => {
      const r = cur.route, from = h.addr(), amt = $("fd-amt").value.trim();
      if (busy || !from) return;
      busy = "Waiting for wallet…"; check(); say("");
      try {
        if (r.needsAccount) {
          const role = await hlInfo({ type: "userRole", user: from }).catch(() => ({}));
          if (role.role === "missing") throw new Error("This wallet has no Hyperliquid account yet. Make your first deposit in USDC; HYPE can follow after.");
        }
        if (r.minUsd) {
          const px = r.sym === "HYPE" ? await hypePx() : 1;
          if (px && +amt * px < r.minUsd) throw new Error(`Polymarket needs at least $${r.minUsd} per deposit. That's about ${fmt(r.minUsd / px, 3)} ${r.sym}.`);
        }
        const wei = window.SWAP.toWei(amt, r.dec);
        busy = "Depositing…"; check();
        const hash = await r.run(window.ethereum, from, wei);
        say(`Sent ${h.esc(amt)} ${r.sym}. It arrives in ${r.lands}, ${r.eta || "usually within a minute"}. ${txLink(r.chain, hash)}`, "ok");
        $("fd-amt").value = "";
        if (cur.done) cur.done();
      } catch (e) {
        const t = (e && (e.message || String(e))) || "";
        say(/user (rejected|denied)|rejected|denied|4001/i.test(t) ? "Cancelled in your wallet. Nothing was sent." : h.esc(t.length > 180 ? t.slice(0, 180) + "…" : t || "Something went wrong. Try again."), "err");
      }
      busy = false; refresh();
    });
  }

  function init(helpers) { h = helpers; bind(); }
  return {
    init,
    hyperliquid: done => open({ title: "Deposit to Hyperliquid", sub: "Send from the wallet you're connected with. Your Hyperliquid account is created with your first deposit.", routes: hyperliquidRoutes(), done }),
    polymarket: (to, done) => open({ title: "Deposit to Predict", sub: "Send from the wallet you're connected with. Polymarket turns it into USD cash in your account.", routes: polymarketRoutes(to), done }),
    _depositData: depositData
  };
})();
