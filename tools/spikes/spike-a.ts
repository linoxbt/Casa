// Spike A (spec §17): 5 keepers register their ML-DSA-87 and ML-KEM-1024 keys and publish signed
// recipient cards; the owner verifies each card against the chain, seals a 66-byte share to each,
// and each keeper opens only its own envelope.   pnpm --filter @casa/tools spike-a
import { randomBytes } from "node:crypto";
import {
  SHARE_ENVELOPE_BYTES,
  ensureKemRegistered,
  ensurePqcRegistered,
  explorerTx,
  kemKeyHash,
  openShareEnvelope,
  publishCard,
  readCard,
  sealShare,
  verifyKeeperCard,
} from "@casa/qore";
import { planIdOf, shareCommitment, splitKey } from "@casa/core";
import { allIdentities, step } from "./common.js";

const ids = await allIdentities();
const keepers = [1, 2, 3, 4, 5].map((i) => ids.get(`keeper-k${i}`)!);
const owner = ids.get("owner-main")!;

for (const k of keepers) {
  step(`${k.name}: ${k.cosmos}`);
  const pq = await ensurePqcRegistered(k);
  console.log(`  ML-DSA-87: ${pq ? explorerTx(pq.txHash) : "already registered"}`);
  const kem = await ensureKemRegistered(k);
  console.log(`  ML-KEM-1024: ${kem ? explorerTx(kem.txHash) : "already registered"}  kemKeyHash ${kemKeyHash(k.seal!.mlkemPublicKey)}`);
  const { path } = publishCard(k);
  console.log(`  card: ${path}`);
}

step("owner verifies every card against the chain and seals one share per keeper");
const planId = planIdOf(owner.evm, `0x${randomBytes(32).toString("hex")}`);
const shares = await splitKey(new Uint8Array(randomBytes(32)), 5, 3);
const envelopes = [];
for (const [idx, k] of keepers.entries()) {
  const { recipient } = await verifyKeeperCard(readCard(k.name), { address: k.cosmos, allowUnbonded: true });
  const env = sealShare({ recipient, planId, idx, share: shares[idx]! });
  if (env.length !== SHARE_ENVELOPE_BYTES) throw new Error(`envelope ${idx} is ${env.length} bytes`);
  envelopes.push(env);
}
console.log(`  5 envelopes × ${SHARE_ENVELOPE_BYTES} bytes = ${5 * SHARE_ENVELOPE_BYTES}`);

step("each keeper opens its own envelope and none of the others");
let ok = true;
for (const [i, k] of keepers.entries()) {
  for (const [idx, env] of envelopes.entries()) {
    let opened = false;
    try {
      openShareEnvelope({ keys: k.seal!, envelope: env, planId, idx, commitment: shareCommitment(planId, idx, shares[idx]!) });
      opened = true;
    } catch {}
    if (opened !== (i === idx)) ok = false;
  }
  console.log(`  ${k.name}: opens envelope ${i} only`);
}
console.log(ok ? "\nSPIKE A: PASS" : "\nSPIKE A: FAIL");
process.exit(ok ? 0 : 1);
