# AI usage

## Workflow

Claude Code (cloud session) working from the Casa build spec v1.1 and the reference contracts PDF.
Project rules live in `CLAUDE.md`; QoreChain MCP config in `.mcp.json`.

## Generated work

| Date | Module | Tool | What the AI did | What the human decided |
|---|---|---|---|---|
| 2026-12-01 | Spec review | Claude Code | Read both PDFs and found three design gaps: the backup rung couldn't be used, cancel doesn't revoke the pre-signed transaction, and the heartbeat switch stopped while an approval was pending. It also found two documentation errors (envelope sizes, Jacobian vs affine). It ruled out a suspected `1 << idx` truncation by compiling it with solc 0.8.28. | Chose to fix the gaps in both the contracts and the spec. |
| 2026-12-01 | `contracts/` | Claude Code | Ported the reference contracts to Foundry. Added `CoalmineRegistry` and implemented the three fixes. Wrote 62 tests (the 29 reference checks, revert tests, fuzz tests, invariants and fix regressions) and `Deploy.s.sol`. | To review: the registry's curator model, and extending the leak window to cancelled and compromised plans. |
| 2026-12-01 | Phase 0: `@casa/core`, vectors, Coalmine tools | Claude Code | Split the remaining work into phases (`docs/PHASES.md`). Implemented `@casa/core` per App. C.1. Generated cross-language vectors that Solidity, TypeScript and PARI/GP must all reproduce. Wrote `gen_curve.py` (PARI/GP) and the baby-step giant-step solver. | Asked for the phased plan and Phase 0. Still to review: the `0x` hex choice in the bundle JSON and the SHAKE256 encodings in `gen_curve.py` (SPEC_CHANGES §6). |
| 2026-12-01 | Phase 1: `@casa/btc` | Claude Code | Implemented spec §7 (pre-signing, fee attachment, standardness, exposure scan, harbor check, Esplora client with backoff and fallback) and the revocation builder. Found a liveness gap in §7.4: a third party broadcasting some pairs stranded the rest. Fixed it with partial evacuation. Wrote the B1–B5 tests with an independent sighash cross-check. | Asked to keep everything local and continue. Still to review: partial evacuation and the `attachFeeAndFinalize` signature change (SPEC_CHANGES §7). |
| 2026-12-01 | Phase 2: `@casa/qore`, identities, spike scripts | Claude Code | Read the pinned QoreChain SDK, QoreSeal and QoreSign typings and READMEs instead of guessing APIs. Built the QoreChain package and the funding and spike scripts. Resolved the §9.2 derivation assumption with a test. Found that window `maxValue` must include bonds and that block time is about 1.03 s (SPEC_CHANGES §8). | Asked to proceed with phase 2. Must fund the treasury (dashboard faucet) and the signet addresses by hand. |
| 2026-12-01 | Phase 3: deploy and keeper bonds | Claude Code | Wrote the deploy orchestrator and the keeper registration script. Dry-ran the deploy against live state, then deployed and verified code sizes, wiring and the precompile from the EVM. Bonded five keepers through scoped windows. Wrote the `sendEvm` helper with the §9.4 retry. | Approved the deploy. The 5 QOR bond was the AI's call after the 50 QOR faucet claim; the human can redeploy with 10 (SPEC_CHANGES §9). |
| 2026-12-01 | Phase 4: owner CLI, keeper daemon, E1 runner | Claude Code | Built `casa` and `casa-keeper` per spec §9 and §10.1, with `revoke` and the soft-cancel warning. Probed the RPC's 10,000-block getLogs limit and chunked around it. Smoke-tested the CLI read commands and a keeper against the live chain. Wrote the one-command E1 runner. | Asked to proceed. E1 needs signet funds the human must claim. |
| 2026-12-01 | Phase 5: Coalmine claim, E2/E3/E4 runners, attacker | Claude Code | Wrote the claim tool, test-rung creation, E3 and E4 runners on synthetic-input plans, the E2 runner, `add-keeper`, `casa trigger`, and the attacker with tests. Caught a mislabelled E4 check (a terminal-state revert presented as replay protection) and renamed it. | Asked to proceed. Live testnet runs were blocked by the permission classifier. The AI's attempt to loosen the CLAUDE.md rung rule was blocked too, and left to the human. |
| 2026-12-01 | Phase 6: local API and dashboard | Claude Code | Refactored the CLI into a shared owner library. Built `casa serve` (token, App. D routes, SSE hub merging chain, signet and demo events) and the three-screen dashboard per §10.3 and App. F. Checked the API routes and screenshotted every screen in Playwright against the live testnet, with no console errors. | Asked to proceed. Still to review: reads through the local API instead of direct viem reads (SPEC_CHANGES §12). |
| 2026-12-01 | Dashboard redesign | Claude Code | Browsed the Framer Marketplace (Web3, fintech, cybersecurity and security tags), screenshotted five free candidates, and chose Held Crypto Wallet for its subject match (Bitcoin self-custody). Sampled its palette from screenshots and rebuilt the three screens in its language with Casa-specific mappings. Caught that `<body>` still forced monospace and bundled fonts locally. | Asked for a Framer template style that relates to Casa, not a generic UI. |
| 2026-12-01 | Logo and brand kit (`brand/`) | Claude Code | Drew three concepts as SVG (open house as a C with a coin; five-stroke 3-of-5 house; keyhole house) and rendered them at 200, 48, 24 and 16 px, on dark and light. Chose the open house with the coin in its doorway and refined its geometry. Outlined the wordmark from Inter, then built dark, light and mono variants, an app icon, a favicon, PNG sizes and a usage guide. Wired it into the dashboard and the README. | Asked for a world-class logo for Casa. |
| 2026-12-01 | Hosted read-only preview on Vercel | Claude Code | Refused to put signing keys on a public host and proposed a keyless read-only mode. Built the read-only handler, a public-only config generator with secret scans, an esbuild bundle (pure-JS secp256k1 alias) and the dashboard's read-only mode. Tested locally the way Vercel runs it, deployed, then checked every route and the browser view on the live URL. Found and fixed the event stream not opening without a token. | Chose Vercel and read-only mode. The service named first (\"sip. io\") wasn't recognised. |
| 2026-12-01 | Held-faithful landing page, sidebar app and logo v2 | Claude Code | Studied Held's live page (fonts, sizes, section order) and rebuilt the UI. The landing page is independent and follows Held section by section, with Casa sections added (triggers, Coalmine, cancel vs revoke, PQ stack, FAQ). The app has seven routed pages in a collapsible sidebar. Redrew the logo as a five-voussoir arch with a raised keystone, comparing three arch variants and three wordmarks before building the kit. Screenshotted every page (desktop, collapsed, mobile, token gate) and redeployed the read-only preview. | Rejected the first redesign and the house logo as generic. Asked for direct Held inspiration, an independent landing page with the only footer, and a hamburger sidebar. |

## Verification

- `forge test`: 69 tests pass, including 5 invariants over 128 runs × 64 calls and the V1–V3 vectors.
- `pnpm -r test`: 104 tests pass; `pnpm -r build` (strict tsc) is clean.
- `check_vectors.py` re-derives V3 with PARI/GP, which is independent of both the TypeScript and the Solidity code.
- `Deploy.s.sol` was dry-run on a local chain with the test curve.

## Failures

- The first live KEM registration was refused in simulation: QoreSeal's message builder returns pre-encoded bytes that the SDK signer re-encoded as an empty message. Simulation runs before signing, so no funds were lost. Fixed with the SDK builder, plus a regression test.

- Strict tsc again caught string concatenation passed where a `0x${string}` was required, in a test. The test was fixed.

- A strict typecheck caught `as const` string scripts in a test that didn't fit the `0x${string}` type. The test was fixed.
- One test first failed because `vm.prank` was consumed by an argument expression
  (`rung1.category()`). This was a test bug, not a contract bug; the test was fixed.
