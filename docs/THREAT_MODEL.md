# Casa threat model

Scope: the contracts in `contracts/src`, the owner CLI and local API (`apps/cli`), the keeper daemon
(`apps/keeper`), the web app (`apps/web`) and the hosted read-only preview, as deployed on QoreChain
`qorechain-diana` and Bitcoin signet. This covers spec v1.1 §12 with the v1.2 amendments in
[SPEC_CHANGES.md](SPEC_CHANGES.md). The protocol itself is in [PROTOCOL.md](PROTOCOL.md).

> **Testnet only, not production-safe.** Casa is a hackathon build. It has not had an external
> security audit, it runs on test networks, and it must not be used to protect real funds.

## 1. What Casa protects

The asset is Bitcoin held under a public key that is already exposed (P2PK, Taproot, or a reused
address). The goal is that, when a trigger the owner chose fires, the coins move to the owner's own
harbor address **before** an attacker who can derive the private key sweeps them, and that nobody
along the way can redirect them.

## 2. Trust assumptions

- **Keepers.** Fewer than `threshold` keepers collude before a trigger. 3-of-5 tolerates two
  malicious or two offline keepers.
- **QoreChain.** Testnet consensus and the `pqcVerify` (`0x…0a01`) and `pqcKeyStatus` (`0x…0a02`)
  precompiles behave as documented. They are testnet-only today; mainnet needs a governance upgrade.
- **Cryptography.** ML-DSA-87, ML-KEM-1024, X25519, AES-256-GCM, SHA-256, SHA3-256 and Keccak-256
  are secure as specified.
- **QoreSeal 0.1.0 is a pre-1.0 draft** pending external review. Casa uses it only through its
  documented hybrid mode (ML-KEM-1024 + X25519). It never falls back to ML-KEM-only, and every opened
  share is checked against its on-chain commitment, so a QoreSeal decryption bug can cause a missing
  share, never a wrong one.
- **Owner's machine.** It is not compromised while the CLI runs. Keys live in
  `~/.config/casa/*.json` (mode 0600) and are never printed, logged or sent to the browser.

## 3. Threats and mitigations

| Actor | Attack | Mitigation in this build | Residual risk |
|---|---|---|---|
| Quantum attacker | Derives the source private key from the exposed public key | The pre-signed evacuation is released by a non-classical trigger; the harbor key stays hidden until it is spent | After broadcast the evacuation is an ordinary ECDSA transaction: an attacker who already has the key can race it with an RBF double-spend |
| Classical key thief | Steals the owner's QoreChain ECDSA key | Panic, approve, cancel and heartbeat need an ML-DSA-87 signature verified on chain against a key registered with proof of possession. EVM windows are scoped to `CasaPlans` | None for plan state. The thief can spend the owner's QOR inside an open window, up to its `maxValue` |
| Malicious keeper | Leaks its share early | One share is useless below the threshold. A leaked share is provable with `reportLeak`: the keeper loses its whole bond (50% to the reporter, 50% to the owner), is deactivated for good, and the plan becomes COMPROMISED | A keeper with no bond left (released from every plan and exited) has no liability |
| Colluding keepers (≥ threshold) | Rebuild K off-chain before a trigger | Not preventable cryptographically. Their maximum damage is an early evacuation to the owner's own harbor. Each of them is slashable if any share surfaces | An unwanted early evacuation. Mitigate with a diverse keeper set |
| Colluding keepers, after cancel | Broadcast a cancelled plan | `reportLeak` covers CANCELLED and COMPROMISED plans (v1.2), so they stay slashable. `casa cancel` prints this warning before signing | Cancel is soft. Only `casa revoke` (a Bitcoin spend of the source UTXOs) makes the pre-signed transaction invalid |
| Keeper, relayer or frontend | Redirects the funds | Impossible: each user signature commits to its output (B3). Keepers also check `outputsCommitment` before signing (B4) | None |
| Trigger forger | Fakes a panic or a rung break | `pqcVerify` against the registered key; `isBroken` requires an on-chain-verified solution; plans bind their rung address at creation, so a rung added later can't affect them; policy gating | Covered by the Foundry suite and the live E4 run (forged, ECDSA-only and replayed signatures all refused) |
| Front-runner | Copies a Coalmine solution | Commit-reveal binds `d` to the solver and a salt; the claim needs the solver's own ML-DSA signature | None |
| Storage harvester | Records event data now and decrypts it later | Hybrid ML-KEM-1024 + X25519 envelopes and an AES-256-GCM bundle | Plan metadata is public (§6) |
| Griefer | Front-runs `reportLeak` (the keeper "self-reports") | The keeper still loses at least 50% of its bond | v2: commit-reveal for leak reports |
| Network or keeper outage | Delays a release | Two offline keepers tolerated; rate-limit backoff and fallback Esplora endpoints; executor backoff lets any poster broadcast; the owner can panic again or re-seal | A long outage of three or more keepers |
| Partial spender | Broadcasts some released pairs to strand the rest | Each pair is independently valid; the keeper checks `outspend` and evacuates the unspent pairs (partial evacuation) | None |
| Local web attacker | Uses the owner's local API from another site or user | `casa serve` binds 127.0.0.1 only, needs a random bearer token printed once, and every panic, cancel or revoke needs `{ "confirm": true }`. The browser never holds a key; the confirm dialog shows the exact ML-DSA message | Malware on the owner's machine (out of scope, §2) |
| Hosted preview | Abuses the public Vercel preview | The preview is keyless and read-only: it serves chain reads only, every write route returns `403 READ_ONLY`, and the bundle is scanned for secrets before each deploy (`scripts/check-bundle.ts`) | It reveals public data only: the owner's testnet addresses and plan metadata |
| Supply chain | A compromised dependency | Exact pinned versions (`@qorechain/*`, `bitcoinjs-lib` 7.0.5, `viem` 2.58.8, solc 0.8.28) and a lockfile; Bitcoin signatures are re-checked with an independent BIP-143 implementation in tests | Not audited |

## 4. Contract invariants

Foundry invariant tests (`contracts/test/invariant/`, 128 runs × 64 calls) check 1–6. Invariant 7 is
enforced in `reveal` and covered by unit, fuzz and vector tests.

1. No share is accepted unless the state is TRIGGERED and `block.number ≥ releaseNotBefore`.
2. RELEASED implies exactly `threshold` accepted shares, each matching its commitment.
3. `bundleHash`, `outputsCommitment`, the keepers and the commitments never change after `createPlan`.
4. Every transition that needs the owner consumed exactly one nonce, with a valid `pqcVerify`.
5. A slash happens only with a share that matches a commitment, wasn't posted through `postShare` and
   wasn't already proven, and only in a leak window (before release, or after cancel or compromise).
6. The contract's QOR balance ≥ the sum of fees held plus amounts owed, and the keepers' contract
   balance ≥ the sum of bonds.
7. `RungBroken` implies `scalarMul(d, G) == P` was checked in the same transaction.

## 5. Cancellation lifecycle

| State | Can the owner stop the evacuation? |
|---|---|
| ACTIVE, PENDING_APPROVAL | `cancel` (ML-DSA) stops honest keepers. Run `casa revoke` to invalidate the pre-signed transaction |
| TRIGGERED, fewer than `threshold` shares posted | Same. Heartbeat and rung triggers have a 20-block grace to react in; a panic has none |
| RELEASED | No. K is public. The owner can only race the broadcast by spending the source UTXOs |
| After broadcast | Only a Bitcoin double-spend before confirmation. Casa never promises this |

The web app and docs never call cancel a revocation.

## 6. Known limitations

- **Testnet only.** `pqcVerify` and `pqcKeyStatus` need a governance upgrade before mainnet.
- **Not audited.** No external security review. QoreSeal 0.1.0 is itself a pre-1.0 draft.
- **Builder-run keepers.** The five keepers are run by the builder. That is enough for a demo, but
  it doesn't prove a decentralised network.
- **Public metadata.** Plan existence, the owner's address, the keeper set, and the bundle's size and
  timing are public.
- **Bitcoin stays classical.** Bitcoin transactions are classical once broadcast. Casa coordinates
  post-quantum; it doesn't make Bitcoin post-quantum.
- **Soft cancel.** On-chain cancel is soft; revocation is a Bitcoin spend (`casa revoke`).
- **Classical Coalmine.** The 40-bit Coalmine rung is a classical benchmark, not evidence of quantum
  capability.
- **Bond size.** `MIN_BOND` is 5 QOR on this deployment (testnet faucet limits; SPEC_CHANGES §9), so
  the economic deterrent is symbolic.
- **Keeper liability ends.** A keeper's liability ends when it has exited and withdrawn its bond
  (`EXIT_DELAY` after its last plan).

## 7. Out of scope

Malware on the owner's or a keeper's machine; a QoreChain consensus failure; breaks of the
underlying primitives; Ethereum and other chains (spec phase 2); mainnet deployment.
