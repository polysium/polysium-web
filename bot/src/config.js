// Settings come from environment variables, so the operator key never sits in a file in the repo.
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

function load(env = process.env) {
  const cfg = {
    rpc: env.RPC_URL || 'https://rpc.elysium.kinetiq.xyz',
    chainId: num(env.CHAIN_ID, 99901),
    // MetaMask exports the key without 0x; accept both, and ignore stray spaces.
    operatorKey: env.OPERATOR_KEY ? (k => (k.startsWith('0x') ? k : '0x' + k))(env.OPERATOR_KEY.trim()) : '',
    factory: env.FACTORY,
    poolManager: env.POOL_MANAGER || '0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1',
    whype: env.WHYPE || '0xba876237b0f021a6c6d852d6c26e107997cc5e81',
    dataDir: env.DATA_DIR || './data',
    port: num(env.PORT, 8080),
    cors: (env.CORS_ORIGIN || 'https://polysium.com').split(',').map(s => s.trim()).filter(Boolean),
    gasLimit: BigInt(env.GAS_LIMIT || 700000),
    pollMs: num(env.POLL_MS, 250),
    // Trades older than this many blocks are not copied (Elysium makes about 10 blocks a second).
    maxLag: num(env.MAX_LAG_BLOCKS, 100),
    tpslMs: num(env.TPSL_MS, 15000),
    maxFollows: num(env.MAX_FOLLOWS, 20)
  };
  const missing = ['operatorKey', 'factory'].filter(k => !cfg[k]);
  if (missing.length) throw new Error('Missing env: ' + missing.map(k => ({ operatorKey: 'OPERATOR_KEY', factory: 'FACTORY' })[k]).join(', '));
  return cfg;
}

module.exports = { load };
