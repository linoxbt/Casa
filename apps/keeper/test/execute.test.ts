import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlreadyMovedError, MempoolConflictError, type SpendCheck, type Utxo } from "@casa/btc";
import { executeEvacuation, type ExecDeps } from "../src/execute.js";
import { loadState, reconcileAction, saveStateAtomic, type KeeperState } from "../src/state.js";

const user = [{ txid: "aa".repeat(32), vout: 0 }, { txid: "aa".repeat(32), vout: 1 }];
const fee = (n: number, value = 50_000n): Utxo => ({ txid: n.toString(16).padStart(64, "0"), vout: 0, value, script: "0x0014" as `0x${string}` });
const unspentBoth = { unspent: [true, true], result: { kind: "unspent" } as SpendCheck };

function deps(over: Partial<ExecDeps> = {}): ExecDeps & { finalize: ReturnType<typeof vi.fn> } {
  return {
    userOutpoints: user,
    checkSourceSpends: vi.fn(async () => unspentBoth),
    feeUtxos: vi.fn(async () => [fee(1), fee(2)]),
    finalize: vi.fn((_u: boolean[], f: Utxo) => ({ txHex: "0x00" as const, txid: `tx-with-${f.txid.slice(-1)}` })),
    broadcast: vi.fn(async () => "b1".repeat(32)),
    classifyMissingInputs: vi.fn(async () => "unknown" as const),
    ...over,
  } as never;
}

describe("executeEvacuation (§7.4, §9.5)", () => {
  it("broadcasts with the best fee UTXO", async () => {
    const d = deps();
    expect(await executeEvacuation(d)).toMatchObject({ kind: "broadcast", txid: "b1".repeat(32), feeUtxo: fee(1) });
  });

  it("missing inputs caused by the keeper's own fee UTXO: retries with another fee UTXO, never 'already-moved'", async () => {
    let n = 0;
    const d = deps({
      broadcast: vi.fn(async () => { if (n++ === 0) throw new AlreadyMovedError("bad-txns-inputs-missingorspent"); return "b2".repeat(32); }),
      classifyMissingInputs: vi.fn(async () => "fee" as const),
    });
    const out = await executeEvacuation(d);
    expect(out).toMatchObject({ kind: "broadcast", feeUtxo: fee(2) });
    expect(d.finalize.mock.calls.map((c) => (c[1] as Utxo).txid)).toEqual([fee(1).txid, fee(2).txid]);
  });

  it("missing inputs because the source moved honestly: already-moved", async () => {
    const spends = vi.fn()
      .mockResolvedValueOnce(unspentBoth)
      .mockResolvedValue({ unspent: [false, false], result: { kind: "evacuated", txids: ["e1".repeat(32)] } });
    const d = deps({
      checkSourceSpends: spends,
      broadcast: vi.fn(async () => { throw new AlreadyMovedError("missing inputs"); }),
      classifyMissingInputs: vi.fn(async () => "user" as const),
    });
    expect(await executeEvacuation(d)).toEqual({ kind: "already-moved", txids: ["e1".repeat(32)] });
  });

  it("the source was swept to other outputs: spent-elsewhere with the spending txid, and an alert", async () => {
    const onAlert = vi.fn();
    const d = deps({ checkSourceSpends: vi.fn(async () => ({ unspent: [false, false], result: { kind: "spent-elsewhere", txid: "77".repeat(32) } as SpendCheck })), onAlert });
    expect(await executeEvacuation(d)).toEqual({ kind: "spent-elsewhere", txid: "77".repeat(32) });
    expect(onAlert).toHaveBeenCalledWith("77".repeat(32));
    expect(d.broadcast).not.toHaveBeenCalled();
  });

  it("a partial theft still evacuates what is left, and carries the alert", async () => {
    const onAlert = vi.fn();
    const d = deps({ checkSourceSpends: vi.fn(async () => ({ unspent: [false, true], result: { kind: "spent-elsewhere", txid: "77".repeat(32) } as SpendCheck })), onAlert });
    expect(await executeEvacuation(d)).toMatchObject({ kind: "broadcast", alert: "77".repeat(32) });
    expect(d.finalize.mock.calls[0]![0]).toEqual([false, true]);
    expect(onAlert).toHaveBeenCalledTimes(1);
  });

  it("a mempool conflict is inspected: a conflicting sweep is reported as spent-elsewhere", async () => {
    const spends = vi.fn()
      .mockResolvedValueOnce(unspentBoth)
      .mockResolvedValue({ unspent: [false, false], result: { kind: "spent-elsewhere", txid: "66".repeat(32) } });
    const d = deps({ checkSourceSpends: spends, broadcast: vi.fn(async () => { throw new MempoolConflictError("txn-mempool-conflict"); }) });
    expect(await executeEvacuation(d)).toEqual({ kind: "spent-elsewhere", txid: "66".repeat(32) });
  });

  it("everything looks unspent after missing inputs: retry later; no fee UTXO at all: no-fee-utxo", async () => {
    const d = deps({ broadcast: vi.fn(async () => { throw new AlreadyMovedError("missing inputs"); }) });
    expect((await executeEvacuation(d)).kind).toBe("retry-later");
    expect(await executeEvacuation(deps({ feeUtxos: vi.fn(async () => []) }))).toEqual({ kind: "no-fee-utxo" });
  });
});

describe("keeper state", () => {
  it("is written atomically (temp file + rename) and reloads", () => {
    const dir = mkdtempSync(join(tmpdir(), "casa-ks-"));
    const path = join(dir, "state", "keeper-k1.json");
    const s: KeeperState = { lastProcessedBlock: "42", plans: { "0x01": { idx: 1, sealedBlock: "40", acked: true } } };
    saveStateAtomic(path, s);
    s.lastProcessedBlock = "43";
    saveStateAtomic(path, s);
    expect(readdirSync(join(dir, "state"))).toEqual(["keeper-k1.json"]); // no temp file left behind
    expect(JSON.parse(readFileSync(path, "utf8")).lastProcessedBlock).toBe("43");
    expect(loadState(path, () => ({ lastProcessedBlock: "0", plans: {} })).plans["0x01"]!.acked).toBe(true);
    expect(loadState(join(dir, "missing.json"), () => ({ lastProcessedBlock: "7", plans: {} })).lastProcessedBlock).toBe("7");
  });

  it("reconcile re-arms unposted triggers, unexecuted or unreported releases, and drops ended plans", () => {
    const base = { idx: 0, sealedBlock: "1", acked: true };
    expect(reconcileAction({ ...base }, "TRIGGERED")).toBe("trigger");
    expect(reconcileAction({ ...base, posted: true }, "TRIGGERED")).toBeNull();
    expect(reconcileAction({ ...base, acked: false }, "TRIGGERED")).toBeNull();
    expect(reconcileAction({ ...base, posted: true }, "RELEASED")).toBe("release");
    expect(reconcileAction({ ...base, executed: "ab".repeat(32) }, "RELEASED")).toBe("release");
    expect(reconcileAction({ ...base, executed: "ab".repeat(32), reported: true }, "RELEASED")).toBeNull();
    expect(reconcileAction({ ...base, executed: "already-moved" }, "RELEASED")).toBeNull();
    expect(reconcileAction({ ...base, executed: `spent-elsewhere:${"ab".repeat(32)}` }, "RELEASED")).toBeNull();
    expect(reconcileAction({ ...base }, "CANCELLED")).toBe("drop");
    expect(reconcileAction({ ...base, dropped: true }, "TRIGGERED")).toBeNull();
  });
});
