#!/usr/bin/env python3
"""V3 in Python: recompute every scalarMul vector in contracts/test/vectors.json with PARI/GP
(an implementation independent of ModArith.sol and tools/coalmine/ec.ts), and re-check the
40-bit rung parameters. Exits non-zero on any mismatch.

    python3 tools/coalmine/check_vectors.py
"""
import json
import os
import sys

import cypari2

pari = cypari2.Pari()
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")

with open(os.path.join(root, "contracts", "test", "vectors.json")) as f:
    vectors = json.load(f)

bad = 0
for v in vectors["scalarMul"]:
    p, a, b = int(v["p"]), int(v["a"]), int(v["b"])
    E = pari.ellinit([a, b], p)
    R = pari.ellmul(E, [int(v["gx"]), int(v["gy"])], int(v["d"]))
    got = (int(pari.lift(R[0])), int(pari.lift(R[1])))
    want = (int(v["expectedX"]), int(v["expectedY"]))
    ok = got == want
    bad += not ok
    print(f"{'ok ' if ok else 'BAD'} {v['curve']} d={v['d']}")

with open(os.path.join(root, "tools", "coalmine", "rung-40.json")) as f:
    r = json.load(f)
p, a, b, n = (int(r[k]) for k in ("p", "a", "b", "n"))
E = pari.ellinit([a, b], p)
checks = {
    "n is the curve order": int(pari.ellcard(E)) == n,
    "n is prime": bool(pari.isprime(n)),
    "p = 3 mod 4, 40 bits": p % 4 == 3 and p.bit_length() == 40,
    "G on curve": bool(pari.ellisoncurve(E, [int(r["Gx"]), int(r["Gy"])])),
}
for name, ok in checks.items():
    bad += not ok
    print(f"{'ok ' if ok else 'BAD'} rung-40: {name}")
sys.exit(1 if bad else 0)
