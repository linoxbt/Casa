<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/casa-lockup.svg">
    <img alt="Casa" src="brand/casa-lockup-light.svg" height="64">
  </picture>
</p>

# Casa

Sealed, post-quantum evacuation plans for exposed Bitcoin, triggered by the owner, a missed
heartbeat, or the Coalmine cryptanalysis canary. Built on QoreChain for Build Before Q-Day.

**Testnet only. Not production-safe. Not audited.** QoreChain testnet `qorechain-diana`
(EVM chain id 9800) and Bitcoin signet.

## Status

| Part | State |
|---|---|
| Contracts (`contracts/`) | CasaKeepers, CasaPlans, CoalmineRung, CoalmineRegistry, PqcAuth, ModArith. 69 Foundry tests green (unit, fuzz, invariant, cross-language vectors). **Deployed on qorechain-diana** (below). |
| `@casa/core` (`packages/core`) | Done: ids and commitments, bundle (canonical JSON + AES-256-GCM), Shamir 3-of-5, share plaintext, ABIs. 25 tests. |
| Coalmine tools (`tools/coalmine`) | Done: `gen_curve.py` → `rung-40.json`, baby-step giant-step solver (about 3 s on the 40-bit rung), V3 check in Python. |
| `@casa/btc` (`packages/btc`) | Done offline: exposure scan, harbor check, SINGLE\|ANYONECANPAY pre-signing, keeper fee attachment, revocation, Esplora client. 53 tests (B1–B5). Not yet run on signet. |
| `@casa/qore` (`packages/qore`) | Done: identities, PQC and KEM registration, recipient cards, share envelopes, EVM windows. 12 tests. Spike A (QoreSeal for 5 keepers) passed on the testnet; Spike B waits on signet funds. |
| Owner CLI (`apps/cli`) and keeper daemon (`apps/keeper`) | Done; checked live against the testnet. The E1 panic path needs signet funds (`pnpm --filter @casa/tools e1`). |
| Local API and web app (`casa serve`, `apps/web`) | Done: a public landing page, and an app with seven pages (Overview, Exposure, Plans, Live, Keepers, Coalmine, Settings) behind a collapsible sidebar. SSE feed. Visual style taken from the Framer template Merito, in soft white and brass. Checked in a browser against the testnet (`docs/img/`). |

The build plan is in [docs/PHASES.md](docs/PHASES.md).

## Documents

| Document | What it covers |
|---|---|
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | The protocol as built: identifiers, bundle, shares, envelopes, ML-DSA-87 owner messages, outputs commitment, state machine, Coalmine, Bitcoin construction, test vectors |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Trust assumptions, threats and mitigations, contract invariants, cancellation lifecycle, known limitations |
| [docs/AUDIT.md](docs/AUDIT.md) | Audit record: internal pre-audit review and the QCAI stage 1 and 2 finding maps (reports in [docs/audit/](docs/audit/)) |
| [docs/SPEC_CHANGES.md](docs/SPEC_CHANGES.md) | Spec v1.2: every change to the v1.1 spec and contracts, and why |
| [docs/AI_USAGE.md](docs/AI_USAGE.md) | How AI was used in the build, what the human changed, and where the AI was wrong |
| [brand/README.md](brand/README.md) | The logo and its rules |

The contracts implement spec v1.1 with the v1.2 changes in [docs/SPEC_CHANGES.md](docs/SPEC_CHANGES.md):
a Coalmine rung registry so the backup rung is usable, keeper liability after cancel, and the
heartbeat switch staying live while an approval is pending.

## Testnet deployment (qorechain-diana, EVM chain id 9800)

**Current: v1.3** (the fixes from the 2 December audit, SPEC_CHANGES §14). Deployed 2 December 2026 at
block 11162869 by `0xBb59fe3a1F990AA1a13a5EE7CAd5Ac36F936a028`. Parameters: minimum keeper bond 1 QOR,
minimum fee per share 0.1 QOR, minimum heartbeat 600 s, exit delay 1 day, grace 20 blocks.

| Contract | v1.3 (current) | v1.2 (1 Dec, E1 ran here) |
|---|---|---|
| CasaKeepers | [`0x2fe8E6Fb97c1749BC925eCd9665F174c59D3863f`](https://explore.qore.network/address/0x2fe8E6Fb97c1749BC925eCd9665F174c59D3863f) | [`0xCE991d4E2750235d754A6dAF2d43F2CbC4eBD8ff`](https://explore.qore.network/address/0xCE991d4E2750235d754A6dAF2d43F2CbC4eBD8ff) |
| CasaPlans | [`0xD66b18523C91f48e2c0B56067e6D305c457bF18F`](https://explore.qore.network/address/0xD66b18523C91f48e2c0B56067e6D305c457bF18F) | [`0x6AEF120985c23055b2E46698C28344ff57C27c6d`](https://explore.qore.network/address/0x6AEF120985c23055b2E46698C28344ff57C27c6d) |
| CoalmineRegistry | [`0x5D7d283A3805e6a5b1A70b2ADe8AD3DF9a675cFf`](https://explore.qore.network/address/0x5D7d283A3805e6a5b1A70b2ADe8AD3DF9a675cFf) | [`0x8D82AA82BE628e082b0d76C3963f51B2Dd0c2CE0`](https://explore.qore.network/address/0x8D82AA82BE628e082b0d76C3963f51B2Dd0c2CE0) |
| CoalmineRung 1 (40-bit, not activated) | [`0x41404D7a5EA74B30835A4a5734FE447c3557B7f6`](https://explore.qore.network/address/0x41404D7a5EA74B30835A4a5734FE447c3557B7f6) | [`0x5fB69aB2C62Df529357fC7b3a0925004D613D873`](https://explore.qore.network/address/0x5fB69aB2C62Df529357fC7b3a0925004D613D873) |
| CoalmineRung 2 (backup, not activated) | [`0xb5D9694d13fdd9824344A37F6BFd3940F272e896`](https://explore.qore.network/address/0xb5D9694d13fdd9824344A37F6BFd3940F272e896) | [`0x256534e6FD7Dd320f4DEfb79bC78b42e6dCE6f4b`](https://explore.qore.network/address/0x256534e6FD7Dd320f4DEfb79bC78b42e6dCE6f4b) |

The v1.2 record is `deployments/qorechain-diana-v1.2.json`. Its bonds (5 QOR each) stay locked until
the keepers' exit delay passes.

Keepers on v1.3 (each bonded 1 QOR; ML-DSA-87 possession proven; ML-KEM-1024 registered; cards in `cards/`):

| Keeper | EVM address | Native address | v1.3 status |
|---|---|---|---|
| k1 | `0xC60ce90b06F9f676142dFfB94cfcf6f0Fea585A5` | `qor1ccxwjzcxl8m8v9pdl7u5el8k7rl2tpd9cl03ve` | active |
| k2 | `0xe9Ff165152564B4A09E8Ca6931d38ED7aFD6580a` | `qor1a8l3v52j2e955z0gef5nr5uw67havkq2f8e3fz` | active |
| k3 | `0xFC186B5B93285aEced989Fb0220fA0d0a3B8326C` | `qor1lsvxkkun9pdwemvcn7czyraq6z3msvnvgktw5s` | active |
| k4 | `0x7C3fB9A36E1E5999aac8bF94297A0C819019128F` | `qor10slmngmwreven2kgh72zj7svsxgpjy50hsfrac` | active |
| k5 | `0xef7EFc40EEC89239aEa76348A4155e4886059b13` | `qor1aal0cs8wezfrnt48vdy2g927fzrqtxcn75uzhn` | slashed in E3 (bond burned) |
| k6 | `0x2c9AAbd3556EE1b4D72b036757D4dE4210478237` | `qor19jd2h564dmsmf4etqdn404x7gggy0q3hwduutn` | active (replaces k5) |

Owner: `0x411e09928a9eb23F2f9Df0Dda4de71C9FA93CE5d` (`qor1gy0qny52n6er7tua7rw6fhn3e8af8njalm0xcy`). ML-DSA-87 key registered with proof of possession on 2 December 2026: [`8AA2DBD7…6B8B`](https://explore.qore.network/tx/8AA2DBD7D799E3143A769B92A32975164E4C9A77508002516239FC2B38C06B8B).

## End-to-end results

| Test | What it proves | Result | Evidence |
|---|---|---|---|
| **E1** panic path | create → 5 keeper ACKs → ML-DSA-87 panic → 3 shares → RELEASED → signet evacuation confirmed | **PASS on v1.2, 2 Dec 2026** (re-run on v1.3 needs a new signet coin) | Plan `0x8d2e…e072`: [createPlan](https://explore.qore.network/tx/0xa7f1ca610cb46cec235ec5abbb1e4eaec1aa21cce18d099f25989fcc07d9d501) · [panic (4,627-byte ML-DSA-87 signature)](https://explore.qore.network/tx/0x10d03974ce6960bafda8a38015d0f4198d96ee6854938e14ca5d28c50970eb7e) · shares [k3](https://explore.qore.network/tx/0xbb5a5fe5cbb1de417e00664ba415a8cfdce4494d30c4a09d670adba38ec43360), [k5](https://explore.qore.network/tx/0x417373a6a8ea819f79ecb5c784c32789d3a3df4de92c51e824dc5115c0ef2eee), k1 · evacuation [`0811d7f2…72a3`](https://mempool.space/signet/tx/0811d7f2b50b2271e60b91db85f5cae20b27199889b491e50e77a95f2bd372a3), confirmed in signet block 333426: 10,000 sats from the exposed source to the harbor, unchanged; the keeper paid the 834-sat fee |
| E2 rung path | Coalmine break → PRE_AUTHORIZED trigger → grace → shares → evacuation | **Not run** | Runner ready (`tools/e2e/e2.ts`). Needs a fresh signet UTXO and the owner's decision on activating a rung (CLAUDE.md) |
| **E3** leak path | Leaked share → `reportLeak` → slashed → COMPROMISED | **PASS on v1.3, 2 Dec 2026** | Plan `0x3883…022a` (synthetic Bitcoin inputs): [createPlan](https://explore.qore.network/tx/0x90d16ad3830b50b020cf46be7508364cd835b8f32d0215833a304a4f6c33fbe0); k5 opened its envelope and published share #5 before any trigger; [reportLeak](https://explore.qore.network/tx/0xa4431d8abc784c2a310d30e204167238c6f208483f3cf03dc17f81ff4ae467ce) → COMPROMISED, k5 deactivated, its 1 QOR bond **burned** (paid to nobody), the 0.3 QOR fee pool forfeited, and a second report on the same plan refused (`OutsideLeakWindow`). Replacement keeper k6 [bonded](https://explore.qore.network/tx/0xe3cb43b0c32f63ca05bde8c410d6cbcce9667dc27cfdea0513175770e69f8719). (Also passed on v1.2: [reportLeak](https://explore.qore.network/tx/0x8f0373142749d7937612f5587c9697804f45ade265bc5e8c6eee6ba56a53eef7), where the bond was still paid out, the flaw v1.3 fixes.) |
| **E4** forgery | Random ML-DSA key and ECDSA-only panics refused | **PASS on v1.3, 2 Dec 2026** | Plan `0x6c4a…d6a7` (synthetic Bitcoin inputs): [createPlan](https://explore.qore.network/tx/0xc3c6bf41a35cce0a227a73a87c74741133851b71f1b7e256cde3bab6097530d9); panic signed by a random ML-DSA-87 key → `BadPqcSignature`; owner ECDSA account with an empty or all-zero PQ signature → `BadPqcSignature`; genuine panic simulates ok; genuine ML-DSA-87 [cancel](https://explore.qore.network/tx/0xe03aaaffcff3dfd864455a98932392d7fa434066bbce8af80166b22733232c12) → CANCELLED; the earlier valid panic signature then → `WrongState`; fee pool [withdrawn](https://explore.qore.network/tx/0x59dbb0db507f654aff51c75f1a64bbd2a852c735cc589f07aacc13f86f923cdc). (Also passed on v1.2.) |

The first E1 run stalled at 2 of 3 shares: three keepers raced for the last share with exact gas
estimates and ran out of gas, because the threshold-th share also releases the plan. Keepers now add
gas headroom and retry (SPEC_CHANGES §10), and the run was resumed on the same plan.

## Web app

**Live read-only preview:** https://casa-preview-pi.vercel.app (landing page),
https://casa-preview-pi.vercel.app/#/app/overview (the app) and
**https://casa-preview-pi.vercel.app/#/demo/overview (the judges' demo)**: the real E1, E3 and E4
runs replayed step by step, with every transaction linked and the escape's confirmations read live. It shows real testnet and signet data
and holds no keys, so every signing action is disabled there.

| Landing | App |
|---|---|
| ![Casa landing page](docs/img/landing.png) | ![Casa app overview](docs/img/overview.png) |

```sh
pnpm --filter @casa/web build
pnpm --filter @casa/cli start serve   # open the printed URL and paste the token it prints once
```

## Build and test

```sh
pnpm install && pnpm -r build && pnpm -r test   # TypeScript packages and tools
python3 tools/coalmine/check_vectors.py          # V3 with PARI/GP (pip install cypari2==2.2.9)
cd contracts
forge build
forge test
# deploy (needs a registered ML-DSA key and an unscoped EVM window on the deployer account)
forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast --private-key <hex>
```

`Deploy.s.sol` reads the rung curve from `tools/coalmine/rung-40.json`, creates rung 1 and a backup
rung 2 (neither activated), and writes `deployments/qorechain-diana.json`.

## Known limitations

- Testnet only. `pqcVerify` and `pqcKeyStatus` need a governance upgrade for mainnet.
- Not audited. QCAI reports are pending ([docs/AUDIT.md](docs/AUDIT.md)), and QoreSeal 0.1.0 is itself a
  pre-1.0 draft pending external review.
- The keeper bond is 5 QOR on this deployment, so the economic deterrent is symbolic.
- Five keepers run by the builder are enough for a demo but don't prove a decentralised network.
- Plan existence, owner address and keeper set are public.
- Bitcoin transactions are classical once broadcast. Casa coordinates post-quantum; it doesn't make
  Bitcoin post-quantum.
- On-chain cancel is soft: the pre-signed transaction stays valid until the source UTXOs are spent.
- The 40-bit Coalmine rung is a classical benchmark, not evidence of quantum capability.

## Credits

QoreChain `build-before-qday` workshop patterns (QDayVault precompile ABI, `vm.etch` mocks, EVM
window scripts), Foundry and forge-std, viem, @noble/ciphers and @noble/hashes, shamir-secret-sharing (Privy),
PARI/GP via cypari2. bitcoinjs-lib, ecpair, tiny-secp256k1, @scure/btc-signer (test cross-check). Web app: React, Vite, Tailwind, TanStack Query; fonts Funnel Display, Funnel Sans, Manrope and JetBrains Mono (OFL, via Fontsource); visual style adapted from the Framer template *Merito* (https://merito.framer.website/), rebuilt in our own code with no template code or assets (an earlier version followed *Held Crypto Wallet*). Hosted read-only preview on Vercel; esbuild with @bitcoinerlab/secp256k1 for the preview bundle. QoreChain SDK, EVM package, QoreSeal and QoreSign (`@qorechain/*`), cosmjs.

## Licence

MIT. See [LICENSE](LICENSE).
