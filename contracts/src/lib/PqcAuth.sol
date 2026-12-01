// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IQorePQC} from "../interfaces/IQorePQC.sol";

/// @title PqcAuth
/// @notice ML-DSA-87 authorisation helpers shared by every Casa contract.
/// The signer's key is read from the chain registry on every call and never cached,
/// so a key rotated on chain takes effect immediately.
library PqcAuth {
    IQorePQC internal constant VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);
    IQorePQC internal constant KEYS = IQorePQC(0x0000000000000000000000000000000000000a02);

    error PqcKeyNotRegistered(address account);
    error PqcKeyNotProven(address account);
    error BadPqcSignature();

    /// @return pubkey the account's registered, possession-proven ML-DSA-87 key.
    function requireProvenKey(address account) internal view returns (bytes memory pubkey) {
        (bool registered,, bytes memory pk, bool proven) = KEYS.pqcKeyStatus(account);
        if (!registered || pk.length == 0) revert PqcKeyNotRegistered(account);
        if (!proven) revert PqcKeyNotProven(account);
        return pk;
    }

    /// @notice The exact bytes an owner or solver signs. Clients MUST build identical bytes.
    /// abi.encodePacked("CASA:v1:", action, chainid, verifier, id, nonce)
    function message(bytes memory action, address verifier, bytes32 id, uint256 nonce)
        internal
        view
        returns (bytes memory)
    {
        return abi.encodePacked("CASA:v1:", action, block.chainid, verifier, id, nonce);
    }

    /// @notice Reverts unless `sig` is a valid ML-DSA-87 signature by `signer` over `msg_`.
    function requireSig(address signer, bytes memory msg_, bytes calldata sig) internal view {
        bytes memory pk = requireProvenKey(signer);
        if (!VERIFY.pqcVerify(pk, sig, msg_)) revert BadPqcSignature();
    }
}
