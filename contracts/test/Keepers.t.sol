// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CasaKeepers} from "../src/CasaKeepers.sol";
import {CasaPlans} from "../src/CasaPlans.sol";
import {PqcAuth} from "../src/lib/PqcAuth.sol";

contract KeepersTest is Base {
    function test_fiveKeepersRegistered() public view {
        assertEq(keepers.allKeepers().length, 5); // reference check 8
        CasaKeepers.Keeper memory k = keepers.keeperOf(K[0]);
        assertEq(k.bond, MIN_BOND);
        assertTrue(k.active);
        assertTrue(keepers.isActive(K[0]));
    }

    function test_register_reverts() public {
        address k = makeAddr("newKeeper");
        vm.deal(k, 100 ether);
        vm.startPrank(k);
        vm.expectRevert(abi.encodeWithSelector(CasaKeepers.BondTooLow.selector, 1 ether, MIN_BOND));
        keepers.register{value: 1 ether}(bytes32(uint256(1)));
        vm.expectRevert(CasaKeepers.ZeroKemKeyHash.selector);
        keepers.register{value: MIN_BOND}(bytes32(0));
        vm.stopPrank();

        _setMode(k, 1);
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.PqcKeyNotRegistered.selector, k));
        vm.prank(k);
        keepers.register{value: MIN_BOND}(bytes32(uint256(1)));
        _setMode(k, 2);
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.PqcKeyNotProven.selector, k));
        vm.prank(k);
        keepers.register{value: MIN_BOND}(bytes32(uint256(1)));

        vm.expectRevert(CasaKeepers.AlreadyRegistered.selector);
        vm.prank(K[0]);
        keepers.register{value: MIN_BOND}(bytes32(uint256(1)));
    }

    function test_updateKemKeyHash_and_topUp() public {
        vm.startPrank(K[0]);
        keepers.updateKemKeyHash(bytes32(uint256(7)));
        keepers.topUp{value: 1 ether}();
        vm.stopPrank();
        CasaKeepers.Keeper memory k = keepers.keeperOf(K[0]);
        assertEq(k.kemKeyHash, bytes32(uint256(7)));
        assertEq(k.bond, MIN_BOND + 1 ether);
        vm.expectRevert(abi.encodeWithSelector(CasaKeepers.NotActive.selector, stranger));
        vm.prank(stranger);
        keepers.topUp();
    }

    function test_exitLifecycle() public {
        vm.prank(K[0]);
        vm.expectRevert(CasaKeepers.ExitNotRequested.selector);
        keepers.withdrawBond();

        (bytes32 planId,) = _create("p", CasaPlans.Policy.MONITOR, 1);
        vm.prank(K[0]);
        keepers.requestExit();
        assertFalse(keepers.isActive(K[0]), "exiting keeper is not selectable");

        vm.prank(K[0]);
        vm.expectRevert(
            abi.encodeWithSelector(CasaKeepers.ExitDelayNotOver.selector, uint64(block.timestamp + EXIT_DELAY))
        );
        keepers.withdrawBond();

        vm.warp(block.timestamp + EXIT_DELAY);
        vm.prank(K[0]);
        vm.expectRevert(abi.encodeWithSelector(CasaKeepers.StillAssigned.selector, uint32(1)));
        keepers.withdrawBond();

        bytes memory sig = _ownerSig("CANCEL", planId);
        plans.cancel(planId, sig);
        // v1.3: the delay now also runs from the last release (the cancel)
        vm.prank(K[0]);
        vm.expectRevert(abi.encodeWithSelector(CasaKeepers.ExitDelayNotOver.selector, uint64(block.timestamp + EXIT_DELAY)));
        keepers.withdrawBond();
        vm.warp(block.timestamp + EXIT_DELAY);
        uint256 before = K[0].balance;
        vm.prank(K[0]);
        keepers.withdrawBond();
        assertEq(K[0].balance, before + MIN_BOND);
        assertFalse(keepers.keeperOf(K[0]).active);
    }

    function test_exitingKeeperCannotBeAssigned() public {
        vm.prank(K[0]);
        keepers.requestExit();
        (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env,) =
            _params(keccak256("x"), CasaPlans.Policy.MONITOR, 1, 1, K);
        vm.expectRevert(CasaPlans.BadKeepers.selector);
        vm.prank(owner);
        plans.createPlan{value: 3 ether}(cp, bundle, env);
    }

    function test_onlyPlansHooks() public {
        address[] memory ks = new address[](1);
        ks[0] = K[0];
        vm.expectRevert(CasaKeepers.NotPlans.selector);
        keepers.assign(ks);
        vm.expectRevert(CasaKeepers.NotPlans.selector);
        keepers.release(ks);
        vm.expectRevert(CasaKeepers.NotPlans.selector);
        keepers.slash(K[0], stranger);
    }

    // ---------------- v1.3 revert tests ----------------

    function test_requestExit_twiceRefused() public {
        vm.prank(K[0]);
        keepers.requestExit();
        vm.prank(K[0]);
        vm.expectRevert(CasaKeepers.AlreadyExiting.selector);
        keepers.requestExit();
    }

    function test_requestExit_inactiveRefused() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(CasaKeepers.NotActive.selector, stranger));
        keepers.requestExit();
    }

    function test_release_unassignedReverts() public {
        address[] memory ks = new address[](1);
        ks[0] = K[0];
        vm.prank(address(plans));
        vm.expectRevert(abi.encodeWithSelector(CasaKeepers.NotAssigned.selector, K[0]));
        keepers.release(ks);
    }

    function test_setPlans_onlyOnceByDeployer() public {
        vm.expectRevert(CasaKeepers.NotDeployer.selector);
        keepers.setPlans(stranger);
        vm.expectRevert(CasaKeepers.PlansAlreadySet.selector);
        vm.prank(deployer);
        keepers.setPlans(stranger);
    }
}
