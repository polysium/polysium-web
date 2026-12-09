// Project settings. Change the brand name and fill the Elysium values here;
// every page reads from this file.
window.APP_CONFIG = {
  brand: "Polysium",

  links: {
    x: "#",          // https://x.com/<handle>
    telegram: "#",   // https://t.me/<group>
    docs: "/docs",
    github: "https://github.com/polysium/polysium-web",
    appStore: "",    // leave empty until the iOS app is live
    playStore: ""    // leave empty until the Android app is live
  },

  // Token. Leave contract empty until launch on Montra.
  token: {
    symbol: "TBA",
    contract: ""
  },

  // Elysium network. Chain ID 99901 confirmed via eth_chainId on the Kinetiq RPC.
  elysium: {
    chainId: 99901,
    name: "Elysium",
    rpcUrl: "https://rpc.elysium.kinetiq.xyz",
    explorer: "https://elyscan.live",
    feeReceiver: "0x9a0f25965a960826c184943e88731b21438df737", // wallet that receives the swap fee; swaps carry no fee while empty
    feeBps: 2        // 2 = 0.02% of the amount received
  },

  hyperliquid: {
    api: "https://api.hyperliquid.xyz/info",
    builderAddress: "0x9a0f25965a960826c184943e88731b21438df737", // wallet that receives the 0.02% fee; orders carry no fee while empty
    builderFeeTenthsBp: 20 // 20 = 0.02% per trade
  },

  // Staking on Elysium (contracts/PolysiumStakingFactory.sol): one pool per token, rewards in HYPE
  // and, once token.contract is set, the Polysium token. The Stake tab shows "Soon" until factory
  // is filled. Only the owner wallet sees the deploy button and the pool and reward controls.
  staking: {
    factory: "0xffbd87d8469d83f61878037ed636e2fbc9a1f91a",
    owner: "0x9a0f25965a960826c184943e88731b21438df737"
  },

  // Copy trading on Elysium. Shows "Soon" until both are set: the factory address and the bot's
  // HTTPS URL (see bot/README.md).
  copy: {
    factory: "0x6fe07983b08e94f41c489db11beecd3727c87285",
    bot: "https://polysium-web-production.up.railway.app",
    feeBps: 80
  },

  // Predict mode (Polymarket). Orders carry no Polysium fee while builderCode is empty.
  polymarket: {
    builderCode: "0x28cf2e1c49043cad25a70695002ee19a3f29570cf171397ec26b59d9a0ebb365", // bytes32 code from polymarket.com → Settings → Builders
    builderTakerBps: 0  // shown to users; must match the taker rate set on the builder profile
  }
};
