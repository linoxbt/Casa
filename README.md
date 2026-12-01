# Casa

Sealed, post-quantum evacuation plans for exposed Bitcoin, triggered by the owner, a missed
heartbeat, or the Coalmine cryptanalysis canary. Built on QoreChain for Build Before Q-Day.

**Testnet only. Not production-safe. Not audited.** QoreChain testnet `qorechain-diana`
(EVM chain id 9800) and Bitcoin signet.

## Status

| Part | State |
|---|---|
| Contracts (`contracts/`) | CasaKeepers, CasaPlans, CoalmineRung, CoalmineRegistry, PqcAuth, ModArith. 69 Foundry tests green (unit, fuzz, invariant, cross-language vectors). Not yet deployed. |
| `@casa/core` (`packages/core`) | Done: ids and commitments, bundle (canonical JSON + AES-256-GCM), Shamir 3-of-5, share plaintext, ABIs. 25 tests. |
| Coalmine tools (`tools/coalmine`) | Done: `gen_curve.py` → `rung-40.json`, baby-step giant-step solver (about 3 s on the 40-bit rung), V3 check in Python. |
| `@casa/btc` (`packages/btc`) | Done offline: exposure scan, harbor check, SINGLE\|ANYONECANPAY pre-signing, keeper fee attachment, revocation, Esplora client. 53 tests (B1–B5). Not yet run on signet. |
| `@casa/qore` (`packages/qore`) | Done offline: identities, PQC and KEM registration, recipient cards, share envelopes, EVM windows. 12 tests. On-chain spikes waiting on testnet funding. |
| Owner CLI, keeper daemon, dashboard | To do (phases 4–6) |

The build plan is in [docs/PHASES.md](docs/PHASES.md).

The contracts implement spec v1.1 with the v1.2 changes in [docs/SPEC_CHANGES.md](docs/SPEC_CHANGES.md):
a Coalmine rung registry so the backup rung is usable, keeper liability after cancel, and the
heartbeat switch staying live while an approval is pending.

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
- Five keepers run by the builder are enough for a demo but don't prove a decentralised network.
- Plan existence, owner address and keeper set are public.
- Bitcoin transactions are classical once broadcast. Casa coordinates post-quantum; it doesn't make
  Bitcoin post-quantum.
- On-chain cancel is soft: the pre-signed transaction stays valid until the source UTXOs are spent.
- The 40-bit Coalmine rung is a classical benchmark, not evidence of quantum capability.

## Credits

QoreChain `build-before-qday` workshop patterns (QDayVault precompile ABI, `vm.etch` mocks, EVM
window scripts), Foundry and forge-std, viem, @noble/ciphers and @noble/hashes, shamir-secret-sharing (Privy),
PARI/GP via cypari2. bitcoinjs-lib, ecpair, tiny-secp256k1, @scure/btc-signer (test cross-check). QoreChain SDK, EVM package, QoreSeal and QoreSign (`@qorechain/*`), cosmjs.

## Licence

MIT. See [LICENSE](LICENSE).
