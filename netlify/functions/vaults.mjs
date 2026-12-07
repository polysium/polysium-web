// Serves a small, cached list of open Hyperliquid vaults.
// The upstream feed is ~14 MB uncompressed; visitors get the top vaults only.
const SRC = "https://stats-data.hyperliquid.xyz/Mainnet/vaults";

export default async () => {
  try {
    const r = await fetch(SRC);
    if (!r.ok) throw new Error("upstream " + r.status);
    const all = await r.json();
    const month = v => ((v.pnls || []).find(p => p[0] === "month") || [0, []])[1].map(Number);
    const allTime = v => ((v.pnls || []).find(p => p[0] === "allTime") || [0, []])[1].map(Number);
    const rows = all
      .filter(v => v.summary && !v.summary.isClosed && (v.summary.relationship || {}).type !== "child" && +v.summary.tvl >= 10000)
      .map(v => {
        const m = month(v), a = allTime(v);
        return {
          name: v.summary.name,
          address: v.summary.vaultAddress,
          leader: v.summary.leader,
          tvl: +(+v.summary.tvl).toFixed(2),
          apr: +(+v.apr || 0).toFixed(4),
          pnl30: +(m.length ? m[m.length - 1] : 0).toFixed(2),
          pnlAll: +(a.length ? a[a.length - 1] : 0).toFixed(2),
          spark: m.map(x => +x.toFixed(2)),
          created: v.summary.createTimeMillis || null
        };
      })
      .sort((a, b) => b.tvl - a.tvl)
      .slice(0, 200);
    return new Response(JSON.stringify({ at: Date.now(), vaults: rows }), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=120",
        "Netlify-CDN-Cache-Control": "public, durable, s-maxage=600, stale-while-revalidate=3600"
      }
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: "Vault list is unavailable right now." }), {
      status: 502, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
    });
  }
};

export const config = { path: "/api/vaults" };
