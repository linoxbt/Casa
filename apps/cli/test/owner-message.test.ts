import { describe, expect, it } from "vitest";
import { ownerMessage } from "@casa/core";
import { AppError } from "../src/errors.js";
import { ACTIONS, assertSameMessage, buildOwnerMessage, isActionName } from "../src/chain.js";

// Fixture: the deployed CasaPlans and the E1 plan id.
const casaPlans = "0x6AEF120985c23055b2E46698C28344ff57C27c6d" as const;
const planId = "0x8d2e69f4ce98ffd6c03e38638504c73055db301b53069d79ef25ec624365e072" as const;
const hex = (s: string) => Buffer.from(s, "utf8").toString("hex");
const u256 = (n: bigint) => n.toString(16).padStart(64, "0");

describe("owner message built locally", () => {
  it("equals @casa/core ownerMessage for every action", () => {
    for (const a of Object.keys(ACTIONS) as (keyof typeof ACTIONS)[]) {
      for (const nonce of [0n, 1n, 7n, 2n ** 64n]) {
        expect(buildOwnerMessage(a, planId, nonce, casaPlans)).toBe(
          ownerMessage({ action: ACTIONS[a], chainId: 9800n, verifier: casaPlans, id: planId, nonce }),
        );
      }
    }
  });

  it("matches the byte layout abi.encodePacked(\"CASA:v1:\", action, chainid, verifier, id, nonce)", () => {
    const expected = `0x${hex("CASA:v1:")}${hex("PANIC")}${u256(9800n)}${casaPlans.slice(2).toLowerCase()}${planId.slice(2)}${u256(3n)}`;
    expect(buildOwnerMessage("panic", planId, 3n, casaPlans).toLowerCase()).toBe(expected);
    // 8 + 5 + 32 + 20 + 32 + 32 bytes
    expect((expected.length - 2) / 2).toBe(129);
  });

  it("refuses a message that changed since it was shown", () => {
    const m = buildOwnerMessage("cancel", planId, 1n, casaPlans);
    expect(() => assertSameMessage(undefined, m)).not.toThrow();
    expect(() => assertSameMessage(m.toUpperCase().replace("0X", "0x") as `0x${string}`, m)).not.toThrow();
    const next = buildOwnerMessage("cancel", planId, 2n, casaPlans);
    try {
      assertSameMessage(m, next);
      throw new Error("expected MESSAGE_CHANGED");
    } catch (err) {
      expect((err as AppError).code).toBe("MESSAGE_CHANGED");
      expect((err as AppError).status).toBe(409);
    }
  });

  it("looks actions up with Object.hasOwn only", () => {
    expect(isActionName("panic")).toBe(true);
    for (const a of ["constructor", "toString", "__proto__", "hasOwnProperty", "revoke", "message"]) expect(isActionName(a)).toBe(false);
  });
});
