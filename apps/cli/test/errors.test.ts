import { describe, expect, it } from "vitest";
import { ContractFunctionExecutionError, ContractFunctionRevertedError, HttpRequestError, encodeErrorResult } from "viem";
import { casaPlansAbi } from "@casa/core";
import { PqcKeyMissingError } from "@casa/qore";
import { EsploraError } from "@casa/btc";
import { AppError, toAppError } from "../src/errors.js";

const code = (e: unknown) => {
  const a = toAppError(e);
  return [a.code, a.status];
};

describe("toAppError", () => {
  it("passes AppErrors through with their HTTP status", () => {
    expect(code(new AppError("BAD_REQUEST", "x"))).toEqual(["BAD_REQUEST", 400]);
    expect(code(new AppError("UNAUTHORIZED", "x"))).toEqual(["UNAUTHORIZED", 401]);
    expect(code(new AppError("NOTHING_TO_REVOKE", "x"))).toEqual(["NOTHING_TO_REVOKE", 409]);
    expect(code(new AppError("MESSAGE_CHANGED", "x"))).toEqual(["MESSAGE_CHANGED", 409]);
    expect(code(new AppError("RATE_LIMITED", "x"))).toEqual(["RATE_LIMITED", 429]);
    expect(code(new AppError("BAD_REQUEST", "x", undefined, 413))).toEqual(["BAD_REQUEST", 413]);
  });

  it("maps PqcKeyMissingError by class", () => {
    expect(code(new PqcKeyMissingError("qor1… has no registered ML-DSA-87 key"))).toEqual(["PQC_KEY_MISSING", 409]);
  });

  it("maps the chain's exact window rejections", () => {
    expect(code(new Error("tx refused: EVM authorisation window exhausted"))).toEqual(["WINDOW_EXHAUSTED", 409]);
    expect(code({ message: "x", cause: { rawLog: "the window does not admit this transaction" } })).toEqual(["WINDOW_EXHAUSTED", 409]);
    expect(code({ codespace: "pqc", code: 27 })).toEqual(["WINDOW_EXHAUSTED", 409]);
    expect(code(new Error("sender has no registered post-quantum key"))).toEqual(["PQC_KEY_MISSING", 409]);
  });

  it("does not match loose words", () => {
    expect(code(new Error("the window is closed"))).toEqual(["INTERNAL", 500]);
    expect(code(new Error("generate rate failed"))).toEqual(["INTERNAL", 500]);
    expect(code(new Error("something reverted somewhere"))).toEqual(["INTERNAL", 500]);
  });

  it("maps decoded contract reverts with their error name", () => {
    const item = (casaPlansAbi as readonly any[]).find((x) => x.type === "error" && x.inputs.length === 0)!;
    const data = encodeErrorResult({ abi: casaPlansAbi, errorName: item.name } as never);
    const reverted = new ContractFunctionRevertedError({ abi: casaPlansAbi, data, functionName: "panic" });
    const wrapped = new ContractFunctionExecutionError(reverted, { abi: casaPlansAbi, functionName: "panic", args: [] });
    for (const e of [reverted, wrapped]) {
      const a = toAppError(e);
      expect(a.code).toBe("CONTRACT_REVERT");
      expect(a.detail).toEqual({ errorName: item.name });
    }
    expect(code(new Error(`panic reverted in 0x${"ab".repeat(32)}`))).toEqual(["CONTRACT_REVERT", 409]);
  });

  it("maps HTTP 429 to RATE_LIMITED", () => {
    expect(code(new EsploraError(429, "slow down", "/x"))).toEqual(["RATE_LIMITED", 429]);
    expect(code(new HttpRequestError({ url: "https://evm-testnet.qore.host", status: 429 }))).toEqual(["RATE_LIMITED", 429]);
    expect(code(new EsploraError(500, "oops", "/x"))).toEqual(["INTERNAL", 500]);
  });

  it("maps anything else to INTERNAL", () => {
    expect(code(new Error("boom"))).toEqual(["INTERNAL", 500]);
    expect(code("boom")).toEqual(["INTERNAL", 500]);
    expect(code(undefined)).toEqual(["INTERNAL", 500]);
  });
});
