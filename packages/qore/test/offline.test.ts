// Spike A, offline half: identities, recipient cards signed by the unified account, and share
// envelopes. The on-chain half (KEM registration, card verification against registered keys) runs
// in tools/spikes/spike-a.ts once the keepers are funded.
import { describe, expect, it, beforeAll } from "vitest";
import { mkdtempSync, statSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { qoreAddresses, pqcVerify } from "@qorechain/sdk";
import { verifyRecipientCard, open } from "@qorechain/qoreseal";
import { ownerMessage, planIdOf, shareCommitment, splitKey, hexToBytesStrict } from "@casa/core";
import {
  SHARE_ENVELOPE_BYTES,
  SHARE_PURPOSE,
  createIdentity,
  describeIdentity,
  identityPath,
  listIdentities,
  loadIdentity,
  makeCard,
  openShareEnvelope,
  pqSign,
  sealShare,
  windowMaxValue,
  kemKeyHash,
  type Identity,
} from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "casa-ids-"));
const cfg = { chainId: "qorechain-diana" } as const;
let keepers: Identity[] = [];

beforeAll(async () => {
  keepers = await Promise.all([1, 2, 3, 4, 5].map((i) => createIdentity("keeper", `k${i}`, dir)));
});

describe("identities", () => {
  it("writes mode-0600 files in a 0700 directory and refuses to overwrite", async () => {
    expect(statSync(identityPath("keeper", "k1", dir)).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    await expect(createIdentity("keeper", "k1", dir)).rejects.toThrow(/refusing/);
    const words = JSON.parse(readFileSync(identityPath("keeper", "k1", dir), "utf8")).mnemonic.split(" ");
    expect(words.length).toBe(24);
  });

  it("reloads to the same unified account; qor1 and 0x are one key", async () => {
    const again = await loadIdentity("keeper", "k1", dir);
    expect(describeIdentity(again)).toEqual(describeIdentity(keepers[0]!));
    expect(qoreAddresses({ cosmos: again.cosmos }).evm.toLowerCase()).toBe(again.evm.toLowerCase());
    expect(again.seal?.mlkemPublicKey.length).toBe(1568);
    expect(listIdentities(dir).length).toBe(5);
  });

  it("never exposes the mnemonic in the public view", () => {
    expect(JSON.stringify(describeIdentity(keepers[0]!))).not.toMatch(/mnemonic|private|secret/i);
  });

  it("rejects bad names and unknown roles", async () => {
    await expect(createIdentity("keeper", "../evil", dir)).rejects.toThrow();
    await expect(createIdentity("admin" as never, "x", dir)).rejects.toThrow();
  });
});

describe("recipient cards (spec §9.2 assumption: KEM and EVM on the same account)", () => {
  it("a card signed by the unified account verifies for that account's qor1 address", () => {
    for (const k of keepers) {
      const card = makeCard(k, cfg as never);
      expect(card.address).toBe(k.cosmos);
      const recipient = verifyRecipientCard({
        card, chainId: "qorechain-diana", address: k.cosmos,
        pqPublicKey: k.account.pqc.publicKey, mlkemPublicKey: k.seal!.mlkemPublicKey,
      });
      expect(recipient.x25519PublicKey).toEqual(k.seal!.x25519PublicKey);
    }
  });

  it("fails for another account, another KEM key, or a tampered card", () => {
    const [a, b] = keepers;
    const card = makeCard(a!, cfg as never);
    const base = { card, chainId: "qorechain-diana", pqPublicKey: a!.account.pqc.publicKey, mlkemPublicKey: a!.seal!.mlkemPublicKey };
    expect(() => verifyRecipientCard({ ...base, address: b!.cosmos })).toThrow();
    expect(() => verifyRecipientCard({ ...base, mlkemPublicKey: b!.seal!.mlkemPublicKey })).toThrow();
    expect(() => verifyRecipientCard({ ...base, pqPublicKey: b!.account.pqc.publicKey })).toThrow();
    expect(() => verifyRecipientCard({ ...base, card: { ...card, x25519PublicKey: Buffer.from(b!.seal!.x25519PublicKey).toString("hex") } })).toThrow();
  });

  it("kemKeyHash is keccak256 of the 1568-byte key", () => {
    expect(kemKeyHash(keepers[0]!.seal!.mlkemPublicKey)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("share envelopes (spec §5.5)", () => {
  const planId = planIdOf("0x00000000000000000000000000000000000000c0", `0x${"77".repeat(32)}`);

  it("each keeper opens only its own envelope; size is 1,786 bytes", async () => {
    const shares = await splitKey(new Uint8Array(32).fill(7), 5, 3);
    const recipients = keepers.map((k) =>
      verifyRecipientCard({
        card: makeCard(k, cfg as never), chainId: "qorechain-diana", address: k.cosmos,
        pqPublicKey: k.account.pqc.publicKey, mlkemPublicKey: k.seal!.mlkemPublicKey,
      }),
    );
    const envelopes = shares.map((share, idx) => sealShare({ recipient: recipients[idx]!, planId, idx, share, chainId: "qorechain-diana" }));
    expect(SHARE_ENVELOPE_BYTES).toBe(1786);
    envelopes.forEach((e) => expect(e.length).toBe(1786));
    envelopes.forEach((env, idx) => {
      keepers.forEach((k, j) => {
        const run = () => openShareEnvelope({
          keys: k.seal!, envelope: env, planId, idx, commitment: shareCommitment(planId, idx, shares[idx]!), chainId: "qorechain-diana",
        });
        if (j === idx) expect(Buffer.from(run().share).equals(Buffer.from(shares[idx]!))).toBe(true);
        else expect(run).toThrow();
      });
    });
  });

  it("refuses a tampered envelope, the wrong plan, index or commitment", async () => {
    const [share] = await splitKey(new Uint8Array(32).fill(9), 5, 3);
    const k = keepers[0]!;
    const recipient = { mlkemPublicKey: k.seal!.mlkemPublicKey, x25519PublicKey: k.seal!.x25519PublicKey };
    const env = sealShare({ recipient, planId, idx: 0, share: share!, chainId: "qorechain-diana" });
    const tampered = env.slice();
    tampered[tampered.length - 1]! ^= 1;
    const args = { keys: k.seal!, planId, idx: 0, chainId: "qorechain-diana" };
    expect(() => openShareEnvelope({ ...args, envelope: tampered })).toThrow();
    expect(() => openShareEnvelope({ ...args, envelope: env, planId: `0x${"00".repeat(32)}` })).toThrow(/another plan/);
    expect(() => openShareEnvelope({ ...args, envelope: env, idx: 1 })).toThrow(/index/);
    expect(() => openShareEnvelope({ ...args, envelope: env, commitment: `0x${"11".repeat(32)}` })).toThrow(/commitment/);
    expect(() => open({ chainId: "qorechain-vladi", purpose: SHARE_PURPOSE, envelope: env, keys: k.seal! })).toThrow();
  });

  it("refuses to seal without an X25519 key (no silent mlkem fallback)", () => {
    expect(() => sealShare({ recipient: { mlkemPublicKey: keepers[0]!.seal!.mlkemPublicKey }, planId, idx: 0, share: new Uint8Array(33) })).toThrow(/hybrid/);
  });
});

describe("owner signatures (spec §5.6)", () => {
  it("ML-DSA-87 signs the owner message: 4,627 bytes, fits the precompile input limit", async () => {
    const owner = await createIdentity("owner", "main", dir);
    const m = ownerMessage({ action: "PANIC", chainId: 9800n, verifier: "0x00000000000000000000000000000000000000aa", id: `0x${"12".repeat(32)}`, nonce: 0n });
    const sig = pqSign(owner, m);
    const sigBytes = hexToBytesStrict(sig);
    expect(sigBytes.length).toBe(4627);
    expect(pqcVerify(owner.account.pqc.publicKey, hexToBytesStrict(m), sigBytes)).toBe(true);
    // pqcVerify(bytes pubkey, bytes sig, bytes msg): selector + 3 offsets + 3 lengths + padded data
    const pad = (n: number) => Math.ceil(n / 32) * 32;
    const calldata = 4 + 6 * 32 + pad(2592) + pad(4627) + pad((m.length - 2) / 2);
    expect(calldata).toBeLessThan(16_384);
  });
});

describe("window sizing", () => {
  it("maxValue covers fees plus the value sent (e.g. a 10 QOR bond)", () => {
    const fees = windowMaxValue({ targets: [], maxTxs: 10n });
    const withBond = windowMaxValue({ targets: [], maxTxs: 10n, valueWei: 10n * 10n ** 18n });
    expect(withBond - fees).toBe(10_000_000n);
  });
});

describe("native message encoding", () => {
  it("MsgRegisterKEMKey keeps its sender and 1568-byte key through the signer's registry", async () => {
    const { qorechainRegistry } = await import("@qorechain/sdk");
    const { registerKemKeyMsg } = await import("../src/index.js");
    const k = keepers[0]!;
    const m = registerKemKeyMsg(k);
    expect(m.typeUrl).toBe("/qorechain.pqc.v1.MsgRegisterKEMKey");
    const registry = qorechainRegistry();
    const any = registry.encodeAsAny(m);
    const decoded = registry.decode(any) as { sender: string; algorithmId: number; publicKey: Uint8Array };
    expect(decoded.sender).toBe(k.cosmos);
    expect(decoded.algorithmId).toBe(2);
    expect(decoded.publicKey.length).toBe(1568);
  });
});

import { gasWithHeadroom } from "../src/evm.js";
describe("gas headroom", () => {
  it("adds 1.5x + 60k and caps at the window limit", () => {
    expect(gasWithHeadroom(78_000n, 1_000_000n)).toBe(177_000n);
    expect(gasWithHeadroom(900_000n, 1_000_000n)).toBe(1_000_000n);
  });
});
