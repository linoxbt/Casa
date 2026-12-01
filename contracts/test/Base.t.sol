// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockPqc} from "./mocks/MockPqc.sol";
import {CasaKeepers} from "../src/CasaKeepers.sol";
import {CasaPlans} from "../src/CasaPlans.sol";
import {CoalmineRung} from "../src/CoalmineRung.sol";
import {CoalmineRegistry} from "../src/CoalmineRegistry.sol";
import {ModArith} from "../src/lib/ModArith.sol";

/// Shared fixture: precompile mocks, a registry with two un-activated rungs on the test curve,
/// five bonded keepers and helpers to create plans and sign owner messages.
abstract contract Base is Test {
    address constant VERIFY = address(0xa01);
    address constant KEYS = address(0xa02);

    // Test curve from the reference bundle: y^2 = x^3 + x + 28 over F_10007, prime order 9851.
    uint256 constant P = 10007;
    uint256 constant A = 1;
    uint256 constant B = 28;
    uint256 constant N = 9851;
    uint256 constant GX = 2;
    uint256 constant GY = 5425;

    uint256 constant MIN_BOND = 10 ether;
    uint64 constant EXIT_DELAY = 1 days;
    uint256 constant MIN_FEE = 0.5 ether;
    uint64 constant MIN_HB = 600;

    CasaKeepers keepers;
    CasaPlans plans;
    CoalmineRegistry registry;
    CoalmineRung rung1;
    CoalmineRung rung2;

    address deployer = makeAddr("deployer");
    address owner = makeAddr("owner");
    address solver = makeAddr("solver");
    address stranger = makeAddr("stranger");
    address reporter = makeAddr("reporter");
    address[] K;

    function setUp() public virtual {
        MockPqc mock = new MockPqc();
        vm.etch(VERIFY, address(mock).code);
        vm.etch(KEYS, address(mock).code);

        vm.startPrank(deployer);
        keepers = new CasaKeepers(MIN_BOND, EXIT_DELAY);
        registry = new CoalmineRegistry();
        CoalmineRegistry.CurveParams memory c = CoalmineRegistry.CurveParams(P, A, B, N, GX, GY);
        (, address r1) = registry.createRung(c, 14, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600);
        (, address r2) = registry.createRung(c, 14, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600);
        rung1 = CoalmineRung(r1);
        rung2 = CoalmineRung(r2);
        plans = new CasaPlans(address(keepers), address(registry), MIN_FEE, MIN_HB);
        keepers.setPlans(address(plans));
        vm.stopPrank();

        for (uint256 i; i < 5; ++i) {
            address k = makeAddr(string.concat("keeper", vm.toString(i)));
            K.push(k);
            _registerKeeper(k);
        }
        vm.deal(owner, 1000 ether);
        vm.roll(100);
    }

    // ---------------- helpers ----------------

    function _registerKeeper(address k) internal {
        vm.deal(k, 100 ether);
        vm.prank(k);
        keepers.register{value: MIN_BOND}(keccak256(abi.encodePacked("kem", k)));
    }

    function _setMode(address account, uint8 m) internal {
        MockPqc(KEYS).setMode(account, m);
    }

    function _sig(address signer, bytes memory message) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encodePacked("ok", abi.encodePacked("pk", signer), message)));
    }

    function _ownerSig(bytes memory action, bytes32 planId) internal view returns (bytes memory) {
        return _sig(owner, plans.ownerMessageFor(action, planId));
    }

    function _shares(bytes32 salt, uint256 n) internal pure returns (bytes[] memory s) {
        s = new bytes[](n);
        for (uint256 i; i < n; ++i) {
            // 33 bytes, like a shamir-secret-sharing share of a 32-byte key
            s[i] = abi.encodePacked(keccak256(abi.encodePacked(salt, i)), uint8(i + 1));
        }
    }

    function _params(bytes32 salt, CasaPlans.Policy policy, uint8 triggers, uint256 rungId, address[] memory ks)
        internal
        view
        returns (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env, bytes[] memory shares)
    {
        bytes32 planId = plans.planIdOf(owner, salt);
        shares = _shares(salt, ks.length);
        bytes32[] memory commits = new bytes32[](ks.length);
        env = new bytes[](ks.length);
        for (uint256 i; i < ks.length; ++i) {
            commits[i] = plans.shareCommitment(planId, uint8(i), shares[i]);
            env[i] = hex"1234";
        }
        bundle = abi.encodePacked("ciphertext-", salt);
        cp = CasaPlans.CreateParams({
            salt: salt,
            threshold: 3,
            policy: policy,
            triggers: triggers,
            heartbeatPeriod: MIN_HB,
            rungId: rungId,
            bundleHash: keccak256(bundle),
            outputsCommitment: keccak256("outputs"),
            keepers: ks,
            shareCommitments: commits
        });
    }

    function _create(string memory tag, CasaPlans.Policy policy, uint8 triggers)
        internal
        returns (bytes32 planId, bytes[] memory shares)
    {
        return _createOn(tag, policy, triggers, 1);
    }

    function _createOn(string memory tag, CasaPlans.Policy policy, uint8 triggers, uint256 rungId)
        internal
        returns (bytes32 planId, bytes[] memory shares)
    {
        bytes32 salt = keccak256(bytes(tag));
        (CasaPlans.CreateParams memory cp, bytes memory bundle, bytes[] memory env, bytes[] memory s) =
            _params(salt, policy, triggers, rungId, K);
        vm.prank(owner);
        planId = plans.createPlan{value: 3 ether}(cp, bundle, env);
        shares = s;
    }

    function _state(bytes32 planId) internal view returns (CasaPlans.State) {
        return plans.getPlan(planId).state;
    }

    function _panic(bytes32 planId) internal {
        bytes memory sig = _ownerSig("PANIC", planId);
        vm.prank(stranger);
        plans.panic(planId, sig);
    }

    function _post(bytes32 planId, bytes[] memory shares, uint256 count) internal {
        for (uint256 i; i < count; ++i) {
            vm.prank(K[i]);
            plans.postShare(planId, uint8(i), shares[i]);
        }
    }

    /// Activate a rung, brute-force d with the library's affine formulas, and claim it.
    function _breakRung(CoalmineRung r) internal returns (uint256 d) {
        r.activate();
        d = _solve(r.px(), r.py());
        bytes32 salt = keccak256("salt");
        vm.prank(solver);
        r.commit(keccak256(abi.encode(d, solver, salt)));
        vm.roll(block.number + 2);
        bytes memory sig = _sig(solver, r.claimMessage(d));
        vm.prank(solver);
        r.reveal(d, salt, sig);
    }

    function _solve(uint256 px, uint256 py) internal pure returns (uint256 d) {
        ModArith.Point memory G = ModArith.Point(GX, GY, false);
        ModArith.Point memory R = ModArith.Point(0, 0, true);
        for (d = 1; d < N; ++d) {
            R = ModArith.add(R, G, A, P);
            if (R.x == px && R.y == py) return d;
        }
        revert("unsolved");
    }
}
