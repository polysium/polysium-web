// Polysium copy-trading bot. Run: node src/index.js (settings in env, see README).
const { load } = require('./config');
const { connect, Sender } = require('./chain');
const { Store } = require('./store');
const { Pools } = require('./pools');
const { Engine } = require('./engine');
const { serve } = require('./api');

const log = (...a) => console.log(new Date().toISOString(), ...a);

async function main(env) {
  const cfg = load(env);
  const c = connect(cfg);
  const op = await c.factory.operator();
  if (op.toLowerCase() !== c.wallet.address.toLowerCase()) {
    log(`warning: this key is ${c.wallet.address}, but the factory's bot is ${op}. Trades will fail until the factory owner calls setOperator.`);
  }
  const users = new Store(cfg.dataDir, 'users.json', { users: {} });
  const pools = new Pools(c, cfg, new Store(cfg.dataDir, 'pools.json', {}), log);
  const sender = new Sender(c, cfg, log);
  await sender.init();
  const engine = new Engine(c, cfg, users, pools, sender, log);
  await engine.start();
  const srv = serve(cfg, c, users, engine, pools, log);
  log('bot', c.wallet.address, 'factory', cfg.factory, 'from block', engine.head);
  const stop = () => { users.flush(); pools.store.flush(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  return { cfg, c, users, pools, engine, srv };
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { main };
