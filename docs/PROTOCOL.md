# Casa protocol

This is the protocol as built: the Casa Build Specification v1.1 §5–§7 with the v1.2 and v1.3
amendments in [SPEC_CHANGES.md](SPEC_CHANGES.md) (v1.3 = the fixes from the 2 December audit). Where the two differ, this file and SPEC_CHANGES describe
what the code does. Testnet only: QoreChain `qorechain-diana` (EVM chain id 9800) and Bitcoin
signet.

## 1. What Casa does

A Bitcoin owner whose public key is exposed (P2PK, Taproot, or any address they have spent from)
pre-signs, today, a transaction that moves every coin to a fresh **harbor** address whose key has
never been on chain. The signed transaction is encrypted, the key that opens it is split 3-of-5, and
each share is sealed to one **keeper** with post-quantum encryption. Nothing moves until one of three
triggers fires on QoreChain:

| Trigger | Fired by | Wait before shares may be posted |
|---|---|---|
| Panic | The owner, with an ML-DSA-87 signature | None |
| Missed heartbeat | Anyone, once `lastHeartbeat + heartbeatPeriod` has passed | 20 blocks (~20 s) |
| Coalmine rung | Anyone, once the plan's rung is solved on chain; the result depends on the plan's policy | 20 blocks for `PRE_AUTHORIZED` |

After the wait, any three keepers post their shares on chain. The plan becomes `RELEASED`, the key is
public, and any keeper rebuilds the bundle, adds its own fee input and broadcasts the evacuation.
The outputs were fixed by the owner's signatures, so a keeper can pay the fee but can never change
where the coins go.

## 2. Actors and keys

| Actor | Keys | Notes |
|---|---|---|
| Owner | One BIP-39 mnemonic → QoreChain unified account (`qor1…` and `0x…` are one secp256k1 key) plus an ML-DSA-87 key, registered with proof of possession | Bitcoin source and harbor keys are separate on purpose: the exposed key never authorises anything on QoreChain |
| Keeper (×5) | Unified account, ML-DSA-87 key, ML-KEM-1024 key (registered on chain) and a signed recipient card; a Bitcoin fee key | Bonds 5 QOR in `CasaKeepers` |
| Solver | Unified account and ML-DSA-87 key | Claims a Coalmine bounty |

Mnemonics live in `~/.config/casa/<role>-<name>.json` (mode 0600) and are never printed or logged.

## 3. Primitives

| Purpose | Primitive | Library |
|---|---|---|
| Owner and solver authorisation | ML-DSA-87 (FIPS 204), verified on chain by the `pqcVerify` precompile (`0x…0a01`) against the key from `pqcKeyStatus` (`0x…0a02`) | `@qorechain/sdk` 0.14.0 |
| Share delivery | QoreSeal hybrid envelope: ML-KEM-1024 + X25519, SHA3-256 combiner, HKDF-SHA-256, AES-256-GCM | `@qorechain/qoreseal` 0.1.0 |
| Bundle encryption | AES-256-GCM, 96-bit nonce, 128-bit tag | WebCrypto / `@noble/ciphers` |
| Key splitting | Shamir secret sharing over GF(256), 3-of-5 | `shamir-secret-sharing` |
| Commitments and ids | Keccak-256 on chain; SHA-256 for Bitcoin outputs | viem, Solidity, `@noble/hashes` |
| Bitcoin signatures | ECDSA secp256k1, `SIGHASH_SINGLE \| SIGHASH_ANYONECANPAY` (0x83) | `bitcoinjs-lib` 7.0.5 |

## 4. Identifiers

```
planId  = keccak256(abi.encode("CASA:v1:PLAN", owner /*address*/, salt /*bytes32, random*/))
rungId  = uint256, assigned by CoalmineRegistry (1, 2, 3, ...)
keeperIx = uint8, 0..4: the order of shares, commitments and envelopes
```

The client picks `salt`, so `planId` is known before encryption and is bound into the bundle's AAD.
`createPlan` derives the id on chain from `msg.sender` and `salt`, so nobody can squat another owner's
id, and it rejects a duplicate. The client checks that the planId in the bundle's AAD is the one
the contract derives.

## 5. Bundle

The plaintext evacuation package is canonical JSON: keys sorted, UTF-8, no whitespace. Every hex
field carries a `0x` prefix, satoshi values are JSON integers, and `decodeBundle` rejects anything
non-canonical, including unknown fields.

```json
{"btc":{"createdAt":1764280000,"harbor":"tb1q…","network":"signet",
 "outputs":[{"script":"0x0014…","value":120000}],
 "partialTxHex":"0x02000000…",
 "prevouts":[{"script":"0x0014…","value":120000}]},
 "planId":"0x…","qoreChainId":"qorechain-diana","v":"casa-bundle-v1"}
```

```
K          = 32 random bytes
nonce      = 12 random bytes
aad        = utf8("CASA:v1:BUNDLE|qorechain-diana|" + planIdHex)
ciphertext = nonce ‖ AES-256-GCM(K, nonce, bundle, aad)
bundleHash = keccak256(ciphertext)          // stored on chain
```

A wrong AAD or a bundle from another plan fails to decrypt (test K1).

## 6. Key splitting and share commitments

```
shares[0..4]       = split(K, n = 5, t = 3)                     // 33 bytes each
shareCommitment[i] = keccak256(abi.encodePacked("CASA:v1:SHARE", planId, uint8(i), shares[i]))
```

- The commitments go on chain at `createPlan`. `postShare` accepts a share only if it hashes to its
  commitment, and only when the plan is `TRIGGERED` and `block.number ≥ releaseNotBefore`.
- Binding `planId` and the index stops a share being replayed into another plan or position.
- Any three shares rebuild K; any two reveal nothing (test K1).
- A valid share shown outside the posting rules is proof that its keeper leaked it (§10).

## 7. Share envelopes

```
envelope[i] = sealToAddresses({
  chainId: "qorechain-diana", purpose: "casa-share-v1",
  recipients: [{ address: keeper[i].qor1, card: keeper[i].card }],
  plaintext: planId(32) ‖ uint8(i) ‖ shares[i](33)        // 66 bytes
})
```

- Each envelope is **1,786 bytes** (measured; 56 + 1,664 × 1 recipient + 66). Five envelopes are
  8,930 bytes.
- Hybrid mode only; the owner never silently falls back to ML-KEM-only.
- Envelopes go on chain in the `PlanSealed` event. On opening one, a keeper checks that the embedded
  `planId` and index match the event and that the share matches its commitment. Otherwise it raises
  an alert and does not acknowledge.
- QoreSeal envelopes are not signed. Their authenticity comes from the owner's transaction that
  emits them, plus the commitment check.

## 8. Owner-authorised messages (ML-DSA-87)

Every owner action that changes a plan's security state is authorised by an ML-DSA-87 signature
checked on chain. A stolen ECDSA key, even a quantum-derived one, cannot panic, approve, cancel or
fake a heartbeat.

```
message = abi.encodePacked(
    "CASA:v1:",        // 8 bytes ASCII
    action,            // raw bytes: "PANIC" | "APPROVE" | "CANCEL" | "HEARTBEAT" (or "CLAIM")
    block.chainid,     // uint256, 9800
    verifier,          // address: CasaPlans (or the CoalmineRung for CLAIM)
    id,                // bytes32: planId (or bytes32(rungId))
    nonce)             // uint256: plan.nonce, +1 on every accepted action (or d for CLAIM)

signature  = ML-DSA-87.sign(ownerPqcSecretKey, message)          // 4,627 bytes
on chain:  (registered, , pk, proven) = pqcKeyStatus(plan.owner)
           require(registered && proven && pqcVerify(pk, signature, message))
```

Messages are 129 bytes (PANIC, CLAIM), 130 (CANCEL), 131 (APPROVE) or 133 (HEARTBEAT).
`CasaPlans.ownerMessageFor(action, planId)` returns the exact bytes, and the web app shows them in
the confirm dialog before anything is signed.

The Coalmine claim uses the same layout: action `CLAIM`, verifier the rung address,
`id = bytes32(rungId)`, nonce the solution `d`. The signature is checked against `msg.sender`'s
registered key, and the commit already binds `d` to `msg.sender`, so a copied signature is useless.

## 9. Outputs commitment

```
outputsCommitment = sha256("CASA:v1:OUTPUTS" ‖ u8(count) ‖
                           for each output: u16be(len(script)) ‖ script ‖ u64be(valueSats))
```

Only the user-signed outputs (index 0 to k−1) are committed. The keeper recomputes it from the
decrypted transaction and refuses to sign or broadcast on a mismatch (B4). The signatures already
make redirection impossible; this check catches a corrupted or swapped bundle early.

## 10. Plan state machine (`CasaPlans`)

| From | Event | To | Guard |
|---|---|---|---|
| — | `createPlan` | ACTIVE | Owner has a proven ML-DSA key; 2 ≤ threshold ≤ n ≤ 9 (`MAX_KEEPERS`; Casa uses 3 of 5); every keeper active in `CasaKeepers`; `keccak256(bundle) == bundleHash`; fee pool ≥ `minFeePerShare` × threshold (0.1 QOR per share on v1.3); heartbeat ≥ the minimum; rung known and not broken (its address is bound into the plan). The CLI also checks each keeper's signed card and on-chain ML-KEM key before sealing |
| ACTIVE, PENDING_APPROVAL | `heartbeat` (ML-DSA) | unchanged | HEARTBEAT trigger enabled; resets `lastHeartbeat`. While pending it neither approves nor declines |
| ACTIVE, PENDING_APPROVAL | `panic` (ML-DSA) | TRIGGERED | Always allowed, no grace |
| ACTIVE, PENDING_APPROVAL | `triggerByHeartbeat` (anyone) | TRIGGERED | Heartbeat expired; 20-block grace |
| ACTIVE | `onRungBroken` (anyone) | by policy | RUNG trigger enabled and the plan's stored rung reports `isBroken` |
| PENDING_APPROVAL | `approve` (ML-DSA) | TRIGGERED | No grace |
| ACTIVE, PENDING_APPROVAL, TRIGGERED | `cancel` (ML-DSA) | CANCELLED | In TRIGGERED only while `sharesPosted < threshold`; unspent fees refunded |
| TRIGGERED | `postShare` (keeper) | TRIGGERED → RELEASED | `block.number ≥ releaseNotBefore`, commitment matches; RELEASED at the threshold-th share |
| ACTIVE, PENDING_APPROVAL, TRIGGERED before release; CANCELLED if cancelled before posting opened | `reportLeak` (anyone) | COMPROMISED | A share that matches a commitment and was not posted through `postShare`. v1.3: one proven leak per plan; the keeper's bond is **burned** (paid to nobody) and, before release, the owner forfeits the fee pool |
| RELEASED | `reportExecution` | RELEASED | Plan keeper or owner; informational |

COMPROMISED and RELEASED are terminal. CANCELLED is terminal for owner and keeper actions, but a
leak on a plan cancelled before posting opened can still be proven, which moves it to COMPROMISED.
All three release the keepers from the plan.

**Why a slashed bond is burned (v1.3).** The owner deals the shares, so a "leaked" share can't be
told apart from one the owner published itself. Paying the reporter or the owner would let an owner
take keeper bonds. Burning, one leak per plan and the forfeited fee pool mean a faked leak earns
nothing and costs the owner a fee pool per keeper.

**Policy** (Coalmine trigger only; set at creation, never changed):

| Policy | `onRungBroken` result |
|---|---|
| `MONITOR` (default) | `PolicyAdvisory`, state stays ACTIVE |
| `REQUIRE_APPROVAL` | PENDING_APPROVAL; the owner approves with ML-DSA |
| `PRE_AUTHORIZED` | TRIGGERED with a 20-block grace. The demo policy, labelled as such in the UI |

**Cancel is soft.** After `cancel`, every keeper can still open its envelope, so `threshold`
colluding keepers could still rebuild K and broadcast the evacuation to the original harbor. If the
plan was cancelled before posting opened, an unposted share that surfaces is still provable
(`reportLeak`); after posting opened it isn't, because honest keepers' shares may sit in reverted
`postShare` calldata. Liability also ends `EXIT_DELAY` after the keeper's last plan ends. The only real
revocation is `casa revoke`: a Bitcoin transaction that spends every source UTXO with
`SIGHASH_ALL` to a fresh address, which makes the pre-signed transaction invalid.

## 11. Coalmine

`CoalmineRegistry` (curated) deploys `CoalmineRung` contracts, each an elliptic-curve discrete-log
puzzle `P = d·G` with a bounty.

1. `activate()` derives the target point from `keccak256("CASA:v1:COALMINE", rungId,
   blockhash(block.number − 1))`, so nobody knows `d` in advance.
2. A solver commits to `keccak256(abi.encode(d, msg.sender, salt))`, waits `commitDelay`, then reveals `d`
   inside `revealWindow` with an ML-DSA-87 `CLAIM` signature.
3. The contract checks `d·G == P` in affine coordinates with Fermat inverses (`ModArith`) in the
   same transaction, marks the rung broken and pays the bounty.
4. Plans bound to that rung can then be moved by `onRungBroken`, according to their policy.

Rung 1 (`0x4140…B7f6`) and rung 2 (`0xb5D9…e896`, backup) on v1.3 are 40-bit curves generated from the seed
`casa-coalmine-v1` (`tools/coalmine/rung-40.json`: p = 880668497959, n = 880669177547). A laptop
solves one in about 3 s with baby-step giant-step: **a classical benchmark, not a quantum result**.
Neither is activated outside the demo recording.

## 12. Bitcoin construction

**Pre-signing (owner).** Each source UTXO i is paired with output i paying the harbor its full
value, and signed with `SIGHASH_SINGLE | SIGHASH_ANYONECANPAY` (0x83). Version 2, locktime 0,
sequence `0xfffffffd` (RBF). The user pays no fee. Under BIP-143 each signature commits to its own
input (outpoint, amount, sequence) and to the output at the same index only, so a keeper can append
a fee input and a change output without breaking anything, and changing any user output breaks a
signature. UTXOs below 294 sats are left out (dust); a plan holds at most 100.

**Release (keeper).**

1. Decrypt the bundle; recompute `outputsCommitment` and stop on a mismatch.
2. Check `outspend` for every user input. All spent: "already moved". Some spent: finalize only the
   unspent pairs (partial evacuation).
3. Fee rate = max(fastestFee, 2 sat/vB) × 2. Append the keeper's fee UTXO as input k and a change
   output (≥ 294 sats); sign input k with `SIGHASH_ALL`.
4. Re-verify every user signature on the final transaction (B2), then broadcast.
5. Executor order: the poster with the lowest index broadcasts at once; the others wait 30 s × rank
   and broadcast only if the inputs are still unspent.
6. `reportExecution(planId, "bitcoin-signet", txid)`.

**Invariants (tests B1–B5).** B1 output i pays the harbor input i's value; B2 a keeper input and
change keep every user signature valid; B3 changing or reordering any user output invalidates a
signature; B4 the keeper never signs outputs that don't match the commitment; B5 the final
transaction is standard (version 2, no dust, ≥ 1 sat/vB, under the weight limit). Every signature is
re-checked with `@scure/btc-signer`'s BIP-143 digest, independent of bitcoinjs-lib.

## 13. Test vectors

TypeScript and Solidity must produce identical bytes. `tools/vectors/gen.ts` writes
[`contracts/test/vectors.json`](../contracts/test/vectors.json); `Vectors.t.sol` and the
`@casa/core` tests both check every entry, and `tools/coalmine/check_vectors.py` checks the curve
vectors a third time with PARI/GP.

| Set | Entries | Checks |
|---|---|---|
| V1 `ownerMessage` | 15 (3 per action: PANIC, APPROVE, CANCEL, HEARTBEAT, CLAIM; nonces 0, 1, 2^64 + 7) | §8 layout |
| V2 `planId`, `shareCommitment`, `outputsCommitment` | 3 each | §4, §6, §9 |
| V3 `scalarMul` | 6 (3 on `test-10007`, 3 on `rung-40`) | §11 affine arithmetic |

One entry of each, from `vectors.json`:

```
ownerMessage  PANIC, chainId 9800, verifier 0xacc145ab325a7fbc803b995d183f10d5a62eebb8,
              id 0x414ca2394121d778a87a4bd6229ed46b3e988c4edcb5861cd91f2324ae58e79b, nonce 0
  → 0x434153413a76313a50414e4943
      0000000000000000000000000000000000000000000000000000000000002648
      acc145ab325a7fbc803b995d183f10d5a62eebb8
      414ca2394121d778a87a4bd6229ed46b3e988c4edcb5861cd91f2324ae58e79b
      0000000000000000000000000000000000000000000000000000000000000000      (129 bytes)

planId        owner 0x2fb896e32097d2381ff434f0880ae90674a45733,
              salt 0x8cc74bc5d62bedb562d9db744f675f6f17511d1fbda67060d97d6aba346dc904
  → 0xb8f0018e9d7804badc3d1bd06c7bade7f4b390b11d6383e8720df890e98e2abb

shareCommitment  planId 0x6c677deeabb61ed5769d34684f483f2df6e06efaa77fd827079a0bcef97ce98a, idx 0,
              share 0xb7da639a83a289f5ef67d7d5ba25284d18205a7acfe60a73bf4a5999ae4f2b3aab
  → 0x89adf2b9643fb83df91d992f483c8da12a3c08e2f9a2c4c55856a247db74cfdf

outputsCommitment  1 output: script 0x00141111111111111111111111111111111111111111, value 120000
  → 0xc9911e332d10dd15d76bc42959e075d18d2204d436ebe1b92c9c9a3f9d3705cb

scalarMul     test-10007 (p 10007, a 1, b 28, n 9851, G (2, 5425)), d = 1 → (2, 5425)
```

Any change to an owner message layout must add a vector (CLAUDE.md).

## 14. What this protects, and what it doesn't

| Protected | Not protected |
|---|---|
| The bundle's contents (addresses, transaction, unexposed keys) against harvest-now-decrypt-later: ML-KEM-1024 + X25519 + AES-256 | The existence of a plan, the owner's QoreChain address, the keeper set, the bundle's size and timing: public event data |
| Plan state and triggers against a classical-key thief: ML-DSA-87 owner actions and hybrid-signed QoreChain consensus | The Bitcoin transaction once broadcast: an ordinary ECDSA transaction a fast-enough quantum attacker could still race with RBF |
| The destination against keepers, relayers and frontends: the signatures commit to the outputs | Three or more keepers colluding privately to rebuild K early. They can't redirect, but they can cause an early, unwanted evacuation |
| | A cancelled plan: the pre-signed transaction stays valid until the source UTXOs are spent (`casa revoke`) |

See [THREAT_MODEL.md](THREAT_MODEL.md) for actors, mitigations and limitations.
