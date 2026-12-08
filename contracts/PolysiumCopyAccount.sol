// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @dev Uniswap v4 types, kept to what this contract calls. Montra pools are v4 pools with Montra's hook.
struct PoolKey {
    address currency0;   // address(0) is native HYPE
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified; // negative: exact input
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256 delta);
    function sync(address currency) external;
    function settle() external payable returns (uint256);
    function take(address currency, address to, uint256 amount) external;
}

interface IWHYPE {
    function deposit() external payable;
    function withdraw(uint256) external;
}

interface ICopyFactory {
    function operator() external view returns (address);
    function paused() external view returns (bool);
    function hookAllowed(address hooks) external view returns (bool);
    function feeTo() external view returns (address);
    function feeBps() external view returns (uint16);
}

/// @title Polysium copy-trading account
/// @notice One account per user. The user deposits HYPE and sets limits; Polysium's bot can then
/// buy and sell tokens for the account, copying the wallets the user picked.
/// The bot can only swap against HYPE in approved Uniswap v4 pools (Montra and other launchpads),
/// and everything it buys or sells comes back to this account. It can never withdraw.
/// Only the owner can withdraw, at any time, even while copying is paused.
/// @dev Deployed once as an implementation; users get minimal clones from PolysiumCopyFactory.
contract PolysiumCopyAccount is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint160 private constant MIN_PRICE = 4295128739 + 1;
    uint160 private constant MAX_PRICE = 1461446703485210103287273052203988822378723970342 - 1;

    IPoolManager public immutable poolManager;
    address public immutable whype;
    ICopyFactory public immutable factory;

    address public owner;
    bool public copyOn;
    uint128 public maxPerTrade; // most HYPE one buy may spend
    uint128 public dailyLimit;  // most HYPE buys may spend per UTC day
    uint64 public day;
    uint128 public spentToday;
    bool private swapping;

    event CopySettings(bool on, uint256 maxPerTrade, uint256 dailyLimit);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event Bought(bytes32 indexed poolId, address indexed token, uint256 hypeIn, uint256 tokensOut, uint256 fee);
    event Sold(bytes32 indexed poolId, address indexed token, uint256 tokensIn, uint256 hypeOut, uint256 fee);

    error NotOwner();
    error NotOperator();
    error CopyOff();
    error Paused();
    error AlreadyInitialized();
    error HookNotAllowed();
    error NotHypePool();
    error OverTradeLimit();
    error OverDailyLimit();
    error TooLittleReceived();
    error BadCallback();
    error BadDelta();
    error TransferFailed();
    error ZeroAmount();

    constructor(address poolManager_, address whype_, address factory_) {
        poolManager = IPoolManager(poolManager_);
        whype = whype_;
        factory = ICopyFactory(factory_);
        owner = address(0xdead); // the implementation itself is never used as an account
    }

    function initialize(address owner_) external {
        if (msg.sender != address(factory)) revert BadCallback();
        if (owner != address(0)) revert AlreadyInitialized();
        owner = owner_;
    }

    /// @notice Deposits: send HYPE straight to the account.
    receive() external payable {}

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != factory.operator()) revert NotOperator();
        if (factory.paused()) revert Paused();
        if (!copyOn) revert CopyOff();
        _;
    }

    // ---------------------------------------------------------------- owner

    /// @notice Turn copying on or off and set how much HYPE the bot may spend.
    function setCopy(bool on, uint128 perTrade, uint128 perDay) external onlyOwner {
        copyOn = on;
        maxPerTrade = perTrade;
        dailyLimit = perDay;
        emit CopySettings(on, perTrade, perDay);
    }

    /// @notice Withdraw HYPE (token = address(0)) or any token. Works at any time.
    function withdraw(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
        emit Withdrawn(token, to, amount);
    }

    /// @notice How much HYPE the bot can still spend today.
    function leftToday() external view returns (uint256) {
        uint64 today = uint64(block.timestamp / 1 days);
        uint256 spent = today == day ? spentToday : 0;
        return dailyLimit > spent ? dailyLimit - spent : 0;
    }

    // ---------------------------------------------------------------- bot

    /// @notice Buy the pool's token with `hypeIn` HYPE (fee included).
    function buy(PoolKey calldata key, uint256 hypeIn, uint256 minOut) external onlyOperator nonReentrant returns (uint256 out) {
        if (hypeIn == 0) revert ZeroAmount();
        (bool hypeIs0, bool wrapped, address token) = _sides(key);
        if (hypeIn > maxPerTrade) revert OverTradeLimit();
        uint64 today = uint64(block.timestamp / 1 days);
        uint256 spent = (today == day ? spentToday : 0) + hypeIn;
        if (spent > dailyLimit) revert OverDailyLimit();
        day = today;
        spentToday = uint128(spent);

        uint256 fee = hypeIn * factory.feeBps() / 10_000;
        if (fee > 0) _sendHype(factory.feeTo(), fee);
        uint256 amount = hypeIn - fee;
        if (wrapped) IWHYPE(whype).deposit{value: amount}();

        uint256 before = IERC20(token).balanceOf(address(this));
        _swap(key, hypeIs0, amount);
        out = IERC20(token).balanceOf(address(this)) - before;
        if (out < minOut || out == 0) revert TooLittleReceived();
        emit Bought(_id(key), token, hypeIn, out, fee);
    }

    /// @notice Sell `tokensIn` of the pool's token for HYPE; the fee comes out of the HYPE received.
    function sell(PoolKey calldata key, uint256 tokensIn, uint256 minHypeOut) external onlyOperator nonReentrant returns (uint256 hypeOut) {
        if (tokensIn == 0) revert ZeroAmount();
        (bool hypeIs0, bool wrapped, address token) = _sides(key);

        uint256 before = wrapped ? IERC20(whype).balanceOf(address(this)) : address(this).balance;
        _swap(key, !hypeIs0, tokensIn);
        uint256 got;
        if (wrapped) {
            got = IERC20(whype).balanceOf(address(this)) - before;
            IWHYPE(whype).withdraw(got);
        } else {
            got = address(this).balance - before;
        }
        uint256 fee = got * factory.feeBps() / 10_000;
        if (fee > 0) _sendHype(factory.feeTo(), fee);
        hypeOut = got - fee;
        if (hypeOut < minHypeOut || hypeOut == 0) revert TooLittleReceived();
        emit Sold(_id(key), token, tokensIn, hypeOut, fee);
    }

    // ---------------------------------------------------------------- Uniswap v4

    function _swap(PoolKey calldata key, bool zeroForOne, uint256 amountIn) internal {
        swapping = true;
        poolManager.unlock(abi.encode(key, zeroForOne, amountIn));
        swapping = false;
    }

    /// @dev Called by the PoolManager during unlock. Pays at most `amountIn` and takes the output to this account.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || !swapping) revert BadCallback();
        (PoolKey memory key, bool zeroForOne, uint256 amountIn) = abi.decode(data, (PoolKey, bool, uint256));
        int256 delta = poolManager.swap(
            key,
            SwapParams(zeroForOne, -int256(amountIn), zeroForOne ? MIN_PRICE : MAX_PRICE),
            ""
        );
        int128 d0 = int128(delta >> 128);
        int128 d1 = int128(delta);
        (int128 dIn, int128 dOut) = zeroForOne ? (d0, d1) : (d1, d0);
        (address cIn, address cOut) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        if (dIn > 0 || dOut < 0) revert BadDelta();
        uint256 owe = uint256(uint128(-dIn));
        if (owe > amountIn) revert BadDelta();

        if (owe > 0) {
            if (cIn == address(0)) {
                poolManager.settle{value: owe}();
            } else {
                poolManager.sync(cIn);
                IERC20(cIn).safeTransfer(address(poolManager), owe);
                poolManager.settle();
            }
        }
        uint256 out = uint256(uint128(dOut));
        if (out > 0) poolManager.take(cOut, address(this), out);
        return "";
    }

    // ---------------------------------------------------------------- internal

    /// @dev The pool must pair a token with HYPE (native or wrapped) and use an approved hook.
    function _sides(PoolKey calldata key) internal view returns (bool hypeIs0, bool wrapped, address token) {
        if (!factory.hookAllowed(key.hooks)) revert HookNotAllowed();
        if (key.currency0 == address(0)) return (true, false, key.currency1);
        if (key.currency0 == whype) return (true, true, key.currency1);
        if (key.currency1 == whype) return (false, true, key.currency0);
        revert NotHypePool();
    }

    function _sendHype(address to, uint256 amount) internal {
        (bool ok, ) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _id(PoolKey calldata key) internal pure returns (bytes32) {
        return keccak256(abi.encode(key));
    }
}
