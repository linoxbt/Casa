// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PqcAuth} from "./lib/PqcAuth.sol";
import {ModArith} from "./lib/ModArith.sol";

/// @title CoalmineRung
/// @notice One elliptic-curve discrete-log challenge. The target point is derived on chain at
/// activation from a block hash, so nobody (the deployer included) knows its discrete log.
/// A solution is claimed with commit-reveal and an ML-DSA-87 signature by the solver.
/// The MVP rung (40 bits) is a CLASSICAL_BENCHMARK: solvable on a laptop by design.
/// @dev v1.2: rungs are created by CoalmineRegistry, which assigns `rungId`. In v1.1 the id was
/// the constant 1, so a second (backup) rung could not be told apart from the first.
contract CoalmineRung {
    enum State {
        DEPLOYED,
        ACTIVE,
        BROKEN
    }
    enum Category {
        CLASSICAL_BENCHMARK,
        QUANTUM_HARDWARE_CLAIM,
        REPRODUCED_QUANTUM_RESULT,
        CONFIRMED_VULNERABILITY,
        ALGORITHM_ADVISORY
    }

    struct Commit {
        bytes32 hash;
        uint64 blockNumber;
    }

    uint256 public immutable rungId;

    // curve y^2 = x^3 + a x + b over F_p, prime order n, cofactor 1
    uint256 public immutable p;
    uint256 public immutable a;
    uint256 public immutable b;
    uint256 public immutable n;
    uint256 public immutable gx;
    uint256 public immutable gy;
    uint16 public immutable bits;
    Category public immutable category;
    uint64 public immutable commitDelay;
    uint64 public immutable revealWindow;

    State public state;
    uint256 public px;
    uint256 public py;
    bytes32 public seed;
    address public solver;
    uint256 public solution;
    uint64 public brokenAt;
    uint64 public brokenBlock;
    uint256 public bounty;

    mapping(address => Commit) public commits;
    mapping(address => uint256) public owed;

    event RungActivated(uint256 indexed rungId, uint256 px, uint256 py, bytes32 seed);
    event RungFunded(uint256 indexed rungId, address indexed from, uint256 amount, uint256 bounty);
    event Committed(uint256 indexed rungId, address indexed solver, bytes32 hash);
    event RungBroken(
        uint256 indexed rungId, uint16 bits, Category category, address indexed solver, uint256 d, uint64 at
    );

    error BadParams();
    error WrongState(State expected, State actual);
    error NoCommit();
    error RevealTooEarly(uint64 earliest);
    error RevealTooLate(uint64 latest);
    error CommitMismatch();
    error OutOfRange();
    error WrongSolution();
    error NoSquareFound();
    error TransferFailed();

    constructor(
        uint256 rungId_,
        uint256 p_,
        uint256 a_,
        uint256 b_,
        uint256 n_,
        uint256 gx_,
        uint256 gy_,
        uint16 bits_,
        Category category_,
        uint64 commitDelay_,
        uint64 revealWindow_
    ) {
        if (rungId_ == 0 || p_ % 4 != 3 || p_ < 5 || n_ < 2 || a_ >= p_ || b_ >= p_) revert BadParams();
        if (revealWindow_ < commitDelay_) revert BadParams();
        if (!ModArith.onCurve(ModArith.Point(gx_, gy_, false), a_, b_, p_)) revert BadParams();
        rungId = rungId_;
        p = p_;
        a = a_;
        b = b_;
        n = n_;
        gx = gx_;
        gy = gy_;
        bits = bits_;
        category = category_;
        commitDelay = commitDelay_;
        revealWindow = revealWindow_;
    }

    /// @notice Derive the target point from the previous block hash. Call right before the demo.
    function activate() external {
        if (state != State.DEPLOYED) revert WrongState(State.DEPLOYED, state);
        bytes32 s = keccak256(abi.encodePacked("CASA:v1:COALMINE", rungId, blockhash(block.number - 1)));
        uint256 x0 = uint256(s) % p;
        for (uint256 i; i < 64; ++i) {
            uint256 x = addmod(x0, i, p);
            uint256 r = ModArith.rhs(x, a, b, p);
            if (r != 0 && ModArith.isSquare(r, p)) {
                uint256 y = ModArith.sqrt3mod4(r, p);
                if (y & 1 == 1) y = p - y; // even root
                px = x;
                py = y;
                seed = s;
                state = State.ACTIVE;
                emit RungActivated(rungId, x, y, s);
                return;
            }
        }
        revert NoSquareFound();
    }

    function fund() external payable {
        // v1.3: a bounty sent after the break could never be claimed.
        if (state == State.BROKEN) revert WrongState(State.ACTIVE, state);
        bounty += msg.value;
        emit RungFunded(rungId, msg.sender, msg.value, bounty);
    }

    /// @param hash keccak256(abi.encode(d, msg.sender, salt))
    function commit(bytes32 hash) external {
        if (state != State.ACTIVE) revert WrongState(State.ACTIVE, state);
        commits[msg.sender] = Commit(hash, uint64(block.number));
        emit Committed(rungId, msg.sender, hash);
    }

    /// @param sig ML-DSA-87 signature over claimMessage(d) by msg.sender's registered key
    function reveal(uint256 d, bytes32 salt, bytes calldata sig) external {
        if (state != State.ACTIVE) revert WrongState(State.ACTIVE, state);
        Commit memory c = commits[msg.sender];
        if (c.hash == bytes32(0)) revert NoCommit();
        uint64 earliest = c.blockNumber + commitDelay;
        uint64 latest = c.blockNumber + revealWindow;
        if (block.number < earliest) revert RevealTooEarly(earliest);
        if (block.number > latest) revert RevealTooLate(latest);
        if (keccak256(abi.encode(d, msg.sender, salt)) != c.hash) revert CommitMismatch();
        if (d == 0 || d >= n) revert OutOfRange();
        ModArith.Point memory Q = ModArith.mul(d, ModArith.Point(gx, gy, false), a, p);
        if (Q.inf || Q.x != px || Q.y != py) revert WrongSolution();
        PqcAuth.requireSig(msg.sender, claimMessage(d), sig);

        state = State.BROKEN;
        solver = msg.sender;
        solution = d;
        brokenAt = uint64(block.timestamp);
        brokenBlock = uint64(block.number);
        owed[msg.sender] += bounty;
        bounty = 0;
        emit RungBroken(rungId, bits, category, msg.sender, d, brokenAt);
    }

    function withdraw() external {
        uint256 amount = owed[msg.sender];
        owed[msg.sender] = 0;
        if (amount == 0) return;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---------------- views ----------------

    function claimMessage(uint256 d) public view returns (bytes memory) {
        return PqcAuth.message("CLAIM", address(this), bytes32(rungId), d);
    }

    struct RungView {
        uint256 rungId;
        uint16 bits;
        Category category;
        State state;
        uint256 p;
        uint256 a;
        uint256 b;
        uint256 n;
        uint256 gx;
        uint256 gy;
        uint256 px;
        uint256 py;
        uint256 bounty;
        address solver;
        uint256 solution;
        uint64 brokenAt;
    }

    /// @notice Everything a client needs about this rung in one call (spec §6.6).
    function getRung() external view returns (RungView memory) {
        return RungView(rungId, bits, category, state, p, a, b, n, gx, gy, px, py, bounty, solver, solution, brokenAt);
    }

    function isBroken(uint256 rungId_) external view returns (bool) {
        return rungId_ == rungId && state == State.BROKEN;
    }
}
