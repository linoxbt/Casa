// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CasaPlans} from "../src/CasaPlans.sol";
import {CoalmineRegistry} from "../src/CoalmineRegistry.sol";
import {CoalmineRung} from "../src/CoalmineRung.sol";

/// Regression tests for the v1.2 fixes (docs/SPEC_CHANGES.md). The v1.1 reference contracts
/// reverted on the calls these tests expect to succeed (fixes 2 and 3) or had no way to express
/// them (fix 1: one hard-coded rung).
contract FixesTest is Base {
    // ---------------- Fix 1: rung registry and backup rung ----------------

    function test_fix1_planBindsItsRung() public {
        (bytes32 onRung1,) = _createOn("a", CasaPlans.Policy.PRE_AUTHORIZED, 4, 1);
        (bytes32 onRung2,) = _createOn("b", CasaPlans.Policy.PRE_AUTHORIZED, 4, 2);
        assertEq(plans.getPlan(onRung2).rung, address(rung2));

        _breakRung(rung2); // the backup rung
        vm.expectRevert(CasaPlans.RungNotBroken.selector);
        plans.onRungBroken(onRung1); // rung 1 is intact: its plan can't be triggered
        plans.onRungBroken(onRung2);
        assertEq(uint8(_state(onRung2)), uint8(CasaPlans.State.TRIGGERED));
        assertEq(uint8(_state(onRung1)), uint8(CasaPlans.State.ACTIVE));
    }

    function test_fix1_cannotCreateAgainstBrokenRung() public {
        _breakRung(rung1);
        (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env,) =
            _params(keccak256("late"), CasaPlans.Policy.PRE_AUTHORIZED, 4, 1, K);
        vm.expectRevert(CasaPlans.RungAlreadyBroken.selector);
        vm.prank(owner);
        plans.createPlan{value: 3 ether}(cp, bundle, env);
        // the backup rung still works
        _createOn("backup", CasaPlans.Policy.PRE_AUTHORIZED, 4, 2);
    }

    function test_fix1_laterRungsDontAffectExistingPlans() public {
        (bytes32 planId,) = _createOn("a", CasaPlans.Policy.PRE_AUTHORIZED, 4, 1);
        address bound = plans.getPlan(planId).rung;
        CoalmineRegistry.CurveParams memory c = _curve();
        vm.prank(deployer);
        registry.createRung(c, 14, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600);
        assertEq(registry.rungCount(), 3);
        assertEq(plans.getPlan(planId).rung, bound);
    }

    function _curve() internal pure returns (CoalmineRegistry.CurveParams memory c) {
        c = CoalmineRegistry.CurveParams(P, A, B, N, GX, GY);
    }

    // ---------------- Fix 2: liability after cancel ----------------

    function test_fix2_leakAfterCancelIsSlashed() public {
        (bytes32 planId, bytes[] memory s) = _create("c", CasaPlans.Policy.MONITOR, 1);
        (bytes32 other,) = _create("other", CasaPlans.Policy.MONITOR, 1);
        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig);
        assertEq(keepers.keeperOf(K[3]).activeAssignments, 1, "still assigned to the other plan");
        uint256 refunded = plans.owed(owner);

        // K[3]'s share of the cancelled plan still unlocks the pre-signed tx. It surfaces later.
        vm.prank(reporter);
        plans.reportLeak(planId, 3, s[3]);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.COMPROMISED));
        assertEq(keepers.owed(reporter), MIN_BOND / 2);
        assertFalse(keepers.isActive(K[3]));
        assertEq(plans.owed(owner), refunded, "no second refund");
        assertEq(keepers.keeperOf(K[3]).activeAssignments, 1, "no second release");
        assertEq(keepers.keeperOf(K[0]).activeAssignments, 1);
        assertEq(uint8(_state(other)), uint8(CasaPlans.State.ACTIVE));

        // a second keeper's share of the same plan can still be proven
        vm.prank(reporter);
        plans.reportLeak(planId, 1, s[1]);
        assertFalse(keepers.isActive(K[1]));
        // but not the same index twice
        vm.expectRevert(CasaPlans.AlreadyPublic.selector);
        plans.reportLeak(planId, 1, s[1]);
    }

    function test_fix2_sharesPostedBeforeCancelAreNotLeaks() public {
        (bytes32 planId, bytes[] memory s) = _create("c", CasaPlans.Policy.MONITOR, 1);
        _panic(planId);
        _post(planId, s, 2); // indices 0 and 1 are public on chain
        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig);
        vm.expectRevert(CasaPlans.AlreadyPublic.selector);
        plans.reportLeak(planId, 0, s[0]);
        vm.expectRevert(CasaPlans.AlreadyPublic.selector);
        plans.reportLeak(planId, 1, s[1]);
        vm.prank(reporter);
        plans.reportLeak(planId, 2, s[2]);
        assertFalse(keepers.isActive(K[2]));
    }

    function test_fix2_compromisedPlanOtherSharesStillLiable() public {
        (bytes32 planId, bytes[] memory s) = _create("c", CasaPlans.Policy.MONITOR, 1);
        vm.prank(reporter);
        plans.reportLeak(planId, 0, s[0]);
        vm.prank(reporter);
        plans.reportLeak(planId, 4, s[4]);
        assertFalse(keepers.isActive(K[4]));
        assertEq(keepers.owed(reporter), MIN_BOND);
    }

    // ---------------- Fix 3: dead-man switch while approval is pending ----------------

    function _pending() internal returns (bytes32 planId) {
        (planId,) = _create("pa", CasaPlans.Policy.REQUIRE_APPROVAL, 2 | 4);
        _breakRung(rung1);
        plans.onRungBroken(planId);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.PENDING_APPROVAL));
    }

    function test_fix3_heartbeatTriggersWhilePending() public {
        bytes32 planId = _pending();
        vm.warp(block.timestamp + MIN_HB + 1);
        assertTrue(plans.isExpired(planId));
        vm.prank(stranger);
        plans.triggerByHeartbeat(planId);
        CasaPlans.Plan memory pl = plans.getPlan(planId);
        assertEq(uint8(pl.state), uint8(CasaPlans.State.TRIGGERED));
        assertEq(uint8(pl.triggerKind), uint8(CasaPlans.Kind.HEARTBEAT));
        assertEq(pl.releaseNotBefore, block.number + plans.GRACE_BLOCKS(), "grace still applies");
    }

    function test_fix3_ownerHeartbeatWhilePendingKeepsPlanPending() public {
        bytes32 planId = _pending();
        vm.warp(block.timestamp + MIN_HB);
        bytes memory sig = _ownerSig("HEARTBEAT", planId);
        plans.heartbeat(planId, sig);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.PENDING_APPROVAL));
        vm.warp(block.timestamp + MIN_HB);
        vm.expectRevert(CasaPlans.NotExpired.selector);
        plans.triggerByHeartbeat(planId);
        // the owner can still approve afterwards (nonce moved on by one)
        bytes memory ap = _ownerSig("APPROVE", planId);
        plans.approve(planId, ap);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.TRIGGERED));
    }
}
