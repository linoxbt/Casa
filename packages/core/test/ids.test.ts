import { describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concat, keccak256, stringToHex, toHex, pad } from "viem";
import {
  outputsCommitment,
  ownerMessage,
  planIdOf,
  rungIdToBytes32,
  shareCommitment,
  triggerMask,
  triggerNames,
  type BtcOutput,
} from "../src/index.js";
import { PLAN_ID } from "./fixtures.js";

const PLANS = "0x00000000000000000000000000000000000000aa" as const;

describe("ownerMessage (V1 layout)", () => {
  it("matches the hand-built encodePacked layout", () => {
    const m = ownerMessage({ action: "PANIC", chainId: 9800n, verifier: PLANS, id: PLAN_ID, nonce: 7n });
    const expected = concat([
      stringToHex("CASA:v1:"),
      stringToHex("PANIC"),
      pad(toHex(9800n), { size: 32 }),
      PLANS,
      PLAN_ID,
      pad(toHex(7n), { size: 32 }),
    ]);
    expect(m).toBe(expected);
    expect((m.length - 2) / 2).toBe(8 + 5 + 32 + 20 + 32 + 32);
  });

  it("CLAIM uses bytes32(rungId) and the solution as nonce", () => {
    const m = ownerMessage({ action: "CLAIM", chainId: 9800n, verifier: PLANS, id: rungIdToBytes32(2n), nonce: 123n });
    expect(m.includes(pad(toHex(2n), { size: 32 }).slice(2))).toBe(true);
  });

  it("rejects unknown actions and bad ids", () => {
    expect(() => ownerMessage({ action: "STEAL" as never, chainId: 1n, verifier: PLANS, id: PLAN_ID, nonce: 0n })).toThrow();
    expect(() => ownerMessage({ action: "PANIC", chainId: 1n, verifier: PLANS, id: "0x12", nonce: 0n })).toThrow();
  });
});

describe("planIdOf / shareCommitment", () => {
  it("planIdOf is keccak(abi.encode(string, address, bytes32))", () => {
    // abi.encode("CASA:v1:PLAN", owner, salt): offset, owner, salt, length, padded string
    const owner = "0x00000000000000000000000000000000000000bb" as const;
    const enc = concat([
      pad(toHex(96n), { size: 32 }),
      pad(owner, { size: 32 }),
      PLAN_ID,
      pad(toHex(12n), { size: 32 }),
      pad(stringToHex("CASA:v1:PLAN"), { size: 32, dir: "right" }),
    ]);
    expect(planIdOf(owner, PLAN_ID)).toBe(keccak256(enc));
  });

  it("shareCommitment binds plan and index", () => {
    const share = new Uint8Array(33).fill(9);
    const c = shareCommitment(PLAN_ID, 2, share);
    expect(c).toBe(keccak256(concat([stringToHex("CASA:v1:SHARE"), PLAN_ID, "0x02", bytesToHex(share)])));
    expect(shareCommitment(PLAN_ID, 3, share)).not.toBe(c);
  });
});

describe("outputsCommitment", () => {
  it("matches the spec byte layout", () => {
    const script = "0x0014aabbccddeeff00112233445566778899aabbccdd" as const;
    const got = outputsCommitment([{ script, value: 120000n }]);
    const bytes = concat([
      stringToHex("CASA:v1:OUTPUTS"),
      "0x01",
      "0x0016",
      script,
      pad(toHex(120000n), { size: 8 }),
    ]);
    expect(got).toBe(bytesToHex(sha256(Buffer.from(bytes.slice(2), "hex"))));
  });

  it("changes when value, script or order changes", () => {
    const a: BtcOutput = { script: `0x0014${"11".repeat(20)}`, value: 1000n };
    const b: BtcOutput = { script: `0x0014${"22".repeat(20)}`, value: 2000n };
    const base = outputsCommitment([a, b]);
    expect(outputsCommitment([b, a])).not.toBe(base);
    expect(outputsCommitment([{ ...a, value: 1001n }, b])).not.toBe(base);
    expect(outputsCommitment([a])).not.toBe(base);
  });
});

describe("triggers", () => {
  it("round-trips the bitmask", () => {
    expect(triggerMask(["PANIC", "RUNG"])).toBe(5);
    expect(triggerNames(7)).toEqual(["PANIC", "HEARTBEAT", "RUNG"]);
  });
});

import { hexToBytesStrict } from "../src/index.js";
describe("hexToBytesStrict", () => {
  it("never echoes its input in the error (it carries shares and keys)", () => {
    const secret = "0xdeadbeefcafe1234zz";
    let msg = "";
    try { hexToBytesStrict(secret); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/not 0x-prefixed/);
    expect(msg).not.toContain("deadbeef");
    expect(hexToBytesStrict("0x0aFF")).toEqual(Uint8Array.of(10, 255));
  });
});
