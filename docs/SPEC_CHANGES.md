# Casa build spec: v1.2 changes

These amend the Casa Build Specification v1.1 (27 Nov 2026) and the Reference Contracts v1.1
(28 Nov 2026). Where they disagree with v1.1, this file wins. The contracts in `contracts/src`
implement v1.2, and each fix has regression tests in `contracts/test/Fixes.t.sol`.

| # | Problem in v1.1 | Kind | Fixed in |
|---|---|---|---|
| 1 | The backup rung can't be used by any plan | Contract + spec | `CoalmineRegistry`, `CoalmineRung`, `CasaPlans`, §6, §15 |
| 2 | Cancelling doesn't revoke the pre-signed Bitcoin transaction | Contract + spec | `CasaPlans.reportLeak`, §6.3, §10.1, §12 |
| 3 | The heartbeat switch stops while an approval is pending | Contract + spec | `CasaPlans.heartbeat`, `triggerByHeartbeat`, §6.3 |
| 4 | Envelope sizes use a 33-byte plaintext instead of 66 | Spec only | §3.6, App. D |
| 5 | Smaller inconsistencies | Spec only | §3.5, §6.6, §14.3, App. B, App. E |

---

## 1. Coalmine rung registry (backup rung)

**Problem.** `CoalmineRung.RUNG_ID` was the constant `1`, and `CasaPlans.coalmine` was one
immutable rung address. The section 15 run-of-show keeps "a second, pre-seeded rung deployed as a
backup", but no plan could ever reference it. "Pre-seeded" also contradicts the design: once a rung
is activated, anyone can solve a 40-bit target in seconds, so a backup must stay un-activated.

**Contract change.**

- New `CoalmineRegistry` contract. Only its curator (the deployer) calls
  `createRung(curve, bits, category, commitDelay, revealWindow)`, which deploys a `CoalmineRung`
  and assigns the next id (1, 2, 3, ...). Views: `rungOf(rungId)`, `rungCount()`, `isBroken(rungId)`.
- `CoalmineRung` takes `rungId` as its first constructor argument (immutable, non-zero) instead of
  the constant. The activation seed already includes `rungId`, so two rungs on the same curve get
  different targets. The constructor also rejects `a ≥ p`, `b ≥ p` and `revealWindow < commitDelay`.
- `CasaPlans` takes the registry address in place of the rung address.
  - At `createPlan` with `T_RUNG`, it resolves `rungOf(rungId)` and stores the address in the new
    `Plan.rung` field. Rungs added later can never affect an existing plan, which limits the
    curator's power to listing new rungs.
  - New revert `RungAlreadyBroken`: a plan can't be created against a broken rung. Otherwise anyone
    could trigger a new `PRE_AUTHORIZED` plan the moment it exists.
  - `onRungBroken` checks `isBroken(rungId)` on the stored address.

**Spec text to replace.**

- §2.1 and the §6 contract table: add "`CoalmineRegistry` (Solidity) · QoreChain EVM · creates
  rungs and assigns rung ids; deployed by the deployer; depends on CoalmineRung". `CasaPlans`
  depends on `CoalmineRegistry` instead of `CoalmineRung`.
- §5.2: `rungId = uint256, assigned by CoalmineRegistry (1, 2, ...)`.
- §6.6: "rungId is set by CoalmineRegistry" replaces "rungId = 1".
- §6.8 step 2: `CasaKeepers(MIN_BOND, EXIT_DELAY) → CoalmineRegistry() → registry.createRung(rung-40
  params) twice (rung 1 primary, rung 2 backup) → CasaPlans(keepers, registry, MIN_FEE_PER_SHARE,
  MIN_HEARTBEAT) → keepers.setPlans(plans)`. Neither rung is activated.
- §15 run-of-show: "keep a second rung deployed **but not activated**. If someone activates or
  claims rung 1 before the plan is created, create the demo plan with `--rung 2` and activate
  rung 2 instead." A stranger solving rung 1 *after* the demo plan exists isn't a problem: the plan
  triggers whoever solves it.
- App. C.1 `Deployments`: add `coalmineRegistry: Hex; coalmineRungBackup: Hex`.
- App. E `deployments/qorechain-diana.json`: written by `Deploy.s.sol` with the keys `chainId`,
  `evmChainId`, `casaKeepers`, `casaPlans`, `coalmineRegistry`, `coalmineRung`,
  `coalmineRungBackup`, `rungParams`, `rungBits`, `deployer`, `deployedAtBlock`.
- §11.1 `rung-40.json`: write `p`, `a`, `b`, `n`, `Gx`, `Gy` as decimal **strings**. The deploy
  script parses them as strings, which is also safe for future rungs above 2^53. `bits` stays a
  number. See `tools/coalmine/vectors/test-10007.json` for the shape.

## 2. Cancelling doesn't revoke the pre-signed transaction

**Problem.** A plan's security lives in the Bitcoin signatures, not in contract state. After
`cancel` (or `COMPROMISED`), every keeper can still open its envelope from the `PlanSealed` event
forever. So `threshold` colluding keepers can still rebuild K, decrypt the bundle and broadcast the
transaction to the plan's harbor. If the plan was cancelled while `TRIGGERED`, the shares already
posted are public, and fewer colluders are needed. In v1.1, the leak window closed at cancel, so
keepers had no liability for their shares after it. And a re-seal with a new harbor left the old
transaction to the old harbor valid. Only spending the source UTXOs revokes the transaction.

**Contract change (`CasaPlans.reportLeak`).** The leak window now has two parts:

| Window | States | Effect |
|---|---|---|
| Before release (v1.1) | `ACTIVE`, `PENDING_APPROVAL`, `TRIGGERED` before `releaseNotBefore` | `COMPROMISED`, slash, refund fees, release keepers |
| After termination (new) | `CANCELLED`, `COMPROMISED` | `COMPROMISED`, slash. Fees were already refunded and keepers already released, so neither happens again |

- A share whose index was posted through `postShare` is public and is never a leak. Each index can
  be proven once. The new `Plan.leakedBitmap` field tracks proven indices, and both cases revert
  with the new error `AlreadyPublic`.
- `RELEASED` plans are still outside every window: K is public by then.
- The limit stays: liability lasts only while the keeper has a bond. A keeper released from all
  plans can exit and withdraw after `EXIT_DELAY`.

**Owner-side change (CLI, to build).**

- `casa cancel` must print a warning before signing: "Cancelling stops honest keepers, but the
  pre-signed transaction stays valid. N colluding keepers can still send these coins to <harbor>.
  To revoke it, run `casa revoke`." Here N = `threshold − sharesPosted`.
- New command `casa revoke <planId>`: spends every source UTXO of the plan with `SIGHASH_ALL` to a
  fresh owner address (a new source or a new harbor). It reports "revoked" once that transaction
  confirms. This is the only real revocation. It exposes nothing new, because the source key is
  already exposed.
- `casa plan create` refuses to re-seal UTXOs that a cancelled or compromised plan still covers,
  unless one of these holds: (a) they were revoked; (b) the new plan uses the same harbor, so the
  old transaction still pays a safe destination; or (c) `--i-understand-old-tx-is-live` is passed.
- New local API route `POST /api/plans/:id/revoke` (needs `{ "confirm": true }`). It returns
  `{ txid, inputs }`.

**Spec text to replace.**

- §5.8 "Not protected", add a row: "Cancelling a plan. The pre-signed transaction stays valid until
  the source UTXOs are spent, and `threshold` keepers can still broadcast it to the original harbor."
- §6.3 state machine: the `reportLeak` row becomes "ACTIVE, PENDING_APPROVAL, TRIGGERED before
  releaseNotBefore, CANCELLED, COMPROMISED → COMPROMISED". The guard reads "A share matching a
  commitment that wasn't posted through postShare and wasn't already proven".
- §12.2, add a row: "Colluding keepers (after cancel) · Broadcast a cancelled plan · The keepers
  stay slashable for any of its shares (reportLeak). Only `casa revoke` stops it for sure."
- §12.3 invariant 5: "A slash happens only with a share that matches a commitment, wasn't posted
  through postShare, and wasn't already proven, and only in a leak window (before release, or
  after cancel or compromise)."
- §12.4: the `ACTIVE, PENDING_APPROVAL` and `TRIGGERED` rows add "Cancel stops honest keepers only.
  Run `casa revoke` to invalidate the pre-signed transaction."
- §12.5 known limitations, add: "On-chain cancel is soft. Revocation is a Bitcoin spend."

## 3. Heartbeat while an approval is pending

**Problem.** In v1.1, `onRungBroken` with `REQUIRE_APPROVAL` moves a plan to
`PENDING_APPROVAL`, but `heartbeat` and `triggerByHeartbeat` both required `ACTIVE`. A plan with
both `T_RUNG` and `T_HEARTBEAT` lost its dead-man switch exactly when a signal had arrived and the
owner might be absent. It stayed pending forever.

**Contract change.** `heartbeat`, `triggerByHeartbeat` and `isExpired` accept `ACTIVE` and
`PENDING_APPROVAL`.

- A heartbeat while pending proves the owner is alive. It neither approves nor declines, and the
  state stays `PENDING_APPROVAL`.
- An expired heartbeat triggers with `Kind.HEARTBEAT` and the usual 20-block grace, so the owner
  can still cancel.

**Spec text to replace.** In §6.3, the `heartbeat` row's From becomes "ACTIVE, PENDING_APPROVAL"
(To: unchanged), and the `triggerByHeartbeat` row's From becomes "ACTIVE, PENDING_APPROVAL".
In §6.4, the `heartbeat(planId, sig)` and `triggerByHeartbeat(planId)` rows say "State ACTIVE or
PENDING_APPROVAL".

## 4. Envelope sizes

The envelope plaintext is `planId ‖ uint8(i) ‖ share` = 32 + 1 + 33 = **66 bytes** (§5.5), not 33.
With the §3.6 formula `56 + 1,664 × recipients + plaintext`:

- §3.6: "One envelope per keeper, each holding a 66-byte plaintext: **1,786 bytes**. For 5 keepers
  that's **8,930 bytes**." The "about 11 KB of event data" estimate for `createPlan` still holds:
  8,930 B plus a bundle of roughly 1.2 KB.
- App. D `POST /api/plans` response: `"envelopeBytes": [1786, 1786, 1786, 1786, 1786]`.

Confirm the formula against QoreSeal 0.1.0 in Spike A, and record the measured size.

## 5. Smaller corrections

- §6.6 `reveal`: "scalarMul(d, G) == P (**affine coordinates, inverses by Fermat**, ModArith)".
  `ModArith` doesn't use Jacobian coordinates, and §11.2 already says affine.
- §3.5 Esplora: add `GET /signet/api/tx/{txid}/outspend/{vout}`, which §7.4 step 2 uses.
- §14.3 `CLAUDE.md`: "Source of truth: docs/PROTOCOL.md, the Casa build spec v1.1 and
  docs/SPEC_CHANGES.md (v1.2)", not "v1.0".
- App. B bytecode sizes (v1.2, solc 0.8.28, via-IR, 200 runs, runtime):
  - CasaKeepers 3,828 B
  - CoalmineRung 5,297 B
  - CoalmineRegistry 7,102 B (it embeds the rung's creation code)
  - CasaPlans 10,902 B

  All are under the 24,576 B limit.
- Licence: the repository is MIT (the `LICENSE` file), which the fest allows. The SPDX headers say
  MIT, and App. E's `"license": "Apache-2.0"` is replaced by `"MIT"`.

## 6. Clarifications made in Phase 0

The spec left these choices open or contradicted itself. Each is now fixed by code and tests.

- **Bundle hex (§5.3 vs App. C.1).** The §5.3 example shows bare hex (`"02000000…"`,
  `"0014…"`), but the C.1 types are `Hex` (`0x…`). Every hex field in the bundle JSON
  (`planId`, `partialTxHex`, each `script`) carries the `0x` prefix. Satoshi values are JSON
  integers (all fit the safe-integer range). `decodeBundle` rejects anything that isn't exactly
  canonical, including unknown fields.
- **Curve generation (§11.1).** The pseudo-code didn't fix the byte encodings. `gen_curve.py`
  uses these, which are documented in its header:
  - SHAKE256 outputs are 32 bytes for p and G, and 64 bytes for (a, b): the first half mod p
    gives a, the second half gives b.
  - `ctr` is appended as an ASCII decimal string.
  - A p candidate that reaches 2^bits moves on to the next ctr.

  The result for seed `casa-coalmine-v1` is ctr 150, p = 880668497959, n = 880669177547. It
  is in `tools/coalmine/rung-40.json`, and a test re-runs the script and compares.
- **Solver timing (§11.2).** The baby-step giant-step solver takes about **3 s** (2.6–3.2 s
  over 3 runs) on the 40-bit rung: single-threaded Node 22, in the build container. Measure it
  again on the demo laptop and quote that number.
- **Reveal gas.** One `ModArith.mul` on the 40-bit rung costs under 0.5 M gas
  (`Vectors.t.sol::test_rung40_mulGas`), far below `tx_max_gas`.

## Tests

`forge test` in `contracts/` runs 69 tests:

- **Unit:** the 29 reference checks plus the revert tests for each function (C1–C12).
- **Fuzz (C13):** `postShare`, `reportLeak`, cross-plan replay, `createPlan` bounds, and
  `ModArith.mul`.
- **Invariants (C14):** §12.3 1–6 plus assignment accounting, over 128 runs × 64 calls.
- **Regression:** `Fixes.t.sol` covers each of the fixes above.
- **Vectors:** V1–V3 against `contracts/test/vectors.json`, plus checks on the 40-bit rung
  parameters.

`pnpm -r test` runs another 33 TypeScript tests: K1, the identifier layouts, V1–V3 in
TypeScript, curve-generation determinism, and the solver. `tools/coalmine/check_vectors.py`
checks V3 again with PARI/GP.
