// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IERC20Min {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/// Test-only stand-in for the Textile reactor: the caller (taker) sells `sell` and receives `buy` from this contract's
/// inventory at a rate the test chooses. Deployed only on Celo Sepolia, by scripts/sepolia-e2e.ts (Textile has no testnet).
contract MockTextile {
    bool public broken;

    function setBroken(bool b) external {
        broken = b;
    }

    function swap(address sell, address buy, uint256 sellAmt, uint256 buyAmt) external {
        require(!broken, "venue down");
        require(IERC20Min(sell).transferFrom(msg.sender, address(this), sellAmt), "pull failed");
        require(IERC20Min(buy).transfer(msg.sender, buyAmt), "push failed");
    }
}
