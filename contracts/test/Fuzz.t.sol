// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CasaPlans} from "../src/CasaPlans.sol";

/// C13: fuzzing of postShare, reportLeak and createPlan bounds.
contract FuzzTest is Base {
    function testFuzz_postShare_onlyExactShareAccepted(uint8 idx, bytes calldata share) public {
        (bytes32 planId, bytes[] memory s) = _create("f", CasaPlans.Policy.MONITOR, 1);
        _panic(planId);
        idx = uint8(bound(idx, 0, 4));
        vm.assume(keccak256(share) != keccak256(s[idx]));
        vm.expectRevert(CasaPlans.ShareMismatch.selector);
        vm.prank(K[idx]);
        plans.postShare(planId, idx, share);
    }

    function testFuzz_reportLeak_onlyExactShare(uint8 idx, bytes calldata share) public {
        (bytes32 planId, bytes[] memory s) = _create("f", CasaPlans.Policy.MONITOR, 1);
        idx = uint8(bound(idx, 0, 4));
        vm.assume(keccak256(share) != keccak256(s[idx]));
        vm.expectRevert(CasaPlans.ShareMismatch.selector);
        plans.reportLeak(planId, idx, share);
        assertTrue(keepers.isActive(K[idx]));
    }

    function testFuzz_shareFromOnePlanDoesNotFitAnother(uint8 i, uint8 j) public {
        i = uint8(bound(i, 0, 4));
        j = uint8(bound(j, 0, 4));
        (, bytes[] memory s1) = _create("one", CasaPlans.Policy.MONITOR, 1);
        (bytes32 p2,) = _create("two", CasaPlans.Policy.MONITOR, 1);
        vm.expectRevert(CasaPlans.ShareMismatch.selector);
        plans.reportLeak(p2, j, s1[i]);
    }

    function testFuzz_createPlan_thresholdBounds(uint8 n, uint8 t) public {
        n = uint8(bound(n, 0, 12));
        t = uint8(bound(t, 0, 12));
        while (K.length < n) {
            address k = makeAddr(string.concat("extra", vm.toString(K.length)));
            _registerKeeper(k);
            K.push(k);
        }
        address[] memory ks = new address[](n);
        for (uint256 i; i < n; ++i) {
            ks[i] = K[i];
        }
        (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env,) =
            _params(keccak256("t"), CasaPlans.Policy.MONITOR, 1, 1, ks);
        cp.threshold = t;
        bool valid = n <= 9 && t >= 2 && t <= n;
        if (!valid) vm.expectRevert(CasaPlans.BadThreshold.selector);
        vm.prank(owner);
        plans.createPlan{value: 5 ether}(cp, bundle, env);
    }

    /// The 9th keeper (index 8) is the highest bitmap bit: it can post only once.
    function test_nineKeepers_lastIndexPostsOnce() public {
        while (K.length < 9) {
            address k = makeAddr(string.concat("extra", vm.toString(K.length)));
            _registerKeeper(k);
            K.push(k);
        }
        (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env, bytes[] memory s) =
            _params(keccak256("nine"), CasaPlans.Policy.MONITOR, 1, 1, K);
        vm.prank(owner);
        bytes32 planId = plans.createPlan{value: 3 ether}(cp, bundle, env);
        _panic(planId);
        vm.prank(K[8]);
        plans.postShare(planId, 8, s[8]);
        vm.expectRevert(CasaPlans.AlreadyPosted.selector);
        vm.prank(K[8]);
        plans.postShare(planId, 8, s[8]);
        assertEq(plans.getPlan(planId).postedBitmap, 1 << 8);
    }
}
