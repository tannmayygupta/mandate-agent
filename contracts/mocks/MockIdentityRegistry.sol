// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// TEST ONLY. Mirrors the ERC-8004 Identity Registry surface we use (register, setAgentURI, ownerOf, tokenURI and the
/// Registered event) so the registration flow can be tested end to end on a local chain. The real registry on Celo is
/// 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432 (mainnet) and 0x8004A818BFB912233c491871b3d84c89A494BD9e (Celo Sepolia).
contract MockIdentityRegistry {
    uint256 public lastId;
    mapping(uint256 => address) public ownerOf;
    mapping(uint256 => string) public tokenURI;

    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);

    function register(string calldata agentURI) external returns (uint256 agentId) {
        agentId = ++lastId;
        ownerOf[agentId] = msg.sender;
        tokenURI[agentId] = agentURI;
        emit Registered(agentId, agentURI, msg.sender);
    }

    function setAgentURI(uint256 agentId, string calldata newURI) external {
        require(ownerOf[agentId] == msg.sender, "not owner");
        tokenURI[agentId] = newURI;
    }
}
