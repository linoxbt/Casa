import { describe, expect, it } from "vitest";
import {
  bundleAad,
  canonicalJson,
  decodeBundle,
  encodeBundle,
  openBundle,
  sealBundle,
  bundleHashOf,
} from "../src/index.js";
import { OTHER_PLAN, PLAN_ID, sampleBundle } from "./fixtures.js";

describe("canonical JSON", () => {
  it("sorts keys and drops whitespace", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 3n, c: "x" }] })).toBe('{"a":[2,{"c":"x","d":3}],"b":1}');
  });
  it("rejects non-integers and unsafe bigints", () => {
    expect(() => canonicalJson(1.5)).toThrow();
    expect(() => canonicalJson(2n ** 60n)).toThrow();
  });
  it("encodes the bundle with sorted keys", () => {
    const text = new TextDecoder().decode(encodeBundle(sampleBundle()));
    expect(text.startsWith('{"btc":{"createdAt":1764280000,"harbor":')).toBe(true);
    expect(text).not.toMatch(/\s/);
  });
});

describe("K1: bundle round trip", () => {
  it("decode(encode(b)) == b", () => {
    const b = sampleBundle();
    expect(decodeBundle(encodeBundle(b))).toEqual(b);
  });

  it("rejects non-canonical or extended JSON", () => {
    const text = new TextDecoder().decode(encodeBundle(sampleBundle()));
    expect(() => decodeBundle(new TextEncoder().encode(text.replace("{", "{ ")))).toThrow(/canonical/);
    const extra = text.replace('{"btc"', '{"aaa":1,"btc"');
    expect(() => decodeBundle(new TextEncoder().encode(extra))).toThrow(/canonical/);
    const v2 = text.replace("casa-bundle-v1", "casa-bundle-v2");
    expect(() => decodeBundle(new TextEncoder().encode(v2))).toThrow(/version/);
  });

  it("seal then open returns the same bundle", () => {
    const b = sampleBundle();
    const { key, ciphertext, bundleHash } = sealBundle(b);
    expect(key.length).toBe(32);
    expect(bundleHash).toBe(bundleHashOf(ciphertext));
    expect(openBundle(ciphertext, key, PLAN_ID)).toEqual(b);
  });

  it("uses a fresh key and nonce each time", () => {
    const a = sealBundle(sampleBundle());
    const b = sealBundle(sampleBundle());
    expect(a.bundleHash).not.toBe(b.bundleHash);
    expect(Buffer.from(a.key).equals(Buffer.from(b.key))).toBe(false);
  });

  it("fails with the wrong planId (AAD)", () => {
    const { key, ciphertext } = sealBundle(sampleBundle());
    expect(() => openBundle(ciphertext, key, OTHER_PLAN)).toThrow();
  });

  it("fails with the wrong chain (AAD)", () => {
    const { key, ciphertext } = sealBundle(sampleBundle());
    expect(() => openBundle(ciphertext, key, PLAN_ID, "qorechain-vladi")).toThrow();
  });

  it("fails with the wrong key or a flipped bit", () => {
    const { key, ciphertext } = sealBundle(sampleBundle());
    const wrong = key.slice();
    wrong[0]! ^= 1;
    expect(() => openBundle(ciphertext, wrong, PLAN_ID)).toThrow();
    const tampered = ciphertext.slice();
    tampered[tampered.length - 1]! ^= 1;
    expect(() => openBundle(tampered, key, PLAN_ID)).toThrow();
  });

  it("rejects a bundle sealed for another plan even with matching AAD", () => {
    // Sealed with OTHER_PLAN's AAD but claiming PLAN_ID inside: the planId check catches it.
    const b = sampleBundle(PLAN_ID);
    const { key, ciphertext } = sealBundle({ ...b, planId: OTHER_PLAN });
    expect(() => openBundle(ciphertext, key, PLAN_ID)).toThrow();
  });

  it("builds the AAD from the spec string", () => {
    expect(new TextDecoder().decode(bundleAad(PLAN_ID))).toBe(`CASA:v1:BUNDLE|qorechain-diana|${PLAN_ID}`);
  });
});

describe("bundle harbor rule", () => {
  it("requires a lowercase tb1q harbor and one P2WPKH script on every output", () => {
    const b = sampleBundle();
    expect(() => encodeBundle({ ...b, btc: { ...b.btc, harbor: "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c" } })).toThrow(/P2WPKH/);
    expect(() => encodeBundle({ ...b, btc: { ...b.btc, harbor: "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn" } })).toThrow(/P2WPKH/);
    const p2tr = `0x5120${"11".repeat(32)}` as const;
    expect(() => encodeBundle({ ...b, btc: { ...b.btc, outputs: [{ script: p2tr, value: 120000n }] } })).toThrow(/P2WPKH/);
    const two = { ...b, btc: { ...b.btc, prevouts: [...b.btc.prevouts, ...b.btc.prevouts], outputs: [...b.btc.outputs, { script: `0x0014${"33".repeat(20)}` as const, value: 1n }] } };
    expect(() => encodeBundle(two)).toThrow(/one harbor/);
  });
});
