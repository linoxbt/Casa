// Coalmine solver: baby-step giant-step for d with d·G = P (spec §11.2).
//
//   pnpm --filter @casa/tools solve --rung coalmine/rung-40.json --target <Px>,<Py>
//   pnpm --filter @casa/tools solve --rung coalmine/rung-40.json --self-test   # random d, timed
//
// m = ceil(sqrt(n)). Baby steps j·G (j = 1..m) go into a Map keyed by x (a JS number: x < 2^53
// for rungs up to 52 bits). Giant steps walk Q_i = P − i·m·G; a hit on x means d = i·m ± j.
import { randomBytes } from "node:crypto";
import { add, generator, loadCurve, mul, neg, onCurve, type Curve, type Point } from "./ec.js";

function isqrtCeil(n: bigint): bigint {
  let x = BigInt(Math.ceil(Math.sqrt(Number(n))));
  while (x * x < n) x++;
  while ((x - 1n) * (x - 1n) >= n) x--;
  return x;
}

export function solve(c: Curve, P: Point): { d: bigint; ms: number } {
  if (P === null || !onCurve(c, P)) throw new Error("target is not a finite point on the curve");
  if (c.p >= 1n << 53n) throw new Error("this solver keys the table by x as a JS number: p must be < 2^53");
  const t0 = performance.now();
  const G = generator(c);
  const m = isqrtCeil(c.n);
  const baby = new Map<number, number>();
  let J: Point = null;
  for (let j = 1; BigInt(j) <= m; j++) {
    J = add(c, J, G);
    if (J === null) break;
    if (!baby.has(Number(J[0]))) baby.set(Number(J[0]), j);
  }
  const step = neg(c, mul(c, m, G));
  let Q: Point = P;
  for (let i = 0n; i <= m; i++) {
    if (Q === null) return { d: (i * m) % c.n, ms: performance.now() - t0 };
    const j = baby.get(Number(Q[0]));
    if (j !== undefined) {
      for (const d of [(i * m + BigInt(j)) % c.n, ((i * m - BigInt(j)) % c.n + c.n) % c.n]) {
        const R = mul(c, d, G);
        if (d !== 0n && R !== null && R[0] === P[0] && R[1] === P[1]) return { d, ms: performance.now() - t0 };
      }
    }
    Q = add(c, Q, step);
  }
  throw new Error("no solution found (is n the order of G?)");
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const c = loadCurve(arg("--rung") ?? new URL("./rung-40.json", import.meta.url).pathname);
  if (process.argv.includes("--self-test")) {
    const runs = Number(arg("--runs") ?? "3");
    for (let r = 0; r < runs; r++) {
      const d = (BigInt("0x" + randomBytes(16).toString("hex")) % (c.n - 1n)) + 1n;
      const P = mul(c, d, generator(c));
      const res = solve(c, P);
      if (res.d !== d) throw new Error(`solver returned ${res.d}, expected ${d}`);
      console.log(`${c.bits}-bit rung: solved d in ${(res.ms / 1000).toFixed(2)} s`);
    }
  } else {
    const target = arg("--target");
    if (!target) throw new Error("pass --target <Px>,<Py> or --self-test");
    const [x, y] = target.split(",").map((s) => BigInt(s.trim()));
    const res = solve(c, [x!, y!]);
    console.log(JSON.stringify({ d: res.d.toString(), seconds: +(res.ms / 1000).toFixed(2) }));
  }
}
