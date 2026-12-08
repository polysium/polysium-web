// Copy-trading accounts against real Montra and Uniswap v4 pools, on a local fork of Elysium.
// Start a fork first, then: node test/build.js && FORK_RPC=http://127.0.0.1:8549 node test/copy.fork.js
const { ethers } = require('ethers');
const build = require('./build.json');

const RPC = process.env.FORK_RPC || 'http://127.0.0.1:8549';
const PM = '0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1';
const WHYPE = '0xba876237b0f021a6c6d852d6c26e107997cc5e81';
const MONTRA_HOOK = '0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC';
const LAUNCH_HOOK = '0xe0dEF4221b9840a610D4e7d55812a79A6431a8eC';
// SOLVE / HYPE on Montra (native HYPE) and MOTION / WHYPE on a v4 launchpad (wrapped HYPE).
const SOLVE = { currency0: ethers.ZeroAddress, currency1: '0x649607c1d577d9c963e978cbcc7734c16b2320e7', fee: 8388608, tickSpacing: 200, hooks: MONTRA_HOOK };
const MOTION = { currency0: WHYPE, currency1: '0xde38f0e5f6597075ba94401137d279a1037898a7', fee: 8388608, tickSpacing: 200, hooks: LAUNCH_HOOK };

const E = ethers.parseEther, F = ethers.formatEther;
const G = { gasLimit: 3_000_000 };
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m); } };
// Simulates the call first to read the exact custom error, then checks the real transaction also fails.
async function reverts(c, fn, args, name, m) {
  let got = '';
  try { await c[fn].staticCall(...args, G); got = '(no revert)'; }
  catch (e) {
    const data = e.data || (e.info && e.info.error && e.info.error.data) || '';
    try { got = c.interface.parseError(typeof data === 'string' ? data : data.data).name; } catch (x) { got = e.shortMessage || 'unknown'; }
  }
  ok(got === name, m + ' [' + name + (got === name ? '' : ', got ' + got) + ']');
}

(async () => {
  const p = new ethers.JsonRpcProvider(RPC, 99901, { staticNetwork: true });
  const [owner, bot, user, feeTo, stranger] = await Promise.all([0, 1, 2, 3, 4].map(i => p.getSigner(i)));
  const bal = a => p.send('eth_getBalance', [a, 'latest']).then(BigInt);
  const erc = a => new ethers.Contract(a, ['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)'], p);

  console.log('deploy');
  const Fac = new ethers.ContractFactory(build.PolysiumCopyFactory.abi, build.PolysiumCopyFactory.bytecode, owner);
  const fac = await Fac.deploy(await owner.getAddress(), PM, WHYPE, await bot.getAddress(), await feeTo.getAddress(), 50, [MONTRA_HOOK, LAUNCH_HOOK], { gasLimit: 6_000_000 });
  await fac.waitForDeployment();
  const facAddr = await fac.getAddress();
  ok((await fac.feeBps()) === 50n && await fac.hookAllowed(MONTRA_HOOK), 'factory deployed with 0.5% fee and the Montra hook');

  const predicted = await fac.accountFor(await user.getAddress());
  await (await fac.connect(user).createAccount(G)).wait();
  const accAddr = await fac.accountOf(await user.getAddress());
  ok(accAddr === predicted, 'account address matches accountFor');
  const acc = new ethers.Contract(accAddr, build.PolysiumCopyAccount.abi, p);
  await reverts(fac.connect(user), 'createAccount', [], 'Exists', 'one account per user');
  await reverts(acc.connect(stranger), 'initialize', [await stranger.getAddress()], 'BadCallback', 'nobody can re-initialize');

  await (await user.sendTransaction({ to: accAddr, value: E('10'), ...G })).wait();
  ok((await bal(accAddr)) === E('10'), 'deposit 10 HYPE');

  console.log('limits');
  await reverts(acc.connect(bot), 'buy', [SOLVE, E('1'), 0], 'CopyOff', 'bot cannot trade until the user turns copying on');
  await (await acc.connect(user).setCopy(true, E('2'), E('2.5'), G)).wait();
  await reverts(acc.connect(stranger), 'buy', [SOLVE, E('1'), 0], 'NotOperator', 'only the bot can trade');
  await reverts(acc.connect(bot), 'buy', [SOLVE, E('2.5'), 0], 'OverTradeLimit', 'per-trade limit');

  console.log('buy and sell on Montra (native HYPE)');
  const solve = erc(SOLVE.currency1);
  const fee0 = await bal(await feeTo.getAddress());
  await (await acc.connect(bot).buy(SOLVE, E('1'), 1, G)).wait();
  const got = await solve.balanceOf(accAddr);
  ok(got > 0n, 'bought SOLVE: ' + F(got));
  ok((await bal(await feeTo.getAddress())) - fee0 === E('0.005'), 'fee 0.005 HYPE (0.5% of 1)');
  ok((await bal(accAddr)) === E('9'), 'account spent exactly 1 HYPE');
  ok((await acc.leftToday()) === E('1.5'), '1.5 HYPE left today');
  await reverts(acc.connect(bot), 'buy', [SOLVE, E('2'), 1], 'OverDailyLimit', 'daily limit (1 + 2 > 2.5)');
  await reverts(acc.connect(bot), 'buy', [SOLVE, E('0.1'), ethers.MaxUint256], 'TooLittleReceived', 'minimum output is enforced');

  const h0 = await bal(accAddr);
  await (await acc.connect(bot).sell(SOLVE, got, 1, G)).wait();
  const back = (await bal(accAddr)) - h0;
  ok((await solve.balanceOf(accAddr)) === 0n && back > E('0.9'), 'sold all SOLVE back for ' + F(back) + ' HYPE');

  console.log('buy and sell on a v4 launchpad (wrapped HYPE)');
  const motion = erc(MOTION.currency1), w = erc(WHYPE);
  await (await acc.connect(bot).buy(MOTION, E('0.5'), 1, G)).wait();
  const m = await motion.balanceOf(accAddr);
  ok(m > 0n && (await w.balanceOf(accAddr)) === 0n, 'bought MOTION: ' + F(m) + ', no WHYPE left over');
  const h1 = await bal(accAddr);
  await (await acc.connect(bot).sell(MOTION, m, 1, G)).wait();
  ok((await motion.balanceOf(accAddr)) === 0n && (await bal(accAddr)) > h1, 'sold MOTION back to native HYPE: +' + F((await bal(accAddr)) - h1));

  console.log('safety');
  const badHook = { ...SOLVE, hooks: '0x1111111111111111111111111111111111111111' };
  await reverts(acc.connect(bot), 'buy', [badHook, E('0.1'), 1], 'HookNotAllowed', 'pools with other hooks are refused');
  const usdcPool = { currency0: '0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65', currency1: '0xde38f0e5f6597075ba94401137d279a1037898a7', fee: 3000, tickSpacing: 60, hooks: MONTRA_HOOK };
  await reverts(acc.connect(bot), 'buy', [usdcPool, E('0.1'), 1], 'NotHypePool', 'only pools paired with HYPE');
  await reverts(acc.connect(bot), 'withdraw', [ethers.ZeroAddress, 1, await bot.getAddress()], 'NotOwner', 'the bot cannot withdraw');
  await reverts(acc.connect(bot), 'setCopy', [true, E('100'), E('100')], 'NotOwner', 'the bot cannot raise limits');

  await (await fac.connect(owner).setGuardian(await stranger.getAddress(), G)).wait();
  await (await fac.connect(stranger).setPaused(true, G)).wait();
  await reverts(acc.connect(bot), 'buy', [SOLVE, E('0.1'), 1], 'Paused', 'guardian pause stops every bot');
  await reverts(fac.connect(stranger), 'setPaused', [false], 'NotAllowed', 'only the owner can resume');
  const before = await bal(await user.getAddress());
  const all = await bal(accAddr);
  const wtx = await (await acc.connect(user).withdraw(ethers.ZeroAddress, all, await user.getAddress(), G)).wait();
  const gas = wtx.gasUsed * wtx.gasPrice;
  ok((await bal(accAddr)) === 0n && (await bal(await user.getAddress())) === before + all - gas, 'user withdraws everything while paused: ' + F(all) + ' HYPE');

  console.log('delayed changes');
  await reverts(fac.connect(owner), 'queueFee', [await feeTo.getAddress(), 101], 'FeeTooHigh', 'fee can never exceed 1%');
  await (await fac.connect(owner).queueFee(await feeTo.getAddress(), 100, G)).wait();
  await reverts(fac.connect(owner), 'applyFee', [], 'TooEarly', 'fee change waits 2 days');
  await (await fac.connect(owner).queueHook('0x1111111111111111111111111111111111111111', G)).wait();
  await reverts(fac.connect(owner), 'applyHook', ['0x1111111111111111111111111111111111111111'], 'TooEarly', 'new hook waits 2 days');
  await p.send('evm_increaseTime', [2 * 86400 + 1]); await p.send('evm_mine', []);
  await (await fac.connect(owner).applyFee(G)).wait();
  await (await fac.connect(owner).applyHook('0x1111111111111111111111111111111111111111', G)).wait();
  ok((await fac.feeBps()) === 100n && await fac.hookAllowed('0x1111111111111111111111111111111111111111'), 'applied after 2 days');
  await reverts(fac.connect(owner), 'renounceOwnership', [], 'Unrecoverable', 'ownership cannot be renounced');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
