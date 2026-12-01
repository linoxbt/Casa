# Casa

Sealed, post-quantum evacuation plans for exposed Bitcoin, triggered by the owner, a missed
heartbeat, or the Coalmine cryptanalysis canary. Built on QoreChain for Build Before Q-Day.

**Testnet only. Not production-safe. Not audited.** QoreChain testnet `qorechain-diana`
(EVM chain id 9800) and Bitcoin signet.

## Status

| Part | State |
|---|---|
| Contracts (`contracts/`) | CasaKeepers, CasaPlans, CoalmineRung, CoalmineRegistry, PqcAuth, ModArith. 62 Foundry tests green (unit, fuzz, invariant). Not yet deployed. |
| `@casa/core`, `@casa/btc`, `@casa/qore` | To do |
| Owner CLI, keeper daemon, dashboard | To do |
| Coalmine curve generation and solver | To do (`tools/coalmine/vectors/test-10007.json` is the test curve) |

The contracts implement spec v1.1 with the v1.2 changes in [docs/SPEC_CHANGES.md](docs/SPEC_CHANGES.md):
a Coalmine rung registry so the backup rung is usable, keeper liability after cancel, and the
heartbeat switch staying live while an approval is pending.

## Contracts

```sh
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
window scripts), Foundry and forge-std. To come: QoreChain SDK, QoreSeal, QoreSign, bitcoinjs-lib,
shamir-secret-sharing, @noble/ciphers and @noble/hashes, viem.

## Licence

MIT. See [LICENSE](LICENSE).
