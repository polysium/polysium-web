// Polymarket trading. Market data comes from Polymarket's public APIs; orders are signed in the
// user's own wallet and sent straight from this browser to Polymarket's order book (CLOB).
// Nothing passes through a Polysium server except, when enabled, the builder signature that
// lets Polymarket's relayer pay gas for account setup.
window.POLY = (() => {
  const CFG = (window.APP_CONFIG && window.APP_CONFIG.polymarket) || {};
  const Z32 = "0x" + "0".repeat(64);
  const BUILDER = /^0x[0-9a-fA-F]{64}$/.test(CFG.builderCode || "") ? CFG.builderCode.toLowerCase() : Z32;
  const SIGN_URL = CFG.relaySign || "/api/pm-sign";

  const GAMMA = "https://gamma-api.polymarket.com";
  const CLOB = "https://clob.polymarket.com";
  const DATA = "https://data-api.polymarket.com";
  const RELAYER = "https://relayer-v2.polymarket.com";
  const BRIDGE = "https://bridge.polymarket.com";
  const RPCS = ["https://polygon.drpc.org", "https://polygon-bor-rpc.publicnode.com"];
  const CHAIN = 137;

  const A = {
    pusd: "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB",
    usdce: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174",
    offramp: "0x2957922Eb93258b93368531d39fAcCA3B4dC5854",
    ctf: "0x4D97DCd97eC945f40cF65F87097ACe5EA0476045",
    ex: "0xE111180000d2663C0091e4f400237545B87B996B",
    nrEx: "0xe2222d279d744050d28e00520010520000310F59",
    ex3: "0xe3333700cA9d93003F00f0F71f8515005F6c00Aa",
    adapter: "0xAdA100Db00Ca00073811820692005400218FcE1f",
    nrAdapter: "0xadA2005600Dec949baf300f4C6120000bDB6eAab",
    router: "0x12121212006e4CD160D18e3f00711DA5c3372600",
    binary: "0x1000008dD9001B968442c1000017eaE6E0dA00Ba",
    nrModule: "0x200000900045e3B6259600682756002200028933",
    redeemer: "0xa1200000d0002264C9a1698e001292D00E1b00af",
    positions: "0x006F54F7f9A22e0000CC2AB60031000000ae9fEF",
    factory: "0x00000000000Fb5C9ADea0298D729A0CB3823Cc07",
    beacon: "0x7A18EDfe055488A3128f01F563e5B479D92ffc3a",
    impl: "0x58CA52ebe0DadfdF531Cde7062e76746de4Db1eB",
    proxyFactory: "0xaB45c5A4B0c941a2F231C04C3f49182e1A254052",
    proxyImpl: "0x44e999d5c2F66Ef0861317f9A4805AC2e90aEB4f",
    safeFactory: "0xaacFeEa03eb1561C4e67d661e40682Bd20E3541b",
    safeHash: "0x2bce2127ff07fb632d16c8347c4ebf501f4841168bed00d9e6ef715ddb6fcecf"
  };
  // Approvals a Polymarket account needs to trade every market type (same set Polymarket sets up).
  const ERC20_SPENDERS = [A.ex, A.nrEx, A.adapter, A.nrAdapter, A.router, A.ex3];
  const ERC1155_OPS = [[A.ctf, A.ex], [A.ctf, A.nrEx], [A.ctf, A.adapter], [A.ctf, A.nrAdapter], [A.ctf, A.redeemer], [A.ctf, A.binary], [A.ctf, A.nrModule], [A.positions, A.router], [A.positions, A.ex3], [A.positions, A.redeemer]];

  const lib = () => window.TRADE.lib();
  const J = s => { try { return typeof s === "string" ? JSON.parse(s) : s || []; } catch (e) { return []; } };
  const pad = h => h.replace(/^0x/, "").toLowerCase().padStart(64, "0");
  const cache = new Map();

  async function get(url, ttl = 0) {
    const hit = ttl && cache.get(url);
    if (hit && Date.now() - hit.t < ttl) return hit.v;
    const r = await fetch(url);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const v = await r.json();
    if (ttl) cache.set(url, { t: Date.now(), v });
    return v;
  }

  // ---------- market data ----------
  function market(m, ev) {
    const outcomes = J(m.outcomes);
    const v2 = m.version === "v2";
    const ids = (v2 ? J(m.positionIds) : J(m.clobTokenIds)).map(String);
    const tick = +m.orderPriceMinTickSize || 0.01;
    return {
      id: m.id, q: m.question, label: m.groupItemTitle || m.question, slug: m.slug, cond: m.conditionId,
      outcomes, prices: J(m.outcomePrices).map(Number), ids, v2, neg: !!m.negRisk,
      tick, min: +m.orderMinSize || 5, img: m.icon || m.image || (ev && ev.icon) || "",
      vol: +m.volumeNum || +m.volume || 0, vol24: +m.volume24hr || 0, liq: +m.liquidityNum || 0,
      bid: +m.bestBid || 0, ask: +m.bestAsk || 0, last: +m.lastTradePrice || 0, chg: +m.oneDayPriceChange || 0,
      end: m.endDate, desc: m.description || "", rules: m.resolutionSource || "",
      open: !m.closed && m.active !== false && m.acceptingOrders !== false && m.enableOrderBook !== false && ids.length === outcomes.length && ids.length > 0,
      closed: !!m.closed, fees: m.feesEnabled ? (m.feeSchedule || null) : null
    };
  }
  function event(e) {
    const all = (e.markets || []).map(m => market(m, e));
    let ms = all.filter(m => m.open && m.prices.length);
    const neg = !!(e.negRisk || e.enableNegRisk);
    if (!neg) { const live = ms.filter(m => m.prices.some(x => x > 0.005 && x < 0.995)); if (live.length) ms = live; }
    if (neg) ms.sort((a, b) => b.prices[0] - a.prices[0]); else ms.sort((a, b) => b.vol - a.vol);
    return {
      id: e.id, slug: e.slug, title: e.title, img: e.icon || e.image || "", desc: e.description || "",
      neg, vol: +e.volume || 0, vol24: +e.volume24hr || 0, liq: +e.liquidity || 0, end: e.endDate,
      tags: (e.tags || []).map(t => t.label), markets: ms, closed: !!e.closed
    };
  }
  async function events(tag = "", offset = 0) {
    const q = `/events?active=true&closed=false&archived=false&order=volume24hr&ascending=false&limit=36&offset=${offset}` + (tag ? "&tag_slug=" + encodeURIComponent(tag) : "");
    const stale = Date.now() - 6 * 3600e3; // games that already started and wait for a result
    return (await get(GAMMA + q, 45000)).map(event).filter(e => e.markets.length && !(e.end && new Date(e.end) < stale));
  }
  async function search(text) {
    const r = await get(GAMMA + "/public-search?q=" + encodeURIComponent(text) + "&limit_per_type=24&events_status=active", 30000);
    return (r.events || []).map(event).filter(e => e.markets.length && !(e.end && new Date(e.end) < Date.now() - 6 * 3600e3));
  }
  const eventBySlug = slug => get(GAMMA + "/events/slug/" + encodeURIComponent(slug), 15000).then(event);

  async function book(tokenId) {
    const b = await get(CLOB + "/book?token_id=" + tokenId);
    const lv = a => (a || []).map(x => ({ p: +x.price, s: +x.size })).filter(x => x.s > 0);
    return {
      bids: lv(b.bids).sort((x, y) => y.p - x.p), asks: lv(b.asks).sort((x, y) => x.p - y.p),
      tick: +b.tick_size || 0.01, min: +b.min_order_size || 5, neg: !!b.neg_risk, v2: b.version === "v2", cond: b.market
    };
  }
  async function history(tokenId, range = "1w") {
    const f = { "1d": ["1d", 5], "1w": ["1w", 30], "1m": ["1m", 180], all: ["max", 720] }[range] || ["1w", 30];
    const r = await get(`${CLOB}/prices-history?market=${tokenId}&interval=${f[0]}&fidelity=${f[1]}`, 60000);
    return (r.history || []).map(x => ({ t: x.t, p: +x.p }));
  }
  const geoblock = () => get("https://polymarket.com/api/geoblock", 300000).then(r => !!r.blocked).catch(() => false);

  // ---------- Polygon ----------
  let rid = 0;
  async function rpc(method, params) {
    let err;
    for (const url of RPCS) {
      try {
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }) });
        const j = await r.json();
        if (j.error) throw new Error(j.error.message || "RPC error");
        return j.result;
      } catch (e) { err = e; }
    }
    throw err;
  }
  const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const erc20Bal = async (token, who) => BigInt(await call(token, "0x70a08231" + pad(who)) || "0x0");
  const allowance = async (token, owner, spender) => BigInt(await call(token, "0xdd62ed3e" + pad(owner) + pad(spender)) || "0x0");
  const approvedAll = async (token, owner, op) => BigInt(await call(token, "0xe985e9c5" + pad(owner) + pad(op)) || "0x0") === 1n;

  async function toPolygon(eth) {
    const id = parseInt(await eth.request({ method: "eth_chainId" }), 16);
    if (id === CHAIN) return;
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x89" }] });
    } catch (e) {
      if (e && (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ""))) {
        await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x89", chainName: "Polygon", nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 }, rpcUrls: [RPCS[0]], blockExplorerUrls: ["https://polygonscan.com"] }] });
      } else throw e;
    }
  }

  // ---------- account wallet ----------
  async function derive(signer) {
    const E = await lib();
    const coder = E.AbiCoder.defaultAbiCoder();
    const k = E.keccak256;
    const walletId = "0x" + pad(signer);
    const args = coder.encode(["address", "bytes32"], [A.factory, walletId]);
    const argLen = BigInt((args.length - 2) / 2);
    const pre = (base) => "0x" + (base + (argLen << 56n)).toString(16).padStart(20, "0");
    const beaconCode = E.concat([pre(0x6100523d8160233d3973n), A.beacon, "0x60195155f3363d3d373d3d363d602036600436635c60da", "0x1b60e01b36527fa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6c", "0xb3582b35133d50545afa5036515af43d6000803e604d573d6000fd5b3d6000f3", args]);
    const uupsCode = E.concat([pre(0x61003d3d8160233d3973n), A.impl, "0x6009", "0x5155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076", "0xcc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3", args]);
    const proxyCode = "0x3d3d606380380380913d393d73" + A.proxyFactory.slice(2).toLowerCase() + "5af4602a57600080fd5b602d8060366000396000f3363d3d373d3d3d363d73" + A.proxyImpl.slice(2).toLowerCase() + "5af43d82803e903d91602b57fd5bf352e831dd00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000000";
    return {
      deposit: E.getCreate2Address(A.factory, k(args), k(beaconCode)),
      depositOld: E.getCreate2Address(A.factory, k(args), k(uupsCode)),
      safe: E.getCreate2Address(A.safeFactory, k(coder.encode(["address"], [signer])), A.safeHash),
      proxy: E.getCreate2Address(A.proxyFactory, k(E.solidityPacked(["address"], [signer])), k(proxyCode))
    };
  }

  // Find the user's Polymarket account wallet: the one that already exists on-chain, else a new Deposit Wallet.
  async function account(signer) {
    const d = await derive(signer);
    // Same order Polymarket's client uses; if several exist, the one holding the most cash wins.
    const list = [["depositOld", 3], ["deposit", 3], ["safe", 2], ["proxy", 1]];
    const codes = await Promise.all(list.map(([k]) => rpc("eth_getCode", [d[k], "latest"]).catch(() => "0x")));
    const live = list.filter((x, i) => codes[i] && codes[i] !== "0x");
    let pick = live[0] || ["deposit", 3];
    if (live.length > 1) {
      const bals = await Promise.all(live.map(([k]) => erc20Bal(A.pusd, d[k]).catch(() => 0n)));
      const top = bals.reduce((m, b, i) => b > bals[m] ? i : m, 0);
      if (bals[top] > 0n) pick = live[top];
    }
    const [key, type] = pick;
    return { signer: signer.toLowerCase(), wallet: d[key].toLowerCase(), type, deployed: live.length > 0, kind: key.startsWith("deposit") ? "deposit" : key };
  }
  async function cash(acct) {
    const [p, c] = await Promise.all([erc20Bal(A.pusd, acct.wallet), erc20Bal(A.usdce, acct.wallet).catch(() => 0n)]);
    return { pusd: Number(p) / 1e6, usdce: Number(c) / 1e6 };
  }
  async function missingApprovals(acct) {
    const E = await lib();
    const iface = new E.Interface(["function approve(address,uint256)", "function setApprovalForAll(address,bool)"]);
    const MAX = (1n << 256n) - 1n;
    const a20 = await Promise.all(ERC20_SPENDERS.map(s => allowance(A.pusd, acct.wallet, s).catch(() => 0n)));
    const a1155 = await Promise.all(ERC1155_OPS.map(([t, o]) => approvedAll(t, acct.wallet, o).catch(() => false)));
    const calls = [];
    ERC20_SPENDERS.forEach((s, i) => { if (a20[i] < (1n << 200n)) calls.push({ target: A.pusd, value: "0", data: iface.encodeFunctionData("approve", [s, MAX]) }); });
    ERC1155_OPS.forEach(([t, o], i) => { if (!a1155[i]) calls.push({ target: t, value: "0", data: iface.encodeFunctionData("setApprovalForAll", [o, true]) }); });
    return calls;
  }

  // ---------- signing ----------
  async function signTyped(eth, signer, domain, types, primaryType, message) {
    const E = await lib();
    const payload = E.TypedDataEncoder.getPayload(domain, types, message);
    payload.primaryType = primaryType;
    const json = JSON.stringify(payload, (k, v) => typeof v === "bigint" ? v.toString() : v);
    return eth.request({ method: "eth_signTypedData_v4", params: [signer, json] });
  }

  // ---------- CLOB API keys (L1 -> L2) ----------
  const ckey = a => "pm-" + a.toLowerCase();
  const creds = a => { try { return JSON.parse(localStorage.getItem(ckey(a))); } catch (e) { return null; } };
  async function login(eth, signer) {
    await toPolygon(eth);
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = await signTyped(eth, signer, { name: "ClobAuthDomain", version: "1", chainId: CHAIN },
      { ClobAuth: [{ name: "address", type: "address" }, { name: "timestamp", type: "string" }, { name: "nonce", type: "uint256" }, { name: "message", type: "string" }] },
      "ClobAuth", { address: signer, timestamp: ts, nonce: 0, message: "This message attests that I control the given wallet" });
    const h = { POLY_ADDRESS: signer, POLY_SIGNATURE: sig, POLY_TIMESTAMP: ts, POLY_NONCE: "0" };
    let r = await fetch(CLOB + "/auth/derive-api-key", { headers: h });
    if (!r.ok) r = await fetch(CLOB + "/auth/api-key", { method: "POST", headers: h });
    const j = await r.json().catch(() => ({}));
    if (!j.apiKey) throw new Error(j.error || "Polymarket didn't return trading keys. Try again.");
    const c = { key: j.apiKey, secret: j.secret, pass: j.passphrase };
    localStorage.setItem(ckey(signer), JSON.stringify(c));
    return c;
  }
  const logout = a => localStorage.removeItem(ckey(a));

  const b64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  async function hmac(secret, msg) {
    const k = await crypto.subtle.importKey("raw", b64(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
    return btoa(String.fromCharCode(...s)).replace(/\+/g, "-").replace(/\//g, "_");
  }
  async function l2(signer, method, path, body = "", query = "") {
    const c = creds(signer);
    if (!c) throw Object.assign(new Error("Sign in to Polymarket first."), { auth: true });
    const ts = String(Math.floor(Date.now() / 1000));
    const headers = {
      POLY_ADDRESS: signer, POLY_API_KEY: c.key, POLY_PASSPHRASE: c.pass, POLY_TIMESTAMP: ts,
      POLY_SIGNATURE: await hmac(c.secret, ts + method + path + body)
    };
    if (body) headers["Content-Type"] = "application/json";
    const r = await fetch(CLOB + path + query, { method, headers, body: body || undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { logout(signer); throw Object.assign(new Error("Your Polymarket session expired. Sign in again."), { auth: true }); }
    if (!r.ok && !("success" in j)) throw new Error(j.error || j.errorMsg || "Polymarket returned " + r.status);
    return j;
  }

  // ---------- orders ----------
  const decOf = t => { const s = String(t); return s.includes("e-") ? +s.split("e-")[1] : (s.split(".")[1] || "").length; };
  const floorTo = (x, d) => Math.floor(x * 10 ** d + 1e-9) / 10 ** d;
  const ceilTo = (x, d) => Math.ceil(x * 10 ** d - 1e-9) / 10 ** d;
  const micro = x => BigInt(Math.round(x * 1e6));

  // Walk the book: worst price needed to buy `usd` worth, or to sell `shares`.
  function sweep(levels, amount, byUsd) {
    let left = amount, worst = 0, filled = 0, cost = 0;
    for (const l of levels) {
      worst = l.p;
      const take = byUsd ? Math.min(left, l.p * l.s) : Math.min(left, l.s);
      const sh = byUsd ? take / l.p : take;
      filled += sh; cost += sh * l.p; left -= take;
      if (left <= 1e-9) break;
    }
    return { worst, filled, cost, avg: filled ? cost / filled : 0, full: left <= 1e-9 };
  }

  // Build the signed amounts the way Polymarket's own client does.
  function amounts({ side, kind, price, size, usd, tick }) {
    const pd = decOf(tick), ad = pd + 2;
    const p = floorTo(Math.round(price / tick) * tick, pd);
    if (!(p > 0 && p < 1)) throw new Error("Price must be between 0 and 1.");
    if (kind === "market" && side === "BUY") {
      const spend = floorTo(usd, 2);
      const shares = floorTo(spend / p, ad);
      return { p, makerAmount: micro(spend), takerAmount: micro(shares), shares, usd: spend };
    }
    const s = floorTo(size, 2);
    const v = +(p * s).toFixed(ad);
    return side === "BUY"
      ? { p, makerAmount: micro(v), takerAmount: micro(s), shares: s, usd: v }
      : { p, makerAmount: micro(s), takerAmount: micro(v), shares: s, usd: v };
  }

  const ORDER = [
    { name: "salt", type: "uint256" }, { name: "maker", type: "address" }, { name: "signer", type: "address" },
    { name: "tokenId", type: "uint256" }, { name: "makerAmount", type: "uint256" }, { name: "takerAmount", type: "uint256" },
    { name: "side", type: "uint8" }, { name: "signatureType", type: "uint8" }, { name: "timestamp", type: "uint256" },
    { name: "metadata", type: "bytes32" }, { name: "builder", type: "bytes32" }
  ];
  const ORDER_STR = "Order(uint256 salt,address maker,address signer,uint256 tokenId,uint256 makerAmount,uint256 takerAmount,uint8 side,uint8 signatureType,uint256 timestamp,bytes32 metadata,bytes32 builder)";
  const domainFor = b => b.v2 ? { name: "Polymarket CTF Exchange", version: "3", chainId: CHAIN, verifyingContract: A.ex3 }
    : { name: "Polymarket CTF Exchange", version: "2", chainId: CHAIN, verifyingContract: b.neg ? A.nrEx : A.ex };

  async function signOrder(eth, acct, b, o) {
    const E = await lib();
    const domain = domainFor(b);
    const signer = acct.type === 3 ? acct.wallet : acct.signer;
    const msg = {
      salt: String(Math.floor(Math.random() * 2 ** 52)), maker: acct.wallet, signer, tokenId: o.tokenId,
      makerAmount: o.makerAmount.toString(), takerAmount: o.takerAmount.toString(), side: o.side === "BUY" ? 0 : 1,
      signatureType: acct.type, timestamp: String(Date.now()), metadata: Z32, builder: BUILDER
    };
    let sig;
    if (acct.type === 3) {
      const raw = await signTyped(eth, acct.signer, domain,
        { TypedDataSign: [{ name: "contents", type: "Order" }, { name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }, { name: "salt", type: "bytes32" }], Order: ORDER },
        "TypedDataSign", { contents: msg, name: "DepositWallet", version: "1", chainId: CHAIN, verifyingContract: acct.wallet, salt: Z32 });
      const sep = E.TypedDataEncoder.hashDomain(domain);
      const contents = E.TypedDataEncoder.hashStruct("Order", { Order: ORDER }, msg);
      const typeHex = E.hexlify(E.toUtf8Bytes(ORDER_STR));
      sig = E.concat([raw, sep, contents, typeHex, "0x" + ORDER_STR.length.toString(16).padStart(4, "0")]);
    } else {
      sig = await signTyped(eth, acct.signer, domain, { Order: ORDER }, "Order", msg);
    }
    return { ...msg, signature: sig };
  }

  // side "BUY"|"SELL", kind "market"|"limit". Market buys take `usd`; everything else takes `size` in shares.
  async function place(eth, acct, { tokenId, side, kind, price, size, usd, slippage = 0.02 }) {
    await toPolygon(eth);
    const b = await book(tokenId);
    let px = price;
    if (kind === "market") {
      const s = side === "BUY" ? sweep(b.asks, usd, true) : sweep(b.bids, size, false);
      if (!s.worst) throw new Error(side === "BUY" ? "No one is selling this outcome right now." : "No one is buying this outcome right now.");
      px = side === "BUY" ? Math.min(1 - b.tick, ceilTo(s.worst * (1 + slippage), decOf(b.tick))) : Math.max(b.tick, floorTo(s.worst * (1 - slippage), decOf(b.tick)));
    }
    const amt = amounts({ side, kind, price: px, size, usd, tick: b.tick });
    if (kind !== "market" && amt.shares < b.min) throw new Error(`The minimum order here is ${b.min} shares.`);
    if (kind === "market" && side === "BUY" && amt.usd < 1) throw new Error("The minimum market buy is $1.");
    const o = await signOrder(eth, acct, b, { tokenId, side, makerAmount: amt.makerAmount, takerAmount: amt.takerAmount });
    const body = JSON.stringify({
      deferExec: false,
      order: {
        builder: o.builder, expiration: "0", maker: o.maker, makerAmount: o.makerAmount, metadata: o.metadata,
        salt: +o.salt, side, signature: o.signature, signatureType: o.signatureType, signer: o.signer,
        takerAmount: o.takerAmount, timestamp: o.timestamp, tokenId: o.tokenId
      },
      orderType: kind === "market" ? "FAK" : "GTC",
      owner: creds(acct.signer).key
    });
    const r = await l2(acct.signer, "POST", "/order", body);
    if (!r.success) throw new Error(nice(r.errorMsg) || "Polymarket rejected the order.");
    return r;
  }
  function nice(m) {
    if (!m) return "";
    if (/balance|allowance/i.test(m)) return "Not enough cash in your Polymarket account, or trading isn't set up yet.";
    if (/no orders found to match|FAK|fully filled/i.test(m)) return "The price moved and nothing filled. Try again.";
    if (/tick/i.test(m)) return "That price doesn't fit this market's price steps.";
    if (/minimum|min size|lower than the minimum/i.test(m)) return "This order is below the market's minimum size.";
    if (/closed only|restricted|geoblock|region/i.test(m)) return "Trading isn't available for this market from your region.";
    return m;
  }

  const openOrders = signer => l2(signer, "GET", "/data/orders").then(r => Array.isArray(r) ? r : r.data || []);
  const cancel = (signer, id) => l2(signer, "DELETE", "/order", JSON.stringify({ orderID: id }));
  const cancelAll = signer => l2(signer, "DELETE", "/cancel-all");
  async function refreshAllowance(acct) {
    const q = `?asset_type=COLLATERAL&signature_type=${acct.type}`;
    await l2(acct.signer, "GET", "/balance-allowance/update", "", q).catch(() => {});
  }
  async function positions(wallet) {
    const r = await get(`${DATA}/v2/positions?user=${wallet}&limit=100&sortBy=CURRENT&sortDirection=DESC`);
    return (r.data || []).filter(p => +p.current_size > 0.0001);
  }

  // ---------- gasless setup (Polymarket relayer; needs the builder signer to be configured) ----------
  let relayOn = null;
  async function gasless() {
    if (relayOn === null) relayOn = await fetch(SIGN_URL).then(r => r.ok ? r.json() : {}).then(j => !!j.on).catch(() => false);
    return relayOn;
  }
  async function relay(body) {
    const text = JSON.stringify(body);
    const s = await fetch(SIGN_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "POST", path: "/submit", body: text }) });
    if (!s.ok) throw new Error("Account setup is unavailable right now.");
    const headers = await s.json();
    const r = await fetch(RELAYER + "/submit", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: text });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.transactionID) throw new Error(j.error || j.message || "Polymarket's relayer refused the request.");
    for (let i = 0; i < 90; i++) {
      await new Promise(ok => setTimeout(ok, 2000));
      const t = await fetch(RELAYER + "/transaction?id=" + j.transactionID).then(x => x.json()).catch(() => null);
      const row = Array.isArray(t) ? t[0] : t;
      if (row && row.state === "STATE_CONFIRMED" || row && row.state === "STATE_MINED") return row;
      if (row && (row.state === "STATE_FAILED" || row.state === "STATE_INVALID")) throw new Error("The setup transaction failed. Nothing was moved.");
    }
    throw new Error("Still confirming. Check back in a minute.");
  }
  const deploy = acct => relay({ type: "WALLET-CREATE", from: acct.signer, to: A.factory, metadata: "Deploy Deposit Wallet" });
  async function batch(eth, acct, calls, metadata) {
    await toPolygon(eth);
    const p = await get(`${RELAYER}/v1/account/transactions/params?address=${acct.signer}&type=WALLET`);
    const deadline = String(Math.floor(Date.now() / 1000) + 600);
    const signature = await signTyped(eth, acct.signer, { name: "DepositWallet", version: "1", chainId: CHAIN, verifyingContract: acct.wallet },
      { Batch: [{ name: "wallet", type: "address" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }, { name: "calls", type: "Call[]" }], Call: [{ name: "target", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] },
      "Batch", { wallet: acct.wallet, nonce: p.nonce, deadline, calls });
    return relay({ type: "WALLET", from: acct.signer, to: A.factory, nonce: String(p.nonce), signature, metadata, depositWalletParams: { depositWallet: acct.wallet, deadline, calls } });
  }
  async function setup(eth, acct) {
    if (!acct.deployed) { await deploy(acct); acct.deployed = true; }
    const calls = await missingApprovals(acct);
    if (calls.length) await batch(eth, acct, calls, "Set up trading approvals");
    await refreshAllowance(acct);
  }
  async function withdraw(eth, acct, amount, to) {
    const E = await lib();
    const iface = new E.Interface(["function approve(address,uint256)", "function unwrap(address,address,uint256)"]);
    const amt = micro(amount);
    return batch(eth, acct, [
      { target: A.pusd, value: "0", data: iface.encodeFunctionData("approve", [A.offramp, amt]) },
      { target: A.offramp, value: "0", data: iface.encodeFunctionData("unwrap", [A.usdce, to, amt]) }
    ], "Withdraw");
  }

  // ---------- deposits ----------
  async function depositAddresses(wallet) {
    const h = { "Content-Type": "application/json" };
    if (BUILDER !== Z32) h["X-Builder-Code"] = BUILDER;
    const r = await fetch(BRIDGE + "/deposit", { method: "POST", headers: h, body: JSON.stringify({ address: wallet }) });
    const j = await r.json();
    if (!j.address) throw new Error("Couldn't get deposit addresses right now.");
    return j.address;
  }

  return {
    A, events, search, eventBySlug, book, history, geoblock, account, derive, cash, missingApprovals, creds, login, logout,
    place, sweep, amounts, openOrders, cancel, cancelAll, positions, gasless, setup, withdraw, depositAddresses,
    refreshAllowance, toPolygon, signOrder, domainFor, builder: BUILDER !== Z32
  };
})();
