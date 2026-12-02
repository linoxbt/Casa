// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CasaPlans} from "../src/CasaPlans.sol";
import {CoalmineRegistry} from "../src/CoalmineRegistry.sol";
import {CoalmineRung} from "../src/CoalmineRung.sol";
import {PqcAuth} from "../src/lib/PqcAuth.sol";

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

    /// v1.4 (N1): no after-cancel window. A cancel refunds the fee pool; if a report were still
    /// accepted, the owner (who deals every share) could burn every keeper's bond for free.
    function test_v14_noLeakReportsAfterCancel() public {
        (bytes32 planId, bytes[] memory s) = _create("c", CasaPlans.Policy.MONITOR, 1);
        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig);
        for (uint8 i; i < 5; ++i) {
            vm.prank(owner);
            vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
            plans.reportLeak(planId, i, s[i]);
        }
        assertEq(keepers.burned(), 0);
    }

    /// v1.4 (N1 PoC from the final review): one plan per keeper, cancel each, then report the
    /// owner's own dealt shares. Must burn nothing.
    function test_v14_freeGriefRefused() public {
        for (uint8 i; i < 5; ++i) {
            string memory tag = string(abi.encodePacked("grief", i));
            (bytes32 planId, bytes[] memory s) = _create(tag, CasaPlans.Policy.MONITOR, 1);
            bytes memory sig = _ownerSig("CANCEL", planId);
            plans.cancel(planId, sig);
            vm.prank(owner);
            vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
            plans.reportLeak(planId, i, s[i]);
        }
        assertEq(keepers.burned(), 0);
        for (uint8 i; i < 5; ++i) assertTrue(keepers.isActive(K[i]));
    }

    function test_fix2_sharesPostedBeforeCancelAreNotLeaks() public {
        (bytes32 planId, bytes[] memory s) = _create("c", CasaPlans.Policy.MONITOR, 1);
        _panic(planId);
        _post(planId, s, 2); // indices 0 and 1 are public on chain
        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig);
        // v1.3: cancelled after posting opened, so no index can be reported any more (S2)
        vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
        plans.reportLeak(planId, 0, s[0]);
        vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
        plans.reportLeak(planId, 1, s[1]);
        // v1.3 (S2): the plan was cancelled after posting opened, so an unposted share may sit in
        // a reverted postShare's calldata: it is no longer proof of a leak.
        vm.prank(reporter);
        vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
        plans.reportLeak(planId, 2, s[2]);
        assertTrue(keepers.isActive(K[2]));
    }

    /// v1.3 (S2): a keeper whose postShare reverted (out of gas, or ordered after the owner's
    /// cancel) exposed its share in calldata. It must not be slashable afterwards.
    function test_v13_cancelRaceDoesNotSlashHonestKeeper() public {
        (bytes32 planId, bytes[] memory s) = _create("race", CasaPlans.Policy.MONITOR, 1);
        _panic(planId);
        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig); // ordered before K[0]'s postShare
        vm.prank(K[0]);
        vm.expectRevert();
        plans.postShare(planId, 0, s[0]); // reverts, but s[0] is now public calldata
        vm.prank(owner);
        vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
        plans.reportLeak(planId, 0, s[0]);
        assertTrue(keepers.isActive(K[0]));
    }

    /// v1.3 (S1): the owner deals every share, so it can "prove" leaks itself. It must gain
    /// nothing, lose its fee pool, and be able to slash at most one keeper per plan.
    function test_v13_ownerCannotProfitFromFakeLeaks() public {
        (bytes32 planId, bytes[] memory s) = _create("drain", CasaPlans.Policy.MONITOR, 1);
        uint256 ownerBefore = owner.balance;
        vm.prank(owner);
        plans.reportLeak(planId, 0, s[0]);
        for (uint8 i = 1; i < 5; ++i) {
            vm.prank(owner);
            vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
            plans.reportLeak(planId, i, s[i]);
        }
        assertEq(plans.owed(owner), 0, "fee pool forfeited");
        vm.prank(owner);
        plans.withdrawFees();
        assertEq(owner.balance, ownerBefore, "owner earned nothing");
        assertEq(keepers.burned(), MIN_BOND);
        for (uint8 i = 1; i < 5; ++i) assertTrue(keepers.isActive(K[i]));
    }

    /// v1.3 (S7): the exit delay runs from the keeper's last release, so liability doesn't end at
    /// the same moment a plan is cancelled.
    function test_v13_exitDelayRunsFromLastRelease() public {
        (bytes32 planId,) = _create("exit", CasaPlans.Policy.MONITOR, 1);
        vm.prank(K[0]);
        keepers.requestExit();
        vm.warp(block.timestamp + EXIT_DELAY + 1);
        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig);
        vm.prank(K[0]);
        vm.expectRevert();
        keepers.withdrawBond();
        vm.warp(block.timestamp + EXIT_DELAY);
        vm.prank(K[0]);
        keepers.withdrawBond();
        assertEq(keepers.keeperOf(K[0]).bond, 0);
    }

    function test_v13_compromisedPlanRefusesFurtherReports() public {
        (bytes32 planId, bytes[] memory s) = _create("c", CasaPlans.Policy.MONITOR, 1);
        vm.prank(reporter);
        plans.reportLeak(planId, 0, s[0]);
        vm.prank(reporter);
        vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
        plans.reportLeak(planId, 4, s[4]);
        assertTrue(keepers.isActive(K[4]));
        assertEq(keepers.burned(), MIN_BOND);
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

    // ---------------- v1.3 revert tests (M11) ----------------

    function test_v13_heartbeat_badAndReplayedSignatureRefused() public {
        (bytes32 planId,) = _create("hb", CasaPlans.Policy.MONITOR, 3);
        bytes memory good = _ownerSig("HEARTBEAT", planId);
        bytes memory forged = _sig(stranger, plans.ownerMessageFor("HEARTBEAT", planId));
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        plans.heartbeat(planId, forged);
        plans.heartbeat(planId, good);
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        plans.heartbeat(planId, good); // replay: the nonce moved
    }

    function test_v13_heartbeat_wrongStateRefused() public {
        (bytes32 planId,) = _create("hb2", CasaPlans.Policy.MONITOR, 3);
        _panic(planId);
        bytes memory sig = _ownerSig("HEARTBEAT", planId);
        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.TRIGGERED));
        plans.heartbeat(planId, sig);
    }

    function test_v13_approve_badSignatureRefused() public {
        bytes32 planId = _pending();
        bytes memory forged = _sig(stranger, plans.ownerMessageFor("APPROVE", planId));
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        plans.approve(planId, forged);
    }

    function test_v13_cancel_badSignatureAndTerminalStatesRefused() public {
        (bytes32 planId, bytes[] memory s) = _create("cx", CasaPlans.Policy.MONITOR, 1);
        bytes memory forged = _sig(stranger, plans.ownerMessageFor("CANCEL", planId));
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        plans.cancel(planId, forged);
        plans.cancel(planId, _ownerSig("CANCEL", planId));
        bytes memory again = _ownerSig("CANCEL", planId);
        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.CANCELLED));
        plans.cancel(planId, again);

        (bytes32 p2,) = _create("cx2", CasaPlans.Policy.MONITOR, 1);
        vm.prank(reporter);
        plans.reportLeak(p2, 0, _shares(keccak256("cx2"), 5)[0]);
        bytes memory sig2 = _ownerSig("CANCEL", p2);
        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.COMPROMISED));
        plans.cancel(p2, sig2);
        s;
    }

    function test_v13_wrongPqcAlgorithmRefused() public {
        _setMode(owner, 3);
        (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env,) =
            _params(keccak256("alg"), CasaPlans.Policy.MONITOR, 1, 1, K);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.PqcWrongAlgorithm.selector, owner, uint8(2)));
        plans.createPlan{value: 3 ether}(cp, bundle, env);
    }
}
