# QCAI reports

The spec (§13.2, §16) asks for two dated QCAI (QoreChain AI audit) reports here: stage 1 on the
contracts as built, and stage 2 after the stage-1 findings are addressed. QCAI runs in the QoreChain
dashboard behind a sign-in, so the owner runs it; it can't be run from this repository.

## How to run it

1. Open **dashboard.qorechain.io → AI Audit** and choose the **EVM / Solidity** setting.
2. Upload or paste these files (solc 0.8.28, `via_ir = true`):
   - `contracts/src/CasaPlans.sol`
   - `contracts/src/CasaKeepers.sol`
   - `contracts/src/CoalmineRung.sol`
   - `contracts/src/CoalmineRegistry.sol`
   - `contracts/src/lib/PqcAuth.sol`
   - `contracts/src/lib/ModArith.sol`
3. Save the full report, unedited, as `docs/audit/qcai-stage1-YYYY-MM-DD.md` (or `.pdf`).
4. Map every finding in `docs/AUDIT.md`: fixed (with commit and test), accepted (with reasoning),
   or false positive (with evidence).
5. Apply the fixes, run `forge test` in `contracts/`, run QCAI again on the same files and save it
   as `docs/audit/qcai-stage2-YYYY-MM-DD.md`.

Do not edit a saved report. Corrections and responses go in `docs/AUDIT.md`.
