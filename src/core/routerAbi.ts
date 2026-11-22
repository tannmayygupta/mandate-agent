// ABI of contracts/PayoutRouter.sol (kept in sync by a test that compares it with the compiled artifact).
import { parseAbi } from "viem";

export const routerAbi = parseAbi([
  // owner configuration
  "function configure(address desk, uint64 expiresAt)",
  "function setPaused(bool paused)",
  "function setPayee(address payee, bool allowed)",
  "function setPayees(address[] payees, bool allowed)",
  "function setPayLimit(address token, uint128 perTxMax, uint128 dailyMax)",
  "function setReleaseLimit(address token, uint128 perTxMax, uint128 dailyMax)",
  // agent actions
  "function release(address token, uint256 amount, bytes32 ref)",
  "function pay(address token, address payee, uint256 amount, bytes32 ref)",
  "function payBatch(address token, address[] payees, uint256[] amounts, bytes32[] refs)",
  // views
  "function policy(address owner) view returns (address desk, uint64 expiresAt, bool paused)",
  "function isPayee(address owner, address payee) view returns (bool)",
  "function payLimit(address owner, address token) view returns (uint128 perTxMax, uint128 dailyMax)",
  "function releaseLimit(address owner, address token) view returns (uint128 perTxMax, uint128 dailyMax)",
  "function refUsed(address owner, bytes32 ref) view returns (bool)",
  "function paySpent(address owner, address token, uint256 day) view returns (uint256)",
  "function releaseSpent(address owner, address token, uint256 day) view returns (uint256)",
  "function remainingToday(address owner, address token) view returns (uint256 pay_, uint256 release_)",
  "function isActive(address owner) view returns (bool)",
  // errors (decoded from revert data so a relay's opaque message still reads in plain words)
  "error ZeroAddress()",
  "error ZeroAmount()",
  "error NotConfigured()",
  "error Expired()",
  "error PausedByOwner()",
  "error NotPayee(address payee)",
  "error TokenNotAllowed(address token)",
  "error OverPerTxLimit(uint256 amount, uint256 max)",
  "error OverDailyLimit(uint256 usedAfter, uint256 max)",
  "error RefAlreadyUsed(bytes32 ref)",
  "error InvalidLimit()",
  "error LengthMismatch()",
  "error TransferFailed()",
  // events
  "event PolicySet(address indexed owner, address indexed desk, uint64 expiresAt)",
  "event PausedSet(address indexed owner, bool paused)",
  "event PayeeSet(address indexed owner, address indexed payee, bool allowed)",
  "event PayLimitSet(address indexed owner, address indexed token, uint128 perTxMax, uint128 dailyMax)",
  "event ReleaseLimitSet(address indexed owner, address indexed token, uint128 perTxMax, uint128 dailyMax)",
  "event Released(address indexed owner, address indexed desk, address indexed token, uint256 amount, bytes32 ref)",
  "event Paid(address indexed owner, address indexed payee, address indexed token, uint256 amount, bytes32 ref)",
]);

/** The only router methods an agent's session key may call. Config methods are deliberately NOT in this list. */
export const AGENT_SIGNATURES = [
  "release(address,uint256,bytes32)",
  "pay(address,address,uint256,bytes32)",
  "payBatch(address,address[],uint256[],bytes32[])",
] as const;

/** Methods only the owner's own key may call (a session key that reaches one of these would be a critical bug). */
export const OWNER_ONLY_SIGNATURES = [
  "configure(address,uint64)",
  "setPaused(bool)",
  "setPayee(address,bool)",
  "setPayees(address[],bool)",
  "setPayLimit(address,uint128,uint128)",
  "setReleaseLimit(address,uint128,uint128)",
] as const;
