# Casa audit record

Casa has had **no external security audit**. This file records the review that has been done and
maps findings to fixes, tests or explanations, as the spec asks (§13.2).

| Stage | Source | Date | Status |
|---|---|---|---|
| Internal pre-audit review | The builder with Claude Code (§1 below) | 2 Dec 2026 | Done |
| Full-stack audit | Four independent AI reviewers (contracts; crypto and Bitcoin libraries; CLI, keeper and API; web) plus requirements check (§4 below) | 2 Dec 2026 | Done; fixed in v1.3 |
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

## 4. Full-stack audit, 2 December 2026

Four independent reviewers, given only the code and the specification, reviewed every layer.
Proof-of-concept tests confirmed the contract findings. Every finding below was fixed and re-tested,
and the contracts were redeployed as v1.3 (README). This is still not an external audit.

| ID | Finding | Severity | Resolution | Evidence |
|---|---|---|---|---|
| S1 | Plan owner could fake leaks (it deals every share) and collect every keeper's bond | Critical | Bond burned, one leak per plan, fee pool forfeited | `test_v13_ownerCannotProfitFromFakeLeaks`; live E3 on v1.3 |
| B1 | Public Live page showed the successful escape as "0 sats / outputs differ" | Critical | Three-state comparison; read-only server returns real outputs (rebuilt from the bundle and checked) and the execution txid after release | `apps/web/src/screens/Live.tsx`, `apps/cli/src/readonly.ts` |
| S2 | Honest keeper slashable after a cancel race or a reverted `postShare` | High | `cancelledWhilePosting`; no after-cancel reports once posting opened | `test_v13_cancelRaceDoesNotSlashHonestKeeper` |
| S3 | Owner CLI signed whatever bytes the RPC returned | High | Message built locally from the on-chain nonce; RPC copy is a cross-check; `pqSign` requires the `CASA:v1:` prefix | `apps/cli/test/owner-message.test.ts`, `packages/qore/test` |
| B2 | Keeper handlers never retried after an error | High | 30 s reconcile loop, `reported` flag, atomic state, retries with backoff | `apps/keeper/test` |
| B3 | `casa revoke` reported "revoked" at broadcast | High | Per-outpoint revoke at 2× fee; "revoked" only after confirmation | `apps/cli/src/owner.ts` |
| B4–B6 | Hosted site token gate when the API is slow; action results discarded; plan id linked as a tx | High | Read-only fallback with retry; results and tx links shown; plan id as text | `apps/web/src/mode.ts`, `screens/Plan.tsx` |
| S7, B7–B11, B14–B19, S4–S6, S10–S18, M5–M14 | Medium and low findings: exit liability, missing-input and theft handling, exposure false negatives, nonce races, timeouts, path traversal, logs, harbor privacy, error codes, re-seal guard, a11y, contrast, copy, performance | Medium/Low | Fixed; see SPEC_CHANGES §14 and the commit history of 2 December | unit tests: core 30, btc 76, qore 24, keeper 11, cli 33, tools 11; forge 82 |

Not fixed by code, by design (documented in PROTOCOL.md and THREAT_MODEL.md): panic stays allowed
without the PANIC bit (spec §6.3); `activate()` stays permissionless (spec §6.6); an owner can still
burn one keeper's bond per plan by faking a leak, at the cost of the fee pool.

Still open, outside the code: QCAI stage 1 and 2 reports (§2–§3), a public repository, and the demo
video. The E2 live run passed on v1.4 (README).

### Final review (2 December, after the fixes)

Two fresh reviewers re-checked every finding. All original Critical and High findings are closed;
the deployed bytecode matches the source. They found:

| ID | Finding | Severity | Resolution |
|---|---|---|---|
| N1 | Cancel-then-report let an owner burn every keeper bond for free (PoC) | High | Fixed in v1.4: no after-cancel leak window; redeployed; E3/E4 pass on v1.4 |
| N2 | Anyone can lock a keeper's bond with a plan it never cancels (PoC) | Medium | Documented limitation; v2 keeper opt-in |
| N3 | After one proven leak, the other keepers aren't slashable for that plan | Low | Documented; they can only force an early evacuation to the owner's harbor |
| N4 | One-block gap in v1.3's cancel-race guard | Low | Removed with the after-cancel window in v1.4 |
| N5 | A genuine leak costs the honest owner the fee pool | Low | Documented trade-off |
| W1–W7 | CSP blocked inlined fonts; UI hard-coded 0.5 QOR fee and 5 QOR bond; "Harbor: not set" on the preview; outputs read back from the tx shown as "unchanged"; demo E1 query 404; stale deploy date; revocation status not shown | Low | Fixed: `font-src data:`, parameters read from chain, "hidden until release", unknown when the source is the tx, demo labels, revocation shown |

No Critical or High issue remains open in the code. Open items are outside the code: QCAI reports,
a public repository and the demo video. E1–E4 have all passed live (E2, E3, E4 on v1.4).
