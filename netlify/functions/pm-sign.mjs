// Builder signature for Polymarket's relayer, so new users get their trading account set up
// without paying gas. Orders never pass through here: they go from the browser to Polymarket.
// Turn it on by setting POLY_BUILDER_API_KEY, POLY_BUILDER_SECRET and POLY_BUILDER_PASSPHRASE
// in Netlify (Site configuration → Environment variables). Until then it answers { on: false }.
import { createHmac } from "node:crypto";

const KEY = process.env.POLY_BUILDER_API_KEY || "";
const SECRET = process.env.POLY_BUILDER_SECRET || "";
const PASS = process.env.POLY_BUILDER_PASSPHRASE || "";
const ON = !!(KEY && SECRET && PASS);

const FACTORY = "0x00000000000fb5c9adea0298d729a0cb3823cc07";
// Contracts a setup or withdraw batch may call: pUSD, Conditional Tokens, PositionManager, pUSD offramp.
const TARGETS = new Set([
  "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb",
  "0x4d97dcd97ec945f40cf65f87097ace5ea0476045",
  "0x006f54f7f9a22e0000cc2ab60031000000ae9fef",
  "0x2957922eb93258b93368531d39facca3b4dc5854"
]);
// approve, setApprovalForAll, unwrap
const SELECTORS = new Set(["0x095ea7b3", "0xa22cb465", "0x8cc7104f"]);

const json = (v, status = 200) => new Response(JSON.stringify(v), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
});

function allowed(b) {
  if (!b || typeof b !== "object" || String(b.to || "").toLowerCase() !== FACTORY) return false;
  if (!/^0x[0-9a-fA-F]{40}$/.test(b.from || "")) return false;
  if (b.type === "WALLET-CREATE") return true;
  if (b.type !== "WALLET") return false;
  const calls = b.depositWalletParams && b.depositWalletParams.calls;
  if (!Array.isArray(calls) || !calls.length || calls.length > 20) return false;
  return calls.every(c => TARGETS.has(String(c.target).toLowerCase()) && String(c.value) === "0" && SELECTORS.has(String(c.data).slice(0, 10).toLowerCase()));
}

export default async req => {
  if (req.method === "GET") return json({ on: ON });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!ON) return json({ error: "Not configured" }, 503);
  let p;
  try { p = await req.json(); } catch (e) { return json({ error: "Bad request" }, 400); }
  if (p.method !== "POST" || p.path !== "/submit" || typeof p.body !== "string" || p.body.length > 20000) return json({ error: "Not allowed" }, 403);
  let inner;
  try { inner = JSON.parse(p.body); } catch (e) { return json({ error: "Bad request" }, 400); }
  if (!allowed(inner)) return json({ error: "Not allowed" }, 403);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", Buffer.from(SECRET.replace(/-/g, "+").replace(/_/g, "/"), "base64"))
    .update(ts + "POST" + "/submit" + p.body).digest("base64").replace(/\+/g, "-").replace(/\//g, "_");
  return json({ POLY_BUILDER_API_KEY: KEY, POLY_BUILDER_PASSPHRASE: PASS, POLY_BUILDER_SIGNATURE: sig, POLY_BUILDER_TIMESTAMP: ts });
};

export const config = { path: "/api/pm-sign" };
