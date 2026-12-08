// Local fork of Elysium for the copy-trading tests. Uniswap v4 needs Cancun, which ganache lacks.
module.exports = {
  networks: {
    hardhat: {
      chainId: 99901,
      hardfork: "cancun",
      forking: { url: "https://rpc.elysium.kinetiq.xyz" },
      chains: { 99901: { hardforkHistory: { cancun: 0 } } },
      accounts: { count: 5, accountsBalance: "1000000000000000000000" },
      mining: { auto: true }
    }
  }
};
