# Casa audit record

Casa has had **no external security audit**. This file records the review that has been done and
maps findings to fixes, tests or explanations, as the spec asks (§13.2).

| Stage | Source | Date | Status |
|---|---|---|---|
| Internal pre-audit review | The builder with Claude Code (§1 below) | 2 Dec 2026 | Done |
| QCAI stage 1 | QoreChain AI audit, EVM/Solidity, on `contracts/src` | — | **Not yet run.** The owner runs it in the dashboard; steps are in [audit/README.md](audit/README.md) |
| QCAI stage 2 | Same, after the stage-1 fixes | — | Not yet run |

Contracts in scope: `CasaPlans.sol`, `CasaKeepers.sol`, `CoalmineRung.sol`, `CoalmineRegistry.sol`,
`lib/PqcAuth.sol`, `lib/ModArith.sol` (solc 0.8.28, via-IR), as deployed on qorechain-diana
(addresses in the README).

## 1. Internal pre-audit review

This is not a QCAI report and not an independent audit. It records the design review of the
reference contracts (spec v1.1) and a pass over the v1.2 code, before QCAI.

### Fixed during the build (spec v1.1 → v1.2)

| ID | Finding | Severity | Resolution | Evidence |
|---|---|---|---|---|
| IR-1 | The backup rung could never be used by a plan: `CasaPlans` held one immutable rung address and `RUNG_ID` was a constant | Medium (liveness of the demo and of any future rung) | `CoalmineRegistry` assigns rung ids; plans bind their rung address at creation; `RungAlreadyBroken` stops plans against a solved rung | `Fixes.t.sol`; SPEC_CHANGES §1 |
| IR-2 | After `cancel`, keepers had no liability for their shares, but could still collude to broadcast the pre-signed transaction | High (a cancelled plan looked revoked but wasn't) | `reportLeak` also covers CANCELLED and COMPROMISED plans, with `leakedBitmap` and `AlreadyPublic`; the CLI warns before cancel and adds `casa revoke` | `Fixes.t.sol`; SPEC_CHANGES §2 |
| IR-3 | A plan in PENDING_APPROVAL lost its heartbeat dead-man switch | Medium (a plan could stay pending forever) | `heartbeat`, `triggerByHeartbeat` and `isExpired` accept PENDING_APPROVAL | `Fixes.t.sol`; SPEC_CHANGES §3 |
| IR-4 | A suspected truncation in `1 << idx` for the share bitmaps | — | False positive: `idx < n ≤ 5`, checked before the shift, and confirmed by compiling with solc 0.8.28 | `Fuzz.t.sol` (`postShare`, `reportLeak` with random indices) |
| IR-5 | `CoalmineRung` accepted parameters it can't handle (`a ≥ p`, `b ≥ p`, `revealWindow < commitDelay`) | Low | Constructor rejects them, together with `p mod 4 ≠ 3` (required by `sqrt3mod4`) and a generator not on the curve | `Coalmine.t.sol` |

### Accepted, with reasoning

| ID | Observation | Severity | Why it stays | Mitigation |
|---|---|---|---|---|
| IR-6 | A keeper can front-run `reportLeak` on its own share (self-report) and recover 50% of its bond | Low | It still loses at least half its bond and the plan is compromised either way | v2: commit-reveal for leak reports (THREAT_MODEL §3) |
| IR-7 | `CoalmineRung.activate()` is permissionless: anyone can start a rung | Info | By design: the target is derived from the previous block hash, so nobody knows `d` in advance, and plans react only by their own policy. On a 40-bit rung a block proposer's influence over the seed is irrelevant | Rungs are left un-activated until the demo; plans default to `MONITOR` |
| IR-8 | The curator's rung parameters (curve, order `n`, category label) are trusted, not proven on chain | Info | Only the curator can list rungs, plans bind a rung at creation, and later rungs can't affect existing plans | Parameters are reproducible from `tools/coalmine/gen_curve.py` and checked by V3 |
| IR-9 | A keeper's liability ends once it has exited and withdrawn its bond (`EXIT_DELAY` after its last plan) | Low | Inherent to bonded keepers | Re-seal or revoke after a keeper exits; THREAT_MODEL §6 |
| IR-10 | Ether transfers use `call` | Info | Every payout is a pull payment that zeroes the balance before the call (checks-effects-interactions), so re-entry finds nothing to take | `withdraw`, `withdrawBond`, `withdrawFees` paths in `Keepers.t.sol` and `Plans.t.sol`; invariant 6 |

### Test evidence

- `forge test`: 69 tests, including the §12.3 invariants (128 runs × 64 calls), fuzz tests and the
  V1–V3 cross-language vectors.
- `pnpm -r test`: 104 TypeScript tests, including B1–B5 with an independent BIP-143 check.

## 2. QCAI stage 1 findings

*To be filled in from `docs/audit/qcai-stage1-*.md`: one row per finding.*

| QCAI ID | Finding | Severity | Response: fixed / accepted / false positive | Commit, test or reasoning |
|---|---|---|---|---|
| | | | | |

## 3. QCAI stage 2

*To be filled in from `docs/audit/qcai-stage2-*.md`: confirm each stage-1 fix and list any new
finding.*
