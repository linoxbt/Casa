// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PqcAuth} from "./lib/PqcAuth.sol";

interface ICasaKeepers {
    function isActive(address keeper) external view returns (bool);
    function assign(address[] calldata keepers) external;
    function release(address[] calldata keepers) external;
    function slash(address keeper, address reporter) external;
}

interface ICoalmineRegistry {
    function rungOf(uint256 rungId) external view returns (address);
}

interface ICoalmineRung {
    function isBroken(uint256 rungId) external view returns (bool);
}

/// @title CasaPlans
/// @notice Registry and state machine for sealed evacuation plans. Holds only commitments and
/// ciphertext (in events); never holds or moves Bitcoin and can never change a destination.
/// Owner actions are authorised by ML-DSA-87 signatures checked with the pqcVerify precompile.
///
/// v1.2 changes against the v1.1 reference (see docs/SPEC_CHANGES.md):
///  1. Rungs come from CoalmineRegistry. A plan stores its rung's address at creation, and a plan
///     can't be created against a rung that is already broken.
///  2. reportLeak also works on CANCELLED and COMPROMISED plans, for any share that wasn't posted
///     through postShare. Cancelling doesn't revoke the pre-signed Bitcoin transaction, so keepers
///     stay liable for their shares after a cancel.
///  3. heartbeat and triggerByHeartbeat also work in PENDING_APPROVAL, so the dead-man switch
///     keeps running while a Coalmine approval is pending.
contract CasaPlans {
    enum State {
        NONE,
        ACTIVE,
        PENDING_APPROVAL,
        TRIGGERED,
        RELEASED,
        CANCELLED,
        COMPROMISED
    }
    enum Policy {
        MONITOR,
        REQUIRE_APPROVAL,
        PRE_AUTHORIZED
    }
    enum Kind {
        NONE,
        PANIC,
        HEARTBEAT,
        RUNG,
        RUNG_APPROVED
    }

    uint8 public constant T_PANIC = 1;
    uint8 public constant T_HEARTBEAT = 2;
    uint8 public constant T_RUNG = 4;

    uint8 public constant MAX_KEEPERS = 9;
    uint64 public constant GRACE_BLOCKS = 20;

    struct Plan {
        address owner;
        State state;
        Policy policy;
        Kind triggerKind;
        uint8 triggers;
        uint8 threshold;
        uint8 n;
        uint8 sharesPosted;
        bool advised;
        uint64 createdAt;
        uint64 heartbeatPeriod;
        uint64 lastHeartbeat;
        uint64 triggeredAtBlock;
        uint64 releaseNotBefore;
        address rung; // v1.2: the CoalmineRung bound at creation (zero without T_RUNG)
        uint256 rungId;
        uint256 nonce;
        uint256 feePerShare;
        uint256 feesHeld;
        uint256 postedBitmap;
        uint256 leakedBitmap; // v1.2: indices already proven leaked
        bool cancelledWhilePosting; // v1.3: cancelled after releaseNotBefore (shares may be in calldata)
        bytes32 bundleHash;
        bytes32 outputsCommitment;
        address[] keepers;
        bytes32[] shareCommitments;
    }

    struct CreateParams {
        bytes32 salt;
        uint8 threshold;
        Policy policy;
        uint8 triggers;
        uint64 heartbeatPeriod;
        uint256 rungId;
        bytes32 bundleHash;
        bytes32 outputsCommitment;
        address[] keepers;
        bytes32[] shareCommitments;
    }

    ICasaKeepers public immutable keepersRegistry;
    ICoalmineRegistry public immutable coalmine;
    uint256 public immutable minFeePerShare;
    uint64 public immutable minHeartbeat;

    mapping(bytes32 => Plan) internal _plans;
    mapping(address => uint256) public owed;
    /// @notice v1.3: fee pools forfeited by compromised plans. Held here forever.
    uint256 public forfeited;

    event PlanCreated(
        bytes32 indexed planId,
        address indexed owner,
        address[] keepers,
        uint8 threshold,
        Policy policy,
        uint8 triggers,
        uint256 rungId,
        bytes32 bundleHash,
        bytes32 outputsCommitment
    );
    event PlanSealed(bytes32 indexed planId, bytes bundleCiphertext, bytes[] envelopes);
    event Heartbeat(bytes32 indexed planId, uint64 at);
    event PolicyAdvisory(bytes32 indexed planId, uint256 indexed rungId, Policy policy);
    event ApprovalRequested(bytes32 indexed planId, uint256 indexed rungId);
    event PlanTriggered(bytes32 indexed planId, Kind kind, uint64 releaseNotBefore);
    event SharePosted(bytes32 indexed planId, uint8 indexed idx, address indexed keeper, bytes share);
    event PlanReleased(bytes32 indexed planId);
    event PlanCancelled(bytes32 indexed planId);
    event LeakProven(bytes32 indexed planId, uint8 indexed idx, address indexed keeper, address reporter);
    event ExecutionReported(bytes32 indexed planId, string chain, bytes32 txid, address reporter);

    error PlanExists();
    error UnknownPlan();
    error BadThreshold();
    error BadKeepers();
    error LengthMismatch();
    error BundleHashMismatch();
    error BadTriggers();
    error HeartbeatTooShort();
    error UnknownRung();
    error RungAlreadyBroken();
    error FeeTooLow(uint256 sent, uint256 minimum);
    error WrongState(State actual);
    error TriggerNotEnabled();
    error NotExpired();
    error RungNotBroken();
    error AlreadyAdvised();
    error NotYet(uint64 releaseNotBefore);
    error NotPlanKeeper();
    error AlreadyPosted();
    error AlreadyPublic();
    error ShareMismatch();
    error OutsideLeakWindow();
    error NotAuthorised();
    error TransferFailed();

    constructor(address keepers_, address coalmine_, uint256 minFeePerShare_, uint64 minHeartbeat_) {
        keepersRegistry = ICasaKeepers(keepers_);
        coalmine = ICoalmineRegistry(coalmine_);
        minFeePerShare = minFeePerShare_;
        minHeartbeat = minHeartbeat_;
    }

    // ---------------- create ----------------

    function planIdOf(address owner, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode("CASA:v1:PLAN", owner, salt));
    }

    function shareCommitment(bytes32 planId, uint8 idx, bytes memory share) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("CASA:v1:SHARE", planId, idx, share));
    }

    function createPlan(CreateParams calldata cp, bytes calldata bundleCiphertext, bytes[] calldata envelopes)
        external
        payable
        returns (bytes32 planId)
    {
        planId = planIdOf(msg.sender, cp.salt);
        Plan storage pl = _plans[planId];
        if (pl.state != State.NONE) revert PlanExists();
        PqcAuth.requireProvenKey(msg.sender);
        address rung = _validate(cp, bundleCiphertext, envelopes);

        pl.owner = msg.sender;
        pl.state = State.ACTIVE;
        pl.policy = cp.policy;
        pl.triggers = cp.triggers;
        pl.threshold = cp.threshold;
        pl.n = uint8(cp.keepers.length);
        pl.createdAt = uint64(block.timestamp);
        pl.heartbeatPeriod = cp.heartbeatPeriod;
        pl.lastHeartbeat = uint64(block.timestamp);
        pl.rung = rung;
        pl.rungId = cp.rungId;
        pl.feePerShare = msg.value / cp.threshold;
        pl.feesHeld = msg.value;
        pl.bundleHash = cp.bundleHash;
        pl.outputsCommitment = cp.outputsCommitment;
        pl.keepers = cp.keepers;
        pl.shareCommitments = cp.shareCommitments;

        keepersRegistry.assign(cp.keepers);
        emit PlanCreated(
            planId,
            msg.sender,
            cp.keepers,
            cp.threshold,
            cp.policy,
            cp.triggers,
            cp.rungId,
            cp.bundleHash,
            cp.outputsCommitment
        );
        emit PlanSealed(planId, bundleCiphertext, envelopes);
    }

    function _validate(CreateParams calldata cp, bytes calldata bundleCiphertext, bytes[] calldata envelopes)
        internal
        view
        returns (address rung)
    {
        uint256 n = cp.keepers.length;
        if (n > MAX_KEEPERS || cp.threshold < 2 || cp.threshold > n) revert BadThreshold();
        if (cp.shareCommitments.length != n || envelopes.length != n) revert LengthMismatch();
        if (keccak256(bundleCiphertext) != cp.bundleHash) revert BundleHashMismatch();
        if (cp.triggers == 0 || cp.triggers > (T_PANIC | T_HEARTBEAT | T_RUNG)) revert BadTriggers();
        if (cp.triggers & T_HEARTBEAT != 0 && cp.heartbeatPeriod < minHeartbeat) revert HeartbeatTooShort();
        if (cp.triggers & T_RUNG != 0) {
            rung = coalmine.rungOf(cp.rungId);
            if (rung == address(0)) revert UnknownRung();
            // A broken rung would let anyone trigger a PRE_AUTHORIZED plan the moment it exists.
            if (ICoalmineRung(rung).isBroken(cp.rungId)) revert RungAlreadyBroken();
        }
        uint256 minFee = minFeePerShare * cp.threshold;
        if (msg.value < minFee) revert FeeTooLow(msg.value, minFee);
        for (uint256 i; i < n; ++i) {
            address k = cp.keepers[i];
            if (k == address(0) || !keepersRegistry.isActive(k)) revert BadKeepers();
            for (uint256 j; j < i; ++j) {
                if (cp.keepers[j] == k) revert BadKeepers();
            }
        }
    }

    // ---------------- owner actions (ML-DSA-87) ----------------

    function panic(bytes32 planId, bytes calldata sig) external {
        Plan storage pl = _plan(planId);
        if (pl.state != State.ACTIVE && pl.state != State.PENDING_APPROVAL) revert WrongState(pl.state);
        _ownerAuth(pl, planId, "PANIC", sig);
        _trigger(pl, planId, Kind.PANIC, 0);
    }

    function approve(bytes32 planId, bytes calldata sig) external {
        Plan storage pl = _plan(planId);
        if (pl.state != State.PENDING_APPROVAL) revert WrongState(pl.state);
        _ownerAuth(pl, planId, "APPROVE", sig);
        _trigger(pl, planId, Kind.RUNG_APPROVED, 0);
    }

    function cancel(bytes32 planId, bytes calldata sig) external {
        Plan storage pl = _plan(planId);
        State s = pl.state;
        bool ok = s == State.ACTIVE || s == State.PENDING_APPROVAL
            || (s == State.TRIGGERED && pl.sharesPosted < pl.threshold);
        if (!ok) revert WrongState(s);
        _ownerAuth(pl, planId, "CANCEL", sig);
        pl.state = State.CANCELLED;
        if (s == State.TRIGGERED && block.number >= pl.releaseNotBefore) pl.cancelledWhilePosting = true;
        _refund(pl);
        keepersRegistry.release(pl.keepers);
        emit PlanCancelled(planId);
    }

    /// @dev v1.2: also allowed in PENDING_APPROVAL. A heartbeat proves the owner is alive; it
    /// doesn't approve or decline the pending Coalmine signal, and the state doesn't change.
    function heartbeat(bytes32 planId, bytes calldata sig) external {
        Plan storage pl = _plan(planId);
        if (!_heartbeatState(pl.state)) revert WrongState(pl.state);
        if (pl.triggers & T_HEARTBEAT == 0) revert TriggerNotEnabled();
        _ownerAuth(pl, planId, "HEARTBEAT", sig);
        pl.lastHeartbeat = uint64(block.timestamp);
        emit Heartbeat(planId, pl.lastHeartbeat);
    }

    // ---------------- permissionless triggers ----------------

    /// @dev v1.2: also allowed in PENDING_APPROVAL, so an absent owner can't strand a plan there.
    function triggerByHeartbeat(bytes32 planId) external {
        Plan storage pl = _plan(planId);
        if (!_heartbeatState(pl.state)) revert WrongState(pl.state);
        if (pl.triggers & T_HEARTBEAT == 0) revert TriggerNotEnabled();
        if (block.timestamp <= uint256(pl.lastHeartbeat) + pl.heartbeatPeriod) revert NotExpired();
        _trigger(pl, planId, Kind.HEARTBEAT, GRACE_BLOCKS);
    }

    function onRungBroken(bytes32 planId) external {
        Plan storage pl = _plan(planId);
        if (pl.state != State.ACTIVE) revert WrongState(pl.state);
        if (pl.triggers & T_RUNG == 0) revert TriggerNotEnabled();
        if (!ICoalmineRung(pl.rung).isBroken(pl.rungId)) revert RungNotBroken();
        if (pl.policy == Policy.MONITOR) {
            if (pl.advised) revert AlreadyAdvised();
            pl.advised = true;
            emit PolicyAdvisory(planId, pl.rungId, pl.policy);
        } else if (pl.policy == Policy.REQUIRE_APPROVAL) {
            pl.state = State.PENDING_APPROVAL;
            emit ApprovalRequested(planId, pl.rungId);
        } else {
            _trigger(pl, planId, Kind.RUNG, GRACE_BLOCKS);
        }
    }

    // ---------------- keepers ----------------

    function postShare(bytes32 planId, uint8 idx, bytes calldata share) external {
        Plan storage pl = _plan(planId);
        if (pl.state != State.TRIGGERED) revert WrongState(pl.state);
        if (block.number < pl.releaseNotBefore) revert NotYet(pl.releaseNotBefore);
        if (idx >= pl.n || pl.keepers[idx] != msg.sender) revert NotPlanKeeper();
        if (pl.postedBitmap & (1 << idx) != 0) revert AlreadyPosted();
        if (shareCommitment(planId, idx, share) != pl.shareCommitments[idx]) revert ShareMismatch();

        pl.postedBitmap |= (1 << idx);
        pl.sharesPosted += 1;
        pl.feesHeld -= pl.feePerShare;
        owed[msg.sender] += pl.feePerShare;
        emit SharePosted(planId, idx, msg.sender, share);

        if (pl.sharesPosted == pl.threshold) {
            pl.state = State.RELEASED;
            _refund(pl); // dust left from integer division goes back to the owner
            keepersRegistry.release(pl.keepers);
            emit PlanReleased(planId);
        }
    }

    /// @notice Anyone holding a valid share that should still be secret can prove the keeper
    /// leaked it. Leak windows:
    ///  - before release: ACTIVE, PENDING_APPROVAL, or TRIGGERED before releaseNotBefore;
    ///  - after a cancel (v1.2), for an index never posted through postShare, but only if the plan
    ///    was cancelled before posting opened (v1.3). Once posting opens, a keeper's share is in its
    ///    postShare calldata even when that call reverts or loses a race with the cancel, so it is
    ///    no longer proof of a leak.
    /// v1.3: one proven leak per plan (the plan becomes COMPROMISED and further reports are
    /// refused), the slashed bond is burned, and a plan compromised before release forfeits its
    /// fee pool. The owner deals the shares and can always fake a leak; these rules make faking
    /// one cost the owner a fee pool per keeper and earn nobody anything.
    function reportLeak(bytes32 planId, uint8 idx, bytes calldata share) external {
        Plan storage pl = _plan(planId);
        State s = pl.state;
        bool preRelease = s == State.ACTIVE || s == State.PENDING_APPROVAL
            || (s == State.TRIGGERED && block.number < pl.releaseNotBefore);
        bool afterCancel = s == State.CANCELLED && !pl.cancelledWhilePosting;
        if (!preRelease && !afterCancel) revert OutsideLeakWindow();
        if (idx >= pl.n) revert NotPlanKeeper();
        uint256 bit = 1 << idx;
        if ((pl.postedBitmap | pl.leakedBitmap) & bit != 0) revert AlreadyPublic();
        if (shareCommitment(planId, idx, share) != pl.shareCommitments[idx]) revert ShareMismatch();

        pl.leakedBitmap |= bit;
        pl.state = State.COMPROMISED;
        address keeper = pl.keepers[idx];
        keepersRegistry.slash(keeper, msg.sender);
        if (preRelease) {
            _forfeit(pl);
            keepersRegistry.release(pl.keepers);
        }
        emit LeakProven(planId, idx, keeper, msg.sender);
    }

    function reportExecution(bytes32 planId, string calldata chain, bytes32 txid) external {
        Plan storage pl = _plan(planId);
        if (pl.state != State.RELEASED) revert WrongState(pl.state);
        bool allowed = msg.sender == pl.owner;
        for (uint256 i; i < pl.n && !allowed; ++i) {
            if (pl.keepers[i] == msg.sender) allowed = true;
        }
        if (!allowed) revert NotAuthorised();
        emit ExecutionReported(planId, chain, txid, msg.sender);
    }

    function withdrawFees() external {
        uint256 amount = owed[msg.sender];
        owed[msg.sender] = 0;
        if (amount == 0) return;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---------------- views ----------------

    function getPlan(bytes32 planId) external view returns (Plan memory) {
        return _plans[planId];
    }

    /// @notice The exact bytes the owner must sign for `action` on this plan right now.
    function ownerMessageFor(bytes calldata action, bytes32 planId) external view returns (bytes memory) {
        return PqcAuth.message(action, address(this), planId, _plans[planId].nonce);
    }

    function isExpired(bytes32 planId) external view returns (bool) {
        Plan storage pl = _plans[planId];
        return _heartbeatState(pl.state) && pl.triggers & T_HEARTBEAT != 0
            && block.timestamp > uint256(pl.lastHeartbeat) + pl.heartbeatPeriod;
    }

    // ---------------- internal ----------------

    function _heartbeatState(State s) internal pure returns (bool) {
        return s == State.ACTIVE || s == State.PENDING_APPROVAL;
    }

    function _plan(bytes32 planId) internal view returns (Plan storage pl) {
        pl = _plans[planId];
        if (pl.state == State.NONE) revert UnknownPlan();
    }

    function _ownerAuth(Plan storage pl, bytes32 planId, bytes memory action, bytes calldata sig) internal {
        PqcAuth.requireSig(pl.owner, PqcAuth.message(action, address(this), planId, pl.nonce), sig);
        pl.nonce += 1;
    }

    function _trigger(Plan storage pl, bytes32 planId, Kind kind, uint64 grace) internal {
        pl.state = State.TRIGGERED;
        pl.triggerKind = kind;
        pl.triggeredAtBlock = uint64(block.number);
        pl.releaseNotBefore = uint64(block.number) + grace;
        emit PlanTriggered(planId, kind, pl.releaseNotBefore);
    }

    /// @dev v1.3: fees held for a plan compromised before release are forfeited, not refunded.
    function _forfeit(Plan storage pl) internal {
        forfeited += pl.feesHeld;
        pl.feesHeld = 0;
    }

    function _refund(Plan storage pl) internal {
        uint256 amount = pl.feesHeld;
        pl.feesHeld = 0;
        owed[pl.owner] += amount;
    }
}
