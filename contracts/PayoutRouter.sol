// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title PayoutRouter (the on-chain half of a Mandate)
/// @notice A policy gate that lets an owner's wallet hand a *narrow* payout authority to an agent.
///
/// Why it exists: an Altana session key can be limited to "these contracts / these methods / this much per day"
/// but cannot say "only to these recipients". The owner's wallet therefore only allows its session key to call
/// `release`, `pay` and `payBatch` on this router, and this router enforces, per owner:
///   - who may be paid (payee allowlist),
///   - how much per payout and per UTC day, per token (payout limits and, separately, release limits),
///   - where released funds may go (a single owner-chosen `desk` address),
///   - an expiry, a pause switch, and one-time payment references (idempotency).
///
/// The router never holds funds. It pulls with `transferFrom` from the caller (the owner's wallet), so the owner
/// approves this contract for exactly the tokens and amounts they accept. Everything is namespaced by `msg.sender`:
/// one deployment serves every owner and there is no admin, no upgrade path and no fee.
///
/// Trust note: the config functions (`configure`, `setPayee(s)`, `set*Limit`, `setPaused`) are called by the
/// owner's wallet itself. On Altana the session key is created WITHOUT those signatures in its call allowlist, so a
/// session key cannot reach them (this is asserted in scripts/altana-smoke.ts on testnet).
contract PayoutRouter {
    struct Policy {
        address desk; // the only address `release` can send to
        uint64 expiresAt; // 0 = never configured
        bool paused;
    }

    struct Limit {
        uint128 perTxMax; // token base units
        uint128 dailyMax; // token base units per UTC day; 0 = token not allowed
    }

    mapping(address owner => Policy) public policy;
    mapping(address owner => mapping(address payee => bool)) public isPayee;
    mapping(address owner => mapping(address token => Limit)) public payLimit;
    mapping(address owner => mapping(address token => Limit)) public releaseLimit;
    mapping(address owner => mapping(address token => mapping(uint256 day => uint256))) public paySpent;
    mapping(address owner => mapping(address token => mapping(uint256 day => uint256))) public releaseSpent;
    mapping(address owner => mapping(bytes32 ref => bool)) public refUsed;

    event PolicySet(address indexed owner, address indexed desk, uint64 expiresAt);
    event PausedSet(address indexed owner, bool paused);
    event PayeeSet(address indexed owner, address indexed payee, bool allowed);
    event PayLimitSet(address indexed owner, address indexed token, uint128 perTxMax, uint128 dailyMax);
    event ReleaseLimitSet(address indexed owner, address indexed token, uint128 perTxMax, uint128 dailyMax);
    event Released(address indexed owner, address indexed desk, address indexed token, uint256 amount, bytes32 ref);
    event Paid(address indexed owner, address indexed payee, address indexed token, uint256 amount, bytes32 ref);

    error ZeroAddress();
    error ZeroAmount();
    error NotConfigured();
    error Expired();
    error PausedByOwner();
    error NotPayee(address payee);
    error TokenNotAllowed(address token);
    error OverPerTxLimit(uint256 amount, uint256 max);
    error OverDailyLimit(uint256 usedAfter, uint256 max);
    error RefAlreadyUsed(bytes32 ref);
    error InvalidLimit();
    error LengthMismatch();
    error TransferFailed();

    // ------------------------------------------------------------------ owner configuration

    /// @notice Set (or change) the desk address and the mandate expiry. Does not change the pause flag.
    function configure(address desk, uint64 expiresAt) external {
        if (desk == address(0)) revert ZeroAddress();
        if (expiresAt <= block.timestamp) revert Expired();
        Policy storage p = policy[msg.sender];
        p.desk = desk;
        p.expiresAt = expiresAt;
        emit PolicySet(msg.sender, desk, expiresAt);
    }

    /// @notice Stop (true) or resume (false) every release and payout for the caller. Takes effect immediately.
    function setPaused(bool paused) external {
        policy[msg.sender].paused = paused;
        emit PausedSet(msg.sender, paused);
    }

    function setPayee(address payee, bool allowed) external {
        _setPayee(payee, allowed);
    }

    function setPayees(address[] calldata payees, bool allowed) external {
        for (uint256 i; i < payees.length; ++i) _setPayee(payees[i], allowed);
    }

    /// @notice Limits for payouts of `token` to payees. `dailyMax == 0` removes the token (payouts of it revert).
    function setPayLimit(address token, uint128 perTxMax, uint128 dailyMax) external {
        _checkLimit(perTxMax, dailyMax);
        payLimit[msg.sender][token] = Limit(perTxMax, dailyMax);
        emit PayLimitSet(msg.sender, token, perTxMax, dailyMax);
    }

    /// @notice Limits for releasing `token` from the owner to the desk. `dailyMax == 0` removes the token.
    function setReleaseLimit(address token, uint128 perTxMax, uint128 dailyMax) external {
        _checkLimit(perTxMax, dailyMax);
        releaseLimit[msg.sender][token] = Limit(perTxMax, dailyMax);
        emit ReleaseLimitSet(msg.sender, token, perTxMax, dailyMax);
    }

    // ------------------------------------------------------------------ agent actions (called by the owner's wallet)

    /// @notice Move `amount` of `token` from the owner to the owner's desk (for conversion), within release limits.
    function release(address token, uint256 amount, bytes32 ref) external {
        address owner = msg.sender;
        Policy memory p = _active(owner);
        if (amount == 0) revert ZeroAmount();
        _useRef(owner, ref);
        _spend(releaseLimit[owner][token], releaseSpent[owner][token], token, amount);
        _transferFrom(token, owner, p.desk, amount);
        emit Released(owner, p.desk, token, amount, ref);
    }

    /// @notice Pay an allowlisted payee from the owner's balance, within payout limits.
    function pay(address token, address payee, uint256 amount, bytes32 ref) external {
        _pay(msg.sender, token, payee, amount, ref);
    }

    /// @notice Several payouts of one token in one transaction. Reverts entirely if any one is refused.
    function payBatch(address token, address[] calldata payees, uint256[] calldata amounts, bytes32[] calldata refs)
        external
    {
        uint256 n = payees.length;
        if (n != amounts.length || n != refs.length) revert LengthMismatch();
        for (uint256 i; i < n; ++i) _pay(msg.sender, token, payees[i], amounts[i], refs[i]);
    }

    // ------------------------------------------------------------------ views

    /// @notice What is left today (UTC day) for payouts and releases of `token`.
    function remainingToday(address owner, address token) external view returns (uint256 pay_, uint256 release_) {
        uint256 day = block.timestamp / 1 days;
        Limit memory pl = payLimit[owner][token];
        Limit memory rl = releaseLimit[owner][token];
        uint256 ps = paySpent[owner][token][day];
        uint256 rs = releaseSpent[owner][token][day];
        pay_ = pl.dailyMax > ps ? pl.dailyMax - ps : 0;
        release_ = rl.dailyMax > rs ? rl.dailyMax - rs : 0;
    }

    /// @notice True when the owner's mandate can currently be used (configured, not expired, not paused).
    function isActive(address owner) external view returns (bool) {
        Policy memory p = policy[owner];
        return p.expiresAt > block.timestamp && !p.paused;
    }

    // ------------------------------------------------------------------ internals

    function _pay(address owner, address token, address payee, uint256 amount, bytes32 ref) private {
        _active(owner);
        if (amount == 0) revert ZeroAmount();
        if (!isPayee[owner][payee]) revert NotPayee(payee);
        _useRef(owner, ref);
        _spend(payLimit[owner][token], paySpent[owner][token], token, amount);
        _transferFrom(token, owner, payee, amount);
        emit Paid(owner, payee, token, amount, ref);
    }

    function _active(address owner) private view returns (Policy memory p) {
        p = policy[owner];
        if (p.expiresAt == 0) revert NotConfigured();
        if (p.expiresAt <= block.timestamp) revert Expired();
        if (p.paused) revert PausedByOwner();
    }

    function _useRef(address owner, bytes32 ref) private {
        if (refUsed[owner][ref]) revert RefAlreadyUsed(ref);
        refUsed[owner][ref] = true;
    }

    function _spend(Limit memory l, mapping(uint256 => uint256) storage spentByDay, address token, uint256 amount)
        private
    {
        if (l.dailyMax == 0) revert TokenNotAllowed(token);
        if (amount > l.perTxMax) revert OverPerTxLimit(amount, l.perTxMax);
        uint256 day = block.timestamp / 1 days;
        uint256 usedAfter = spentByDay[day] + amount;
        if (usedAfter > l.dailyMax) revert OverDailyLimit(usedAfter, l.dailyMax);
        spentByDay[day] = usedAfter;
    }

    function _setPayee(address payee, bool allowed) private {
        if (payee == address(0)) revert ZeroAddress();
        isPayee[msg.sender][payee] = allowed;
        emit PayeeSet(msg.sender, payee, allowed);
    }

    function _checkLimit(uint128 perTxMax, uint128 dailyMax) private pure {
        // a zero daily limit means "remove"; otherwise the per-tx limit must be non-zero and within the daily one
        if (dailyMax == 0) {
            if (perTxMax != 0) revert InvalidLimit();
        } else if (perTxMax == 0 || perTxMax > dailyMax) {
            revert InvalidLimit();
        }
    }

    /// @dev ERC-20 transferFrom that tolerates tokens returning nothing (old USDT style) and rejects non-contracts.
    function _transferFrom(address token, address from, address to, uint256 amount) private {
        if (token.code.length == 0) revert TransferFailed();
        // transferFrom(address,address,uint256)
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0x23b872dd, from, to, amount));
        if (!ok) revert TransferFailed();
        if (ret.length != 0 && (ret.length < 32 || !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
