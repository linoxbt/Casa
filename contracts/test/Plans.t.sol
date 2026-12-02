// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CasaKeepers} from "../src/CasaKeepers.sol";
import {CasaPlans} from "../src/CasaPlans.sol";
import {PqcAuth} from "../src/lib/PqcAuth.sol";

/// Ports of the 29 reference checks (CasaKeepers + CasaPlans part) plus each function's reverts.
contract PlansTest is Base {
    uint8 constant ALL = 1 | 2 | 4;

    // ---------------- createPlan ----------------

    function test_create_active() public {
        (bytes32 planId,) = _create("p1", CasaPlans.Policy.MONITOR, ALL);
        CasaPlans.Plan memory pl = plans.getPlan(planId);
        assertEq(uint8(pl.state), uint8(CasaPlans.State.ACTIVE)); // check 9
        assertEq(pl.owner, owner);
        assertEq(pl.n, 5);
        assertEq(pl.threshold, 3);
        assertEq(pl.feePerShare, 1 ether);
        assertEq(pl.feesHeld, 3 ether);
        assertEq(pl.rung, address(rung1));
        assertEq(pl.lastHeartbeat, block.timestamp);
        assertEq(keepers.keeperOf(K[0]).activeAssignments, 1);
        assertEq(planId, keccak256(abi.encode("CASA:v1:PLAN", owner, keccak256("p1"))));
    }

    function test_create_reverts() public {
        bytes32 salt = keccak256("r");
        CasaPlans.CreateParams memory cp;
        bytes memory bundle;
        bytes[] memory env;

        (cp, bundle, env,) = _params(salt, CasaPlans.Policy.MONITOR, 1, 1, K);
        cp.threshold = 1;
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.BadThreshold.selector));
        cp.threshold = 6;
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.BadThreshold.selector));

        (cp, bundle, env,) = _params(salt, CasaPlans.Policy.MONITOR, 1, 1, K);
        bytes[] memory env4 = new bytes[](4);
        _expectCreateRevert(cp, bundle, env4, 3 ether, abi.encodeWithSelector(CasaPlans.LengthMismatch.selector));
        _expectCreateRevert(cp, "tampered", env, 3 ether, abi.encodeWithSelector(CasaPlans.BundleHashMismatch.selector));

        cp.triggers = 0;
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.BadTriggers.selector));
        cp.triggers = 8;
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.BadTriggers.selector));

        cp.triggers = 2;
        cp.heartbeatPeriod = MIN_HB - 1;
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.HeartbeatTooShort.selector));

        cp.triggers = 4;
        cp.rungId = 99;
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.UnknownRung.selector));

        (cp, bundle, env,) = _params(salt, CasaPlans.Policy.MONITOR, 1, 1, K);
        _expectCreateRevert(
            cp, bundle, env, 1 ether, abi.encodeWithSelector(CasaPlans.FeeTooLow.selector, 1 ether, 1.5 ether)
        );

        address[] memory dup = new address[](5);
        for (uint256 i; i < 5; ++i) {
            dup[i] = K[i];
        }
        dup[4] = K[0];
        (cp, bundle, env,) = _params(salt, CasaPlans.Policy.MONITOR, 1, 1, dup);
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.BadKeepers.selector));
        dup[4] = stranger;
        (cp, bundle, env,) = _params(salt, CasaPlans.Policy.MONITOR, 1, 1, dup);
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.BadKeepers.selector));

        address[] memory ten = new address[](10);
        (cp, bundle, env,) = _params(salt, CasaPlans.Policy.MONITOR, 1, 1, ten);
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.BadThreshold.selector));

        (cp, bundle, env,) = _params(salt, CasaPlans.Policy.MONITOR, 1, 1, K);
        _setMode(owner, 2);
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(PqcAuth.PqcKeyNotProven.selector, owner));
        _setMode(owner, 0);

        vm.prank(owner);
        plans.createPlan{value: 3 ether}(cp, bundle, env);
        _expectCreateRevert(cp, bundle, env, 3 ether, abi.encodeWithSelector(CasaPlans.PlanExists.selector));
    }

    function _expectCreateRevert(
        CasaPlans.CreateParams memory cp,
        bytes memory bundle,
        bytes[] memory env,
        uint256 value,
        bytes memory err
    ) internal {
        vm.expectRevert(err);
        vm.prank(owner);
        plans.createPlan{value: value}(cp, bundle, env);
    }

    function test_unknownPlanReverts() public {
        vm.expectRevert(CasaPlans.UnknownPlan.selector);
        plans.panic(bytes32(uint256(1)), "");
    }

    // ---------------- panic path (checks 10-17) ----------------

    function test_panicPath() public {
        (bytes32 planId, bytes[] memory s) = _create("p1", CasaPlans.Policy.MONITOR, ALL);

        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.ACTIVE));
        vm.prank(K[0]);
        plans.postShare(planId, 0, s[0]); // check 10

        bytes memory forged = _sig(stranger, plans.ownerMessageFor("PANIC", planId));
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        plans.panic(planId, forged); // check 11 (E4: a different ML-DSA key)
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        plans.panic(planId, hex"bad0");

        _panic(planId); // check 12: relayed by a stranger
        CasaPlans.Plan memory pl = plans.getPlan(planId);
        assertEq(uint8(pl.state), uint8(CasaPlans.State.TRIGGERED));
        assertEq(uint8(pl.triggerKind), uint8(CasaPlans.Kind.PANIC));
        assertEq(pl.releaseNotBefore, block.number, "panic has no grace");
        assertEq(pl.nonce, 1);

        vm.expectRevert(CasaPlans.ShareMismatch.selector);
        vm.prank(K[0]);
        plans.postShare(planId, 0, s[1]); // check 13
        vm.expectRevert(CasaPlans.NotPlanKeeper.selector);
        vm.prank(K[0]);
        plans.postShare(planId, 1, s[1]); // check 14
        vm.expectRevert(CasaPlans.NotPlanKeeper.selector);
        vm.prank(K[0]);
        plans.postShare(planId, 9, s[1]);

        _post(planId, s, 1);
        vm.expectRevert(CasaPlans.AlreadyPosted.selector);
        vm.prank(K[0]);
        plans.postShare(planId, 0, s[0]);

        vm.prank(K[1]);
        plans.postShare(planId, 1, s[1]);
        vm.prank(K[2]);
        plans.postShare(planId, 2, s[2]);
        pl = plans.getPlan(planId);
        assertEq(uint8(pl.state), uint8(CasaPlans.State.RELEASED)); // check 15
        assertEq(pl.sharesPosted, 3);
        assertEq(pl.postedBitmap, 7);
        assertEq(keepers.keeperOf(K[0]).activeAssignments, 0);

        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.RELEASED));
        vm.prank(K[3]);
        plans.postShare(planId, 3, s[3]); // check 16

        assertEq(plans.owed(K[0]), 1 ether); // check 17
        uint256 before = K[0].balance;
        vm.prank(K[0]);
        plans.withdrawFees();
        assertEq(K[0].balance, before + 1 ether);
    }

    function test_panic_replayRefused() public {
        (bytes32 planId,) = _create("p1", CasaPlans.Policy.REQUIRE_APPROVAL, ALL);
        bytes memory hb = _ownerSig("HEARTBEAT", planId);
        plans.heartbeat(planId, hb);
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        plans.heartbeat(planId, hb); // nonce moved on
    }

    function test_panic_ecdsaOnlyOwnerRefused() public {
        // E4: the owner's ECDSA account sending the tx doesn't help without the ML-DSA signature.
        (bytes32 planId,) = _create("p1", CasaPlans.Policy.MONITOR, ALL);
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        vm.prank(owner);
        plans.panic(planId, "");
        _setMode(owner, 1);
        bytes memory sig = _ownerSig("PANIC", planId);
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.PqcKeyNotRegistered.selector, owner));
        plans.panic(planId, sig);
    }

    function test_feeDustRefunded() public {
        bytes32 salt = keccak256("dust");
        (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env, bytes[] memory s) =
            _params(salt, CasaPlans.Policy.MONITOR, 1, 1, K);
        vm.prank(owner);
        bytes32 planId = plans.createPlan{value: 3 ether + 2}(cp, bundle, env);
        _panic(planId);
        _post(planId, s, 3);
        assertEq(plans.owed(owner), 2, "integer-division dust back to owner");
        assertEq(address(plans).balance, 3 ether + 2);
    }

    // ---------------- leak (checks 18-21) ----------------

    function test_leakPath() public {
        (bytes32 planId, bytes[] memory s) = _create("p2", CasaPlans.Policy.MONITOR, 1);
        vm.expectRevert(CasaPlans.ShareMismatch.selector);
        vm.prank(reporter);
        plans.reportLeak(planId, 4, s[3]);

        vm.prank(reporter);
        plans.reportLeak(planId, 4, s[4]);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.COMPROMISED)); // check 18
        // v1.3: the bond is burned (nobody is paid), and the fee pool is forfeited
        assertEq(keepers.burned(), MIN_BOND); // check 19
        assertEq(keepers.keeperOf(K[4]).bond, 0);
        assertFalse(keepers.isActive(K[4])); // check 20
        assertEq(plans.owed(owner), 0, "fees forfeited, not refunded");
        assertEq(plans.forfeited(), 3 ether);
        assertEq(keepers.keeperOf(K[0]).activeAssignments, 0, "keepers released");

        vm.expectRevert(CasaPlans.BadKeepers.selector); // check 21
        this.createExternal("p3");
    }

    function createExternal(string memory tag) external {
        _create(tag, CasaPlans.Policy.PRE_AUTHORIZED, 4);
    }

    function test_leak_duringGraceAndAfter() public {
        (bytes32 planId, bytes[] memory s) = _create("g", CasaPlans.Policy.MONITOR, 2);
        vm.warp(block.timestamp + MIN_HB + 1);
        plans.triggerByHeartbeat(planId);
        uint64 rnb = plans.getPlan(planId).releaseNotBefore;

        vm.roll(rnb);
        vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
        plans.reportLeak(planId, 0, s[0]);

        vm.roll(rnb - 1);
        vm.prank(reporter);
        plans.reportLeak(planId, 0, s[0]);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.COMPROMISED));
    }

    function test_leak_afterReleaseRefused() public {
        (bytes32 planId, bytes[] memory s) = _create("rel", CasaPlans.Policy.MONITOR, 1);
        _panic(planId);
        _post(planId, s, 3);
        vm.expectRevert(CasaPlans.OutsideLeakWindow.selector);
        plans.reportLeak(planId, 4, s[4]);
    }

    // ---------------- Coalmine policies (checks 22-29) ----------------

    function test_preAuthorized_triggersWithGrace_thenCancel() public {
        (bytes32 planId, bytes[] memory s) = _create("p4", CasaPlans.Policy.PRE_AUTHORIZED, 4);
        vm.expectRevert(CasaPlans.RungNotBroken.selector);
        plans.onRungBroken(planId);

        _breakRung(rung1);
        vm.prank(stranger);
        plans.onRungBroken(planId);
        CasaPlans.Plan memory pl = plans.getPlan(planId);
        assertEq(uint8(pl.state), uint8(CasaPlans.State.TRIGGERED)); // check 22
        assertEq(uint8(pl.triggerKind), uint8(CasaPlans.Kind.RUNG));
        assertEq(pl.releaseNotBefore, block.number + plans.GRACE_BLOCKS());

        vm.expectRevert(abi.encodeWithSelector(CasaPlans.NotYet.selector, pl.releaseNotBefore));
        vm.prank(K[0]);
        plans.postShare(planId, 0, s[0]); // check 23

        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.CANCELLED)); // check 24
        assertEq(plans.owed(owner), 3 ether);
        assertEq(keepers.keeperOf(K[0]).activeAssignments, 0);
    }

    function test_monitor_advisesOnce() public {
        (bytes32 planId,) = _create("p5", CasaPlans.Policy.MONITOR, 4);
        _breakRung(rung1);
        plans.onRungBroken(planId);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.ACTIVE)); // check 25
        assertTrue(plans.getPlan(planId).advised);
        vm.expectRevert(CasaPlans.AlreadyAdvised.selector);
        plans.onRungBroken(planId); // check 26
    }

    function test_requireApproval() public {
        (bytes32 planId,) = _create("p6", CasaPlans.Policy.REQUIRE_APPROVAL, 4);
        bytes memory early = _ownerSig("APPROVE", planId);
        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.ACTIVE));
        plans.approve(planId, early);

        _breakRung(rung1);
        plans.onRungBroken(planId);
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.PENDING_APPROVAL)); // check 27

        bytes memory sig = _ownerSig("APPROVE", planId);
        plans.approve(planId, sig);
        CasaPlans.Plan memory pl = plans.getPlan(planId);
        assertEq(uint8(pl.state), uint8(CasaPlans.State.TRIGGERED)); // check 28
        assertEq(uint8(pl.triggerKind), uint8(CasaPlans.Kind.RUNG_APPROVED));
        assertEq(pl.releaseNotBefore, block.number);

        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.TRIGGERED));
        plans.approve(planId, sig); // check 29
    }

    function test_onRungBroken_triggerNotEnabled() public {
        (bytes32 planId,) = _create("p7", CasaPlans.Policy.PRE_AUTHORIZED, 1);
        vm.expectRevert(CasaPlans.TriggerNotEnabled.selector);
        plans.onRungBroken(planId);
    }

    // ---------------- heartbeat ----------------

    function test_heartbeat() public {
        (bytes32 planId,) = _create("hb", CasaPlans.Policy.MONITOR, 2);
        vm.warp(block.timestamp + MIN_HB);
        vm.expectRevert(CasaPlans.NotExpired.selector);
        plans.triggerByHeartbeat(planId);
        assertFalse(plans.isExpired(planId));

        bytes memory sig = _ownerSig("HEARTBEAT", planId);
        plans.heartbeat(planId, sig);
        assertEq(plans.getPlan(planId).lastHeartbeat, block.timestamp);

        vm.warp(block.timestamp + MIN_HB + 1);
        assertTrue(plans.isExpired(planId));
        plans.triggerByHeartbeat(planId);
        CasaPlans.Plan memory pl = plans.getPlan(planId);
        assertEq(uint8(pl.state), uint8(CasaPlans.State.TRIGGERED));
        assertEq(uint8(pl.triggerKind), uint8(CasaPlans.Kind.HEARTBEAT));
        assertEq(pl.releaseNotBefore, block.number + plans.GRACE_BLOCKS());
    }

    function test_heartbeat_notEnabled() public {
        (bytes32 planId,) = _create("hb2", CasaPlans.Policy.MONITOR, 1);
        bytes memory sig = _ownerSig("HEARTBEAT", planId);
        vm.expectRevert(CasaPlans.TriggerNotEnabled.selector);
        plans.heartbeat(planId, sig);
        vm.expectRevert(CasaPlans.TriggerNotEnabled.selector);
        plans.triggerByHeartbeat(planId);
    }

    // ---------------- cancel ----------------

    function test_cancel_rules() public {
        (bytes32 planId, bytes[] memory s) = _create("c", CasaPlans.Policy.MONITOR, 1);
        _panic(planId);
        _post(planId, s, 2);
        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig); // 2 < threshold: still cancellable
        assertEq(uint8(_state(planId)), uint8(CasaPlans.State.CANCELLED));
        assertEq(plans.owed(owner), 1 ether, "unspent fees refunded");

        (bytes32 p2, bytes[] memory s2) = _create("c2", CasaPlans.Policy.MONITOR, 1);
        _panic(p2);
        _post(p2, s2, 3);
        bytes memory sig2 = _ownerSig("CANCEL", p2);
        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.RELEASED));
        plans.cancel(p2, sig2);
    }

    // ---------------- reportExecution and views ----------------

    function test_reportExecution() public {
        (bytes32 planId, bytes[] memory s) = _create("x", CasaPlans.Policy.MONITOR, 1);
        vm.expectRevert(abi.encodeWithSelector(CasaPlans.WrongState.selector, CasaPlans.State.ACTIVE));
        plans.reportExecution(planId, "bitcoin-signet", bytes32(uint256(1)));
        _panic(planId);
        _post(planId, s, 3);
        vm.expectRevert(CasaPlans.NotAuthorised.selector);
        vm.prank(stranger);
        plans.reportExecution(planId, "bitcoin-signet", bytes32(uint256(1)));
        vm.prank(K[4]);
        plans.reportExecution(planId, "bitcoin-signet", bytes32(uint256(1)));
        vm.prank(owner);
        plans.reportExecution(planId, "bitcoin-signet", bytes32(uint256(1)));
    }

    function test_ownerMessageLayout() public {
        (bytes32 planId,) = _create("m", CasaPlans.Policy.MONITOR, 1);
        bytes memory m = plans.ownerMessageFor("PANIC", planId);
        assertEq(m, abi.encodePacked("CASA:v1:", "PANIC", block.chainid, address(plans), planId, uint256(0)));
        assertEq(m.length, 8 + 5 + 32 + 20 + 32 + 32);
    }
}
