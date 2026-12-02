// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PqcAuth} from "./lib/PqcAuth.sol";

/// @title CasaKeepers
/// @notice Registry of bonded keepers. A keeper must hold a registered, possession-proven
/// ML-DSA-87 key and publish the hash of its ML-KEM-1024 key. Only CasaPlans may assign,
/// release or slash keepers. A slashed bond is burned (v1.3).
contract CasaKeepers {
    struct Keeper {
        bytes32 kemKeyHash; // keccak256 of the ML-KEM-1024 public key registered on chain
        uint128 bond; // native QOR, 18-decimal EVM units
        uint64 registeredAt;
        uint64 exitRequestedAt; // 0 = not exiting
        uint32 activeAssignments; // plans in ACTIVE / PENDING_APPROVAL / TRIGGERED
        bool active;
        uint64 lastReleasedAt; // v1.3: liability lasts EXIT_DELAY after the last plan ends
    }

    /// @notice v1.3: a slashed bond is burned (kept here forever), never paid to anyone. The plan
    /// owner deals the shares, so it can always produce a "leaked" share itself: paying the owner
    /// or any reporter (which the owner can sybil) would let an owner steal keeper bonds.
    uint256 public burned;

    uint256 public immutable minBond;
    uint64 public immutable exitDelay;
    address public immutable deployer;
    address public plans;

    mapping(address => Keeper) internal _keepers;
    address[] internal _all;

    event KeeperRegistered(address indexed keeper, bytes32 kemKeyHash, uint256 bond);
    event KemKeyUpdated(address indexed keeper, bytes32 kemKeyHash);
    event BondToppedUp(address indexed keeper, uint256 amount, uint256 bond);
    event ExitRequested(address indexed keeper, uint64 at);
    event BondWithdrawn(address indexed keeper, uint256 amount);
    event KeeperSlashed(address indexed keeper, address indexed reporter, uint256 bondBurned);
    event PlansSet(address plans);

    error NotDeployer();
    error NotPlans();
    error PlansAlreadySet();
    error AlreadyRegistered();
    error BondTooLow(uint256 sent, uint256 minimum);
    error NotActive(address keeper);
    error Exiting(address keeper);
    error ExitNotRequested();
    error ExitDelayNotOver(uint64 readyAt);
    error StillAssigned(uint32 assignments);
    error AlreadyExiting();
    error NotAssigned(address keeper);
    error ZeroKemKeyHash();
    error TransferFailed();

    modifier onlyPlans() {
        if (msg.sender != plans) revert NotPlans();
        _;
    }

    constructor(uint256 minBond_, uint64 exitDelay_) {
        minBond = minBond_;
        exitDelay = exitDelay_;
        deployer = msg.sender;
    }

    /// @notice One-time wiring to CasaPlans.
    function setPlans(address plans_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (plans != address(0)) revert PlansAlreadySet();
        plans = plans_;
        emit PlansSet(plans_);
    }

    // ---------------- keeper actions ----------------

    function register(bytes32 kemKeyHash) external payable {
        Keeper storage k = _keepers[msg.sender];
        if (k.registeredAt != 0) revert AlreadyRegistered();
        if (kemKeyHash == bytes32(0)) revert ZeroKemKeyHash();
        if (msg.value < minBond) revert BondTooLow(msg.value, minBond);
        PqcAuth.requireProvenKey(msg.sender);
        k.kemKeyHash = kemKeyHash;
        k.bond = uint128(msg.value);
        k.registeredAt = uint64(block.timestamp);
        k.active = true;
        _all.push(msg.sender);
        emit KeeperRegistered(msg.sender, kemKeyHash, msg.value);
    }

    function updateKemKeyHash(bytes32 kemKeyHash) external {
        Keeper storage k = _keepers[msg.sender];
        if (!k.active) revert NotActive(msg.sender);
        if (kemKeyHash == bytes32(0)) revert ZeroKemKeyHash();
        k.kemKeyHash = kemKeyHash;
        emit KemKeyUpdated(msg.sender, kemKeyHash);
    }

    function topUp() external payable {
        Keeper storage k = _keepers[msg.sender];
        if (!k.active) revert NotActive(msg.sender);
        k.bond += uint128(msg.value);
        emit BondToppedUp(msg.sender, msg.value, k.bond);
    }

    function requestExit() external {
        Keeper storage k = _keepers[msg.sender];
        if (!k.active) revert NotActive(msg.sender);
        if (k.exitRequestedAt != 0) revert AlreadyExiting();
        k.exitRequestedAt = uint64(block.timestamp);
        emit ExitRequested(msg.sender, k.exitRequestedAt);
    }

    function withdrawBond() external {
        Keeper storage k = _keepers[msg.sender];
        if (!k.active) revert NotActive(msg.sender);
        if (k.exitRequestedAt == 0) revert ExitNotRequested();
        // v1.3: the delay runs from the later of the exit request and the keeper's last release,
        // so a keeper can't request exit early and withdraw in the same block a plan is cancelled.
        uint64 from = k.exitRequestedAt > k.lastReleasedAt ? k.exitRequestedAt : k.lastReleasedAt;
        uint64 readyAt = from + exitDelay;
        if (block.timestamp < readyAt) revert ExitDelayNotOver(readyAt);
        if (k.activeAssignments != 0) revert StillAssigned(k.activeAssignments);
        uint256 amount = k.bond;
        k.bond = 0;
        k.active = false;
        emit BondWithdrawn(msg.sender, amount);
        _send(msg.sender, amount);
    }

    // ---------------- CasaPlans hooks ----------------

    function assign(address[] calldata keepers) external onlyPlans {
        for (uint256 i; i < keepers.length; ++i) {
            Keeper storage k = _keepers[keepers[i]];
            if (!k.active) revert NotActive(keepers[i]);
            if (k.exitRequestedAt != 0) revert Exiting(keepers[i]);
            k.activeAssignments += 1;
        }
    }

    function release(address[] calldata keepers) external onlyPlans {
        for (uint256 i; i < keepers.length; ++i) {
            Keeper storage k = _keepers[keepers[i]];
            if (k.activeAssignments == 0) revert NotAssigned(keepers[i]);
            k.activeAssignments -= 1;
            k.lastReleasedAt = uint64(block.timestamp);
        }
    }

    function slash(address keeper, address reporter) external onlyPlans {
        Keeper storage k = _keepers[keeper];
        uint256 bond = k.bond;
        k.bond = 0;
        k.active = false;
        burned += bond;
        emit KeeperSlashed(keeper, reporter, bond);
    }

    // ---------------- views ----------------

    function isActive(address keeper) external view returns (bool) {
        Keeper storage k = _keepers[keeper];
        return k.active && k.exitRequestedAt == 0;
    }

    function keeperOf(address keeper) external view returns (Keeper memory) {
        return _keepers[keeper];
    }

    function allKeepers() external view returns (address[] memory) {
        return _all;
    }

    function _send(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
