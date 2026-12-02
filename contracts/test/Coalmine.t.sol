// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CoalmineRung} from "../src/CoalmineRung.sol";
import {CoalmineRegistry} from "../src/CoalmineRegistry.sol";
import {ModArith} from "../src/lib/ModArith.sol";
import {PqcAuth} from "../src/lib/PqcAuth.sol";

contract CoalmineTest is Base {
    bytes32 constant SALT = keccak256("salt");

    function _activateAndSolve() internal returns (uint256 d) {
        rung1.activate();
        d = _solve(rung1.px(), rung1.py());
    }

    function _commit(address who, uint256 d) internal {
        vm.prank(who);
        rung1.commit(keccak256(abi.encode(d, who, SALT)));
    }

    // ---- registry

    function test_registry_assignsSequentialIds() public view {
        assertEq(registry.rungCount(), 2);
        assertEq(registry.rungOf(1), address(rung1));
        assertEq(registry.rungOf(2), address(rung2));
        assertEq(rung1.rungId(), 1);
        assertEq(rung2.rungId(), 2);
        assertEq(registry.rungOf(3), address(0));
    }

    function test_registry_onlyCurator() public {
        CoalmineRegistry.CurveParams memory c = CoalmineRegistry.CurveParams(P, A, B, N, GX, GY);
        vm.expectRevert(CoalmineRegistry.NotCurator.selector);
        vm.prank(stranger);
        registry.createRung(c, 14, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600);
    }

    function test_constructor_rejectsBadParams() public {
        vm.expectRevert(CoalmineRung.BadParams.selector);
        new CoalmineRung(1, 10009, A, B, N, GX, GY, 14, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600); // p ≡ 1 mod 4
        vm.expectRevert(CoalmineRung.BadParams.selector);
        new CoalmineRung(1, P, A, B, N, GX, GY + 1, 14, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600); // G off curve
        vm.expectRevert(CoalmineRung.BadParams.selector);
        new CoalmineRung(0, P, A, B, N, GX, GY, 14, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600); // id 0
    }

    // ---- activation (reference check 1)

    function test_activate_derivesTargetOnCurve() public {
        vm.recordLogs();
        rung1.activate();
        assertEq(uint8(rung1.state()), uint8(CoalmineRung.State.ACTIVE));
        assertTrue(ModArith.onCurve(ModArith.Point(rung1.px(), rung1.py(), false), A, B, P));
        assertEq(rung1.py() % 2, 0, "even root");
        vm.expectRevert(abi.encodeWithSelector(CoalmineRung.WrongState.selector, 0, 1));
        rung1.activate();
    }

    function test_activate_rungsGetDifferentTargets() public {
        rung1.activate();
        rung2.activate();
        assertTrue(rung1.seed() != rung2.seed(), "rungId is part of the seed");
    }

    function test_commit_beforeActivateReverts() public {
        vm.expectRevert(abi.encodeWithSelector(CoalmineRung.WrongState.selector, 1, 0));
        rung1.commit(bytes32(uint256(1)));
    }

    // ---- reveal (reference checks 2-7)

    function test_reveal_happyPath() public {
        uint256 d = _activateAndSolve(); // check 2
        vm.deal(address(this), 1 ether);
        rung1.fund{value: 1 ether}();
        _commit(solver, d);
        vm.roll(block.number + 2);
        bytes memory sig = _sig(solver, rung1.claimMessage(d));
        vm.prank(solver);
        rung1.reveal(d, SALT, sig);
        assertTrue(rung1.isBroken(1)); // check 6
        assertFalse(rung1.isBroken(2));
        assertTrue(registry.isBroken(1));
        assertEq(rung1.solver(), solver);
        assertEq(rung1.solution(), d);
        assertEq(rung1.owed(solver), 1 ether); // check 7
        assertEq(rung1.bounty(), 0);
        vm.prank(solver);
        rung1.withdraw();
        assertEq(solver.balance, 1 ether);
    }

    function test_reveal_tooEarly() public {
        uint256 d = _activateAndSolve();
        _commit(solver, d);
        bytes memory sig = _sig(solver, rung1.claimMessage(d));
        vm.expectRevert(abi.encodeWithSelector(CoalmineRung.RevealTooEarly.selector, uint64(block.number + 2)));
        vm.prank(solver);
        rung1.reveal(d, SALT, sig); // check 3
    }

    function test_reveal_tooLate() public {
        uint256 d = _activateAndSolve();
        _commit(solver, d);
        uint64 latest = uint64(block.number) + rung1.revealWindow();
        vm.roll(uint256(latest) + 1);
        bytes memory sig = _sig(solver, rung1.claimMessage(d));
        vm.expectRevert(abi.encodeWithSelector(CoalmineRung.RevealTooLate.selector, latest));
        vm.prank(solver);
        rung1.reveal(d, SALT, sig);
    }

    function test_reveal_wrongSolution() public {
        uint256 d = _activateAndSolve();
        uint256 wrong = d == 1 ? 2 : d - 1;
        _commit(solver, wrong);
        vm.roll(block.number + 2);
        bytes memory sig = _sig(solver, rung1.claimMessage(wrong));
        vm.expectRevert(CoalmineRung.WrongSolution.selector);
        vm.prank(solver);
        rung1.reveal(wrong, SALT, sig); // check 4
    }

    function test_reveal_outOfRange() public {
        _activateAndSolve();
        _commit(solver, N);
        vm.roll(block.number + 2);
        vm.expectRevert(CoalmineRung.OutOfRange.selector);
        vm.prank(solver);
        rung1.reveal(N, SALT, "");
    }

    function test_reveal_badSignature() public {
        uint256 d = _activateAndSolve();
        _commit(solver, d);
        vm.roll(block.number + 2);
        bytes memory forged = _sig(stranger, rung1.claimMessage(d)); // another account's key
        vm.expectRevert(PqcAuth.BadPqcSignature.selector);
        vm.prank(solver);
        rung1.reveal(d, SALT, forged); // check 5
    }

    function test_reveal_unregisteredSolverKey() public {
        uint256 d = _activateAndSolve();
        _commit(solver, d);
        vm.roll(block.number + 2);
        _setMode(solver, 1);
        bytes memory sig = _sig(solver, rung1.claimMessage(d));
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.PqcKeyNotRegistered.selector, solver));
        vm.prank(solver);
        rung1.reveal(d, SALT, sig);
    }

    function test_reveal_frontRunnerCannotCopy() public {
        uint256 d = _activateAndSolve();
        _commit(solver, d);
        // The front-runner copies the solver's commitment hash: it binds the solver's address.
        vm.prank(stranger);
        rung1.commit(keccak256(abi.encode(d, solver, SALT)));
        vm.roll(block.number + 2);
        bytes memory solverSig = _sig(solver, rung1.claimMessage(d));
        vm.expectRevert(CoalmineRung.CommitMismatch.selector);
        vm.prank(stranger);
        rung1.reveal(d, SALT, solverSig);
        address nobody = makeAddr("nobody");
        vm.expectRevert(CoalmineRung.NoCommit.selector);
        vm.prank(nobody);
        rung1.reveal(d, SALT, solverSig);
    }

    function test_reveal_afterBrokenReverts() public {
        uint256 d = _breakRung(rung1);
        vm.expectRevert(abi.encodeWithSelector(CoalmineRung.WrongState.selector, 1, 2));
        vm.prank(solver);
        rung1.reveal(d, SALT, "");
    }

    // ---- V3: scalar multiplication

    function test_mul_matchesRepeatedAddition() public pure {
        ModArith.Point memory G = ModArith.Point(GX, GY, false);
        ModArith.Point memory R = ModArith.Point(0, 0, true);
        for (uint256 d = 1; d <= 300; ++d) {
            R = ModArith.add(R, G, A, P);
            ModArith.Point memory M = ModArith.mul(d, G, A, P);
            assertEq(M.x, R.x);
            assertEq(M.y, R.y);
        }
    }

    function test_mul_orderIsN() public pure {
        ModArith.Point memory G = ModArith.Point(GX, GY, false);
        assertTrue(ModArith.mul(N, G, A, P).inf, "n*G = O");
        assertFalse(ModArith.mul(N - 1, G, A, P).inf);
    }

    function testFuzz_mul_isHomomorphic(uint256 d1, uint256 d2) public pure {
        d1 = bound(d1, 1, N - 1);
        d2 = bound(d2, 1, N - 1);
        ModArith.Point memory G = ModArith.Point(GX, GY, false);
        ModArith.Point memory lhs = ModArith.add(ModArith.mul(d1, G, A, P), ModArith.mul(d2, G, A, P), A, P);
        ModArith.Point memory rhs = ModArith.mul(addmod(d1, d2, N), G, A, P);
        assertEq(lhs.inf, rhs.inf);
        if (!lhs.inf) {
            assertEq(lhs.x, rhs.x);
            assertEq(lhs.y, rhs.y);
            assertTrue(ModArith.onCurve(lhs, A, B, P));
        }
    }

    // ---------------- v1.3 ----------------

    function test_v13_fundAfterBrokenRefused() public {
        _breakRung(rung1);
        vm.expectRevert(abi.encodeWithSelector(CoalmineRung.WrongState.selector, CoalmineRung.State.ACTIVE, CoalmineRung.State.BROKEN));
        rung1.fund{value: 1 ether}();
    }

    function test_v13_getRungReturnsEverything() public {
        uint256 d = _breakRung(rung1);
        CoalmineRung.RungView memory v = rung1.getRung();
        assertEq(v.rungId, 1);
        assertEq(uint8(v.state), uint8(CoalmineRung.State.BROKEN));
        assertEq(v.solver, solver);
        assertEq(v.solution, d);
        assertEq(v.px, rung1.px());
        assertEq(v.p, rung1.p());
    }
}
