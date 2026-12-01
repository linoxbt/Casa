import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import {
  combineShares,
  decodeSharePlaintext,
  encodeSharePlaintext,
  openBundle,
  sealBundle,
  splitKey,
} from "../src/index.js";
import { PLAN_ID, sampleBundle } from "./fixtures.js";

function subsets<T>(xs: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (xs.length < k) return [];
  const [h, ...t] = xs;
  return [...subsets(t, k - 1).map((s) => [h!, ...s]), ...subsets(t, k)];
}

describe("K1: Shamir 3-of-5", () => {
  it("any 3 of 5 shares rebuild K and open the bundle", async () => {
    const { key, ciphertext } = sealBundle(sampleBundle());
    const shares = await splitKey(key, 5, 3);
    expect(shares.every((s) => s.length === 33)).toBe(true);
    const triples = subsets([0, 1, 2, 3, 4], 3);
    expect(triples.length).toBe(10);
    for (const t of triples) {
      const k = await combineShares(t.map((i) => shares[i]!));
      expect(Buffer.from(k).equals(Buffer.from(key))).toBe(true);
      expect(openBundle(ciphertext, k, PLAN_ID).planId).toBe(PLAN_ID);
    }
  });

  it("no 2 of 5 shares rebuild K", async () => {
    const { key, ciphertext } = sealBundle(sampleBundle());
    const shares = await splitKey(key, 5, 3);
    for (const p of subsets([0, 1, 2, 3, 4], 2)) {
      const k = await combineShares(p.map((i) => shares[i]!));
      expect(Buffer.from(k).equals(Buffer.from(key))).toBe(false);
      expect(() => openBundle(ciphertext, k, PLAN_ID)).toThrow();
    }
  });

  it("rejects bad parameters", async () => {
    const key = new Uint8Array(randomBytes(32));
    await expect(splitKey(key, 5, 1)).rejects.toThrow();
    await expect(splitKey(key, 3, 4)).rejects.toThrow();
    await expect(splitKey(key, 10, 3)).rejects.toThrow();
    await expect(splitKey(key.subarray(0, 31), 5, 3)).rejects.toThrow();
  });
});

describe("share plaintext", () => {
  it("is 66 bytes and round-trips", () => {
    const share = new Uint8Array(randomBytes(33));
    const pt = encodeSharePlaintext(PLAN_ID, 4, share);
    expect(pt.length).toBe(66);
    const d = decodeSharePlaintext(pt);
    expect(d.planId).toBe(PLAN_ID);
    expect(d.idx).toBe(4);
    expect(Buffer.from(d.share).equals(Buffer.from(share))).toBe(true);
  });
  it("rejects wrong lengths", () => {
    expect(() => encodeSharePlaintext(PLAN_ID, 0, new Uint8Array(32))).toThrow();
    expect(() => decodeSharePlaintext(new Uint8Array(65))).toThrow();
  });
});
