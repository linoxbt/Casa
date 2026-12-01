// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CasaKeepers} from "../../src/CasaKeepers.sol";
import {CasaPlans} from "../../src/CasaPlans.sol";

/// Drives random sequences of plan operations. Every call is bounded so it targets a real plan
/// and keeper; reverts are allowed (fail_on_revert = false).
contract Handler is Test {
    CasaPlans public plans;
    CasaKeepers public keepers;
    address public owner;
    address[] public ks;
    bytes32[] public ids;
    mapping(bytes32 => bytes[]) internal shares;
    mapping(bytes32 => bytes32) public bundleHashAtCreate;
    mapping(bytes32 => bytes32) public outputsAtCreate;
    mapping(bytes32 => bytes32) public commitsHashAtCreate;
    uint256 public created;
    uint256 public slashes;

    constructor(CasaPlans plans_, CasaKeepers keepers_, address owner_, address[] memory ks_) {
        plans = plans_;
        keepers = keepers_;
        owner = owner_;
        ks = ks_;
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }

    function _sig(bytes memory message) internal view returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encodePacked("ok", abi.encodePacked("pk", owner), message)));
    }

    function _pick(uint256 seed) internal view returns (bytes32) {
        return ids[seed % ids.length];
    }

    function create(uint8 policy, uint8 triggers, uint96 fee) external {
        bytes32 salt = keccak256(abi.encode(created++));
        bytes32 planId = plans.planIdOf(owner, salt);
        bytes32[] memory commits = new bytes32[](5);
        bytes[] memory env = new bytes[](5);
        for (uint256 i; i < 5; ++i) {
            bytes memory sh = abi.encodePacked(keccak256(abi.encode(salt, i)), uint8(i + 1));
            shares[planId].push(sh);
            commits[i] = plans.shareCommitment(planId, uint8(i), sh);
        }
        bytes memory bundle = abi.encodePacked("bundle", salt);
        CasaPlans.CreateParams memory cp = CasaPlans.CreateParams({
            salt: salt,
            threshold: 3,
            policy: CasaPlans.Policy(policy % 3),
            triggers: uint8(bound(triggers, 1, 3)), // panic and heartbeat (no rung here)
            heartbeatPeriod: 600,
            rungId: 0,
            bundleHash: keccak256(bundle),
            outputsCommitment: keccak256(abi.encode("out", salt)),
            keepers: ks,
            shareCommitments: commits
        });
        uint256 value = bound(fee, 1.5 ether, 10 ether);
        vm.deal(owner, value);
        vm.prank(owner);
        try plans.createPlan{value: value}(cp, bundle, env) {
            ids.push(planId);
            bundleHashAtCreate[planId] = cp.bundleHash;
            outputsAtCreate[planId] = cp.outputsCommitment;
            commitsHashAtCreate[planId] = keccak256(abi.encode(commits));
        } catch {}
    }

    function panic(uint256 seed) external {
        if (ids.length == 0) return;
        bytes32 id = _pick(seed);
        plans.panic(id, _sig(plans.ownerMessageFor("PANIC", id)));
    }

    function cancel(uint256 seed) external {
        if (ids.length == 0) return;
        bytes32 id = _pick(seed);
        plans.cancel(id, _sig(plans.ownerMessageFor("CANCEL", id)));
    }

    function heartbeat(uint256 seed) external {
        if (ids.length == 0) return;
        bytes32 id = _pick(seed);
        plans.heartbeat(id, _sig(plans.ownerMessageFor("HEARTBEAT", id)));
    }

    function forgedPanic(uint256 seed, bytes calldata junk) external {
        if (ids.length == 0) return;
        plans.panic(_pick(seed), junk);
    }

    function triggerByHeartbeat(uint256 seed) external {
        if (ids.length == 0) return;
        plans.triggerByHeartbeat(_pick(seed));
    }

    function postShare(uint256 seed, uint8 idx) external {
        if (ids.length == 0) return;
        bytes32 id = _pick(seed);
        idx = uint8(idx % 5);
        vm.prank(ks[idx]);
        plans.postShare(id, idx, shares[id][idx]);
    }

    function reportLeak(uint256 seed, uint8 idx) external {
        if (ids.length == 0) return;
        bytes32 id = _pick(seed);
        idx = uint8(idx % 5);
        plans.reportLeak(id, idx, shares[id][idx]);
        slashes++;
    }

    function withdrawFees(uint8 idx) external {
        vm.prank(ks[idx % 5]);
        plans.withdrawFees();
    }

    function advance(uint16 blocks, uint32 secs) external {
        vm.roll(block.number + bound(blocks, 0, 40));
        vm.warp(block.timestamp + bound(secs, 0, 1200));
    }
}
