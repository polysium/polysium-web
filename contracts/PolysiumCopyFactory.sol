// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {PolysiumCopyAccount} from "./PolysiumCopyAccount.sol";

/// @title Polysium copy-trading factory
/// @notice Creates one copy-trading account per user and holds the settings every account reads:
/// the bot's address, the approved pool hooks and the fee.
/// @dev Changes that could cost users money (a new hook, a higher fee) wait 2 days, so users can
/// withdraw first. Changes that only reduce risk (pausing, removing a hook, replacing a leaked bot
/// key) take effect at once.
contract PolysiumCopyFactory is Ownable2Step {
    uint256 public constant DELAY = 2 days;
    uint16 public constant MAX_FEE_BPS = 100; // 1%

    address public immutable implementation;

    address public operator;
    address public guardian;
    bool public paused;

    address public feeTo;
    uint16 public feeBps;

    mapping(address => bool) public hookAllowed;
    mapping(address => address) public accountOf;

    mapping(address => uint256) public hookEta;
    struct PendingFee { address to; uint16 bps; uint64 eta; }
    PendingFee public pendingFee;

    event AccountCreated(address indexed user, address account);
    event OperatorSet(address operator);
    event GuardianSet(address guardian);
    event PausedSet(bool paused);
    event HookQueued(address hooks, uint256 eta);
    event HookSet(address hooks, bool allowed);
    event FeeQueued(address to, uint16 bps, uint256 eta);
    event FeeSet(address to, uint16 bps);

    error NotAllowed();
    error TooEarly();
    error FeeTooHigh();
    error Exists();
    error Unrecoverable();

    constructor(
        address owner_,
        address poolManager,
        address whype,
        address operator_,
        address feeTo_,
        uint16 feeBps_,
        address[] memory hooks
    ) Ownable(owner_) {
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        implementation = address(new PolysiumCopyAccount(poolManager, whype, address(this)));
        operator = operator_;
        feeTo = feeTo_;
        feeBps = feeBps_;
        for (uint256 i; i < hooks.length; ++i) {
            hookAllowed[hooks[i]] = true;
            emit HookSet(hooks[i], true);
        }
        emit OperatorSet(operator_);
        emit FeeSet(feeTo_, feeBps_);
    }

    // ---------------------------------------------------------------- users

    /// @notice Create your copy-trading account. Its address is fixed per user (see accountFor).
    function createAccount() external returns (address account) {
        if (accountOf[msg.sender] != address(0)) revert Exists();
        account = Clones.cloneDeterministic(implementation, bytes32(uint256(uint160(msg.sender))));
        PolysiumCopyAccount(payable(account)).initialize(msg.sender);
        accountOf[msg.sender] = account;
        emit AccountCreated(msg.sender, account);
    }

    function accountFor(address user) external view returns (address) {
        return Clones.predictDeterministicAddress(implementation, bytes32(uint256(uint160(user))));
    }

    // ---------------------------------------------------------------- safety switches (take effect at once)

    function setOperator(address operator_) external onlyOwner {
        operator = operator_;
        emit OperatorSet(operator_);
    }

    function setGuardian(address guardian_) external onlyOwner {
        guardian = guardian_;
        emit GuardianSet(guardian_);
    }

    /// @notice The owner or the guardian can pause every bot at once. Only the owner can resume.
    function setPaused(bool paused_) external {
        if (msg.sender != owner() && !(paused_ && msg.sender == guardian)) revert NotAllowed();
        paused = paused_;
        emit PausedSet(paused_);
    }

    function removeHook(address hooks) external onlyOwner {
        hookAllowed[hooks] = false;
        hookEta[hooks] = 0;
        emit HookSet(hooks, false);
    }

    // ---------------------------------------------------------------- delayed changes

    function queueHook(address hooks) external onlyOwner {
        uint256 eta = block.timestamp + DELAY;
        hookEta[hooks] = eta;
        emit HookQueued(hooks, eta);
    }

    function applyHook(address hooks) external onlyOwner {
        uint256 eta = hookEta[hooks];
        if (eta == 0 || block.timestamp < eta) revert TooEarly();
        hookEta[hooks] = 0;
        hookAllowed[hooks] = true;
        emit HookSet(hooks, true);
    }

    function queueFee(address to, uint16 bps) external onlyOwner {
        if (bps > MAX_FEE_BPS) revert FeeTooHigh();
        uint64 eta = uint64(block.timestamp + DELAY);
        pendingFee = PendingFee(to, bps, eta);
        emit FeeQueued(to, bps, eta);
    }

    function applyFee() external onlyOwner {
        PendingFee memory p = pendingFee;
        if (p.eta == 0 || block.timestamp < p.eta) revert TooEarly();
        delete pendingFee;
        feeTo = p.to;
        feeBps = p.bps;
        emit FeeSet(p.to, p.bps);
    }

    function renounceOwnership() public pure override { revert Unrecoverable(); }
}
