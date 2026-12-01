// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ModArith
/// @notice Small prime-field and short-Weierstrass helpers for Coalmine rungs.
/// Works for any prime p < 2^255. Affine coordinates; inverses by Fermat.
/// This is challenge-verification code, not a protection: Casa never relies on it for security.
library ModArith {
    struct Point {
        uint256 x;
        uint256 y;
        bool inf; // point at infinity
    }

    function expmod(uint256 b, uint256 e, uint256 m) internal pure returns (uint256 r) {
        r = 1 % m;
        b = b % m;
        while (e > 0) {
            if (e & 1 == 1) r = mulmod(r, b, m);
            b = mulmod(b, b, m);
            e >>= 1;
        }
    }

    function inv(uint256 a, uint256 p) internal pure returns (uint256) {
        return expmod(a, p - 2, p);
    }

    /// Euler's criterion. Zero counts as a square.
    function isSquare(uint256 a, uint256 p) internal pure returns (bool) {
        a = a % p;
        return a == 0 || expmod(a, (p - 1) / 2, p) == 1;
    }

    /// Square root for p ≡ 3 (mod 4). Caller checks isSquare first.
    function sqrt3mod4(uint256 a, uint256 p) internal pure returns (uint256) {
        return expmod(a, (p + 1) / 4, p);
    }

    /// x^3 + a·x + b (mod p)
    function rhs(uint256 x, uint256 a, uint256 b, uint256 p) internal pure returns (uint256) {
        uint256 x3 = mulmod(mulmod(x, x, p), x, p);
        return addmod(addmod(x3, mulmod(a, x, p), p), b, p);
    }

    function onCurve(Point memory P, uint256 a, uint256 b, uint256 p) internal pure returns (bool) {
        if (P.inf) return true;
        if (P.x >= p || P.y >= p) return false;
        return mulmod(P.y, P.y, p) == rhs(P.x, a, b, p);
    }

    function add(Point memory P, Point memory Q, uint256 a, uint256 p) internal pure returns (Point memory R) {
        if (P.inf) return Q;
        if (Q.inf) return P;
        uint256 lambda;
        if (P.x == Q.x) {
            if (addmod(P.y, Q.y, p) == 0) return Point(0, 0, true); // P = -Q
            // doubling: (3x^2 + a) / 2y
            uint256 num = addmod(mulmod(3, mulmod(P.x, P.x, p), p), a, p);
            lambda = mulmod(num, inv(mulmod(2, P.y, p), p), p);
        } else {
            uint256 num = addmod(Q.y, p - P.y, p);
            uint256 den = addmod(Q.x, p - P.x, p);
            lambda = mulmod(num, inv(den, p), p);
        }
        uint256 x3 = addmod(mulmod(lambda, lambda, p), p - addmod(P.x, Q.x, p), p);
        uint256 y3 = addmod(mulmod(lambda, addmod(P.x, p - x3, p), p), p - P.y, p);
        R = Point(x3, y3, false);
    }

    /// Left-to-right double-and-add.
    function mul(uint256 k, Point memory G, uint256 a, uint256 p) internal pure returns (Point memory R) {
        R = Point(0, 0, true);
        for (uint256 i = 256; i > 0; i--) {
            R = add(R, R, a, p);
            if ((k >> (i - 1)) & 1 == 1) R = add(R, G, a, p);
        }
    }
}
