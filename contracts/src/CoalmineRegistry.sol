// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CoalmineRung} from "./CoalmineRung.sol";

/// @title CoalmineRegistry
/// @notice Creates Coalmine rungs and gives each a unique id (1, 2, 3, ...).
/// @dev Added in v1.2. In v1.1 CasaPlans pointed at one immutable CoalmineRung whose id was the
/// constant 1, so the backup rung from the demo run-of-show could not be used by any plan.
/// Only the curator creates rungs, so a rung's category label is the curator's statement, not a
/// stranger's. Curator power is limited: a plan binds the rung's address when it is created, so a
/// rung added later can never affect an existing plan.
contract CoalmineRegistry {
    struct CurveParams {
        uint256 p;
        uint256 a;
        uint256 b;
        uint256 n;
        uint256 gx;
        uint256 gy;
    }

    address public immutable curator;
    uint256 public rungCount;
    mapping(uint256 => address) public rungOf;

    event RungCreated(uint256 indexed rungId, address rung, uint16 bits, CoalmineRung.Category category);

    error NotCurator();

    constructor() {
        curator = msg.sender;
    }

    function createRung(
        CurveParams calldata c,
        uint16 bits,
        CoalmineRung.Category category,
        uint64 commitDelay,
        uint64 revealWindow
    ) external returns (uint256 rungId, address rung) {
        if (msg.sender != curator) revert NotCurator();
        rungId = ++rungCount;
        rung = address(
            new CoalmineRung(rungId, c.p, c.a, c.b, c.n, c.gx, c.gy, bits, category, commitDelay, revealWindow)
        );
        rungOf[rungId] = rung;
        emit RungCreated(rungId, rung, bits, category);
    }

    function isBroken(uint256 rungId) external view returns (bool) {
        address rung = rungOf[rungId];
        return rung != address(0) && CoalmineRung(rung).isBroken(rungId);
    }
}
