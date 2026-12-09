// End-to-end test on a local fork of Elysium: a target wallet trades SOLVE on Montra and the bot copies
// it into a user's copy account. Start the fork first (see contracts/hardhat.config.js), build the
// contracts (cd contracts && npm run build), then: node test/fork.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const build = require('../../contracts/test/build.json');
const { main } = require('../src/index');
const { message } = require('../src/api');

const RPC = process.env.FORK_RPC || 'http://127.0.0.1:8549';
const PM = '0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1';
const WHYPE = '0xba876237b0f021a6c6d852d6c26e107997cc5e81';
const MONTRA_HOOK = '0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC';
const LAUNCH_HOOK = '0xe0dEF4221b9840a610D4e7d55812a79A6431a8eC';
const SOLVE = { currency0: ethers.ZeroAddress, currency1: '0x649607c1d577d9c963e978cbcc7734c16b2320e7', fee: 8388608, tickSpacing: 200, hooks: MONTRA_HOOK };
// Hardhat's well-known second test account; only ever used on the local fork.
const BOT_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const PORT = 8791;
const E = ethers.parseEther, F = ethers.formatEther;
const G = { gasLimit: 3_000_000 };

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); }
  return null;
}

(async () => {
  const p = new ethers.JsonRpcProvider(RPC, 99901, { staticNetwork: true });
  const [owner, bot, user, feeTo, target] = await Promise.all([0, 1, 2, 3, 4].map(i => p.getSigner(i)));
  const U = (await user.getAddress()).toLowerCase(), T = await target.getAddress();
  ok(new ethers.Wallet(BOT_KEY).address === await bot.getAddress(), 'bot key matches fork account 1');
  // Read balances with a raw call: ethers reuses an identical request's answer for 250 ms.
  const bal = a => p.send('eth_getBalance', [a, 'latest']).then(BigInt);
  const solve = new ethers.Contract(SOLVE.currency1, ['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)'], p);

  console.log('setup');
  const Fac = new ethers.ContractFactory(build.PolysiumCopyFactory.abi, build.PolysiumCopyFactory.bytecode, owner);
  const fac = await Fac.deploy(await owner.getAddress(), PM, WHYPE, await bot.getAddress(), await feeTo.getAddress(), 80, [MONTRA_HOOK, LAUNCH_HOOK], { gasLimit: 6_000_000 });
  await fac.waitForDeployment();
  ok((await fac.feeBps()) === 80n, 'factory deployed with a 0.8% fee');
  await (await fac.connect(user).createAccount(G)).wait();
  const accAddr = await fac.accountOf(U);
  const acc = new ethers.Contract(accAddr, build.PolysiumCopyAccount.abi, user);
  await (await user.sendTransaction({ to: accAddr, value: E('10'), ...G })).wait();
  await (await acc.setCopy(true, E('2'), E('8'), G)).wait();
  const Sw = new ethers.ContractFactory(build.TestSwapper.abi, build.TestSwapper.bytecode, owner);
  const sw = await Sw.deploy(PM, G); await sw.waitForDeployment();
  const swT = sw.connect(target);
  await (await solve.connect(target).approve(await sw.getAddress(), ethers.MaxUint256, G)).wait();

  console.log('bot');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbot-'));
  const app = await main({ RPC_URL: RPC, CHAIN_ID: '99901', OPERATOR_KEY: BOT_KEY, FACTORY: await fac.getAddress(), DATA_DIR: dir, PORT: String(PORT), POLL_MS: '100', TPSL_MS: '1000', CORS_ORIGIN: 'http://localhost' });
  const t = Math.floor(Date.now() / 1000);
  const auth = t + '.' + await user.signMessage(message(U, t));
  const api = async (method, p2, body, a = auth) => {
    const r = await fetch(`http://127.0.0.1:${PORT}/copy/${U}${p2 || ''}`, { method, headers: { 'content-type': 'application/json', 'x-polysium-auth': a }, body: body && JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  const h = await (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
  ok(h.ok && h.feeBps === 80, 'health reports the 0.8% fee');

  const bad = await api('GET', '', null, t + '.' + await target.signMessage(message(U, t)));
  ok(bad.code === 401, 'someone else\'s signature is refused');
  const stale = await api('GET', '', null, (t - 8 * 86400) + '.' + await user.signMessage(message(U, t - 8 * 86400)));
  ok(stale.code === 401, 'a signature older than 7 days is refused');
  const r0 = await api('POST', '', { follows: [{ wallet: 'nope', buy: 1 }] });
  ok(r0.code === 400, 'bad settings are refused');
  const set = s => api('POST', '', s);
  const r1 = await set({ follows: [{ wallet: T, buy: '1', slippage: 30 }] });
  ok(r1.code === 200 && r1.j.account === accAddr && r1.j.settings.follows[0].wallet === T, 'follow a wallet');

  console.log('copy a buy');
  const fee0 = await bal(await feeTo.getAddress());
  await (await swT.swap(SOLVE, true, E('0.5'), { value: E('0.5'), ...G })).wait();
  const got = await until(async () => { const b = await solve.balanceOf(accAddr); return b > 0n && b; });
  ok(!!got, 'account bought SOLVE after the target did: ' + (got ? F(got) : 0));
  ok((await bal(await feeTo.getAddress())) - fee0 === E('0.008'), 'fee 0.008 HYPE on a 1 HYPE copy');
  ok((await bal(accAddr)) === E('9'), 'account spent 1 HYPE');
  let v = await until(async () => { const r = await api('GET'); return r.j.positions.length && r.j.trades[0].status === 'ok' && r.j; });
  ok(v && v.positions[0].token === SOLVE.currency1 && v.positions[0].cost === E('1').toString() && v.positions[0].tokens === got.toString(), 'position recorded with its cost');
  ok(v && v.trades[0].kind === 'buy' && v.trades[0].target === T && v.trades[0].fee === E('0.008').toString(), 'trade recorded');

  console.log('copy a partial sell, then the rest');
  const tHeld = await solve.balanceOf(T);
  await (await swT.swap(SOLVE, false, tHeld / 2n, G)).wait();
  const half = await until(async () => { const b = await solve.balanceOf(accAddr); return b < got && b; });
  ok(half && half > (got * 45n) / 100n && half < (got * 55n) / 100n, 'sold about half: ' + (half ? F(half) : '?') + ' left');
  await sleep(500);
  await (await swT.swap(SOLVE, false, await solve.balanceOf(T), G)).wait();
  ok(await until(async () => (await solve.balanceOf(accAddr)) === 0n), 'sold the rest when the target sold out');
  v = await until(async () => { const r = await api('GET'); return !r.j.positions.length && r.j; });
  ok(!!v, 'position closed');
  ok(v && v.trades.filter(x => x.kind === 'sell' && x.status === 'ok').length === 2, 'two sells recorded');

  console.log('limits');
  await (await acc.setCopy(true, E('0.5'), E('8'), G)).wait();
  await api('GET'); // the site reloads the account after a change, which refreshes the bot's copy
  await (await swT.swap(SOLVE, true, E('0.2'), { value: E('0.2'), ...G })).wait();
  v = await until(async () => { const r = await api('GET'); return r.j.trades[0].status === 'skipped' && r.j; });
  ok(v && v.trades[0].reason === 'Over your per-trade limit', 'over the per-trade limit: skipped, nothing sent');
  ok((await solve.balanceOf(accAddr)) === 0n, 'nothing bought');
  await (await acc.setCopy(true, E('2'), E('8'), G)).wait();
  await api('GET');
  await (await solve.connect(target).approve(await sw.getAddress(), ethers.MaxUint256, G)).wait();

  console.log('stop-loss');
  await set({ follows: [{ wallet: T, buy: '1', sells: false, slippage: 30 }], sl: 0.5 });
  const tSl = Date.now();
  await (await swT.swap(SOLVE, true, E('0.2'), { value: E('0.2'), ...G })).wait();
  ok(await until(async () => (await api('GET')).j.trades.find(x => x.kind === 'buy' && x.status === 'ok' && x.t >= tSl)), 'bought');
  // After the fee and the pool fee the position is worth less than it cost, so a 0.5% stop sells it.
  ok(await until(async () => (await solve.balanceOf(accAddr)) === 0n), 'stop-loss sold it');
  v = await until(async () => { const r = await api('GET'); return r.j.trades.find(x => x.kind === 'sl' && x.status === 'ok') && r.j; });
  ok(!!v, 'stop-loss trade recorded');

  console.log('sell now');
  await set({ follows: [{ wallet: T, buy: '1', sells: false }] });
  await (await swT.swap(SOLVE, true, E('0.2'), { value: E('0.2'), ...G })).wait();
  v = await until(async () => { const r = await api('GET'); return r.j.positions.length && r.j.trades[0].status === 'ok' && r.j; });
  ok(!!v, 'bought');
  await sleep(1500);
  v = (await api('GET')).j;
  ok(v.positions[0].value && BigInt(v.positions[0].value) < E('1') && BigInt(v.positions[0].value) > E('0.9'), 'position valued: ' + (v.positions[0].value && F(v.positions[0].value)) + ' HYPE');
  const s = await api('POST', '/sell', { token: SOLVE.currency1 });
  ok(s.code === 200, 'sell request accepted');
  ok(await until(async () => (await solve.balanceOf(accAddr)) === 0n), 'sold');

  console.log('token not paired with HYPE');
  // HYPE -> KNTQ in a plain v4 pool with no launchpad hook: the account can't trade it, so it's shown as skipped.
  const KNTQ = { currency0: ethers.ZeroAddress, currency1: '0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0', fee: 3000, tickSpacing: 60, hooks: ethers.ZeroAddress };
  await (await swT.swap(KNTQ, true, E('0.1'), { value: E('0.1'), ...G })).wait();
  v = await until(async () => { const r = await api('GET'); return r.j.trades[0].kind === 'trade' && r.j; });
  ok(v && v.trades[0].status === 'skipped' && /paired with HYPE/.test(v.trades[0].reason) && v.trades[0].tx, 'shown as skipped with the reason');

  console.log('follow off');
  await set({ follows: [{ wallet: T, buy: '1', on: false }] });
  await (await swT.swap(SOLVE, true, E('0.2'), { value: E('0.2'), ...G })).wait();
  await sleep(2000);
  ok((await solve.balanceOf(accAddr)) === 0n, 'a paused follow copies nothing');

  console.log('withdraw still works');
  const left = await bal(accAddr);
  await (await acc.withdraw(ethers.ZeroAddress, left, U, G)).wait();
  ok((await bal(accAddr)) === 0n, 'user withdrew ' + F(left) + ' HYPE');

  console.log(`\n${pass} passed, ${fail} failed`);
  app.users.flush();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
