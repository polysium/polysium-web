// Top pools on Elysium or HyperEVM from GeckoTerminal, gathered from several pages and cached at
// the edge, so every visitor gets the full list in one request without hitting GeckoTerminal's
// rate limit. GET /api/pools?net=elysium|hyperevm&kind=top|new
const GT = "https://api.geckoterminal.com/api/v2/networks/";
const NETS = new Set(["elysium", "hyperevm"]);
const PAGES = { top: 10, new: 5 };

// cache: "full", "partial" (some pages were rate limited: keep it briefly, then try again) or false.
const json = (v, status = 200, cache = "full") => new Response(JSON.stringify(v), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": cache === "full" ? "public, max-age=60" : cache ? "public, max-age=15" : "no-store",
    "Netlify-CDN-Cache-Control": cache === "full" ? "public, s-maxage=120, stale-while-revalidate=600" : cache ? "public, s-maxage=20" : "no-store"
  }
});

function rows(d) {
  const tokens = new Map((d.included || []).filter(i => i.type === "token").map(i => [i.id, i.attributes]));
  return (d.data || []).map(p => {
    const a = p.attributes, rel = p.relationships || {};
    const base = tokens.get(rel.base_token && rel.base_token.data.id) || {};
    const quote = tokens.get(rel.quote_token && rel.quote_token.data.id) || {};
    const tx = (a.transactions && a.transactions.h24) || {};
    return {
      pool: a.address,
      name: a.name,
      symbol: base.symbol || a.name.split(" / ")[0],
      tname: base.name || "",
      token: base.address || "",
      dec: base.decimals == null ? null : +base.decimals,
      quote: quote.address || "", qsymbol: quote.symbol || "", qdec: quote.decimals == null ? null : +quote.decimals,
      px: +a.base_token_price_usd,
      chg: +(a.price_change_percentage && a.price_change_percentage.h24),
      vol: +(a.volume_usd && a.volume_usd.h24),
      liq: +a.reserve_in_usd,
      fdv: +(a.market_cap_usd || a.fdv_usd),
      buys: tx.buys || 0, sells: tx.sells || 0,
      dexId: rel.dex ? rel.dex.data.id : "",
      created: a.pool_created_at
    };
  });
}

async function page(net, kind, n) {
  const path = kind === "new"
    ? `${net}/new_pools?page=${n}&include=base_token,quote_token,dex`
    : `${net}/pools?page=${n}&sort=h24_volume_usd_desc&include=base_token,quote_token,dex`;
  let r = await fetch(GT + path, { headers: { Accept: "application/json" } });
  for (let i = 0; r.status === 429 && i < 2; i++) { await new Promise(ok => setTimeout(ok, 1500 * (i + 1))); r = await fetch(GT + path, { headers: { Accept: "application/json" } }); }
  if (!r.ok) throw new Error("upstream " + r.status);
  return rows(await r.json());
}

export default async req => {
  const u = new URL(req.url);
  const net = u.searchParams.get("net") || "elysium", kind = u.searchParams.get("kind") === "new" ? "new" : "top";
  if (!NETS.has(net)) return json({ error: "Unknown network" }, 400, false);
  const out = [], seen = new Set();
  let failed = false;
  // Two pages at a time keeps well under GeckoTerminal's per-minute limit.
  for (let n = 1; n <= PAGES[kind]; n += 2) {
    const got = await Promise.allSettled([page(net, kind, n), n + 1 <= PAGES[kind] ? page(net, kind, n + 1) : Promise.resolve([])]);
    let end = false;
    for (const g of got) {
      if (g.status === "rejected") { failed = true; continue; }
      if (!g.value.length) end = true;
      for (const r of g.value) if (!seen.has(r.pool)) { seen.add(r.pool); out.push(r); }
    }
    if (end) break;
  }
  if (!out.length) return json({ error: "No data right now" }, 502, false);
  return json({ at: Date.now(), net, kind, rows: out }, 200, failed ? "partial" : "full");
};

export const config = { path: "/api/pools" };
