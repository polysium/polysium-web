// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey, SwapParams, IPoolManager} from "../PolysiumCopyAccount.sol";

/// @dev Test only: lets a wallet swap native HYPE <-> token in a v4 pool, the way a trader on Montra would.
/// The bot sees the trade as coming from the wallet that called it.
contract TestSwapper {
    IPoolManager public immutable pm;
    address private caller;

    constructor(address pm_) { pm = IPoolManager(pm_); }

    receive() external payable {}

    function swap(PoolKey calldata key, bool buy, uint256 amountIn) external payable {
        caller = msg.sender;
        if (!buy) IERC20(key.currency1).transferFrom(msg.sender, address(this), amountIn);
        pm.unlock(abi.encode(key, buy, amountIn));
        caller = address(0);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm));
        (PoolKey memory key, bool buy, uint256 amountIn) = abi.decode(data, (PoolKey, bool, uint256));
        int256 d = pm.swap(key, SwapParams(buy, -int256(amountIn), buy ? 4295128740 : 1461446703485210103287273052203988822378723970341), "");
        int128 d0 = int128(d >> 128);
        int128 d1 = int128(d);
        if (buy) {
            pm.settle{value: uint256(uint128(-d0))}();
            pm.take(key.currency1, caller, uint256(uint128(d1)));
            uint256 left = address(this).balance;
            if (left > 0) payable(caller).transfer(left);
        } else {
            pm.sync(key.currency1);
            IERC20(key.currency1).transfer(address(pm), uint256(uint128(-d1)));
            pm.settle();
            pm.take(address(0), caller, uint256(uint128(d0)));
        }
        return "";
    }
}
