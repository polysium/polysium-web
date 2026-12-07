// Hyperliquid trading: agent wallet approval, builder fee approval and signed orders.
// The agent key lives in this browser only. It can place and cancel orders but cannot withdraw.
window.TRADE = (() => {
  const EXCHANGE = "https://api.hyperliquid.xyz/exchange";
  const ZERO = "0x0000000000000000000000000000000000000000";
  const cfg = (window.APP_CONFIG && window.APP_CONFIG.hyperliquid) || {};
  const BUILDER = /^0x[0-9a-fA-F]{40}$/.test(cfg.builderAddress || "") ? cfg.builderAddress.toLowerCase() : "";
  const FEE = Math.max(0, Math.min(100, cfg.builderFeeTenthsBp | 0)); // tenths of a basis point
  const FEE_RATE = (FEE / 1000).toString() + "%";                       // 20 -> "0.02%"

  let lib = null;
  function ethersLib() {
    if (window.ethers) return Promise.resolve(window.ethers);
    if (!lib) lib = new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = "/assets/vendor/ethers.umd.min.js";
      s.onload = () => ok(window.ethers);
      s.onerror = () => no(new Error("Couldn't load the signing library."));
      document.head.appendChild(s);
    });
    return lib;
  }

  // ---------- msgpack (subset Hyperliquid actions use) ----------
  function pack(v) {
    const out = [];
    const u8 = n => out.push(n & 255);
    const be = (n, bytes) => { for (let i = bytes - 1; i >= 0; i--) out.push(Number((BigInt(n) >> BigInt(8 * i)) & 255n)); };
    function str(s) {
      const b = new TextEncoder().encode(s);
      if (b.length < 32) u8(0xa0 | b.length);
      else if (b.length < 256) { u8(0xd9); u8(b.length); }
      else { u8(0xda); be(b.length, 2); }
      b.forEach(x => out.push(x));
    }
    function int(n) {
      if (!Number.isInteger(n) || n < 0) throw new Error("Unsupported number " + n);
      if (n < 128) u8(n);
      else if (n < 256) { u8(0xcc); u8(n); }
      else if (n < 65536) { u8(0xcd); be(n, 2); }
      else if (n < 4294967296) { u8(0xce); be(n, 4); }
      else { u8(0xcf); be(n, 8); }
    }
    function any(x) {
      if (x === null || x === undefined) u8(0xc0);
      else if (x === true) u8(0xc3);
      else if (x === false) u8(0xc2);
      else if (typeof x === "number") int(x);
      else if (typeof x === "string") str(x);
      else if (Array.isArray(x)) { if (x.length < 16) u8(0x90 | x.length); else { u8(0xdc); be(x.length, 2); } x.forEach(any); }
      else { const k = Object.keys(x); if (k.length < 16) u8(0x80 | k.length); else { u8(0xde); be(k.length, 2); } k.forEach(key => { str(key); any(x[key]); }); }
    }
    any(v);
    return Uint8Array.from(out);
  }

  // ---------- number formatting Hyperliquid expects ----------
  const wire = x => {
    let s = (+x).toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
    return s === "-0" ? "0" : s;
  };
  const roundPx = (px, szDec, maxDec = 6) => +(+(+px).toPrecision(5)).toFixed(Math.max(0, maxDec - szDec));
  const roundSz = (sz, szDec) => +(+sz).toFixed(szDec);

  // ---------- agent key storage ----------
  const keyName = user => "agent-" + user.toLowerCase();
  const getAgent = user => { try { return JSON.parse(localStorage.getItem(keyName(user))); } catch (e) { return null; } };
  // fee: FEE_RATE+BUILDER once the user approved the builder fee; "off:<time>" if Hyperliquid refused it
  // (for example before the fee wallet is funded). Then orders go without a fee and we ask again a day later.
  const feeOn = a => !!(BUILDER && a && a.fee === FEE_RATE + BUILDER);
  const feeSkipped = a => !!(a && typeof a.fee === "string" && a.fee.startsWith("off:") && Date.now() - +a.fee.slice(4) < 864e5);
  const ready = user => { const a = getAgent(user); return !!(a && a.pk && (!BUILDER || feeOn(a) || feeSkipped(a))); };

  async function post(body) {
    const r = await fetch(EXCHANGE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ status: "err", response: "HTTP " + r.status }));
    if (j.status !== "ok") throw new Error(typeof j.response === "string" ? j.response : JSON.stringify(j.response));
    return j.response;
  }

  // ---------- user-signed actions (main wallet, EIP-712) ----------
  async function userSign(eth, user, action, types, primaryType) {
    const E = await ethersLib();
    const chainHex = await eth.request({ method: "eth_chainId" });
    action.signatureChainId = chainHex;
    action.hyperliquidChain = "Mainnet";
    const message = {};
    types.forEach(t => { message[t.name] = action[t.name]; });
    const data = {
      domain: { name: "HyperliquidSignTransaction", version: "1", chainId: parseInt(chainHex, 16), verifyingContract: ZERO },
      types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }], [primaryType]: types },
      primaryType, message
    };
    const sig = await eth.request({ method: "eth_signTypedData_v4", params: [user, JSON.stringify(data)] });
    const s = E.Signature.from(sig);
    return post({ action, nonce: action.nonce, signature: { r: s.r, s: s.s, v: s.v } });
  }

  async function enable(eth, user) {
    const E = await ethersLib();
    const prev = getAgent(user);
    let pk = prev && prev.pk, addr = prev && prev.addr;
    if (!prev || !prev.ok) {
      const w = E.Wallet.createRandom();
      pk = w.privateKey; addr = w.address.toLowerCase();
      await userSign(eth, user, { type: "approveAgent", agentAddress: addr, agentName: "Polysium", nonce: Date.now() },
        [{ name: "hyperliquidChain", type: "string" }, { name: "agentAddress", type: "address" }, { name: "agentName", type: "string" }, { name: "nonce", type: "uint64" }],
        "HyperliquidTransaction:ApproveAgent");
      localStorage.setItem(keyName(user), JSON.stringify({ pk, addr, ok: true, fee: "" }));
    }
    let fee = "";
    if (BUILDER) {
      try {
        await userSign(eth, user, { type: "approveBuilderFee", maxFeeRate: FEE_RATE, builder: BUILDER, nonce: Date.now() },
          [{ name: "hyperliquidChain", type: "string" }, { name: "maxFeeRate", type: "string" }, { name: "builder", type: "address" }, { name: "nonce", type: "uint64" }],
          "HyperliquidTransaction:ApproveBuilderFee");
        fee = FEE_RATE + BUILDER;
      } catch (e) {
        if (e && (e.code === 4001 || /rejected|denied/i.test(e.message || ""))) throw e;
        fee = "off:" + Date.now();
      }
    }
    localStorage.setItem(keyName(user), JSON.stringify({ pk, addr, ok: true, fee }));
  }

  // ---------- L1 actions (signed by the agent key) ----------
  async function l1(user, action) {
    const E = await ethersLib();
    const a = getAgent(user);
    if (!a || !a.pk) throw new Error("Enable trading first.");
    const nonce = Date.now();
    const body = pack(action);
    const buf = new Uint8Array(body.length + 9);
    buf.set(body, 0);
    new DataView(buf.buffer).setBigUint64(body.length, BigInt(nonce));
    buf[body.length + 8] = 0; // no vault
    const connectionId = E.keccak256(buf);
    const w = new E.Wallet(a.pk);
    const sig = await w.signTypedData(
      { name: "Exchange", version: "1", chainId: 1337, verifyingContract: ZERO },
      { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] },
      { source: "a", connectionId });
    const s = E.Signature.from(sig);
    try {
      return await post({ action, nonce, signature: { r: s.r, s: s.s, v: s.v }, vaultAddress: null });
    } catch (e) {
      // agent was revoked or replaced elsewhere: ask to enable again
      if (/does not exist|not authorized|API Wallet/i.test(e.message)) localStorage.removeItem(keyName(user));
      throw e;
    }
  }

  const setLeverage = (user, asset, leverage, isCross = true) =>
    l1(user, { type: "updateLeverage", asset, isCross, leverage: Math.max(1, Math.round(leverage)) });

  const withBuilder = (action, user) => { if (FEE > 0 && feeOn(getAgent(user))) action.builder = { b: BUILDER, f: FEE }; return action; };
  const firstErr = res => {
    const sts = (res && res.data && res.data.statuses) || [];
    const bad = sts.find(x => x && x.error);
    if (bad) throw new Error(bad.error);
    return sts;
  };

  // Place an entry order (market or limit) with optional take profit / stop loss attached.
  // kind: "market" | "limit". tp/sl are trigger prices (numbers) or null.
  async function place(user, { asset, szDec, isBuy, sz, mark, kind = "market", limitPx, tp, sl, slippage = 0.03, spot = false }) {
    const D = spot ? 8 : 6;
    const size = roundSz(sz, szDec);
    if (!(size > 0)) throw new Error("Order size is too small for this market.");
    const px = kind === "limit" ? roundPx(limitPx, szDec, D) : roundPx(mark * (isBuy ? 1 + slippage : 1 - slippage), szDec, D);
    const orders = [{ a: asset, b: isBuy, p: wire(px), s: wire(size), r: false, t: { limit: { tif: kind === "limit" ? "Gtc" : "Ioc" } } }];
    const trig = (trigPx, tpsl) => {
      const t = roundPx(trigPx, szDec, D);
      const lim = roundPx(t * (isBuy ? 0.9 : 1.1), szDec, D); // closing side, 10% slippage cap like Hyperliquid's own UI
      orders.push({ a: asset, b: !isBuy, p: wire(lim), s: wire(size), r: true, t: { trigger: { isMarket: true, triggerPx: wire(t), tpsl } } });
    };
    if (tp) trig(tp, "tp");
    if (sl) trig(sl, "sl");
    const action = withBuilder({ type: "order", orders, grouping: orders.length > 1 ? "normalTpsl" : "na" }, user);
    return firstErr(await l1(user, action))[0];
  }

  // Move USDC between the perps and spot balances of the same Hyperliquid account (signed by the main wallet).
  async function transfer(eth, user, amount, toPerp) {
    const amt = (Math.ceil(amount * 100) / 100).toFixed(2);
    return userSign(eth, user, { type: "usdClassTransfer", amount: amt, toPerp, nonce: Date.now() },
      [{ name: "hyperliquidChain", type: "string" }, { name: "amount", type: "string" }, { name: "toPerp", type: "bool" }, { name: "nonce", type: "uint64" }],
      "HyperliquidTransaction:UsdClassTransfer");
  }

  // Deposit to or withdraw from a Hyperliquid vault. usd is in USDC; sent in micro-USDC.
  async function vault(user, vaultAddress, isDeposit, usd) {
    const micro = Math.floor(usd * 1e6);
    if (!(micro > 0)) throw new Error("Enter an amount.");
    return l1(user, { type: "vaultTransfer", vaultAddress: vaultAddress.toLowerCase(), isDeposit, usd: micro });
  }

  async function cancel(user, list) { // list: [{a, o}]
    if (!list.length) return [];
    return firstErr(await l1(user, { type: "cancel", cancels: list.map(x => ({ a: x.a, o: x.o })) }));
  }

  // Market order = IOC limit with a slippage cap.
  async function market(user, { asset, szDec, isBuy, sz, mark, reduceOnly = false, slippage = 0.03 }) {
    const px = roundPx(mark * (isBuy ? 1 + slippage : 1 - slippage), szDec);
    const size = roundSz(sz, szDec);
    if (!(size > 0)) throw new Error("Order size is too small for this market.");
    const action = {
      type: "order",
      orders: [{ a: asset, b: isBuy, p: wire(px), s: wire(size), r: reduceOnly, t: { limit: { tif: "Ioc" } } }],
      grouping: "na"
    };
    return firstErr(await l1(user, withBuilder(action, user)))[0];
  }

  return { lib: ethersLib, charging: user => feeOn(getAgent(user)), ready, enable, setLeverage, market, place, cancel, transfer, vault, pack, wire, roundPx, roundSz, builder: BUILDER, feeRate: FEE_RATE, _l1: l1 };
})();
