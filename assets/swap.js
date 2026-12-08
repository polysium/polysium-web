// Swaps on Elysium and HyperEVM. Routes come from KyberSwap's aggregator, which searches every DEX
// on the chain. The swap is sent from the user's own wallet.
// window.SWAP is Elysium; SWAP.net("hyperevm") gives the same API for HyperEVM.
window.SWAP = (() => {
const EL = (window.APP_CONFIG && window.APP_CONFIG.elysium) || {};
const NETS = {
  elysium: { name: "Elysium", slug: "elysium", rpcUrl: EL.rpcUrl || "https://rpc.elysium.kinetiq.xyz", chainId: EL.chainId || 99901, explorer: EL.explorer || "https://elyscan.live" },
  hyperevm: { name: "HyperEVM", slug: "hyperevm", rpcUrl: "https://rpc.hyperliquid.xyz/evm", chainId: 999, explorer: "https://hyperevmscan.io" }
};
const made = {};
function make(key) {
  const C = { ...EL, ...NETS[key] };
  const API = "https://aggregator-api.kyberswap.com/" + C.slug + "/api/v1";
  const RPC = C.rpcUrl;
  const CHAIN = C.chainId;
  const CHAIN_HEX = "0x" + CHAIN.toString(16);
  const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
  const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a || "");
  const FEE_TO = isAddr(C.feeReceiver) ? C.feeReceiver : "";
  const FEE_BPS = Math.max(0, Math.min(100, C.feeBps | 0));
  const HEAD = { "x-client-id": "polysium" };

  // ---------- units ----------
  function toWei(v, dec) {
    const [i, f = ""] = String(v).trim().split(".");
    if (!/^\d*$/.test(i) || !/^\d*$/.test(f)) throw new Error("Invalid amount");
    return BigInt((i || "0") + f.slice(0, dec).padEnd(dec, "0"));
  }
  function fromWei(w, dec) {
    const s = BigInt(w).toString().padStart(dec + 1, "0");
    const i = s.slice(0, s.length - dec), f = s.slice(s.length - dec).replace(/0+$/, "");
    return +(f ? i + "." + f : i);
  }

  // ---------- chain reads (public RPC) ----------
  let rid = 0;
  async function rpc(method, params) {
    const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || "RPC error");
    return j.result;
  }
  const pad = h => h.replace(/^0x/, "").padStart(64, "0");
  const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  function decodeStr(hex) {
    const h = hex.replace(/^0x/, "");
    if (h.length === 64) return decodeURIComponent(h.replace(/(00)+$/, "").replace(/../g, "%$&")); // bytes32 symbols
    const len = parseInt(h.slice(64, 128), 16);
    const bytes = h.slice(128, 128 + len * 2);
    try { return decodeURIComponent(bytes.replace(/../g, "%$&")); } catch (e) { return "?"; }
  }
  async function tokenInfo(addr) {
    const [d, s] = await Promise.all([call(addr, "0x313ce567"), call(addr, "0x95d89b41").catch(() => "0x")]);
    if (!d || d === "0x") throw new Error("That address is not a token on " + C.name + ".");
    return { address: addr.toLowerCase(), dec: parseInt(d, 16), symbol: s && s !== "0x" ? decodeStr(s) : "TOKEN" };
  }
  async function balance(owner, token) {
    if (token === NATIVE) return BigInt(await rpc("eth_getBalance", [owner, "latest"]));
    return BigInt(await call(token, "0x70a08231" + pad(owner)) || "0x0");
  }
  async function allowance(owner, token, spender) {
    return BigInt(await call(token, "0xdd62ed3e" + pad(owner) + pad(spender)) || "0x0");
  }

  // ---------- routes ----------
  // KyberSwap's router, the same address on Elysium and HyperEVM. Approvals and swaps only ever go here,
  // whatever the API answers.
  const ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
  const pinned = d => { if ((d.routerAddress || "").toLowerCase() !== ROUTER) throw new Error("Unexpected router address. Swap stopped for your safety."); return d; };
  async function quote(tokenIn, tokenOut, amountWei) {
    const q = new URLSearchParams({ tokenIn, tokenOut, amountIn: amountWei.toString() });
    if (FEE_TO && FEE_BPS) { q.set("feeAmount", String(FEE_BPS)); q.set("chargeFeeBy", "currency_out"); q.set("isInBps", "true"); q.set("feeReceiver", FEE_TO); }
    const r = await fetch(`${API}/routes?${q}`, { headers: HEAD });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.code !== 0 || !j.data) throw new Error(/route not found|no route/i.test(j.message || "") ? "No route for this pair right now." : j.message || "Couldn't get a quote.");
    return pinned(j.data); // { routeSummary, routerAddress }
  }
  async function build(routeSummary, sender, slippageBps) {
    const r = await fetch(`${API}/route/build`, {
      method: "POST", headers: { ...HEAD, "Content-Type": "application/json" },
      body: JSON.stringify({ routeSummary, sender, recipient: sender, slippageTolerance: slippageBps, source: "polysium" })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.code !== 0 || !j.data) throw new Error(j.message || "Couldn't prepare the swap.");
    return pinned(j.data); // { data, routerAddress, transactionValue, amountOut, gas }
  }

  // ---------- wallet ----------
  async function ensureChain(eth) {
    const id = await eth.request({ method: "eth_chainId" });
    if (parseInt(id, 16) === CHAIN) return;
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
    } catch (e) {
      if (e && (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ""))) {
        await eth.request({ method: "wallet_addEthereumChain", params: [{
          chainId: CHAIN_HEX, chainName: C.name,
          nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
          rpcUrls: [RPC], blockExplorerUrls: C.explorer ? [C.explorer] : []
        }] });
      } else throw e;
    }
  }
  async function wait(hash, ms = 120000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const r = await rpc("eth_getTransactionReceipt", [hash]).catch(() => null);
      if (r) { if (r.status !== "0x1") throw new Error("The transaction failed on-chain. Nothing changed."); return r; }
      await new Promise(ok => setTimeout(ok, 1500));
    }
    throw new Error("Still pending. Check your wallet activity.");
  }
  const send = (eth, tx) => eth.request({ method: "eth_sendTransaction", params: [tx] });
  async function approve(eth, owner, token, spender, amountWei) {
    const hash = await send(eth, { from: owner, to: token, data: "0x095ea7b3" + pad(spender) + pad(amountWei.toString(16)) });
    return wait(hash);
  }
  const txUrl = h => C.explorer + "/tx/" + h;

  return { key, name: C.name, chainId: CHAIN, NATIVE, toWei, fromWei, tokenInfo, balance, allowance, quote, build, ensureChain, approve, send, wait, txUrl, isAddr, feeBps: FEE_TO ? FEE_BPS : 0 };
}
const api = made.elysium = make("elysium");
api.net = key => made[key] || (made[key] = make(key));
return api;
})();
