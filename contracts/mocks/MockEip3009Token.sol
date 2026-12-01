// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// TEST ONLY. A USDT-shaped token with EIP-3009 (`transferWithAuthorization`, both the v/r/s and the `bytes signature` forms),
/// built so the x402 "exact" scheme can settle against it on a local chain. Its EIP-712 domain is the one Celo's USDT uses in x402
/// (name "Tether USD", version "1", chainId 42220, verifyingContract = this address). Nothing is stored in the bytecode that
/// depends on where it is deployed, so a test can `setCode` it at the real USDT address.
contract MockEip3009Token {
    string public constant name = "Tether USD";
    string public constant version = "1";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(bytes32 => bool)) public authorizationState;

    event Transfer(address indexed from, address indexed to, uint256 value);

    bytes32 private constant TYPEHASH = keccak256("TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");
    bytes32 private constant DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    struct Auth { address from; address to; uint256 value; uint256 validAfter; uint256 validBefore; bytes32 nonce; }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256(bytes(name)), keccak256(bytes(version)), uint256(42220), address(this)));
    }

    function mint(address to, uint256 amount) external { balanceOf[to] += amount; emit Transfer(address(0), to, amount); }

    function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s) external {
        _run(Auth(from, to, value, validAfter, validBefore, nonce), v, r, s);
    }

    function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes calldata signature) external {
        require(signature.length == 65, "invalid signature length");
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        _run(Auth(from, to, value, validAfter, validBefore, nonce), v, r, s);
    }

    function _run(Auth memory a, uint8 v, bytes32 r, bytes32 s) internal {
        require(block.timestamp > a.validAfter, "authorization not yet valid");
        require(block.timestamp < a.validBefore, "authorization expired");
        require(!authorizationState[a.from][a.nonce], "authorization used");
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), keccak256(abi.encode(TYPEHASH, a.from, a.to, a.value, a.validAfter, a.validBefore, a.nonce))));
        address signer = ecrecover(digest, v < 27 ? v + 27 : v, r, s);
        require(signer != address(0) && signer == a.from, "invalid signature");
        authorizationState[a.from][a.nonce] = true;
        require(balanceOf[a.from] >= a.value, "insufficient balance");
        balanceOf[a.from] -= a.value;
        balanceOf[a.to] += a.value;
        emit Transfer(a.from, a.to, a.value);
    }
}
