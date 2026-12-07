// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {PolysiumStaking} from "./PolysiumStaking.sol";

/// @title Polysium staking pools
/// @notice Creates one staking pool per token and keeps the list the website reads.
/// Each new pool is owned by this factory's owner, who then adds and funds its rewards.
contract PolysiumStakingFactory is Ownable2Step {
    address[] internal _pools;
    /// @notice Pool for a staked token. address(0) is HYPE.
    mapping(address => address) public poolOf;

    event PoolCreated(address indexed token, address pool);

    error PoolExists();
    error NotAToken();

    constructor(address owner_) Ownable(owner_) {}

    function createPool(address token) external onlyOwner returns (address pool) {
        if (poolOf[token] != address(0)) revert PoolExists();
        if (token != address(0) && token.code.length == 0) revert NotAToken();
        pool = address(new PolysiumStaking(owner(), token));
        _pools.push(pool);
        poolOf[token] = pool;
        emit PoolCreated(token, pool);
    }

    function pools() external view returns (address[] memory) { return _pools; }

    function poolCount() external view returns (uint256) { return _pools.length; }

    function renounceOwnership() public pure override { revert(); }
}
