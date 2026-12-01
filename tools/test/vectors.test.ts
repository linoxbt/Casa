import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { hexToBytes, type Hex } from "viem";
import { outputsCommitment, ownerMessage, planIdOf, shareCommitment, type OwnerAction } from "@casa/core";
import { generator, loadCurve, mul, onCurve } from "../coalmine/ec.js";
import { solve } from "../coalmine/solve.js";

const vectorsPath = new URL("../../contracts/test/vectors.json", import.meta.url);
const v = JSON.parse(readFileSync(vectorsPath, "utf8"));

describe("V1/V2: @casa/core reproduces contracts/test/vectors.json", () => {
  it("ownerMessage", () => {
    for (const x of v.ownerMessage) {
      const got = ownerMessage({
        action: x.action as OwnerAction,
        chainId: BigInt(x.chainId),
        verifier: x.verifier,
        id: x.id,
        nonce: BigInt(x.nonce),
      });
      expect(got).toBe(x.expected);
    }
  });
  it("planId", () => {
    for (const x of v.planId) expect(planIdOf(x.owner, x.salt)).toBe(x.expected);
  });
  it("shareCommitment", () => {
    for (const x of v.shareCommitment) expect(shareCommitment(x.planId, x.idx, hexToBytes(x.share))).toBe(x.expected);
  });
  it("outputsCommitment", () => {
    for (const x of v.outputsCommitment) {
      const outs = x.outputs.map((o: { script: Hex; value: string }) => ({ script: o.script, value: BigInt(o.value) }));
      expect(outputsCommitment(outs)).toBe(x.expected);
    }
  });
});

describe("V3 and the Coalmine tools", () => {
  it("ec.ts reproduces the scalarMul vectors", () => {
    for (const x of v.scalarMul) {
      const c = { p: BigInt(x.p), a: BigInt(x.a), b: BigInt(x.b), n: BigInt(x.n), gx: BigInt(x.gx), gy: BigInt(x.gy), bits: 0 };
      expect(mul(c, BigInt(x.d), generator(c))).toEqual([BigInt(x.expectedX), BigInt(x.expectedY)]);
    }
  });

  it("rung-40.json: G on curve, prime order n", () => {
    const c = loadCurve(new URL("../coalmine/rung-40.json", import.meta.url).pathname);
    expect(onCurve(c, generator(c))).toBe(true);
    expect(mul(c, c.n, generator(c))).toBeNull();
    expect(c.p % 4n).toBe(3n);
  });

  it("gen_curve.py is deterministic and matches rung-40.json", () => {
    const committed = JSON.parse(readFileSync(new URL("../coalmine/rung-40.json", import.meta.url), "utf8"));
    const out = new URL("../../node_modules/.cache-rung-40.json", import.meta.url).pathname;
    execFileSync("python3", [new URL("../coalmine/gen_curve.py", import.meta.url).pathname, "--out", out], { stdio: "pipe" });
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual(committed);
  });

  it("solver finds d on the test curve", () => {
    const c = loadCurve(new URL("../coalmine/vectors/test-10007.json", import.meta.url).pathname);
    for (const d of [1n, 2n, 4925n, 8462n, c.n - 1n]) {
      expect(solve(c, mul(c, d, generator(c))).d).toBe(d);
    }
  });
});
