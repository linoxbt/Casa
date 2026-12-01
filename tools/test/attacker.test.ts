import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { Transaction } from "bitcoinjs-lib";
import { ECPair, p2wpkhScript, scriptToAddress, toHex } from "@casa/btc";
import { demoEvent, sweepAttempt } from "../demo/attacker-core.js";

const key = ECPair.fromPrivateKey(createHash("sha256").update("exposed").digest());
const loot = scriptToAddress(p2wpkhScript(ECPair.fromPrivateKey(createHash("sha256").update("loot").digest()).publicKey))!;

describe("demo attacker", () => {
  it("reports an empty address when the evacuation already moved the coins", () => {
    expect(sweepAttempt({ utxos: [], key, to: loot, feeRateSatVb: 2 })).toEqual({ result: "address empty", utxos: 0 });
  });

  it("builds a SIGHASH_ALL sweep of everything left otherwise", () => {
    const utxos = [0, 1].map((i) => ({ txid: createHash("sha256").update(`u${i}`).digest("hex"), vout: i, value: 40_000n, script: toHex(p2wpkhScript(key.publicKey)) }));
    const a = sweepAttempt({ utxos, key, to: loot, feeRateSatVb: 2 });
    expect(a.result).toBe("sweep built");
    if (a.result !== "sweep built") return;
    const tx = Transaction.fromHex(a.txHex.slice(2));
    expect(tx.ins.length).toBe(2);
    expect(tx.outs.length).toBe(1);
    expect(a.sats).toBeLessThan(80_000n);
  });

  it("marks every event as demo", () => {
    const ev = demoEvent("AttackerSweep", { result: "address empty" });
    expect(ev).toMatchObject({ source: "demo", demo: true, type: "AttackerSweep" });
  });
});
