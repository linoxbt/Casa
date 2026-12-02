import { describe, expect, it } from "vitest";
import { AppError } from "../src/errors.js";
import { optionalMessageHex, parseDuration, validatePlanRequest } from "../src/validate.js";

const ok = { keepers: ["k1", "k2", "k3", "k4", "k5"], threshold: 3, policy: "MONITOR", triggers: ["PANIC"], feeQor: "1.5" };
const reject = (b: unknown, re: RegExp) => {
  try {
    validatePlanRequest(b);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe("BAD_REQUEST");
    expect((err as AppError).status).toBe(400);
    expect((err as AppError).message).toMatch(re);
    return;
  }
  throw new Error("expected a BAD_REQUEST");
};

describe("validatePlanRequest", () => {
  it("accepts a well-formed request with defaults", () => {
    const v = validatePlanRequest(ok);
    expect(v).toMatchObject({ threshold: 3, policy: "MONITOR", triggers: ["PANIC"], rungId: 0, heartbeatSeconds: 604800, demo: false, iUnderstandOldTxIsLive: false });
  });

  it("rejects path traversal and other bad keeper names before any file access", () => {
    for (const k of ["../../etc/passwd", "k1/../k2", "..", "K1", "k1.json", "", "a".repeat(33), "k1\u0000"]) {
      reject({ ...ok, keepers: ["k1", "k2", k] }, /keepers\[2\] must match/);
    }
    reject({ ...ok, keepers: "k1,k2,k3" }, /keepers must be an array/);
    reject({ ...ok, keepers: ["k1", "k1", "k2"] }, /must not repeat/);
    reject({ ...ok, keepers: ["k1"], threshold: 2 }, /2 to 9/);
  });

  it("checks threshold, policy, triggers and fee", () => {
    reject({ ...ok, threshold: 1 }, /between 2 and 5/);
    reject({ ...ok, threshold: 6 }, /between 2 and 5/);
    reject({ ...ok, threshold: "3" }, /integer/);
    reject({ ...ok, threshold: 2.5 }, /integer/);
    reject({ ...ok, policy: "toString" }, /policy must be one of/);
    reject({ ...ok, policy: "ANY" }, /policy must be one of/);
    reject({ ...ok, triggers: [] }, /non-empty/);
    reject({ ...ok, triggers: ["PANIC", "NUKE"] }, /triggers\[1\]/);
    reject({ ...ok, triggers: ["PANIC", "PANIC"] }, /must not repeat/);
    reject({ ...ok, feeQor: 1.5 }, /decimal string/);
    reject({ ...ok, feeQor: "1e3" }, /decimal string/);
    reject({ ...ok, feeQor: "0" }, /greater than 0/);
    reject({ ...ok, feeQor: "0.000" }, /greater than 0/);
    expect(validatePlanRequest({ ...ok, policy: "preauth" }).policy).toBe("PRE_AUTHORIZED");
  });

  it("requires heartbeatSeconds ≥ 600 with HEARTBEAT and rungId ≥ 1 with RUNG", () => {
    reject({ ...ok, triggers: ["HEARTBEAT"] }, /heartbeatSeconds is required/);
    reject({ ...ok, triggers: ["HEARTBEAT"], heartbeatSeconds: 599 }, /at least 600/);
    reject({ ...ok, triggers: ["HEARTBEAT"], heartbeatSeconds: "600" }, /integer/);
    expect(validatePlanRequest({ ...ok, triggers: ["HEARTBEAT"], heartbeatSeconds: 600 }).heartbeatSeconds).toBe(600);
    reject({ ...ok, triggers: ["RUNG"] }, /rungId is required/);
    reject({ ...ok, triggers: ["RUNG"], rungId: 0 }, /at least 1/);
    reject({ ...ok, triggers: ["RUNG"], rungId: "x" }, /integer/);
    expect(validatePlanRequest({ ...ok, triggers: ["RUNG"], rungId: "2" }).rungId).toBe(2);
    expect(validatePlanRequest({ ...ok, rungId: "junk" }).rungId).toBe(0); // ignored without RUNG
  });

  it("sets demo only from an explicit demo: true, never from demoLabel", () => {
    expect(validatePlanRequest({ ...ok, policy: "PRE_AUTHORIZED", demoLabel: true }).demo).toBe(false);
    expect(validatePlanRequest({ ...ok, demo: true }).demo).toBe(true);
    reject({ ...ok, demo: "yes" }, /demo must be a boolean/);
  });

  it("rejects non-objects", () => {
    reject(null, /JSON object/);
    reject([ok], /JSON object/);
  });
});

describe("helpers", () => {
  it("parses durations", () => {
    expect(parseDuration("7d")).toBe(604800n);
    expect(parseDuration("600")).toBe(600n);
    expect(() => parseDuration("1w")).toThrow(AppError);
  });
  it("validates messageHex", () => {
    expect(optionalMessageHex(undefined)).toBeUndefined();
    expect(optionalMessageHex("0xabcd")).toBe("0xabcd");
    expect(() => optionalMessageHex("abcd")).toThrow(/messageHex/);
    expect(() => optionalMessageHex("0xabc")).toThrow(/messageHex/);
  });
});
