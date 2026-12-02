// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Test stand-in for the QoreChain precompiles. Its code is copied to 0x…0a01 and 0x…0a02 with
/// vm.etch. Never deploy it to a network.
///  - Every account's key is abi.encodePacked("pk", account), so a signature made for one account
///    fails for another (this models a forged ML-DSA key).
///  - A signature is valid when it equals keccak256(abi.encodePacked("ok", pubkey, message)).
///  - setMode(account, 1) makes the key unregistered and setMode(account, 2) unproven. Call it on
///    the 0x…0a02 address; the mode is stored there. setMode(account, 3) registers a proven key of
///    another algorithm (id 2), which v1.3 refuses.
contract MockPqc {
    mapping(address => uint8) public mode;

    function setMode(address account, uint8 m) external {
        mode[account] = m;
    }

    function keyOf(address account) public pure returns (bytes memory) {
        return abi.encodePacked("pk", account);
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        pure
        returns (bool)
    {
        return keccak256(signature) == keccak256(abi.encodePacked(keccak256(abi.encodePacked("ok", pubkey, message))));
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        uint8 m = mode[account];
        if (m == 1) return (false, 0, "", false);
        if (m == 3) return (true, 2, keyOf(account), true); // a different PQ algorithm, proven
        return (true, 1, keyOf(account), m != 2);
    }
}
