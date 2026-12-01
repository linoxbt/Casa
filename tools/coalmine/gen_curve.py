#!/usr/bin/env python3
"""Coalmine curve generation (Casa spec v1.1 §11.1, v1.2 output format).

Deterministic: anyone re-running this script with the same seed and bits gets identical
parameters. Requires Python 3.11+ and cypari2 (PARI/GP).

    python3 tools/coalmine/gen_curve.py                     # 40 bits -> tools/coalmine/rung-40.json
    python3 tools/coalmine/gen_curve.py --bits 48 --out x.json

Encoding choices, made here so the result is reproducible:
  * SHAKE256 outputs are 32 bytes for p and G, 64 bytes for (a, b), read big-endian.
  * ctr is appended as its ASCII decimal string.
  * a = first 32 bytes mod p, b = last 32 bytes mod p.
  * p is the first prime >= (h mod 2^(bits-1)) + 2^(bits-1) with p = 3 (mod 4); a candidate
    that reaches 2^bits is skipped (move to the next ctr).
Accepted curves: non-singular, prime order N != p, and p^k mod N != 1 for k = 1..20
(not anomalous, not MOV-weak). Cofactor 1, so any finite point generates the group.
G is hashed to the curve by try-and-increment, taking the even square root.
"""
import argparse
import hashlib
import json
import os
import sys

import cypari2

pari = cypari2.Pari()


def shake(data: bytes, n: int) -> int:
    return int.from_bytes(hashlib.shake_256(data).digest(n), "big")


def next_prime_3mod4(start: int) -> int:
    q = start
    while not (q % 4 == 3 and pari.isprime(q)):
        q += 1
    return q


def generate(bits: int, seed: bytes):
    lo = 1 << (bits - 1)
    ctr = 0
    while True:
        c = str(ctr).encode()
        p = next_prime_3mod4((shake(seed + b"|p|" + c, 32) % lo) + lo)
        if p >= (1 << bits):
            ctr += 1
            continue
        ab = hashlib.shake_256(seed + b"|ab|" + c).digest(64)
        a = int.from_bytes(ab[:32], "big") % p
        b = int.from_bytes(ab[32:], "big") % p
        if (4 * a**3 + 27 * b**2) % p == 0:
            ctr += 1
            continue
        E = pari.ellinit([a, b], p)
        N = int(pari.ellcard(E))
        if pari.isprime(N) and N != p and all(pow(p, k, N) != 1 for k in range(1, 21)):
            return ctr, p, a, b, N, E
        ctr += 1


def hash_to_curve(seed: bytes, p: int, a: int, b: int):
    h = shake(seed + b"|G|", 32)
    for i in range(1000):
        x = (h + i) % p
        r = (x**3 + a * x + b) % p
        if r != 0 and pow(r, (p - 1) // 2, p) == 1:
            y = pow(r, (p + 1) // 4, p)
            if y & 1:
                y = p - y
            return x, y
    raise RuntimeError("no point found")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bits", type=int, default=40)
    ap.add_argument("--seed", default="casa-coalmine-v1")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    here = os.path.dirname(os.path.abspath(__file__))
    out = args.out or os.path.join(here, f"rung-{args.bits}.json")

    seed = args.seed.encode()
    ctr, p, a, b, N, E = generate(args.bits, seed)
    gx, gy = hash_to_curve(seed, p, a, b)
    assert (gy * gy - (gx**3 + a * gx + b)) % p == 0, "G not on curve"
    assert pari.ellmul(E, [gx, gy], N) == pari("[0]"), "N*G != O"
    assert p.bit_length() == args.bits and p % 4 == 3

    with open(os.path.abspath(__file__), "rb") as f:
        script_sha = hashlib.sha256(f.read()).hexdigest()
    doc = {
        "bits": args.bits,
        "p": str(p), "a": str(a), "b": str(b), "n": str(N), "Gx": str(gx), "Gy": str(gy),
        "seed": args.seed, "ctr": ctr, "script_sha256": script_sha,
    }
    with open(out, "w") as f:
        json.dump(doc, f, indent=2)
        f.write("\n")
    print(json.dumps(doc, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
