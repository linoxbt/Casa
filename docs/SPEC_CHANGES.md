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

## 7. Bitcoin adapter changes made in Phase 1

- **Partial evacuation (§7.4 step 2).** Every user pair (input i, output i) is independently
  valid. `SIGHASH_SINGLE|ANYONECANPAY` commits to the input's outpoint, amount and sequence and to
  the output at the same index, but not to the index itself. So once a plan is released, anyone can
  broadcast some of the pairs. If someone does, the keeper's full transaction fails with "missing
  inputs". In v1.1 the keeper then stopped ("already moved"), and the remaining coins stayed at the
  exposed address.
  
  New step 2: check `outspend` for each user input. If all are spent, report "already moved" and
  stop. If only some are, finalize the unspent pairs with
  `attachFeeAndFinalize({ …, onlyPairs })` and report "partially moved". The outputs commitment is
  still checked over the full set first.
- **`attachFeeAndFinalize` takes `outputsCommitment` (App. C.3).** B4 is enforced inside the
  signing function: it refuses to sign unless outputs 0..k−1 hash to the on-chain commitment and
  every user signature verifies. It also returns `vsize`, `feeRate` and `pairs`.
- **What a keeper can't change (§7.3).** BIP-143 always commits to the transaction's version and
  locktime, and `SIGHASH_SINGLE|ANYONECANPAY` also commits to each user input's sequence. A keeper
  must keep version 2, locktime 0 and sequence `0xfffffffd` on user inputs. Tests check that
  changing any of them breaks a user signature.
- **The partial transaction alone isn't standard.** Its fee is zero, so only a keeper-finalized
  transaction can be relayed.
- **Dust (§7.3).** `presign` refuses UTXOs below 294 sats (P2WPKH dust), because the paired
  output would be dust. The CLI leaves them out and says so. A plan holds at most 100 UTXOs.
- **Broadcast errors (§9.5).**
  - "already in mempool or chain" → done.
  - "missing inputs" → `AlreadyMovedError`.
  - A mempool conflict, or a refused replacement → `MempoolConflictError`. The keeper must then
    look at the conflicting transaction: another keeper's version of the same plan (same user
    outputs) means done; anything else is the RBF race in §5.8.
- **Fee route (§3.5).** `/v1/fees/recommended` is mempool.space-specific. On a plain Esplora
  fallback, the client uses `GET /fee-estimates` (the 1-block target).
- **P2PK scanning (§7.1).** P2PK outputs have no address, so `scanAddress` can't find them.
  `classifyLockingScript` flags them from the raw locking script instead.
- **Revocation.** `buildRevocation` spends every source UTXO with `SIGHASH_ALL` to a fresh
  address. That transaction conflicts with the pre-signed one (SPEC_CHANGES §2).

## 8. QoreChain findings from Phase 2

Checked against `@qorechain/sdk` 0.14.0, `@qorechain/qoreseal` 0.1.0, `@qorechain/qoresign` 0.1.0
and the live testnet on 1 December 2026.

- **Same account for KEM and EVM (§9.2 ASSUMPTION): resolved.** `deriveUnifiedAccount(mnemonic, 0)`
  gives one secp256k1 key behind both `qor1…` and `0x…`, and the ML-DSA-87 key is derived from the
  mnemonic and that address. A recipient card signed with QoreSign's `eth_secp256k1` key type (the
  unified private key) plus the unified ML-DSA key verifies for the same `qor1` address. The KEM
  key is registered by a transaction from that account, so the KEM key, the card and the EVM caller
  are one identity. `packages/qore/test/offline.test.ts` covers this. The QoreSeal keys come from
  the same mnemonic with `deriveSealKeys({ mnemonic, index })`.
- **Proof of possession is required.** The testnet runs v3.2.9, so `MsgRegisterPQCKeyV2` carries
  `signProofOfPossession(...)`. `PqcAuth.requireProvenKey` depends on it.
- **Window `maxValue` must include value sent (§9.4, §4).** `maxValue` (uqor) covers the value
  plus the maximum fee of every admitted transaction. The v1.1 snippet sized it from fees only, so
  a keeper's `register()` with a 10 QOR bond would be refused. `ensureWindow({ valueWei })` adds
  the value (bond, plan fee pool, bounty) on top of `evmWindowCost × maxTxs`.
- **Block time (§3.1 ASSUMPTION).** The SDK documents about 1.03 s per block on the testnet, not
  1.5 s. So 17,280 blocks is about 5 hours, `GRACE_BLOCKS = 20` is about 20 s, and the Coalmine
  `revealWindow` of 600 blocks is about 10 minutes. Windows need refreshing every few hours, which
  makes the keeper's 60 s window check (§9.4) more important.
- **Live limits.** `GET /qorechain/pqc/v1/evm_limits` returns `tx_max_gas` 30,000,000 and
  `precompile_input_max_bytes` 16,384, as the spec says. A `pqcVerify` call with a 4,627-byte
  signature, a 2,592-byte key and a 129–133-byte owner message is under 7.5 KB of calldata.
- **Envelope size measured (SPEC_CHANGES §4).** QoreSeal's `envelopeSize` and real envelopes are
  both 1,786 bytes for one recipient and the 66-byte share plaintext.
- **Faucet.** There is no programmatic faucet: the QoreChain MCP's `request_faucet` points to the
  dashboard, which needs a sign-in. The treasury is funded by hand, and `tools/spikes/fund.ts`
  distributes from it. Bank sends are hybrid-signed, so the treasury registers its ML-DSA key
  first.
- **KEM registration message.** QoreSeal's `buildRegisterKemKeyMessage` returns pre-encoded
  protobuf bytes. `EthNativeSigner` re-encodes messages through its registry, so passing those
  bytes produced an empty message, which the chain refused in simulation ("empty address
  string"). Use the SDK's `msg.pqc.registerKemKey({ sender, algorithmId: 2, publicKey })`. A test
  now encodes and decodes the message through the registry.
- **Live results (Spike A, 1 Dec).**
  - The hybrid bank send from the treasury verified on chain (`get_pq_status`: one PQC layer,
    sign-bytes v2).
  - Every keeper key reports `possession_proven: true`.
  - A keeper's ML-DSA and KEM registrations cost about 0.09 QOR together.
  - EVM gas: base fee 100 gwei plus a 12.5 gwei tip.
  - The deploy dry run against live state: 6 transactions, 9.69 M gas.
- **Gas.** Native transactions are simulated (`simulateTx`, exact on v3.2.5 and later) and priced
  at `recommendedGasPriceUqor`. No fixed gas limits.

## 9. Deployment parameters (Phase 3)

- **`MIN_BOND` = 5 QOR, not 10 (§6.7).** The spec chose 10 QOR as "large enough to matter on
  testnet; fits faucet limits". The faucet claim delivered 50 QOR, not 100, so five 10 QOR bonds
  wouldn't fit next to the owner's fee pools. `Deploy.s.sol` takes `MIN_BOND_WEI`, so a redeploy
  can restore 10 QOR. The slashing logic and tests don't depend on the value.
- **Keeper EVM windows include the bond.** `register()` sends the bond as value, so the keeper
  window is sized with `valueWei = minBond` (§8). The first `register()` on the live chain
  confirmed that the window admits it.

## 10. Owner CLI and keeper daemon (Phase 4)

- **Log polling (§9.3).** The public EVM RPC refuses `eth_getLogs` ranges over 10,000 blocks.
  Reads go in 5,000-block chunks. The keeper polls every 5 s and doesn't use the WebSocket feed:
  polling alone covers the demo, and a restart resumes 50 blocks back.
- **Keeper state (§9.1).** Besides `lastProcessedBlock`, the state file keeps public progress
  markers per plan: index, ACK, posted, executed txid. Secrets are never stored: shares are
  re-derived from the on-chain envelope each time.
- **Executor order (§7.4 step 8).** Keepers that didn't post a share rank after every poster.
  Before broadcasting, the executor checks each user outpoint and evacuates the unspent pairs
  (SPEC_CHANGES §7).
- **Owner plan record.** `casa plan create` saves a non-secret record (planId, salt, source
  outpoints, harbor, keepers) in `<identityDir>/plans/`. `casa revoke` needs it after K is
  discarded. K and the shares are zeroed in memory once sealed.
- **Confirmations.** `casa panic` and `casa cancel` need `--yes`, and `cancel` prints the
  soft-cancel warning with the number of keepers who could still collude.

- **Gas headroom and retry (found in the first live E1 run, 2 Dec).** Keepers that post shares
  at the same time race for the threshold-th share, which also releases the plan and costs about
  20k more gas. With exact estimates, three keepers ran out of gas and stopped, leaving the plan at
  2 of 3. `sendEvm` now sets 1.5 × the estimate plus 60k (capped at the window's per-transaction
  gas), and a keeper retries a reverted `postShare` up to 3 times while the plan still needs its
  share. E1 then passed on the same plan.

- **Log reads retry (found in the first live E3 run, 2 Dec).** A 5,000-block `eth_getLogs` on the
  public EVM RPC timed out. `getLogsChunked` now retries a chunk and then splits it in half (up to
  4 levels). E3 was resumed on the same plan with `E3_RESUME_PLAN` and passed.

## 11. End-to-end tests and demo tooling (Phase 5)

- **E3 and E4 use synthetic Bitcoin inputs.** Both test only QoreChain behaviour: leak slashing,
  and forged or ECDSA-only owner actions. Their plans are real (real contracts, precompiles,
  keeper envelopes), but the pre-signed inputs are synthetic outpoints, so they need no signet
  funds and can never be broadcast. The runners say so in their output. E1 and E2 use real signet
  UTXOs.
- **Test rungs (decided 2 December).** E2 and any claim test use a fresh rung from
  `CoalmineRegistry` (id 3 and up), so rungs 1 and 2 stay un-activated until the demo recording.
  The CLAUDE.md rule "never call `activate()` on a deployed rung outside the demo recording" covers
  the demo rungs; the owner approved activating a fresh test rung for E2, and E2 ran on rung 3
  (`0x496b5f51C72633CdC443E56dDc89C6567865B2A5`).
- **E3 removes a keeper.** A slashed keeper is permanently inactive: `register()` refuses an
  address that registered before. After E3, `add-keeper k6` registers a replacement, funded from
  the treasury and the slashing proceeds (the owner reports, so it receives 100% of the bond).
- **Permissionless triggers.** `casa trigger <planId>` calls `triggerByHeartbeat` or
  `onRungBroken`, whichever applies. Keepers don't call `onRungBroken` themselves: under a
  `MONITOR` or `REQUIRE_APPROVAL` policy the result is an advisory or an approval request, which
  the owner reads.
- **Attacker location.** The demo attacker is `tools/demo/attacker.ts`, not
  `scripts/demo/attacker.ts`: it needs the workspace packages. It writes demo events to
  `state/demo-events.jsonl` for the Live screen (§10.3), each marked `demo: true`. It broadcasts
  only with `--live`.

## 12. Local API and dashboard (Phase 6)

- **Reads go through the local API.** §10.3 has the dashboard read the chain directly with viem.
  Here it reads through `casa serve`, which reads the chain. That gives one code path for the CLI
  and the dashboard. The dashboard is still not a security boundary: it holds no key, and every
  signature is made in the CLI process. The Live screen does read mempool.space directly, to
  re-check the evacuation outputs on its own.
- **SSE authentication.** `EventSource` can't send headers, so `/api/events` alone also accepts
  the token as `?token=`. The server binds 127.0.0.1 only.
- **Extra routes.** `GET /api/plans` (local list), `GET /api/harbor`,
  `GET /api/plans/:id/message?action=` (the exact bytes the confirm dialog shows before signing,
  plus the soft-cancel warning), and `POST /api/plans/:id/revoke` (needs `confirm`).
- **Same origin.** `casa serve` also serves `apps/web/dist`, so there's no CORS and no second
  server. In development, Vite proxies `/api`.
- **Visual design (owner's decision, 1 Dec): Appendix F's terminal style is replaced.** The owner
  asked for a style taken from a Framer Marketplace template that relates to what Casa does. The
  pick is **Held Crypto Wallet** (free; https://walletcrypto.framer.website/), a Bitcoin
  self-custody wallet whose message, "private keys stay on this device", is Casa's.
  - Its visual language is rebuilt in our own React and Tailwind code; no template code or assets
    are used. That means near-black surfaces, light Inter headlines with tight tracking, mono
    numerals and addresses, rounded hairline cards with an olive glow, moss-bordered pill buttons,
    and one accent (lime at first, brass since the colour change below).
  - **Second pass (owner's request, 1 Dec): a public landing page and an inner app.** The owner
    asked for closer, section-by-section fidelity to Held, a landing page independent of the
    app, the footer on the landing page only, and every app page behind a collapsible sidebar
    with a hamburger button.
    - Landing (`#/`, `src/landing/`) follows Held's order. The nav has the logo, centred links and
      an "Open Casa →" pill. The hero has a three-line Manrope Light headline and an example
      sealed-plan card in the place of Held's wallet card. "Hold it here." becomes "Is your key
      already out?": a mono address, a giant mono figure in the accent colour ("Day 0" / "At spend") and three
      top-border tabs (P2PK, P2TR, P2WPKH). "Keys do not leave." becomes "Nobody holds the
      escape.", with key-values beside a moving band of icons. "You sign the send." becomes "You
      sign the escape once.", with steps 01–03 beside status rows. The recovery-phrase card
      becomes the 3-of-5 share tiles. The closing grid CTA and the footer are kept.
    - Casa adds sections Held has no counterpart for: the three triggers, the Coalmine (live
      rung addresses), "Cancel is not revoke" (soft cancel vs revoke, per CLAUDE.md), the
      post-quantum stack with the deployed contract addresses, and an FAQ.
    - The landing page makes no API calls. Its contract addresses come from
      `deployments/qorechain-diana.json`, and the hero card is labelled as an example plan.
    - The app (`#/app/<page>`, `src/app/`) has seven pages: Overview, Exposure, Plans (list,
      `new`, detail), Live, Keepers, Coalmine and Settings. They sit in a sidebar that collapses
      to an icon rail on desktop (the hamburger button or `[`) and becomes a drawer on mobile.
      There is no footer in the app. The token gate shows only when you enter the app in local
      mode; read-only mode, the confirm dialogs and the disabled signing buttons are unchanged.
    - Headings now use Manrope Light (Held's heading face), bundled with Fontsource.
  - App. F.4's behaviour rules still hold: text on every status pill, links on chain values, demo
    labels, no signing in the browser, visible focus, reduced motion (the icon band stops).
- **Colour (owner's decision, 1 Dec).** The owner found Held's lime accent generic. Four
  directions were compared on the logo and UI (terracotta, brass, patina, stone). The owner chose
  **brass** `#C9A46A` on warm near-black, with warm-white text `#F4F1EA`. Warnings moved to ember
  `#E8894F` so they don't read as brass. Tailwind tokens: `brass`, `seam` (accent border),
  `shade` (accent fill), `glow`.
- **Light theme (owner's decision, 2 Dec).** The owner asked for a soft white app. The landing
  page and the app now use soft white `#F7F5F0` with ink text `#1C1A17` and cards `#FDFCF9`. On
  white the accent text is deep brass `#8C6A2C`, so it keeps about 4.5:1 contrast; the logo
  keystone in the UI is `#A47E3B`. Danger and warning are darkened for contrast (`#C2412F`,
  `#B4581C`). Held's layout and type are unchanged; only the surface colours flipped.
- **Template change: Merito (owner's decision, 2 Dec).** The owner asked to replace Held. Free
  light fintech templates were shortlisted and then 180 crypto, Web3, security and SaaS templates
  were screenshotted; the owner chose **Merito** (https://merito.framer.website/). Its language is
  rebuilt in our own code on the owner's soft white and brass: Funnel Display 500 headings with a
  greyed second line, Funnel Sans body (both OFL, bundled with Fontsource), white cards and black
  bands, black pill buttons with a round brass arrow chip, ruler ticks, and a guilloché ring drawn
  procedurally in `components/ornament.tsx`.
  - Landing mapping: Merito's account picker becomes an interactive trigger and threshold picker;
    its four steps become scan, pre-sign, seal, release; "Rules in plain words" becomes the
    3-of-5 / 0-keys cards, what a keeper can and cannot do, and cancel vs revoke; the payout
    table and certificate become an example escape record and a "certificate of evacuation"
    (labelled as an example); the profit calculator becomes an address-type exposure guide; the
    testimonials become the Coalmine rungs. No testimonials or statistics are invented: the hero
    figures are protocol facts (5 keepers, 3 of 5, 4,627-byte signature, 1,786-byte share).
  - App: same pages and behaviour; headings, buttons, sidebar (black active pill) and the Overview
    hero (guilloché ring around the source balance) follow the same language.
- **Polish pass (owner's request, 2 Dec: "sleek, smooth and responsive, reduce the font size by
  1").** Every text size moved down one step (body −1 px, headings about −8%). Motion was added
  and is disabled under `prefers-reduced-motion`: sections fade up on scroll, app pages ease in on
  navigation, the guilloché ring turns slowly, cards lift on hover and buttons press. A Playwright
  audit at 360, 390, 768, 1024, 1280 and 1440 px found no horizontal overflow on any route after
  two fixes: the rotating ring is clipped to its circle, and the new-plan form stays one column
  until desktop.
- **Judges' demo (owner's request, 2 Dec).** `#/demo/<page>` is a second app in the same frame
  (`components/Frame.tsx`, shared with the main app) that replays the real testnet runs: the E1
  escape as a timeline with the exact signed message decoded and the Bitcoin transaction's inputs
  and outputs, E3's leak and slash, E4's refused forgeries, and a table of every transaction.
  Every hash comes from the run logs (`src/demo/data.ts`) and links to its explorer; mempool.space
  and the read-only API are read live where reachable. It needs no keys, token or wallet. The
  landing page's escape record and certificate now show the real E1 run instead of an example.
- **Logo.** The house-and-coin mark is replaced by an arch of five voussoirs (the five keepers)
  with a raised brass keystone, over the lowercase wordmark "casa" in Manrope SemiBold.
  `brand/README.md` has the geometry and the rules.
- **UI stack.** Vite, React 18, TypeScript, Tailwind and TanStack Query, as in §3.4. shadcn/ui isn't
  used: about ten small components cover Appendix F. Fonts fall back to the system monospace and
  sans stacks, with no external font requests. Since the redesign, Inter, Manrope and JetBrains
  Mono are bundled with Fontsource, so there are still no external font requests.

## 13. Hosted read-only preview

- **What it is.** https://casa-preview-pi.vercel.app (Vercel project `casa-preview`, team
  `linoxbt1`). The dashboard plus `apps/cli/src/readonly.ts` bundled as one function. It holds
  **no keys**: its baked config (`apps/cli/scripts/preview-config.ts`) carries only deployments,
  keeper recipient cards, and the owner's and signet addresses. Every write route returns
  `403 READ_ONLY`, and the dashboard asks `/api/mode`, skips the token screen and disables every
  signing action.
- **Secret checks.** The config generator refuses secret-named fields, and both it and
  `scripts/check-bundle.ts` verify that no mnemonic or WIF from the identity directory appears in
  the config or anywhere in the built output.
- **Serverless differences.**
  - The SSE feed streams for 25 s from the last 20,000 blocks; EventSource reconnects and
    de-duplicates by id.
  - Plans are listed from public `PlanCreated` logs (the owner is an indexed topic).
  - Plan outputs stay hidden until release (only the commitment is public).
  - Keeper ACKs aren't shown (they come from local keeper health endpoints).
  - The bundle aliases `tiny-secp256k1` to the pure-JS `@bitcoinerlab/secp256k1` (§3.4). The
    preview never signs; the local CLI and keepers still use `tiny-secp256k1`.
- **Rebuild and redeploy.** `pnpm --filter @casa/web build`, then in `apps/cli`:
  `tsx scripts/preview-config.ts && node scripts/build-preview.mjs && tsx scripts/check-bundle.ts`.
  Then upload `.preview/out` to Vercel.

- **Preview after the audit (v1.3).** The preview reads the v1.3 deployment, hides the harbor
  until a plan is released, rebuilds a released plan's outputs from its public bundle (checked
  against `bundleHash` and `outputsCommitment`), omits keeper acks it can't know, validates
  exposure input, keeps one event hub per instance, and bakes past `PlanCreated` logs into its
  config so a cold start scans only newer blocks. The E1 run (v1.2) is shown in the judges' demo.

## 14. v1.3: fixes from the 2 December audit

An independent review of the deployed v1.2 contracts found two exploitable slashing flaws, plus
smaller issues. Each fix has a regression test; `forge test` runs 82 tests.

| # | Problem in v1.2 | Severity | Fix | Test |
|---|---|---|---|---|
| S1 | The owner deals every share, so it can "prove" a leak by any keeper. It received 50% as reporter and 50% as beneficiary, and after-end reports let one plan slash all five keepers. An owner could take every keeper's bond. | Critical | A slashed bond is **burned** (`CasaKeepers.burned`), never paid to anyone. A plan accepts **one** proven leak (it becomes COMPROMISED and refuses further reports). A plan compromised before release **forfeits** its fee pool (`CasaPlans.forfeited`). Faking a leak now earns nothing and costs the owner a fee pool per keeper. | `test_v13_ownerCannotProfitFromFakeLeaks`, `test_leakPath` |
| S2 | Once posting opens, a keeper's share is in its `postShare` calldata even if the call reverts (out of gas, or ordered after the owner's cancel). v1.2 let anyone slash that honest keeper after the cancel. | High | `Plan.cancelledWhilePosting` is set when a TRIGGERED plan is cancelled at or after `releaseNotBefore`; after-cancel leak reports are refused for those plans. | `test_v13_cancelRaceDoesNotSlashHonestKeeper` |
| S7 | `EXIT_DELAY` ran from `requestExit`, so a keeper could request exit early and withdraw in the same block a plan was cancelled. | Medium | `Keeper.lastReleasedAt`; the delay runs from the later of the exit request and the last release. `requestExit` can't be repeated to reset the timer. | `test_v13_exitDelayRunsFromLastRelease`, `test_exitLifecycle`, `test_requestExit_twiceRefused` |
| S8 | `requireProvenKey` accepted any registered PQ algorithm. | Low | Requires algorithm id 1 (ML-DSA-87); `PqcWrongAlgorithm` otherwise. | `test_v13_wrongPqcAlgorithmRefused` |
| L3 | `fund()` accepted a bounty after the break, locked forever. | Low | Reverts in BROKEN. | `test_v13_fundAfterBrokenRefused` |
| L4 | `release()` silently clamped at zero. | Low | Reverts `NotAssigned`. | `test_release_unassignedReverts` |
| L7 | Spec §6.6 `getRung()` view missing. | Low | Added (`RungView`). | `test_v13_getRungReturnsEverything` |
| L8 | `Deploy.s.sol` had no chain check, truncating casts, and the key on argv. | Low | Requires chain 9800 (or local 31337), checked casts, key from `DEPLOYER_PRIVATE_KEY`. | local `forge script` dry run |
| L10 | Floating pragma. | Low | `pragma solidity 0.8.28;` in every source file. | build |

By design, unchanged (documented in PROTOCOL.md):

- **Panic stays allowed without the PANIC bit** (spec §6.3 "always allowed"): the owner's ML-DSA
  panic is an override. The bit only records the owner's stated intent.
- **`activate()` stays permissionless** (spec §6.6): the target comes from the previous block
  hash, so nobody knows `d` in advance. The demo keeps rungs un-activated until the recording.
- **Leak reports earn no reward**, so third parties have no financial reason to report. The
  owner, the remaining keepers and anyone protecting the network report for free.
- **Residual:** an owner can still burn one keeper's bond per plan by faking a leak, at the cost
  of that plan's fee pool. Cryptographically, a share revealed by the dealer can't be told apart
  from one leaked by the keeper.

Tests added for gaps the audit found (M11): heartbeat with a forged and a replayed signature,
heartbeat in the wrong state, approve with a forged signature, cancel with a forged signature and
from CANCELLED/COMPROMISED, `requestExit` when inactive or twice, and `RevealTooLate` with its
exact selector.

## 15. v1.4: fix from the final review

The final review of v1.3 found one new High, proven with a PoC:

| # | Problem in v1.3 | Severity | Fix | Test |
|---|---|---|---|---|
| N1 | `cancel` refunds the fee pool, but a CANCELLED plan still accepted leak reports. An owner could create one plan per keeper, cancel each, then report its own dealt shares: every keeper's bond burned for free. | High | The after-cancel leak window is removed: leaks are provable only while ACTIVE, PENDING_APPROVAL, or TRIGGERED before `releaseNotBefore`, where faking one forfeits the fee pool. This also closes the one-block gap in v1.3's `cancelledWhilePosting` (removed). | `test_v14_noLeakReportsAfterCancel`, `test_v14_freeGriefRefused` |
| L8 | `Deploy.s.sol` still cast `bits` unchecked. | Low | Checked cast. | build |

Accepted and documented (THREAT_MODEL.md): after a cancel or a proven leak, colluding keepers can
rebuild the key without being slashable, but can only move the coins early to the owner's own
harbor; `casa revoke` stops it. Anyone can assign a keeper to a plan it never cancels, locking the
keeper's bond (Medium; v2: keeper opt-in). `forge test` runs 83 tests.

## 16. E2 live run (2 December)

E2 passed on v1.4 on test rung 3 (README). Two earlier attempts stopped before any Bitcoin was
signed, and both stops were correct:

| Attempt | Stopped with | Cause | Change |
|---|---|---|---|
| 1 | `HARBOR_USED` | The harbor had already received E1's coins; spec §5 requires a harbor with no history | `casa harbor new` creates a fresh harbor key (`owner-harbor-<ms>`) and records it in `harbor.current` (mode 0600); the previous harbor key is kept. The E2 runner uses the current harbor |
| 2 | `KEEPER_CARD_INVALID` | A regression from the audit fixes: card verification now required `expectedKemKeyHash`, which `createPlan` didn't pass | `createPlan` checks the card against the keeper's on-chain record and compares the KEM key hash explicitly (`KEM_MISMATCH` on a mismatch) |

The plan bound rung 3 at creation with the PRE_AUTHORIZED policy; the break, trigger, grace, shares
and broadcast then ran without the owner.

## Tests

`forge test` in `contracts/` runs 69 tests:

- **Unit:** the 29 reference checks plus the revert tests for each function (C1–C12).
- **Fuzz (C13):** `postShare`, `reportLeak`, cross-plan replay, `createPlan` bounds, and
  `ModArith.mul`.
- **Invariants (C14):** §12.3 1–6 plus assignment accounting, over 128 runs × 64 calls.
- **Regression:** `Fixes.t.sol` covers each of the fixes above.
- **Vectors:** V1–V3 against `contracts/test/vectors.json`, plus checks on the 40-bit rung
  parameters.

`pnpm -r test` runs another 104 TypeScript tests:

- **`@casa/core` and tools (33):** K1, the identifier layouts, V1–V3 in TypeScript,
  curve-generation determinism, and the solver.
- **`@casa/btc` (53):** B1–B5 for 1, 3 and 7 inputs at 1–50 sat/vB, partial evacuation,
  revocation, the Esplora client, and an offline run of the E1 data path. Every signature is
  re-checked with the BIP-143 digest from `@scure/btc-signer`, an implementation independent of
  bitcoinjs-lib.
- **`@casa/qore` (12):** identity files, recipient cards from the unified account, share
  envelopes for 5 keepers, ML-DSA-87 owner signatures, window sizing.
- **`apps/keeper` (2):** executor order, plus an offline run of E1: plan building, envelope
  checks, share rebuild, forged-share refusal, and partial evacuation. `tools/coalmine/check_vectors.py`
checks V3 again with PARI/GP.
