# Polysium website

Static site, no build step. Upload the whole folder to any static host
(Vercel, Netlify, Cloudflare Pages) and point the domain at it.

## Files
- `index.html` landing page
- `docs.html` user docs (served at /docs)
- `app.html` trading app, served at /spot, /spot/hyperliquid, /swap, /stake, /stake/<pool>, /vaults, /perps, /perps/markets, /wallets, /predict, /predict/<event>, /predict/portfolio and /token/<pool>; with three modes: Spot (Elysium tokens, Hyperliquid spot, Swap, Stake), Perps (Trade, Markets, Vaults, Wallets), Predict (Markets, Portfolio)
- `assets/config.js` brand name, links, token contract, Elysium and Hyperliquid settings
- `assets/hl.js` data feeds (Hyperliquid, GeckoTerminal, Polymarket) + chart
- `assets/poly.js` Polymarket trading: account detection (Deposit Wallet, Safe, Proxy), CLOB sign-in, signed orders straight to the CLOB, positions, deposits via the Polymarket bridge
- `assets/predict.js` Predict screens (market list, event page with chart, order book and ticket, portfolio)
- `netlify/functions/pm-sign.mjs` builder signature for gas-free account setup through Polymarket's relayer (off until POLY_BUILDER_API_KEY / POLY_BUILDER_SECRET / POLY_BUILDER_PASSPHRASE are set in Netlify)
- `assets/swap.js` Elysium swap routing and execution
- `assets/fund.js` one-click deposits from the connected wallet: Hyperliquid (USDC from HyperEVM via CoreDepositWallet, USDC from Arbitrum via Bridge2, HYPE from HyperEVM) and Polymarket (USDC/HYPE to the account's bridge address)
- `assets/stake.js` Stake page: pool list, per-pool stake/unstake/claim, owner tools; `assets/stake-code.js` holds the factory bytecode, loaded only to deploy
- `contracts/PolysiumStakingFactory.sol` creates one staking pool per token (HYPE or any ERC-20) and lists them for the site
- `contracts/PolysiumStaking.sol` one pool: stake its token, earn several rewards at once (Synthetix StakingRewards model). The owner adds, funds and stops rewards and can pause new stakes, but can never touch staked tokens or earned rewards. Tests: `cd contracts && npm install && npm test`
- `assets/trade.js` Hyperliquid order signing (agent key, builder fee)
- `assets/vendor/ethers.umd.min.js` ethers v6, loaded only when trading
- `assets/app.js` app logic
- `assets/style.css` shared styles
- `assets/snapshot.js` real data snapshot, shown only if the live feeds are unreachable

## Rename the project
Change `brand` in `assets/config.js` and the name in the two `<title>` tags.

## What works now
- Live Elysium pairs (Montra, Uniswap v2/v3/v4, Aerodrome, Ramses): top volume, new pairs, Montra-only filter
- Token terminal per pair: price, candle chart, liquidity, market cap, 24h buys/sells, token address
- Swap tab: live indicative quotes from Elysium pool prices (execution waits for our router)
- Live Hyperliquid perps markets: price, 24h change, volume, open interest, funding
- Candle chart (15m, 1h, 4h, 1D)
- Connect wallet (Rabby, MetaMask, any injected EVM wallet)
- Your Hyperliquid positions after connecting, with one-click Close
- Perps trading: market and limit orders, take profit / stop loss, open orders with cancel. Enable trading approves a Polysium agent key (trade only, cannot withdraw), then market orders go straight to Hyperliquid with no wallet pop-up
- Builder fee: set `hyperliquid.builderAddress` in `assets/config.js`; the fee is `builderFeeTenthsBp` (20 = 0.02%). With no address, orders carry no fee
- Wallet tracker: positions, account value and last 25 fills for any address
- Vaults: every open Hyperliquid vault with $10K+ TVL (list served by `netlify/functions/vaults.mjs` at /api/vaults, cached 10 min), detail page, deposit and withdraw
- Predict: every live Polymarket market with search and categories; event pages with chance chart, outcomes, live order book and a market/limit ticket; portfolio with positions, open orders and deposit addresses. Builder code in `assets/config.js` → polymarket.builderCode attributes fees to Polysium.

Data sources: Hyperliquid public API, Polymarket Gamma API, GeckoTerminal public API for Elysium (free tier, ~30 requests/min per visitor IP; responses are cached 30-60s in the browser).

If the Hyperliquid API can't be reached, pages fall back to sample data and say so.

## Next integrations
1. Edit TP/SL on an open position
2. Elysium network: chain ID 99901 and RPC confirmed; add `explorer` when picked
4. Indexer for Elysium tokens, token terminal and leaderboard
5. Embedded wallet (Privy or Turnkey) for email/Apple sign-in
6. Gas-free Polymarket account creation and withdrawals (set the builder API keys in Netlify)
7. HyperCore routing and vaults once Elysium opens the connection
