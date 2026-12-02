<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/casa-lockup.svg">
    <img alt="Casa" src="brand/casa-lockup-light.svg" height="72">
  </picture>
</p>

<h3 align="center">Sealed, post-quantum escape plans for exposed bitcoin.</h3>

<p align="center">
  Pre-sign your way out while your key is still safe. Casa holds the exit sealed until you,<br>
  your silence, or a public cryptanalysis canary says it is time to leave.
</p>

<p align="center">
  <a href="https://usecasa.netlify.app/#/demo/overview"><b>Judges' demo</b></a> ·
  <a href="https://youtu.be/NtbZwBB2nrQ"><b>Demo video</b></a> ·
  <a href="https://usecasa.netlify.app">Website</a> ·
  <a href="docs/PROTOCOL.md">Protocol</a> ·
  <a href="docs/THREAT_MODEL.md">Threat model</a> ·
  <a href="docs/AUDIT.md">Security review</a> ·
  <a href="docs/AI_USAGE.md">AI usage</a>
</p>

<p align="center">
  <img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-8a6d3b">
  <img alt="Network: testnet only" src="https://img.shields.io/badge/network-testnet%20only-b4452f">
  <img alt="QoreChain qorechain-diana" src="https://img.shields.io/badge/QoreChain-qorechain--diana-1f1f1f">
  <img alt="Bitcoin signet" src="https://img.shields.io/badge/Bitcoin-signet-f7931a">
  <img alt="Foundry tests: 83" src="https://img.shields.io/badge/Foundry%20tests-83%20passing-2e7a4c">
  <img alt="TypeScript tests: 191" src="https://img.shields.io/badge/TypeScript%20tests-191%20passing-2e7a4c">
</p>

> [!WARNING]
> **Testnet only. Not production-safe. Not externally audited.** Casa runs on QoreChain testnet
> `qorechain-diana` (EVM chain id 9800) and Bitcoin signet. Never point it at mainnet funds.

Casa was built for **Build Before Q-Day**, the QoreChain Developer Fest.

<p align="center">
  <a href="https://youtu.be/NtbZwBB2nrQ"><img alt="Watch the Casa demo video" src="https://img.youtube.com/vi/NtbZwBB2nrQ/maxresdefault.jpg" width="720"></a>
  <br>
  <a href="https://youtu.be/NtbZwBB2nrQ"><b>▶ Watch the demo video</b></a>: the problem, how Casa works, and the live runs on testnet and signet.
</p>

---

## Contents

- [The problem](#the-problem)
- [How Casa works](#how-casa-works)
- [Security properties](#security-properties)
- [Live results](#live-results)
- [Architecture](#architecture)
- [QoreChain features used](#qorechain-features-used)
- [Testnet deployment](#testnet-deployment)
- [Web app and judges' demo](#web-app-and-judges-demo)
- [Getting started](#getting-started)
- [Command reference](#command-reference)
- [Testing](#testing)
- [Security review](#security-review)
- [Known limitations](#known-limitations)
- [Documentation](#documentation)
- [Built with AI](#built-with-ai)
- [Credits](#credits)
- [Licence](#licence)

---

## The problem

Millions of bitcoin sit behind public keys that are already written on the blockchain: early
pay-to-public-key outputs, Taproot outputs, and every address that has ever been spent from. A large
enough quantum computer running Shor's algorithm could derive the private key from any of those public
keys. There may be no public warning before the first one does.

Bitcoin cannot swap its signature scheme overnight, and a soft fork that freezes or migrates
vulnerable coins is years of social consensus away. What an owner *can* do today is prepare to leave:
sign a transaction that moves the coins to an address whose public key has never been revealed, and
make sure it gets broadcast at the right moment, even if they are asleep, offline, or gone.

That second part is the hard one. Hand the signed transaction to a friend or a custodian and they can
broadcast it early or leak it. Keep it yourself and it is useless if you can't act in time. Casa
solves that coordination problem with post-quantum cryptography on QoreChain.

## How Casa works

```mermaid
sequenceDiagram
    autonumber
    participant O as Owner (casa CLI)
    participant B as Bitcoin signet
    participant Q as QoreChain (CasaPlans)
    participant K as Keepers (5)
    O->>O: Pre-sign escape: every UTXO → fresh harbor<br/>SIGHASH_SINGLE | ANYONECANPAY
    O->>O: Encrypt bundle (AES-256-GCM), split key 3-of-5 (Shamir)
    O->>Q: createPlan: bundle hash, share commitments,<br/>ML-KEM-1024 envelopes (QoreSeal), triggers
    K->>Q: Each keeper opens its envelope, checks it, acknowledges
    Note over O,Q: Trigger: ML-DSA-87 panic, missed heartbeat, or a broken Coalmine rung
    Q-->>K: TRIGGERED (grace period where the trigger requires one)
    K->>Q: Any 3 keepers post their shares → RELEASED
    K->>K: Rebuild key, decrypt bundle, check outputs commitment
    K->>B: Add own fee input, broadcast escape to the harbor
    K->>Q: reportExecution(txid)
```

**1. Pre-sign the escape.** While the owner's Bitcoin key is still safe, `casa` builds one
transaction that pays every exposed UTXO, at full value, to a fresh **harbor** address whose public
key has never touched the chain. Each input is signed with `SIGHASH_SINGLE | SIGHASH_ANYONECANPAY`,
so each signature commits to its own input and the matching harbor output, and nothing else.

**2. Seal it.** The signed transaction and its metadata form a bundle, encrypted with a random
AES-256-GCM key. That key is split 3-of-5 with Shamir secret sharing, and each share is sealed to a
different keeper in a QoreSeal hybrid envelope (ML-KEM-1024 + X25519). The plan on QoreChain stores
only the bundle hash, a commitment per share, and the outputs commitment. Nobody, including any single
keeper, can open it.

**3. Choose the triggers.** The plan names which of three triggers may release it:

| Trigger | Who fires it | Wait before shares may be posted |
|---|---|---|
| **Panic** | The owner, with an ML-DSA-87 signature verified on chain | None |
| **Missed heartbeat** | Anyone, once the owner's last ML-DSA-87 heartbeat is older than the period | 20 blocks |
| **Coalmine rung** | Anyone, once the plan's rung is solved on chain | 20 blocks (`PRE_AUTHORIZED`), or owner approval (`REQUIRE_APPROVAL`), or an advisory only (`MONITOR`) |

**4. Release, never redirect.** After a trigger and its grace period, any three keepers post their
shares. The threshold share moves the plan to `RELEASED`. A keeper rebuilds the key, decrypts the
bundle, checks it against the on-chain outputs commitment, appends its *own* UTXO to pay the fee, and
broadcasts. Because the owner's signatures fix every output, the keeper can pay the fee but cannot
change where a single satoshi goes.

**The Coalmine** is a public early-warning system: a ladder of elliptic-curve discrete-log puzzles
("rungs") with bounties, deployed through `CoalmineRegistry`. A solver commits, then reveals the
solution with an ML-DSA-87 claim, and the contract checks `d·G = P` on chain. When a rung breaks,
every plan bound to it can trigger, with no owner online. The demo rung is a 40-bit curve that a
laptop solves in seconds: **a classical benchmark, not a quantum result.**

The full protocol, with byte layouts and test vectors, is in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Security properties

| Property | How Casa enforces it |
|---|---|
| **Keepers can release but never redirect** | `SIGHASH_SINGLE \| ANYONECANPAY` signatures fix every output; keepers re-verify every user signature and the outputs commitment before broadcasting (invariants B1–B5) |
| **No single party can open a plan early** | 3-of-5 Shamir split; each share sealed to one keeper with ML-KEM-1024; only commitments on chain |
| **Owner actions are post-quantum authenticated** | Panic, heartbeat, approve and cancel carry an ML-DSA-87 signature over `abi.encodePacked("CASA:v1:", action, chainid, verifier, id, nonce)`, checked by the `pqcVerify` precompile against a key with proven possession (`pqcKeyStatus`) |
| **No replay** | The signed message binds the action, chain id, contract, plan id and a per-plan nonce |
| **Early leaks are punished** | Anyone can prove a leaked share before release with `reportLeak`: the keeper's bond is **burned** (paid to nobody), the plan becomes `COMPROMISED` and the owner forfeits the fee pool, so a faked leak earns nothing |
| **Forgeries are refused** | ECDSA-only signatures, empty or random ML-DSA signatures and stale signatures revert (`BadPqcSignature`, `WrongState`), proven live in E4 |
| **The exposed key authorises nothing on QoreChain** | Bitcoin source and harbor keys are separate from the owner's QoreChain account |

> [!IMPORTANT]
> **Cancel is soft.** Cancelling a plan on QoreChain stops honest keepers, but the pre-signed Bitcoin
> transaction stays valid until the source UTXOs are spent. Colluding keepers could still broadcast
> it, though only to the owner's own harbor. The only real revocation is `casa revoke`, which spends
> every source UTXO to a fresh address with `SIGHASH_ALL`.

## Live results

Four end-to-end tests run against the deployed contracts on QoreChain testnet and real Bitcoin signet.
All four pass on the current v1.4 contracts. Every transaction is linked below and replayed in the
[judges' demo](https://usecasa.netlify.app/#/demo/overview).

| Test | What it proves | Result |
|---|---|---|
| **E1** panic | Create → 5 keeper acks → ML-DSA-87 panic → 3 shares → `RELEASED` → signet escape confirmed | **PASS** on v1.2 (CLI) and on v1.4 (driven through the web app) |
| **E2** Coalmine | Rung solved on chain → `PRE_AUTHORIZED` trigger → grace → 3 shares → signet escape, no owner online | **PASS** on v1.4 |
| **E3** leak | A keeper publishes its share early → `reportLeak` → bond burned → `COMPROMISED` | **PASS** on v1.2, v1.3 and v1.4 |
| **E4** forgery | Random ML-DSA key and ECDSA-only panics refused; genuine cancel accepted | **PASS** on v1.2, v1.3 and v1.4 |

<details open>
<summary><b>E1 on v1.4, through the web app</b>: 7,235,932 sats to the harbor</summary>

Plan `0x01db…daca`, sealed in the app in 12 s; panic signed from the sign dialog in 6 s.

- [createPlan](https://explore.qore.network/tx/0x601c70d72c865217bc36ed413eb22d417777d9a034b3b2f396f2963c9bfa5cde)
- [panic](https://explore.qore.network/tx/0x566e7431ae4442f543f4af31b03391206032e4722eca7f5affbee27e952b9371) with a 4,627-byte ML-DSA-87 signature
- Shares: [k3](https://explore.qore.network/tx/0x01780d210c71fd186e0c163d5e1ca144752de0f303950dfe5d4d9de7ba283f36), [k1](https://explore.qore.network/tx/0x2129fc0c34117a5bf57b6615b18e3a8ec1840d54857360a4c0140644fbe507f7), [k4](https://explore.qore.network/tx/0xe9dc06b695b6612649d678923142adb0252a9131c3d5cc9fa848ef54cf13e348) → `RELEASED`
- Escape [`87670ff4…3359`](https://mempool.space/signet/tx/87670ff457715d8566505a84ded688636e591c7a0f7ca557408bf66d38b13359), confirmed in signet block 333479: 7,235,932 sats to the harbor, unchanged; k1 paid the 834-sat fee
- [reportExecution](https://explore.qore.network/tx/0xa36767a25d496653530f163d7caacf5487b5b1cfe6ad7abcfc88a6980473bee9)
</details>

<details>
<summary><b>E1 on v1.2, from the CLI</b>: 10,000 sats to the harbor</summary>

Plan `0x8d2e…e072`.

- [createPlan](https://explore.qore.network/tx/0xa7f1ca610cb46cec235ec5abbb1e4eaec1aa21cce18d099f25989fcc07d9d501)
- [panic](https://explore.qore.network/tx/0x10d03974ce6960bafda8a38015d0f4198d96ee6854938e14ca5d28c50970eb7e) (4,627-byte ML-DSA-87 signature)
- Shares: [k3](https://explore.qore.network/tx/0xbb5a5fe5cbb1de417e00664ba415a8cfdce4494d30c4a09d670adba38ec43360), [k5](https://explore.qore.network/tx/0x417373a6a8ea819f79ecb5c784c32789d3a3df4de92c51e824dc5115c0ef2eee), k1
- Escape [`0811d7f2…72a3`](https://mempool.space/signet/tx/0811d7f2b50b2271e60b91db85f5cae20b27199889b491e50e77a95f2bd372a3), confirmed in signet block 333426: 10,000 sats, unchanged; the keeper paid the 834-sat fee

The first attempt stalled at 2 of 3 shares: three keepers raced for the threshold share with exact gas
estimates, and since that share also releases the plan, all three ran out of gas. Keepers now add gas
headroom and retry ([SPEC_CHANGES §10](docs/SPEC_CHANGES.md)), and the run resumed on the same plan.
</details>

<details open>
<summary><b>E2 on v1.4, Coalmine</b>: the plan triggered itself; 7,236,808 sats moved with no owner online</summary>

Test rung 3 [`0x496b…B2A5`](https://explore.qore.network/address/0x496b5f51C72633CdC443E56dDc89C6567865B2A5)
([listed](https://explore.qore.network/tx/0x7572f2a1def5eefd4888b132ef99d1039c6b8b2f1ca338f7e678af8314d795c2));
rungs 1 and 2 untouched. Plan `0x2560…0680`.

- [createPlan](https://explore.qore.network/tx/0xc85ccdbf178b5d7e2346ff41a9fe2bef81c84581a453ec853a859d7d9bca3168), 5/5 acks
- [activate](https://explore.qore.network/tx/0x639ae7df8a74e024db5eb6b2d52e2e217e832281b393162f3cd0959a0781b3fa); solved d = 162684633024 in 3.4 s (baby-step giant-step)
- [commit](https://explore.qore.network/tx/0x16ffcde7ca4eaf62b9f801593a8ad02052fcbc3d014b471d99975f5168964200), [reveal with ML-DSA-87 claim](https://explore.qore.network/tx/0x15bfef325ccba7d876f9e82a5a30be76a4f5851297f2e6e0ca6396cad6a90b1d) → rung broken
- [onRungBroken](https://explore.qore.network/tx/0x023a29a192e282a4da19a818f411333f79b76179f0a6f3a61134ac0b6ab45be5) → `TRIGGERED`
- After the 20-block grace, shares [k2](https://explore.qore.network/tx/0x5ce695dab03ba167246bf47bea04f93d6d1b10e7234e2acc8ffac7317536e791), [k6](https://explore.qore.network/tx/0xc67d018b7a5745a5c7d76b21aab294ed2dc5684ad308a577cf034a996015b540), [k1](https://explore.qore.network/tx/0x42187a6e286eae27db5ce2c94de1549442fe5beb52dd2f3a741da7aa13b5c781) in one block → `RELEASED`
- Escape [`d9462dcf…04c4`](https://mempool.space/signet/tx/d9462dcf2cca7120db3bbfe9c536e9790f7fc74423e4084d4784c01bc9a604c4), confirmed in signet block 333466: 7,236,808 sats to a fresh harbor, unchanged; k1 paid the 834-sat fee
- [reportExecution](https://explore.qore.network/tx/0x14e8fcbfc9546c9e841019c734b9212ffa87005b85231c8e18ccab6590ba38e3)
</details>

<details>
<summary><b>E3 on v1.4, leak</b>: keeper k5 slashed, bond burned</summary>

Plan `0xdd7a…13ee` (synthetic Bitcoin inputs).

- [createPlan](https://explore.qore.network/tx/0x16085809380880678b5112564fc65190bb2d8ceb2cd0c398e78a02a5f9625888); k5 published share #5 before any trigger
- [reportLeak](https://explore.qore.network/tx/0x88045edd92969a2d60d20e50db5f26727f0a31b5f532639c944d21a3bba3188d) → `COMPROMISED`; k5 deactivated, its bond burned, the fee pool forfeited; a second report refused (`OutsideLeakWindow`)
- Replacement keeper k6 [bonded](https://explore.qore.network/tx/0xa56af445394e86bf51c1790cbc1f1c02dc7307c669e337ac9de46fc71d3aa493)
- Also passed on v1.3 ([reportLeak](https://explore.qore.network/tx/0xa4431d8abc784c2a310d30e204167238c6f208483f3cf03dc17f81ff4ae467ce)) and v1.2 ([reportLeak](https://explore.qore.network/tx/0x8f0373142749d7937612f5587c9697804f45ade265bc5e8c6eee6ba56a53eef7), where the bond was still paid out: the flaw v1.3 fixed)
</details>

<details>
<summary><b>E4 on v1.4, forgery</b>: every forged panic refused</summary>

Plan `0x8e4b…a975` (synthetic Bitcoin inputs).

- [createPlan](https://explore.qore.network/tx/0xe55672747fb5cd1fd0aad7c341adb703b5a17050b2436e9f2f1b2bfac39a2e2a)
- Panic signed with a random ML-DSA-87 key → `BadPqcSignature`
- Owner's ECDSA account with an empty or all-zero PQ signature → `BadPqcSignature`
- A genuine panic simulates successfully
- Genuine ML-DSA-87 [cancel](https://explore.qore.network/tx/0xf923f0de34b9537c6eb51f33426d840759823b156c50dcda6fbc6eff167b67ca) → `CANCELLED`; the earlier valid panic signature then → `WrongState`
- Fee pool [withdrawn](https://explore.qore.network/tx/0xb194df9531e72d36ae32c13e77df1710c6a6c0588bcc76bb60231ec7b40d8125)
</details>

## Architecture

```
casa/
├── contracts/          Solidity 0.8.28 (via-IR), Foundry
│   ├── src/            CasaPlans, CasaKeepers, CoalmineRung, CoalmineRegistry, lib/PqcAuth, lib/ModArith
│   ├── test/           unit, fuzz, invariant and cross-language vector tests
│   └── script/         Deploy.s.sol
├── packages/
│   ├── core/           @casa/core: ids, commitments, canonical bundle + AES-256-GCM, Shamir 3-of-5, ABIs
│   ├── btc/            @casa/btc: exposure scan, harbor check, pre-signing, fee attachment, revocation, Esplora
│   └── qore/           @casa/qore: identities, ML-DSA/ML-KEM registration, QoreSeal envelopes, cards, EVM windows
├── apps/
│   ├── cli/            casa: the owner CLI and the local API (casa serve)
│   ├── keeper/         casa-keeper: the keeper daemon
│   └── web/            React app: landing page, owner app, judges' demo
├── tools/              deploy, keeper registration, E1–E4 runners, Coalmine solver and claim, key backup
├── deployments/        deployment records (v1.4 current, v1.3 and v1.2 kept)
├── cards/              public keeper recipient cards
├── brand/              logo and brand kit
└── docs/               protocol, threat model, audit, spec changes, AI usage
```

### Contracts

| Contract | Role |
|---|---|
| `CasaPlans` | The plan state machine: `ACTIVE`, `PENDING_APPROVAL`, `TRIGGERED`, `RELEASED`, `CANCELLED`, `COMPROMISED`. Verifies every owner action with ML-DSA-87, enforces grace periods, checks share commitments, handles leak reports and the fee pool |
| `CasaKeepers` | Keeper registry: bonds, activation, exit delay, slashing (bonds are burned), fee payouts |
| `CoalmineRegistry` | Curated list of Coalmine rungs. Plans bind their rung's address at creation, so a backup rung is usable |
| `CoalmineRung` | One elliptic-curve discrete-log puzzle with a bounty, a commit–reveal claim and an on-chain `d·G = P` check |
| `PqcAuth` | Builds the `CASA:v1:` owner message and calls the `pqcVerify` (`0x…0a01`) and `pqcKeyStatus` (`0x…0a02`) precompiles |
| `ModArith` | Modular arithmetic and Fermat inverses for the affine point check |

### Cryptography

Casa writes no custom cryptography. Every primitive comes from an audited or standard library:

| Purpose | Primitive | Library |
|---|---|---|
| Owner and solver authorisation | ML-DSA-87 (FIPS 204), verified on chain | `@qorechain/sdk`, QoreChain PQC precompiles |
| Share delivery | QoreSeal hybrid envelope: ML-KEM-1024 + X25519, SHA3-256 combiner, HKDF-SHA-256, AES-256-GCM | `@qorechain/qoreseal` |
| Bundle encryption | AES-256-GCM, 96-bit nonce, 128-bit tag | WebCrypto / `@noble/ciphers` |
| Key splitting | Shamir secret sharing over GF(256), 3-of-5 | `shamir-secret-sharing` |
| Commitments and ids | Keccak-256 on chain, SHA-256 for Bitcoin outputs | viem, Solidity, `@noble/hashes` |
| Bitcoin signatures | ECDSA secp256k1, `SIGHASH_SINGLE \| SIGHASH_ANYONECANPAY` (0x83) | `bitcoinjs-lib`, cross-checked with `@scure/btc-signer` |

Test vectors (V1–V3) are reproduced independently by Solidity, TypeScript and PARI/GP.

### Keys

Mnemonics and WIFs live only in `~/.config/casa/<role>-<name>.json` (mode 0600). They are never
committed, printed or logged; the CLI reads an imported WIF from stdin or a file, never from argv.
The web app holds no keys: signing requests go to the local `casa` process, and the hosted preview is
read-only.

## QoreChain features used

| Feature | Where |
|---|---|
| **Hybrid secp256k1 + ML-DSA-87 native transactions** | Owner and keeper registration, KEM registration and EVM windows (`packages/qore`) |
| **PQC key registration with proof of possession** | Owner and all six keepers registered ML-DSA-87 keys with proof of possession |
| **EVM windows (incl. scoped)** | Unscoped for deployment; scoped to `CasaPlans` / `CasaKeepers` for owners and keepers (`packages/qore/src/window.ts`) |
| **Solidity PQC signature check** | `pqcVerify` for every owner action and Coalmine claim (`contracts/src/lib/PqcAuth.sol`) |
| **Solidity PQC key status** | `pqcKeyStatus`: owner actions and claims require a registered key with proven possession |
| **QoreSeal and the encryption key registry** | ML-KEM-1024 share envelopes; each keeper's recipient card is checked against its on-chain KEM key before a plan is sealed (`packages/qore/src/kem.ts`) |

SDKs: `@qorechain/sdk` 0.14.0, `@qorechain/evm` 0.14.0, `@qorechain/pqc`, `@qorechain/qoreseal` 0.1.0,
`@qorechain/qoresign` 0.1.0.

## Testnet deployment

**Network:** QoreChain `qorechain-diana`, EVM chain id 9800, explorer
[explore.qore.network](https://explore.qore.network). Bitcoin signet via
[mempool.space/signet](https://mempool.space/signet).

**Current: v1.4**, deployed 2 December 2026 at block 11163619 by
`0xBb59fe3a1F990AA1a13a5EE7CAd5Ac36F936a028`. It contains the fixes from the 2 December security
review and its final re-review ([SPEC_CHANGES §14–§15](docs/SPEC_CHANGES.md)).

| Contract | Address |
|---|---|
| CasaPlans | [`0x8f8fd942A4B9dA96f6B49773fd2582b865819331`](https://explore.qore.network/address/0x8f8fd942A4B9dA96f6B49773fd2582b865819331) |
| CasaKeepers | [`0xA6B24F5687cdFb50A32272c9f743EcCF3703e985`](https://explore.qore.network/address/0xA6B24F5687cdFb50A32272c9f743EcCF3703e985) |
| CoalmineRegistry | [`0xAaDF6C7c204C8b0acAF67a5aeA49999C5d458898`](https://explore.qore.network/address/0xAaDF6C7c204C8b0acAF67a5aeA49999C5d458898) |
| CoalmineRung 1 (40-bit, never activated) | [`0xFb75622eAd98bEe685E115cC47A1eBcA77FfBbeF`](https://explore.qore.network/address/0xFb75622eAd98bEe685E115cC47A1eBcA77FfBbeF) |
| CoalmineRung 2 (backup, never activated) | [`0xE2429687d272212Bf6ac20DE20eA6E9DF689Cdf0`](https://explore.qore.network/address/0xE2429687d272212Bf6ac20DE20eA6E9DF689Cdf0) |
| CoalmineRung 3 (test rung, broken in E2) | [`0x496b5f51C72633CdC443E56dDc89C6567865B2A5`](https://explore.qore.network/address/0x496b5f51C72633CdC443E56dDc89C6567865B2A5) |

Parameters: minimum keeper bond 0.2 QOR, minimum fee per share 0.1 QOR, minimum heartbeat 600 s, exit
delay 1 day, grace 20 blocks. Bonds are deliberately small on testnet, so the economic deterrent is
symbolic.

**Owner:** `0x411e09928a9eb23F2f9Df0Dda4de71C9FA93CE5d` /
`qor1gy0qny52n6er7tua7rw6fhn3e8af8njalm0xcy`. ML-DSA-87 key registered with proof of possession:
[`8AA2DBD7…6B8B`](https://explore.qore.network/tx/8AA2DBD7D799E3143A769B92A32975164E4C9A77508002516239FC2B38C06B8B).

**Keepers** (each bonded 0.2 QOR, ML-DSA-87 possession proven, ML-KEM-1024 registered; cards in
[`cards/`](cards/)):

| Keeper | EVM address | Native address | Status |
|---|---|---|---|
| k1 | `0xC60ce90b06F9f676142dFfB94cfcf6f0Fea585A5` | `qor1ccxwjzcxl8m8v9pdl7u5el8k7rl2tpd9cl03ve` | active |
| k2 | `0xe9Ff165152564B4A09E8Ca6931d38ED7aFD6580a` | `qor1a8l3v52j2e955z0gef5nr5uw67havkq2f8e3fz` | active |
| k3 | `0xFC186B5B93285aEced989Fb0220fA0d0a3B8326C` | `qor1lsvxkkun9pdwemvcn7czyraq6z3msvnvgktw5s` | active |
| k4 | `0x7C3fB9A36E1E5999aac8bF94297A0C819019128F` | `qor10slmngmwreven2kgh72zj7svsxgpjy50hsfrac` | active |
| k5 | `0xef7EFc40EEC89239aEa76348A4155e4886059b13` | `qor1aal0cs8wezfrnt48vdy2g927fzrqtxcn75uzhn` | slashed in E3 (bond burned) |
| k6 | `0x2c9AAbd3556EE1b4D72b036757D4dE4210478237` | `qor19jd2h564dmsmf4etqdn404x7gggy0q3hwduutn` | active (replaces k5) |

<details>
<summary>Earlier deployments (v1.3, v1.2)</summary>

| Contract | v1.3 (superseded) | v1.2 (1 Dec; first E1) |
|---|---|---|
| CasaKeepers | [`0x2fe8…863f`](https://explore.qore.network/address/0x2fe8E6Fb97c1749BC925eCd9665F174c59D3863f) | [`0xCE99…D8ff`](https://explore.qore.network/address/0xCE991d4E2750235d754A6dAF2d43F2CbC4eBD8ff) |
| CasaPlans | [`0xD66b…F18F`](https://explore.qore.network/address/0xD66b18523C91f48e2c0B56067e6D305c457bF18F) | [`0x6AEF…7c6d`](https://explore.qore.network/address/0x6AEF120985c23055b2E46698C28344ff57C27c6d) |
| CoalmineRegistry | [`0x5D7d…5cFf`](https://explore.qore.network/address/0x5D7d283A3805e6a5b1A70b2ADe8AD3DF9a675cFf) | [`0x8D82…2CE0`](https://explore.qore.network/address/0x8D82AA82BE628e082b0d76C3963f51B2Dd0c2CE0) |
| CoalmineRung 1 | [`0x4140…B7f6`](https://explore.qore.network/address/0x41404D7a5EA74B30835A4a5734FE447c3557B7f6) | [`0x5fB6…D873`](https://explore.qore.network/address/0x5fB69aB2C62Df529357fC7b3a0925004D613D873) |
| CoalmineRung 2 | [`0xb5D9…e896`](https://explore.qore.network/address/0xb5D9694d13fdd9824344A37F6BFd3940F272e896) | [`0x2565…6f4b`](https://explore.qore.network/address/0x256534e6FD7Dd320f4DEfb79bC78b42e6dCE6f4b) |

Records: [`deployments/qorechain-diana.json`](deployments/qorechain-diana.json) (v1.4),
[`-v1.3.json`](deployments/qorechain-diana-v1.3.json), [`-v1.2.json`](deployments/qorechain-diana-v1.2.json).
</details>

## Web app and judges' demo

| Link | What it is |
|---|---|
| **[Judges' demo](https://usecasa.netlify.app/#/demo/overview)** | The real E1–E4 runs replayed step by step in the full app, with every transaction linked, the decoded signed message, and the escape's confirmations read live from signet |
| [Website](https://usecasa.netlify.app) | The public landing page |
| [App preview](https://usecasa.netlify.app/#/app/overview) | The owner app on live testnet data, read-only |
| [Demo video](https://youtu.be/NtbZwBB2nrQ) | The demo film: the problem, how Casa works, and the live runs |

The hosted preview holds no keys, so every signing action is disabled there. Run `casa serve`
locally for the full app: Overview, Exposure, Plans, Live (an SSE feed of chain, signet and keeper
events), Keepers, Coalmine and Settings.

| Landing page | App overview |
|---|---|
| ![Casa landing page](docs/img/landing.png) | ![Casa app overview](docs/img/overview.png) |
| **Plan** | **Live feed** |
| ![Casa plan view](docs/img/plan.png) | ![Casa live feed](docs/img/live.png) |
| **Exposure** | **Coalmine** |
| ![Casa exposure report](docs/img/exposure.png) | ![Casa Coalmine](docs/img/coalmine.png) |

## Getting started

### Prerequisites

- Node.js 20 or later and pnpm 9
- [Foundry](https://book.getfoundry.sh/) (forge) for the contracts
- Python 3 with `cypari2==2.2.9` (optional, for the independent Coalmine vector check)
- For live runs: testnet QOR from the QoreChain faucet and signet coins

### Install, build and test

```sh
git clone https://github.com/linoxbt/Casa.git && cd Casa
pnpm install
pnpm -r build                                  # strict tsc across every package
pnpm -r test                                   # 191 TypeScript tests
(cd contracts && forge build && forge test)    # 83 Foundry tests
python3 tools/coalmine/check_vectors.py        # optional: re-derive V3 with PARI/GP
```

### Configure

Copy `.env.example` to `.env`. It holds public values only: RPC endpoints, the deployment record,
Esplora URLs and keeper tuning. Secrets never go in `.env`; they live in `~/.config/casa/`.

| Variable | Default | Purpose |
|---|---|---|
| `QORE_EVM_RPC_URL` | `https://evm-testnet.qore.host` | QoreChain EVM JSON-RPC |
| `QORE_REST_URL` / `QORE_RPC_URL` | `api-testnet` / `rpc-testnet.qore.host` | Native REST and RPC |
| `CASA_DEPLOYMENTS` | `deployments/qorechain-diana.json` | Contract addresses |
| `CASA_IDENTITY_DIR` | `~/.config/casa` | Identity files (mode 0600) |
| `ESPLORA_URL` | `https://mempool.space/signet/api` | Bitcoin signet API (set `ESPLORA_FALLBACK_URL` for a second one) |
| `KEEPER_NAME` | `k1` | Which keeper identity a `casa-keeper` process runs as |
| `CASA_API_PORT` | `8787` | Port for `casa serve` |

### Run it as an owner

```sh
alias casa="pnpm --filter @casa/cli start"

casa init                      # owner identity, signet source and harbor keys
casa register                  # register the owner's ML-DSA-87 key (proof of possession)
casa window open               # EVM window scoped to CasaPlans
casa scan                      # exposure report for the source address
casa harbor check              # the harbor's key has never been on chain
casa keepers                   # active keepers, KEM keys and card checks
casa plan create --triggers panic,heartbeat --heartbeat 7d
casa plan status <planId>
casa panic <planId>            # shows the exact bytes to be signed, then asks
```

### Run a keeper

```sh
KEEPER_NAME=k1 pnpm --filter @casa/keeper start         # the daemon
KEEPER_NAME=k1 pnpm --filter @casa/keeper start status  # one health snapshot
```

A keeper acknowledges plans after checking its envelope against the chain, watches for triggers,
posts its share after the grace period, and, if it is the first executor, attaches its fee input and
broadcasts. The others wait `30 s × rank` and broadcast only if the inputs are still unspent.

### Run the app locally

```sh
pnpm --filter @casa/web build
casa serve                     # open the printed URL and paste the one-time token
```

### Host the read-only preview

The public preview is the web app plus a keyless, read-only API (`apps/cli/src/readonly.ts`) that reads
QoreChain and signet. It needs **no environment variables**: its config is public data in
`apps/cli/.preview/config.json` (contract addresses, keeper cards, owner and signet source addresses;
never a key or the harbor), regenerated with `npx tsx apps/cli/scripts/preview-config.ts`.

- **Netlify** ([usecasa.netlify.app](https://usecasa.netlify.app)): `netlify.toml` builds the web app and
  bundles the API into `netlify/functions/api.mjs`, served at `/api/*`. Connect the repository and deploy;
  `ESPLORA_URL` is the only optional variable.
- **Vercel** (alternative): `node apps/cli/scripts/build-preview.mjs` writes a deployable folder to `apps/cli/.preview/out`.

Both builds scan the output for every secret derivable from the local identity directory and fail on a hit.

### Deploy your own contracts

```sh
cd contracts
forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast --private-key <hex>
```

The deployer needs a registered ML-DSA key and an unscoped EVM window. `Deploy.s.sol` reads the rung
curve from `tools/coalmine/rung-40.json`, creates rung 1 and a backup rung 2 (neither activated), and
writes `deployments/qorechain-diana.json`.

### Reproduce the end-to-end tests

```sh
pnpm --filter @casa/tools e1   # panic path (needs signet funds)
pnpm --filter @casa/tools e2   # Coalmine path on a fresh test rung
pnpm --filter @casa/tools e3   # leak and slashing
pnpm --filter @casa/tools e4   # forgery refusal
```

## Command reference

| Command | What it does |
|---|---|
| `casa init [--import-wif < wif.txt \| --import-wif-file path]` | Create the owner identity and signet source and harbor keys |
| `casa status` | Identity, balance, ML-DSA status, window and local plans |
| `casa register` | Register the owner's ML-DSA-87 key |
| `casa window open\|status\|close` | Manage the owner's EVM window, scoped to `CasaPlans` |
| `casa scan [--address tb1…]` | Exposure report |
| `casa harbor check` / `casa harbor new` | Check the harbor rules / rotate to a fresh harbor (a used harbor is refused) |
| `casa keepers` | Active keepers with KEM and card checks |
| `casa plan create [--keepers k1,…] [--threshold 3] [--policy monitor\|approval\|preauth] [--triggers panic,heartbeat,rung] [--heartbeat 7d] [--rung 1] [--fee 1.5]` | Pre-sign, encrypt, split, seal and create a plan |
| `casa plan status <planId>` / `casa plans` | One plan's on-chain and keeper status / all local plans |
| `casa heartbeat\|approve\|panic\|cancel <planId> [--yes]` | Owner actions: shows the exact message, then asks before signing with ML-DSA-87 |
| `casa trigger <planId>` | Permissionless: fire a missed heartbeat or a broken rung, per policy |
| `casa revoke <planId> [--to tb1…]` | Spend the source UTXOs: **the only real revocation** |
| `casa rung` | Coalmine rungs and their state |
| `casa serve [--port 8787]` | Local API and web app on 127.0.0.1, protected by a one-time token |

## Testing

| Suite | Count | What it covers |
|---|---|---|
| Foundry (`contracts/`) | **83** | Every state change and its revert path, fuzz tests, 5 invariants (128 runs × 64 calls), audit-fix regressions, V1–V3 cross-language vectors |
| TypeScript (`pnpm -r test`) | **191** | Bundle and Shamir round trips, Bitcoin invariants B1–B5 (with an independent BIP-143 check in `@scure/btc-signer`), envelopes, owner-message vectors, CLI, keeper, API (including the Netlify adapter) and web logic |
| PARI/GP | V3 | Re-derives the Coalmine vectors independently of both Solidity and TypeScript |
| Live E1–E4 | 4 runs | The full protocol against the deployed contracts, QoreChain testnet and Bitcoin signet ([Live results](#live-results)) |

## Security review

Casa has had a structured **internal** review, not an external audit:

1. Four independent review agents, given only the code and the specification, audited the contracts,
   the cryptography and Bitcoin libraries, the CLI, keeper and API, and the web app.
2. The findings were fixed and the contracts redeployed as v1.3 (for example, slashed bonds are now
   burned rather than paid out, because an owner could fake a leak to collect).
3. Two fresh reviewers re-checked every finding. One found a new high-severity issue
   (cancel-then-report could burn keeper bonds for free) with a proof of concept; it was fixed and the
   contracts redeployed as v1.4.

Every critical and high finding is fixed. The full record is in [docs/AUDIT.md](docs/AUDIT.md) and
[docs/audit/](docs/audit/); the trust assumptions are in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
QCAI reports are pending.

If you find a vulnerability, please open a GitHub issue without exploit details and ask for a private
contact.

## Known limitations

- **Testnet only.** The `pqcVerify` and `pqcKeyStatus` precompiles need a governance upgrade before
  mainnet.
- **Not externally audited.** QoreSeal 0.1.0 is itself a pre-1.0 draft pending external review.
- **Builder-run keepers.** Six keepers run by one builder are enough for a demo but do not prove a
  decentralised network.
- **Symbolic bonds.** 0.2 QOR per keeper on testnet.
- **Public metadata.** A plan's existence, owner address and keeper set are visible on chain.
- **Bitcoin stays classical.** The escape transaction is ordinary ECDSA once broadcast. Casa
  coordinates the exit with post-quantum cryptography; it does not make Bitcoin post-quantum.
- **Cancel is soft.** The pre-signed transaction stays valid until `casa revoke` spends the source
  UTXOs.
- **The Coalmine demo rung is classical.** Solving a 40-bit rung is a benchmark, not evidence of
  quantum capability.

## Documentation

| Document | What it covers |
|---|---|
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | The protocol as built: identifiers, bundle, shares, envelopes, ML-DSA-87 owner messages, outputs commitment, state machine, Coalmine, Bitcoin construction, test vectors |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Trust assumptions, threats and mitigations, contract invariants, cancellation lifecycle, known limitations |
| [docs/AUDIT.md](docs/AUDIT.md) | The security review: findings, fixes and the QCAI finding maps |
| [docs/SPEC_CHANGES.md](docs/SPEC_CHANGES.md) | Every change to the v1.1 specification and contracts, and why |
| [docs/PHASES.md](docs/PHASES.md) | The build plan and its status |
| [docs/AI_USAGE.md](docs/AI_USAGE.md) | How AI was used, what the human decided, and where the AI was wrong |
| [brand/README.md](brand/README.md) | The logo and its rules |

## Built with AI

Casa was built with Claude Code working from a written specification under the rules in
[`CLAUDE.md`](CLAUDE.md). [docs/AI_USAGE.md](docs/AI_USAGE.md) records every module: what the AI did,
what the human decided, and the AI's mistakes and how each was caught (a slashing design an owner could
exploit, a keeper gas race, an SDK encoding bug, and others).

## Credits

QoreChain `build-before-qday` workshop patterns (QDayVault precompile ABI, `vm.etch` mocks, EVM window
scripts); QoreChain SDK, EVM package, QoreSeal, QoreSign and PQC (`@qorechain/*`), cosmjs; Foundry and
forge-std; viem; @noble/ciphers and @noble/hashes; shamir-secret-sharing (Privy); bitcoinjs-lib, ecpair,
tiny-secp256k1 and @scure/btc-signer; PARI/GP via cypari2. Web app: React, Vite, Tailwind and TanStack
Query; fonts Funnel Display, Funnel Sans, Manrope and JetBrains Mono (OFL, via Fontsource). The visual
style is adapted from the Framer template *Merito* (https://merito.framer.website/), rebuilt in our own
code with no template code or assets. Hosted read-only preview on Netlify, bundled with esbuild and
@bitcoinerlab/secp256k1.

## Licence

[MIT](LICENSE) © 2026 Lino
