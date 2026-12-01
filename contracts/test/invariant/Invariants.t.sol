// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "../Base.t.sol";
import {Handler} from "./Handler.sol";
import {CasaPlans} from "../../src/CasaPlans.sol";

/// C14: the section 12.3 invariants (as amended in v1.2) under random call sequences.
/// Invariant 7 (RungBroken implies d·G = P was checked) is covered in Coalmine.t.sol.
contract InvariantsTest is Base {
    Handler handler;

    function setUp() public override {
        super.setUp();
        handler = new Handler(plans, keepers, owner, K);
        targetContract(address(handler));
    }

    function _sumBits(uint256 x) internal pure returns (uint256 c) {
        while (x != 0) {
            c += x & 1;
            x >>= 1;
        }
    }

    /// 1 + 2: shares are only accepted while TRIGGERED; RELEASED means exactly `threshold` shares.
    function invariant_sharesMatchState() public view {
        for (uint256 i; i < handler.idsLength(); ++i) {
            CasaPlans.Plan memory pl = plans.getPlan(handler.ids(i));
            assertEq(_sumBits(pl.postedBitmap), pl.sharesPosted);
            assertLe(pl.sharesPosted, pl.threshold);
            if (pl.state == CasaPlans.State.RELEASED) assertEq(pl.sharesPosted, pl.threshold);
            if (pl.state == CasaPlans.State.ACTIVE || pl.state == CasaPlans.State.PENDING_APPROVAL) {
                assertEq(pl.sharesPosted, 0);
            }
            if (pl.sharesPosted > 0) assertGe(pl.triggeredAtBlock, 1);
            assertEq(pl.postedBitmap & pl.leakedBitmap, 0, "a posted share is never a leak");
        }
    }

    /// 3: commitments never change after createPlan.
    function invariant_commitmentsImmutable() public view {
        for (uint256 i; i < handler.idsLength(); ++i) {
            bytes32 id = handler.ids(i);
            CasaPlans.Plan memory pl = plans.getPlan(id);
            assertEq(pl.bundleHash, handler.bundleHashAtCreate(id));
            assertEq(pl.outputsCommitment, handler.outputsAtCreate(id));
            assertEq(keccak256(abi.encode(pl.shareCommitments)), handler.commitsHashAtCreate(id));
            assertEq(pl.keepers.length, 5);
        }
    }

    /// 4: forged owner actions never get through (the nonce only moves with a valid signature,
    /// and the handler's forgedPanic always uses junk signatures).
    function invariant_noUntriggeredRelease() public view {
        for (uint256 i; i < handler.idsLength(); ++i) {
            CasaPlans.Plan memory pl = plans.getPlan(handler.ids(i));
            if (pl.state == CasaPlans.State.TRIGGERED || pl.state == CasaPlans.State.RELEASED) {
                assertTrue(pl.triggerKind == CasaPlans.Kind.PANIC || pl.triggerKind == CasaPlans.Kind.HEARTBEAT);
                if (pl.triggerKind == CasaPlans.Kind.PANIC) assertGe(pl.nonce, 1);
            }
        }
    }

    /// 6: solvency. CasaPlans holds at least feesHeld + owed; CasaKeepers holds at least the
    /// bonds plus slashing proceeds owed.
    function invariant_solvency() public view {
        uint256 held;
        for (uint256 i; i < handler.idsLength(); ++i) {
            held += plans.getPlan(handler.ids(i)).feesHeld;
        }
        uint256 owedPlans = plans.owed(owner);
        for (uint256 i; i < K.length; ++i) {
            owedPlans += plans.owed(K[i]);
        }
        assertGe(address(plans).balance, held + owedPlans);

        uint256 bonds;
        uint256 owedKeepers = keepers.owed(owner) + keepers.owed(address(handler));
        for (uint256 i; i < K.length; ++i) {
            bonds += keepers.keeperOf(K[i]).bond;
            owedKeepers += keepers.owed(K[i]);
        }
        assertGe(address(keepers).balance, bonds + owedKeepers);
    }

    /// Assignment accounting: a keeper is assigned exactly to the plans that aren't terminal.
    function invariant_assignmentsMatchLivePlans() public view {
        uint256 live;
        for (uint256 i; i < handler.idsLength(); ++i) {
            CasaPlans.State s = plans.getPlan(handler.ids(i)).state;
            if (s == CasaPlans.State.ACTIVE || s == CasaPlans.State.PENDING_APPROVAL || s == CasaPlans.State.TRIGGERED)
            {
                live++;
            }
        }
        for (uint256 i; i < K.length; ++i) {
            assertEq(keepers.keeperOf(K[i]).activeAssignments, live);
        }
    }
}
