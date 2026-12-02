# Casa build phases

This replaces the spec's day-by-day plan (§17). Each phase ends at a gate that must be true before
the next phase starts. The deadline is 2 December 2026, 23:59 UTC. The phases follow the spec's
cut order (§17): what can be cut sits in the later phases.

Legend: **offline** = no network or keys needed; **testnet** = needs funded QoreChain or signet
accounts.

| Phase | Scope | Needs | Gate |
|---|---|---|---|
| — | Contracts v1.2 + Foundry tests, repo scaffold | offline | **Done.** `forge test` green (62 tests) |
| 0 | Foundations: `@casa/core`, cross-language vectors V1–V3, Coalmine curve and solver | offline | **Done.** 69 Foundry + 33 TS tests green, V3 also in Python; `rung-40.json` reproducible; solver ≈ 3 s |
| 1 | `@casa/btc` offline: scan logic, harbor rules, `presign`, `attachFeeAndFinalize`, `verifyUserSignatures`, revoke builder; invariants B1–B5 | offline | **Done.** 53 tests green; B1–B5 also checked with an independent sighash implementation |
| 2 | Identities and spikes: `@casa/qore` (identity files, PQC/KEM registration, windows, QoreSeal); create the 9 identities; Spike A (QoreSeal ×5) and Spike B (signet SINGLE\|ACP + keeper input) | testnet | **In progress:** code, offline tests and identities done; **waiting on funding** for the on-chain runs |
| 3 | Deploy: deployer window, `Deploy.s.sol` on qorechain-diana, explorer links, keepers `register()` | testnet | **Done (1 Dec).** Contracts deployed and verified, deployer window closed, 5 keepers bonded (5 QOR each) and active. Addresses in `deployments/` and the README |
| 4 | Owner CLI (`init`, `register`, `window`, `scan`, `harbor check`, `keepers`, `plan create`, `heartbeat`, `panic`, `approve`, `cancel`, `revoke`) and keeper daemon (§9) | testnet | **E1** panic path confirmed on signet. **Code done; E1 waiting on signet funds** (`pnpm --filter @casa/tools e1`) |
| 5 | Coalmine claim, attacker script; E2 rung path, E3 leak, E4 forgery | testnet | E1–E4 pass with explorer links. **Done: E1, E2, E3, E4 PASS (2 Dec).** E2 ran on test rung 3 with the owner's approval; rungs 1 and 2 stay un-activated |
| 6 | Local API (`casa serve`) and dashboard (Exposure, Plan, Live) | offline + testnet | Live screen follows a full run. **Done.** Built and checked in a browser against the live testnet; the hosted preview and the judges' demo follow the E1 and E2 runs |
| 7 | Docs and submission: PROTOCOL, THREAT_MODEL, QCAI stage 1 and 2 with AUDIT.md, AI_USAGE, README addresses and credits, featured image, video | — | Submitted with 3+ hours to spare. **Done (2 Dec):** PROTOCOL, THREAT_MODEL, AUDIT.md with the internal review, `docs/audit/` instructions, README documents, limitations and credits, featured image, owner ML-DSA key registered. **Waiting on the owner:** QCAI stage 1 and 2 (dashboard sign-in), the video, a public repository |

## Phase 0 detail

| Item | Spec | Output |
|---|---|---|
| `@casa/core` | §5, App. C.1 | ids and commitments, bundle (canonical JSON, AES-256-GCM with AAD), Shamir 3-of-5, share plaintext, ABIs, enums, deployments loader |
| Vectors V1, V2 | §13.1 | `tools/vectors/gen.ts` writes `contracts/test/vectors.json`; `Vectors.t.sol` checks Solidity against it; vitest checks TS |
| Vectors V3 | §13.1 | scalarMul on the test curve, checked in TS, Python and Solidity |
| K1 | §13.1 | bundle round trip, wrong AAD or planId fails, any 3 of 5 shares rebuild K, any 2 don't |
| Curve generation | §11.1 | `tools/coalmine/gen_curve.py` → `rung-40.json` (decimal strings, SPEC_CHANGES §1) |
| Solver | §11.2 | `tools/coalmine/solve.ts` (baby-step giant-step), timed on the 40-bit rung |

`claim.ts` needs the chain, so it moves to phase 5.

### Phase 0 result

| Check | Result |
|---|---|
| `pnpm -r build` (tsc, strict) | clean |
| `pnpm -r test` | 33 passed (`@casa/core` 25, tools 8) |
| `forge test` | 69 passed (adds `Vectors.t.sol`: V1 15 vectors, V2 9, V3 6, rung-40 checks) |
| `python3 tools/coalmine/check_vectors.py` | V3 and rung-40 confirmed with PARI/GP |
| `rung-40.json` | seed `casa-coalmine-v1`, ctr 150, p = 880668497959, n = 880669177547; regenerates identically |
| Solver (`pnpm --filter @casa/tools solve --self-test`) | 2.6–3.2 s per 40-bit solve in this container |
| `Deploy.s.sol` dry run with the real `rung-40.json` | ok |

Commands:

```sh
pnpm install && pnpm -r build && pnpm -r test
(cd contracts && forge test)
python3 tools/coalmine/check_vectors.py          # needs: pip install cypari2==2.2.9
pnpm --filter @casa/tools vectors                # regenerate vectors after a change in @casa/core
pnpm --filter @casa/tools abi                    # regenerate packages/core/src/abi.ts after forge build
```

### Phase 1 result

| Check | Result |
|---|---|
| `@casa/btc` tests | 53 passed: B1–B5 for 1, 3 and 7 inputs at 1–50 sat/vB, partial evacuation, revocation, Esplora client (mocked), offline E1 data path |
| Independent signature check | every user and keeper signature re-verified with the BIP-143 digest from `@scure/btc-signer` |
| Spec changes | SPEC_CHANGES §7: partial evacuation, `outputsCommitment` inside `attachFeeAndFinalize`, broadcast error mapping |

Not covered offline: relay on the real signet network. That is Spike B in phase 2.

### Phase 2 status

| Item | State |
|---|---|
| `@casa/qore` | Done: identity files (0600), native-lane tx with simulated gas, ML-DSA-87 registration with proof of possession, KEM registration, recipient cards, card verification against the chain, share sealing and opening, EVM windows sized with value. 12 offline tests. |
| Spike A, offline half | **Pass:** cards from the unified account verify (spec §9.2 assumption resolved); each keeper opens only its own 1,786-byte envelope |
| Funding | Treasury received 50 QOR (not 100): 21 QOR distributed (keepers 2 each, deployer 8, owner 2, solver 1); 28.9 QOR left for keeper bonds. Keeper bonds (5 × 10 QOR) need another faucet claim or a lower `MIN_BOND_WEI`. |
| Identities | Created in `~/.config/casa`: treasury, deployer, owner, solver, k1–k5, plus signet keys owner-source, owner-harbor, k1–k5 fee wallets |
| Spike A, on chain | **PASS (1 Dec):** 5 keepers registered ML-DSA-87 (possession proven) and ML-KEM-1024 keys, cards in `cards/`; owner verified every card against the chain; each keeper opened only its own 1,786-byte envelope |
| Spike B, signet | Waiting: fund `owner-source` and `k1-fee` from a signet faucet, then `spike-b` |

```sh
pnpm --filter @casa/tools ids        # addresses, balances, registration status (no secrets)
pnpm --filter @casa/tools fund       # treasury → everyone (after the dashboard faucet)
pnpm --filter @casa/tools spike-a    # keepers register PQC + KEM keys, cards, seal/open ×5
pnpm --filter @casa/tools spike-b    # signet SINGLE|ACP + keeper fee input, broadcast, confirm
```

### Phase 3 result

| Step | Evidence |
|---|---|
| Deploy (`pnpm --filter @casa/tools deploy`, `MIN_BOND_WEI=5e18`) | 6 txs; on-chain code sizes equal the local build; `keepers.plans()` = CasaPlans; `rungOf(1)`, `rungOf(2)` correct; rung 1 not activated; deployer window closed |
| PQC precompile from the EVM | `pqcKeyStatus(k1)` returns the 2,592-byte key with `possessionProven = true` |
| Keepers (`pnpm --filter @casa/tools register-keepers`) | 5 × `register(kemKeyHash)` with a 5 QOR bond through windows scoped to CasaKeepers + CasaPlans; all `isActive` |
| Budget | Treasury about 10.4 QOR left; keepers about 0.5 QOR each after bonds; owner 2 QOR |

### Phase 4 status

| Item | State |
|---|---|
| `casa` CLI (`apps/cli`) | Done: init, status, register, window, scan, harbor check, keepers, plan create/status, heartbeat, panic, approve, cancel (with the soft-cancel warning), revoke, rung. Read commands checked live: all 5 keepers active, KEM matches, cards valid |
| `casa-keeper` (`apps/keeper`) | Done: fail-closed startup checks, log polling with persisted progress (resume −50 blocks), ACK/ALERT on PlanSealed, share posting after triggers (rung checked), bundle rebuild, executor order, partial evacuation, broadcast error mapping, reportExecution, window refresh every 60 s, health endpoint, JSON logs. k1 started live: checks pass, window reused, health served |
| Offline E1 | Pass: plan built for 5 keepers, envelopes checked, 2 shares refused, forged share refused, 3 shares rebuild, evacuation finalized, partial evacuation |
| E1 on testnet + signet | **PASS (2 Dec).** Evacuation `0811d7f2…72a3` confirmed in signet block 333426. The first run stalled at 2/3 shares (gas race, fixed; SPEC_CHANGES §10) and was resumed with `E1_RESUME_PLAN` |
| E1 on v1.4, through the UI | **PASS (2 Dec).** Plan `0x01db…daca` sealed in the app, panic signed in the dialog, shares from k3, k1 and k4; evacuation `87670ff4…3359` (7,235,932 sats) confirmed in signet block 333479 |

### Phase 5 status

| Command | What it proves | Needs |
|---|---|---|
| `pnpm --filter @casa/tools e4` | E4: random ML-DSA key → BadPqcSignature; ECDSA-only (empty or zero signature) → BadPqcSignature; genuine CANCEL works | approval (synthetic Bitcoin inputs, no signet) |
| `LEAK_KEEPER=k5 pnpm --filter @casa/tools e3` then `add-keeper k6` | E3: leaked share → reportLeak → slashed 50/50 → COMPROMISED; then a replacement keeper | approval (synthetic Bitcoin inputs); slashes k5 for good |
| `pnpm --filter @casa/tools test-rung` then `claim -- --rung N --activate` | Coalmine on chain: activation, solve, commit-reveal, ML-DSA-87 claim through `pqcVerify` | approval **and** a decision on the CLAUDE.md rule "never call activate() outside the demo recording" (a test rung is not rung 1 or 2) |
| `pnpm --filter @casa/tools e1` | E1 panic path to a confirmed signet tx | signet funds |
| `pnpm --filter @casa/tools e2` | E2 rung path (PRE_AUTHORIZED) to a confirmed signet tx | signet funds and a fresh harbor (`casa harbor new`). Uses a fresh test rung unless `E2_RUNG` is set. **PASS on test rung 3 (2 Dec)** |
| `pnpm --filter @casa/tools attacker [-- --live]` | demo attacker: countdown, then "sweep attempt: address empty" | signet for a meaningful run |

Offline: the attacker's decision logic has 3 tests. The contract behaviour behind E3 and E4 is covered by the Foundry suite.
After E3 slashes k5, run the others with `CASA_KEEPERS=k1,k2,k3,k4,k6`.

### Phase 6 status

| Item | State |
|---|---|
| `casa serve` (`apps/cli/src/serve.ts`) | 127.0.0.1 only, random bearer token printed once, App. D routes plus `GET /api/plans`, `GET /api/harbor`, `GET /api/plans/:id/message?action=`, `POST /api/plans/:id/revoke`; panic, cancel and revoke need `{ "confirm": true }`; App. D error codes; serves the built dashboard on the same origin |
| SSE feed (`apps/cli/src/events.ts`) | CasaPlans and every registry rung, backfilled from the deploy block then polled every 3 s; signet broadcast and confirmation for executed plans; demo attacker events; stable ids; status per F.4 |
| Dashboard (`apps/web`) | Exposure, Plan, Live per §10.3 and App. F: tokens, top bar, rail with 1/2/3 shortcuts, keeper multi-select with card/KEM checks, threshold stepper, policy copy, state machine strip, keeper tiles, outputs table, confirm dialogs showing the exact ML-DSA message and signature size, soft-cancel warning, shares meter, signet tx card that re-checks outputs against the plan, attacker panel with DEMO chips |
| Checks | API routes probed (auth refusal, confirm refusal, keepers, coalmine); Playwright run of all three screens against the live testnet with no console errors; screenshots in `docs/img/` |

```sh
pnpm --filter @casa/web build
pnpm --filter @casa/cli start serve        # prints the URL and the bearer token once
```

## If time runs short

Cut in this order (spec §17): the dashboard Exposure screen (phase 6), the heartbeat trigger in the
demo, the live leak segment, then the whole dashboard. Never cut the real signet evacuation, ML-DSA
panic authorisation, ML-KEM share sealing, the 3-of-5 threshold, the destination checks, the
Coalmine rung event, or the security docs.
