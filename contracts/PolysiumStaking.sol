// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Polysium staking pool
/// @notice Stake one token (HYPE, the native gas token on Elysium, or any ERC-20) and earn one or
/// more reward tokens. Each reward streams per second over its own period, so rewards can run
/// alone or together. HYPE is written as address(0), both as the staked token and as a reward.
/// Pools are created by PolysiumStakingFactory, one per staked token.
/// @dev Accounting follows the Synthetix StakingRewards model, extended to several rewards.
/// The owner can add rewards, fund them, stop them early and take back what was not
/// handed out yet. The owner can never touch staked tokens or rewards users already earned,
/// and withdrawals work even while new stakes are paused.
contract PolysiumStaking is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant HYPE = address(0);
    uint256 public constant MAX_REWARDS = 8;
    uint256 private constant ONE = 1e18;

    struct Reward {
        bool listed;
        uint64 duration;      // seconds a new funding is spread over
        uint64 periodFinish;  // when the current stream ends
        uint64 lastUpdate;
        uint256 rate;         // reward units per second
        uint256 perTokenStored;
        uint256 owed;         // earned by users and not yet claimed
        uint256 idle;         // streamed while nothing was staked: returned to the owner
    }

    /// @notice The token this pool takes. address(0) is HYPE.
    address public immutable stakingToken;

    uint256 public totalStaked;
    mapping(address => uint256) public balanceOf;
    bool public stakingPaused;

    address[] public rewardTokens;
    mapping(address => Reward) public rewardData;
    mapping(address => mapping(address => uint256)) public userPerTokenPaid;
    mapping(address => mapping(address => uint256)) public rewards;

    event Staked(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, address indexed token, uint256 amount);
    event RewardAdded(address indexed token, uint256 duration);
    event RewardFunded(address indexed token, uint256 amount, uint256 rate, uint256 periodFinish);
    event RewardStopped(address indexed token, uint256 returned);
    event DurationChanged(address indexed token, uint256 duration);
    event StakingPaused(bool paused);

    error ZeroAmount();
    error NotListed();
    error AlreadyListed();
    error TooManyRewards();
    error BadDuration();
    error StillRunning();
    error StakingIsPaused();
    error WrongValue();
    error RateTooLow();
    error TransferFailed();
    error Unrecoverable();
    error NoDirectTransfers();

    /// @dev Rebasing tokens and tokens that charge a fee when sent out are not supported as the
    /// staked token: the pool records what it received, and pays back exactly that.
    constructor(address owner_, address stakingToken_) Ownable(owner_) {
        stakingToken = stakingToken_;
    }

    receive() external payable { revert NoDirectTransfers(); }

    // ---------------------------------------------------------------- views

    function rewardCount() external view returns (uint256) { return rewardTokens.length; }

    function getRewardTokens() external view returns (address[] memory) { return rewardTokens; }

    function lastTimeRewardApplicable(address token) public view returns (uint256) {
        uint256 f = rewardData[token].periodFinish;
        return block.timestamp < f ? block.timestamp : f;
    }

    function rewardPerToken(address token) public view returns (uint256) {
        Reward storage r = rewardData[token];
        if (totalStaked == 0) return r.perTokenStored;
        uint256 last = lastTimeRewardApplicable(token);
        if (last <= r.lastUpdate) return r.perTokenStored;
        return r.perTokenStored + (last - r.lastUpdate) * r.rate * ONE / totalStaked;
    }

    function earned(address user, address token) public view returns (uint256) {
        return rewards[user][token] + balanceOf[user] * (rewardPerToken(token) - userPerTokenPaid[user][token]) / ONE;
    }

    /// @notice One call for the website: every reward, its live rate and what the user can claim.
    /// rate is 0 once a stream has ended, so a reward only counts toward APR while it runs.
    function overview(address user) external view returns (
        uint256 staked,
        uint256 total,
        address[] memory tokens,
        uint256[] memory rates,
        uint256[] memory finishes,
        uint256[] memory claimable
    ) {
        uint256 n = rewardTokens.length;
        tokens = rewardTokens;
        rates = new uint256[](n);
        finishes = new uint256[](n);
        claimable = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            Reward storage r = rewardData[tokens[i]];
            rates[i] = block.timestamp < r.periodFinish ? r.rate : 0;
            finishes[i] = r.periodFinish;
            if (user != address(0)) claimable[i] = earned(user, tokens[i]);
        }
        return (user == address(0) ? 0 : balanceOf[user], totalStaked, tokens, rates, finishes, claimable);
    }

    // ---------------------------------------------------------------- accounting

    function _update(address user) internal {
        uint256 n = rewardTokens.length;
        for (uint256 i; i < n; ++i) {
            address token = rewardTokens[i];
            Reward storage r = rewardData[token];
            uint256 last = lastTimeRewardApplicable(token);
            if (last > r.lastUpdate) {
                uint256 streamed = (last - r.lastUpdate) * r.rate;
                if (totalStaked == 0) {
                    r.idle += streamed;
                } else {
                    r.perTokenStored += streamed * ONE / totalStaked;
                    r.owed += streamed;
                }
            }
            r.lastUpdate = uint64(last > r.lastUpdate ? last : r.lastUpdate);
            if (user != address(0)) {
                rewards[user][token] = earned(user, token);
                userPerTokenPaid[user][token] = r.perTokenStored;
            }
        }
    }

    // ---------------------------------------------------------------- users

    /// @notice Stake `amount`. For a HYPE pool send it as msg.value; for a token pool approve it first.
    function stake(uint256 amount) external payable nonReentrant {
        if (stakingPaused) revert StakingIsPaused();
        if (amount == 0) revert ZeroAmount();
        _update(msg.sender);
        uint256 received;
        if (stakingToken == HYPE) {
            if (msg.value != amount) revert WrongValue();
            received = amount;
        } else {
            if (msg.value != 0) revert WrongValue();
            uint256 before = IERC20(stakingToken).balanceOf(address(this));
            IERC20(stakingToken).safeTransferFrom(msg.sender, address(this), amount);
            received = IERC20(stakingToken).balanceOf(address(this)) - before;
            if (received == 0) revert ZeroAmount();
        }
        totalStaked += received;
        balanceOf[msg.sender] += received;
        emit Staked(msg.sender, received);
    }

    function withdraw(uint256 amount) public nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _update(msg.sender);
        balanceOf[msg.sender] -= amount; // reverts on more than staked
        totalStaked -= amount;
        emit Withdrawn(msg.sender, amount);
        _send(stakingToken, msg.sender, amount);
    }

    function getReward() public nonReentrant {
        _update(msg.sender);
        uint256 n = rewardTokens.length;
        for (uint256 i; i < n; ++i) _pay(rewardTokens[i]);
    }

    /// @notice Claim a single reward, so one token can never block the others.
    function claim(address token) external nonReentrant {
        if (!rewardData[token].listed) revert NotListed();
        _update(msg.sender);
        _pay(token);
    }

    function exit() external {
        uint256 b = balanceOf[msg.sender];
        if (b > 0) withdraw(b);
        getReward();
    }

    // ---------------------------------------------------------------- owner

    function addRewardToken(address token, uint256 duration) external onlyOwner {
        if (rewardData[token].listed) revert AlreadyListed();
        if (rewardTokens.length >= MAX_REWARDS) revert TooManyRewards();
        if (duration == 0 || duration > 730 days) revert BadDuration();
        rewardTokens.push(token);
        rewardData[token].listed = true;
        rewardData[token].duration = uint64(duration);
        rewardData[token].lastUpdate = uint64(block.timestamp);
        emit RewardAdded(token, duration);
    }

    function setRewardDuration(address token, uint256 duration) external onlyOwner {
        Reward storage r = rewardData[token];
        if (!r.listed) revert NotListed();
        if (block.timestamp < r.periodFinish) revert StillRunning();
        if (duration == 0 || duration > 730 days) revert BadDuration();
        r.duration = uint64(duration);
        emit DurationChanged(token, duration);
    }

    /// @notice Turn a reward on, or top it up. The amount plus whatever is left of the current
    /// stream is spread over a fresh period of `duration` seconds. For HYPE send it as msg.value.
    function notifyRewardAmount(address token, uint256 amount) external payable onlyOwner nonReentrant {
        Reward storage r = rewardData[token];
        if (!r.listed) revert NotListed();
        if (amount == 0) revert ZeroAmount();
        _update(address(0));
        uint256 received;
        if (token == HYPE) {
            if (msg.value != amount) revert WrongValue();
            received = amount;
        } else {
            if (msg.value != 0) revert WrongValue();
            uint256 before = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
            received = IERC20(token).balanceOf(address(this)) - before;
        }
        uint256 leftover = block.timestamp < r.periodFinish ? (r.periodFinish - block.timestamp) * r.rate : 0;
        uint256 rate = (received + leftover) / r.duration;
        if (rate == 0) revert RateTooLow();
        // Dust lost to rounding stays in the contract and can be taken back with stopReward later.
        r.idle += (received + leftover) - rate * r.duration;
        r.rate = rate;
        r.lastUpdate = uint64(block.timestamp);
        r.periodFinish = uint64(block.timestamp + r.duration);
        emit RewardFunded(token, received, rate, r.periodFinish);
    }

    /// @notice Turn a reward off now. Rewards users already earned stay claimable; the part of
    /// the stream not handed out yet, and anything streamed while nobody staked, goes to the owner.
    function stopReward(address token) external onlyOwner nonReentrant {
        Reward storage r = rewardData[token];
        if (!r.listed) revert NotListed();
        _update(address(0));
        uint256 back = r.idle;
        if (block.timestamp < r.periodFinish) back += (r.periodFinish - block.timestamp) * r.rate;
        r.idle = 0;
        r.rate = 0;
        r.periodFinish = uint64(block.timestamp);
        emit RewardStopped(token, back);
        if (back > 0) _send(token, owner(), back);
    }

    /// @notice Take back what streamed while nothing was staked, without stopping the reward.
    function recoverIdle(address token) external onlyOwner nonReentrant {
        Reward storage r = rewardData[token];
        if (!r.listed) revert NotListed();
        _update(address(0));
        uint256 back = r.idle;
        r.idle = 0;
        emit RewardStopped(token, back);
        if (back > 0) _send(token, owner(), back);
    }

    function setStakingPaused(bool paused) external onlyOwner {
        stakingPaused = paused;
        emit StakingPaused(paused);
    }

    /// @notice Send back a token someone transferred here by mistake. Never the staked token or a reward token.
    function recoverERC20(address token, uint256 amount) external onlyOwner {
        if (token == HYPE || token == stakingToken || rewardData[token].listed) revert Unrecoverable();
        IERC20(token).safeTransfer(owner(), amount);
    }

    function renounceOwnership() public pure override { revert Unrecoverable(); }

    // ---------------------------------------------------------------- internal

    function _pay(address token) internal {
        uint256 amt = rewards[msg.sender][token];
        if (amt == 0) return;
        rewards[msg.sender][token] = 0;
        rewardData[token].owed -= amt;
        emit RewardPaid(msg.sender, token, amt);
        _send(token, msg.sender, amt);
    }

    function _send(address token, address to, uint256 amount) internal {
        if (token == HYPE) {
            (bool ok, ) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }
}
