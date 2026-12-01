# Casa — agent instructions

Source of truth: the Casa build spec v1.1 as amended by docs/SPEC_CHANGES.md (v1.2), then
docs/PROTOCOL.md once it exists. If code and spec disagree, stop and ask.

Network: QoreChain testnet qorechain-diana (EVM 9800) + Bitcoin signet. Never mainnet.

Pinned: @qorechain/sdk 0.14.0, @qorechain/evm 0.14.0, @qorechain/qoreseal 0.1.0,
@qorechain/qoresign 0.1.0, bitcoinjs-lib 7.0.5, viem 2.58.8, solc 0.8.28 (via_ir = true).

Rules:
- Owner messages: abi.encodePacked("CASA:v1:", action, chainid, verifier, id, nonce). Add a vector
  test for any change.
- Never write custom cryptography. Never log mnemonics, WIFs, shares or keys.
- Contracts: every state change has a Foundry test, plus a revert test. Run `forge test` in
  contracts/ before committing.
- Plans bind their Coalmine rung address at creation (CoalmineRegistry). Never call activate() on a
  deployed rung outside the demo recording.
- Cancel is soft: the pre-signed Bitcoin tx stays valid until the source UTXOs are spent
  (`casa revoke`). Never present cancel as revocation in the UI or docs.
- Use the qorechain MCP (read-only) to check tx PQ status and contract state; never ask it to sign.
- Log notable AI-generated work in docs/AI_USAGE.md (what, which tool, what the human changed).
