// Can anyone create a new pool with Montra's or the launchpad's hook? If not, the bot can only
// trade in pools those launchpads created, so a leaked bot key can't route trades through a fake pool.
const { ethers } = require('ethers');
const RPC = process.env.FORK_RPC || 'http://127.0.0.1:8549';
const PM = '0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1';
const HOOKS = { Montra: '0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC', Launchpad: '0xe0dEF4221b9840a610D4e7d55812a79A6431a8eC' };
const SOLVE = '0x649607c1d577d9c963e978cbcc7734c16b2320e7';
(async () => {
  const p = new ethers.JsonRpcProvider(RPC, 99901, { staticNetwork: true });
  const who = await p.getSigner(4);
  const pm = new ethers.Contract(PM, ['function initialize((address,address,uint24,int24,address) key, uint160 sqrtPriceX96) returns (int24)'], who);
  for (const [name, hook] of Object.entries(HOOKS)) {
    for (const [fee, ts] of [[8388608, 200], [3000, 60], [10000, 200]]) {
      // A fresh pool for an existing token, at a price far from the market.
      const key = [ethers.ZeroAddress, SOLVE, fee, ts, hook];
      try { await pm.initialize.staticCall(key, 2n ** 96n); console.log(name, fee, ts, '-> ANYONE CAN CREATE'); }
      catch (e) { console.log(name, fee, ts, '-> refused', (e.shortMessage || '').slice(0, 60), (e.data || '').slice(0, 10)); }
    }
  }
})();
