# Polysium copy bot

Watches every swap on Elysium's Uniswap v4 PoolManager. When a wallet that a user follows buys or sells a token, the bot sends the same trade from that user's copy account ([`contracts/PolysiumCopyAccount.sol`](../contracts/PolysiumCopyAccount.sol)). It also sells positions at take-profit or stop-loss, and serves a small API for the copy-trade page.

The bot key can only call `buy` and `sell` on copy accounts. The account contract enforces everything else:
- HYPE pools with an approved hook only
- the user's limits per trade and per day
- proceeds always go back to the account
- only the user can withdraw

## How a copy works

1. The bot polls `getLogs` on the PoolManager about 2 to 3 times a second, and backs off when the RPC rate-limits it. Elysium makes a block every 0.1 s.
2. For each swap it reads the transaction's sender. If that wallet is followed, the copy is sized for each follower:
   - **Buy:** the follower's fixed HYPE amount. `minOut` comes from the target's own price, less the fee and the follower's slippage.
   - **Sell:** the same share of the position that the target sold. If the target sold 98% or more, the follower's whole position is sold.
3. The transaction is signed with a locally kept nonce and pre-priced gas, then broadcast without waiting. Copies for many followers go out in parallel. Sells of one position run one after another.
4. Positions and cost basis are updated from the `Bought` and `Sold` events in each receipt.
5. Every 15 s each position is valued by simulating a full sell. If it reaches the user's take-profit or stop-loss, it is sold.

A trade that would break a limit is skipped before sending, so it costs no gas. It is shown in the user's history with the reason.

## Fee

The fee is 0.8% of each trade (`feeBps` = 80, set when the factory is deployed). It is taken in HYPE inside the contract and sent to the fee wallet. It can't go above 1%, and any increase waits 2 days.

Some Montra tokens also charge their own creator fee. That fee is separate and is set by the token, not by Polysium.

## Run

Needs Node 20 or later.

```
cd bot
npm install
node --env-file=.env src/index.js
```

| Variable | Required | Default |
|---|---|---|
| `OPERATOR_KEY` | yes | The bot's private key. Created on the server, never shared |
| `FACTORY` | yes | Copy factory address |
| `RPC_URL` | | `https://rpc.elysium.kinetiq.xyz` |
| `CHAIN_ID` | | `99901` |
| `PORT` | | `8080` |
| `CORS_ORIGIN` | | `https://polysium.com` (comma separated) |
| `DATA_DIR` | | `./data` (`users.json`, `pools.json`) |
| `POLL_MS` | | `400` |
| `MAX_LAG_BLOCKS` | | `100` (older trades aren't copied) |
| `TPSL_MS` | | `15000` |
| `GAS_LIMIT` | | `700000` |

## Deploy on Railway

1. New project, then deploy from GitHub repo `polysium/polysium-web`.
2. Service settings:
   - **Root Directory:** `/bot`
   - **Config file path:** `/bot/railway.json`, which sets the start command, health check, a single replica and redeploys only when `bot/` changes.
3. Add a **Volume** mounted at `/data`. Without it, users' follows and positions are lost on every redeploy.
4. Variables:
   - `DATA_DIR=/data`
   - `FACTORY=0x...`
   - `CORS_ORIGIN=https://polysium.com`
   - `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS=0` so two bots never run at once during a redeploy
   - `OPERATOR_KEY`: the bot wallet's private key, pasted here only (seal the variable)
5. Networking: generate a domain, or add `bot.polysium.com` with a CNAME.
6. Send the bot address a little HYPE for gas.

Keep exactly one replica. Two bots would copy every trade twice.

For the bot wallet, a fresh account in Rabby or MetaMask works. It only ever holds gas money. Export its private key into the Railway variable and nowhere else.

## Deploy on a VPS

1. Create the bot key on the server. It is written straight to `.env`, readable only by you, and only the address is printed:
   ```
   cd bot && npm install
   node -e "const w=require('ethers').Wallet.createRandom();require('fs').writeFileSync('.env','OPERATOR_KEY='+w.privateKey+'\n',{mode:0o600});console.log(w.address)"
   ```
2. Deploy the factory with that address as the operator. If the factory is already deployed, the owner calls `setOperator(address)`.
3. Add `FACTORY=0x...` to `.env`.
4. Send the bot address a little HYPE for gas.
5. Run it as a service:
   ```
   # /etc/systemd/system/polysium-bot.service
   [Service]
   WorkingDirectory=/opt/polysium-web/bot
   EnvironmentFile=/opt/polysium-web/bot/.env
   ExecStart=/usr/bin/node src/index.js
   Restart=always
   User=polysium

   [Install]
   WantedBy=multi-user.target
   ```
6. Put HTTPS in front, for example with Caddy: `bot.polysium.com { reverse_proxy 127.0.0.1:8080 }`.
7. Set `copy.factory` and `copy.bot` in `assets/config.js`.

If the key ever leaks:
- the factory owner calls `setOperator` with a new address, which takes effect at once;
- or the guardian calls `setPaused(true)`.

Users can always withdraw.

## API

| Method | Path | |
|---|---|---|
| GET | `/health` | Block, bot address, fee |
| GET | `/copy/<owner>` | Account, settings, positions with value, last 100 trades |
| POST | `/copy/<owner>` | Save settings: `{ follows: [{ wallet, buy, sells, slippage, on, label }], tp, sl }` |
| POST | `/copy/<owner>/sell` | Sell a whole position now: `{ token, slippage }` |

The `/copy` routes need the header `x-polysium-auth: <time>.<signature>`. The signature is the owner's `personal_sign` of:

```
Polysium copy
Owner: <checksummed owner address>
Time: <unix seconds>
```

It is valid for 7 days. Signing costs nothing and gives the bot no access to the wallet.

## Test

The test runs against a local fork of Elysium:
1. A target wallet trades SOLVE on Montra, and the bot copies the buy, a partial sell and the final sell.
2. It then checks the limits, the stop-loss, a manual sell, pausing a follow, and withdrawing.

```
cd contracts && npm install && npx hardhat node --port 8549   # leave running
cd contracts && npm run build
cd bot && npm install && npm run test:fork
```

## Limits

- Only wallets that trade directly are seen. A trade sent through a third-party relayer or smart wallet shows the relayer as the sender.
- Tokens that tax transfers can be bought, but the account may not be able to sell them.
- Copies land a block or more after the target's trade, so the price is usually a little worse. Slippage sets how much worse is acceptable.
