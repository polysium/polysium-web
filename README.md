# Polysium

A trading terminal for Elysium and Hyperliquid. Trade Elysium tokens, Hyperliquid spot and perps, prediction markets and vaults, and stake on Elysium, all from one screen with your own wallet.

- App: https://polysium.com/spot
- Docs: https://polysium.com/docs

Polysium has no custody. Funds stay in your wallet or your Hyperliquid account, and Polysium never asks for a seed phrase or private key.

## Products

| Product | What it does | Polysium fee |
|---|---|---|
| Elysium tokens | Live pairs from every Elysium DEX: top volume, gainers, losers, new pairs | Free |
| Swap | Best route across every DEX on Elysium or HyperEVM, via KyberSwap | 0.02% |
| Hyperliquid spot | Spot order book, market and limit orders | 0.02% |
| Perps | Hyperliquid perps with TP/SL, positions and one-click close | 0.02% |
| Vaults | Every open Hyperliquid vault with $10K+ TVL | Free |
| Predict | Polymarket markets, order book and portfolio | Free |
| Stake | Staking pools on Elysium, rewards in HYPE and later the Polysium token | Free |
| Copy | Follow Elysium wallets: copy their Montra and v4 launchpad trades from your own copy account | 0.8% |
| Deposits | Fund Hyperliquid or Polymarket from the connected wallet | Free |

## Contracts

### Deployed by Polysium (Elysium, chain ID 99901)

| Contract | Address | Source |
|---|---|---|
| Staking pool factory | [`0xffbd87d8469d83f61878037ed636e2fbc9a1f91a`](https://elyscan.live/address/0xffbd87d8469d83f61878037ed636e2fbc9a1f91a) | [`contracts/PolysiumStakingFactory.sol`](contracts/PolysiumStakingFactory.sol), verified |
| HYPE staking pool | [`0x32c040d5Cf6A9f238d13047e6098da0dfd76F792`](https://elyscan.live/address/0x32c040d5Cf6A9f238d13047e6098da0dfd76F792) | [`contracts/PolysiumStaking.sol`](contracts/PolysiumStaking.sol), verified |
| Copy trading factory | [`0x6fe07983b08e94f41c489db11beecd3727c87285`](https://elyscan.live/address/0x6fe07983b08e94f41c489db11beecd3727c87285) | [`contracts/PolysiumCopyFactory.sol`](contracts/PolysiumCopyFactory.sol), verified |
| Copy account implementation | [`0xd86B9fe2351aecD976A1351c25a25f2355f4062A`](https://elyscan.live/address/0xd86B9fe2351aecD976A1351c25a25f2355f4062A) | [`contracts/PolysiumCopyAccount.sol`](contracts/PolysiumCopyAccount.sol) |
| Polysium token | Published in the docs before launch | |

Owner and fee wallet: [`0x9a0f25965a960826c184943e88731b21438df737`](https://elyscan.live/address/0x9a0f25965a960826c184943e88731b21438df737).

Copy bot wallet (the factory's operator): [`0xb0cf1871f63C72fcDBcc61d0327812E29480663E`](https://elyscan.live/address/0xb0cf1871f63C72fcDBcc61d0327812E29480663E). It can only buy and sell inside users' limits and never withdraw.

The owner can add, fund and stop rewards and pause new stakes. It can't move staked tokens or rewards users have already earned. The contracts aren't upgradeable, and withdrawals keep working while new stakes are paused.

Compiler settings: solc 0.8.26, optimizer on with 200 runs, EVM version `paris`, OpenZeppelin Contracts 5.6.1.

### Third-party contracts the app sends transactions to

| Used for | Network | Address |
|---|---|---|
| Swap router (KyberSwap). The app refuses any other router | Elysium, HyperEVM | `0x6131B5fae19EA4f9D964eAc0408E4408b66337b5` |
| USDC deposit to Hyperliquid (Circle CoreDepositWallet) | HyperEVM | `0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24` |
| USDC deposit to Hyperliquid (Bridge2) | Arbitrum | `0x2Df1c51E09aECF9cacB7bc98cB1742757f163dF7` |
| HYPE deposit to Hyperliquid | HyperEVM | `0x2222222222222222222222222222222222222222` |

USDC addresses used by the deposit dialog:

| Network | Address |
|---|---|
| HyperEVM | `0xb88339CB7199b77E23DB6E890353E22632Ba630f` |
| Arbitrum | `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` |
| Polygon | `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359` |
| Base | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |

The Polymarket contracts are listed in [`assets/poly.js`](assets/poly.js).

## Networks

| Network | Chain ID | RPC | Explorer |
|---|---|---|---|
| Elysium | 99901 | https://rpc.elysium.kinetiq.xyz | https://elyscan.live |
| HyperEVM | 999 | https://rpc.hyperliquid.xyz/evm | https://hyperevmscan.io |

## Running it

The site is static and has no build step. Netlify serves the repository root. The serverless functions are in `netlify/functions`, and the routes are in `netlify.toml`.

Run the contract tests:

```
cd contracts && npm install && npm test
```

The copy-trading tests run against a local fork of Elysium, so they swap in real Montra pools. Uniswap v4 needs the Cancun upgrade, so the fork runs on Hardhat:

```
npx hardhat node --port 8549   # forked from https://rpc.elysium.kinetiq.xyz with the cancun hardfork
npm run test:fork
```

The bot's end-to-end test uses the same fork: `cd bot && npm run test:fork`.

## Files

### Pages
- `index.html`: landing page.
- `docs.html`: user docs, served at /docs.
- `app.html`: the app, served at:
  - /spot, /spot/hyperliquid, /swap, /copy, /stake, /stake/<pool> and /token/<pool>
  - /perps, /perps/markets, /vaults and /wallets
  - /predict, /predict/<event> and /predict/portfolio

### Scripts (`assets/`)
- `config.js`: brand, links, fee settings, staking factory, Polysium token contract.
- `app.js`: app logic.
- `hl.js`: data feeds (Hyperliquid, GeckoTerminal, Polymarket) and charts.
- `swap.js`: swap routing and execution on Elysium and HyperEVM.
- `trade.js`: Hyperliquid order signing, with the agent key and builder fee.
- `poly.js`: Polymarket accounts, CLOB sign-in, signed orders and deposits.
- `predict.js`: the Predict screens.
- `fund.js`: one-click deposits to Hyperliquid and Polymarket.
- `stake.js`: the Stake page and owner tools.
- `stake-code.js`: factory bytecode, loaded only to deploy.
- `copy.js`: the Copy page: copy account, limits, followed wallets, positions and activity.
- `copy-code.js`: copy factory bytecode, loaded only to deploy.

### Functions (`netlify/functions/`)
- `pools.mjs`: Elysium and HyperEVM pool lists at /api/pools, cached at the edge.
- `vaults.mjs`: the Hyperliquid vault list at /api/vaults.
- `pm-sign.mjs`: builder signature for gas-free Polymarket account setup.
  - Turned on by setting `POLY_BUILDER_API_KEY`, `POLY_BUILDER_SECRET` and `POLY_BUILDER_PASSPHRASE` in Netlify.

### Copy bot (`bot/`)
- A Node server that copies followed wallets' trades into copy accounts, sells at take-profit or stop-loss, and serves the copy-trade API. Setup and deploy steps are in [`bot/README.md`](bot/README.md).
- Copy fee: 0.8% per trade, taken in HYPE by the contract.

### Contracts (`contracts/`)
- `PolysiumStakingFactory.sol`: creates one pool per token.
- `PolysiumStaking.sol`: one pool, with several rewards that run at once.
- `PolysiumCopyFactory.sol` and `PolysiumCopyAccount.sol`: copy-trading accounts.
  - Each user gets their own account and sets limits per trade and per day.
  - The bot can only buy and sell against HYPE in Montra and other approved Uniswap v4 launchpad pools, and everything comes back to the account.
  - Only the user can withdraw, at any time.

## Data sources

- Hyperliquid public API
- Polymarket Gamma, CLOB and bridge APIs
- GeckoTerminal for Elysium and HyperEVM pools
- KyberSwap aggregator for swaps

## Roadmap

- Polysium token launch on Montra, with Polysium token staking rewards
- Gas-free Polymarket account creation and withdrawals
- Polysium vaults and perps on Elysium once HyperCore connects
- Mobile apps
