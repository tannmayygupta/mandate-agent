// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IRouterProbe {
    function pay(address token, address payee, uint256 amount, bytes32 ref) external;
    function refUsed(address owner, bytes32 ref) external view returns (bool);
    function paySpent(address owner, address token, uint256 day) external view returns (uint256);
}

/// Test-only hostile token. During `transferFrom` (that is, in the middle of the router's `pay`) it (1) records what the router's
/// state looks like at that moment and (2) tries to call the router back. NOT deployed anywhere.
contract ReentrantToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    IRouterProbe public router;
    address public victimOwner;
    address public reentryPayee;
    bytes32 public watchRef;
    bool public armed;

    bool public attempted;
    bool public refBurnedDuringTransfer;
    uint256 public spentDuringTransfer;
    bool public reentryReverted;

    function mint(address to, uint256 amt) external {
        balanceOf[to] += amt;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function arm(address router_, address victimOwner_, address payee_, bytes32 ref_) external {
        router = IRouterProbe(router_);
        victimOwner = victimOwner_;
        reentryPayee = payee_;
        watchRef = ref_;
        armed = true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        if (armed) {
            armed = false;
            attempted = true;
            // what the router had already written when it handed control to this token
            refBurnedDuringTransfer = router.refUsed(victimOwner, watchRef);
            spentDuringTransfer = router.paySpent(victimOwner, address(this), block.timestamp / 1 days);
            // and an attempt to spend again as the token itself (msg.sender is this contract, not the victim)
            try router.pay(address(this), reentryPayee, 1, bytes32(uint256(0xbad))) {
                reentryReverted = false;
            } catch {
                reentryReverted = true;
            }
        }
        uint256 al = allowance[f][msg.sender];
        require(al >= a, "allowance");
        allowance[f][msg.sender] = al - a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}
