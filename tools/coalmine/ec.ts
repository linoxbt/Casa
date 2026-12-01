// Short-Weierstrass arithmetic for Coalmine rungs: y^2 = x^3 + a·x + b over F_p.
// Same affine formulas as contracts/src/lib/ModArith.sol. Inverses use the extended Euclidean
// algorithm (faster than Fermat in JS); a modular inverse is unique, so the results are identical.
import { readFileSync } from "node:fs";

export interface Curve {
  p: bigint;
  a: bigint;
  b: bigint;
  n: bigint;
  gx: bigint;
  gy: bigint;
  bits: number;
}

/** null is the point at infinity. */
export type Point = readonly [bigint, bigint] | null;

export function loadCurve(path: string): Curve {
  const j = JSON.parse(readFileSync(path, "utf8"));
  return {
    p: BigInt(j.p), a: BigInt(j.a), b: BigInt(j.b), n: BigInt(j.n),
    gx: BigInt(j.Gx), gy: BigInt(j.Gy), bits: Number(j.bits),
  };
}

export const mod = (x: bigint, p: bigint): bigint => ((x % p) + p) % p;

export function inv(x: bigint, p: bigint): bigint {
  let [r0, r1] = [mod(x, p), p];
  let [s0, s1] = [1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  if (r0 !== 1n) throw new Error("not invertible");
  return mod(s0, p);
}

export function onCurve(c: Curve, P: Point): boolean {
  if (P === null) return true;
  const [x, y] = P;
  return x < c.p && y < c.p && mod(y * y - (x * x * x + c.a * x + c.b), c.p) === 0n;
}

export function neg(c: Curve, P: Point): Point {
  return P === null ? null : [P[0], mod(-P[1], c.p)];
}

/** Mirrors ModArith.add. */
export function add(c: Curve, P: Point, Q: Point): Point {
  if (P === null) return Q;
  if (Q === null) return P;
  const { p, a } = c;
  let lambda: bigint;
  if (P[0] === Q[0]) {
    if (mod(P[1] + Q[1], p) === 0n) return null;
    lambda = mod((3n * P[0] * P[0] + a) * inv(2n * P[1], p), p);
  } else {
    lambda = mod((Q[1] - P[1]) * inv(Q[0] - P[0], p), p);
  }
  const x3 = mod(lambda * lambda - P[0] - Q[0], p);
  const y3 = mod(lambda * (P[0] - x3) - P[1], p);
  return [x3, y3];
}

/** Mirrors ModArith.mul (left-to-right double-and-add). */
export function mul(c: Curve, k: bigint, G: Point): Point {
  let R: Point = null;
  for (let i = BigInt(k.toString(2).length) - 1n; i >= 0n; i--) {
    R = add(c, R, R);
    if ((k >> i) & 1n) R = add(c, R, G);
  }
  return R;
}

export const generator = (c: Curve): Point => [c.gx, c.gy];
