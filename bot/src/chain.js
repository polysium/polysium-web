// Chain access for the bot: providers, the operator wallet, contract ABIs and fast transaction sending.
const { ethers } = require('ethers');

const PM_ABI = [
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)'
];
const KEY = 'tuple(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)';
const ACCOUNT_ABI = [
  'function owner() view returns (address)',
  'function copyOn() view returns (bool)',
  'function maxPerTrade() view returns (uint128)',
  'function leftToday() view returns (uint256)',
  `function buy(${KEY} key, uint256 hypeIn, uint256 minOut) returns (uint256)`,
  `function sell(${KEY} key, uint256 tokensIn, uint256 minHypeOut) returns (uint256)`,
  'event Bought(bytes32 indexed poolId, address indexed token, uint256 hypeIn, uint256 tokensOut, uint256 fee)',
  'event Sold(bytes32 indexed poolId, address indexed token, uint256 tokensIn, uint256 hypeOut, uint256 fee)',
  'error NotOperator()', 'error CopyOff()', 'error Paused()', 'error HookNotAllowed()', 'error NotHypePool()',
  'error OverTradeLimit()', 'error OverDailyLimit()', 'error TooLittleReceived()', 'error ZeroAmount()'
];
const FACTORY_ABI = [
  'function operator() view returns (address)',
  'function paused() view returns (bool)',
  'function hookAllowed(address) view returns (bool)',
  'function feeBps() view returns (uint16)',
  'function accountOf(address) view returns (address)'
];
const ERC20_ABI = ['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)'];

const pm = new ethers.Interface(PM_ABI);
const account = new ethers.Interface(ACCOUNT_ABI);

function connect(cfg) {
  const http = new ethers.JsonRpcProvider(cfg.rpc, cfg.chainId, { staticNetwork: true, batchMaxCount: 1 });
  const ws = cfg.ws ? new ethers.WebSocketProvider(cfg.ws, cfg.chainId) : null;
  const wallet = new ethers.Wallet(cfg.operatorKey, http);
  const factory = new ethers.Contract(cfg.factory, FACTORY_ABI, http);
  return { http, ws, wallet, factory };
}

/// Sends transactions without waiting: the nonce is kept locally and gas is priced ahead, so a copy
/// trade is signed and on its way within a few milliseconds of the target's trade being seen.
class Sender {
  constructor(c, cfg, log) {
    this.c = c; this.cfg = cfg; this.log = log;
    this.nonce = null; this.fee = null; this.lock = Promise.resolve();
  }
  async init() {
    this.nonce = await this.c.http.getTransactionCount(this.c.wallet.address, 'pending');
    await this.refreshFee();
    setInterval(() => this.refreshFee().catch(() => {}), 5000);
  }
  async refreshFee() {
    const b = await this.c.http.getBlock('latest');
    const base = b.baseFeePerGas || 0n;
    // Elysium charges the base fee; twice it covers a jump between blocks.
    this.fee = { maxFeePerGas: base * 2n + 1n, maxPriorityFeePerGas: 0n };
  }
  /// Returns the hash as soon as the node accepts the transaction. The nonce is taken synchronously,
  /// so many copies can be signed and broadcast in parallel without colliding.
  async send(to, data, gasLimit) {
    const nonce = this.nonce++;
    const tx = { to, data, nonce, gasLimit: gasLimit || this.cfg.gasLimit, chainId: this.cfg.chainId, type: 2, value: 0n, ...this.fee };
    try {
      const raw = await this.c.wallet.signTransaction(tx);
      return await this.c.http.send('eth_sendRawTransaction', [raw]);
    } catch (e) {
      // A rejected transaction leaves a gap; read the nonce again so the next one goes through.
      this.nonce = await this.c.http.getTransactionCount(this.c.wallet.address, 'pending').catch(() => this.nonce);
      throw e;
    }
  }
}

function errName(e) {
  const data = e && (e.data || (e.info && e.info.error && e.info.error.data) || (e.error && e.error.data));
  try { return account.parseError(typeof data === 'string' ? data : data && data.data).name; } catch (x) { return (e && (e.shortMessage || e.message)) || 'failed'; }
}

module.exports = { ethers, connect, Sender, pm, account, ACCOUNT_ABI, ERC20_ABI, FACTORY_ABI, errName };
