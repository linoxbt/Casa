import { describe, expect, it, vi } from "vitest";
import {
  AlreadyMovedError,
  MempoolConflictError,
  backoffMs,
  broadcast,
  checkHarbor,
  classifyExposure,
  classifyLockingScript,
  inputsUnspent,
  recommendedFeeRate,
  scanAddress,
  txStatus,
  presign,
  attachFeeAndFinalize,
  type Esplora,
  type EsploraTx,
} from "../src/index.js";
import { outputsCommitment } from "@casa/core";
import { addrOf, key, utxosFor } from "./helpers.js";

type Route = (url: string, init?: RequestInit) => { status: number; body: unknown } | undefined;

function mockEsplora(route: Route, extra: Partial<Esplora> = {}) {
  const calls: string[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const r = route(url, init) ?? { status: 404, body: "not found" };
    const body = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return new Response(body, { status: r.status });
  });
  const sleep = vi.fn(async () => {});
  const e: Esplora = { base: "https://e1/api", fetch: f as unknown as typeof fetch, sleep, ...extra };
  return { e, calls, sleep, f };
}

const SRC = addrOf("source");
const spendTx = (txid: string, from: string): EsploraTx => ({
  txid,
  vin: [{ txid: "aa".repeat(32), vout: 0, prevout: { scriptpubkey: "", scriptpubkey_address: from, value: 1000 } }],
  vout: [{ scriptpubkey: "", value: 900 }],
  status: { confirmed: true, block_height: 10 },
});
const receiveTx = (txid: string, to: string): EsploraTx => ({
  txid,
  vin: [{ txid: "bb".repeat(32), vout: 1, prevout: { scriptpubkey: "", scriptpubkey_address: "tb1qother", value: 5000 } }],
  vout: [{ scriptpubkey: "", scriptpubkey_address: to, value: 4000 }],
  status: { confirmed: true, block_height: 9 },
});

describe("exposure classification (§7.1)", () => {
  it("P2WPKH that has spent is exposed, with the spend as evidence", () => {
    const r = classifyExposure(SRC, [receiveTx("01".repeat(32), SRC), spendTx("02".repeat(32), SRC)]);
    expect(r.type).toBe("p2wpkh");
    expect(r.status).toBe("exposed");
    expect(r.evidence).toEqual([{ txid: "02".repeat(32), reason: expect.stringMatching(/public key revealed in the witness/) }]);
  });

  it("P2WPKH that only received is hidden until spent", () => {
    expect(classifyExposure(SRC, [receiveTx("01".repeat(32), SRC)]).status).toBe("hidden_until_spent");
  });

  it("P2TR is always exposed; P2PKH spends reveal the key in the scriptSig", () => {
    const p2tr = "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c";
    expect(classifyExposure(p2tr, []).status).toBe("exposed");
    const p2pkh = "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn";
    const r = classifyExposure(p2pkh, [spendTx("03".repeat(32), p2pkh)]);
    expect(r.type).toBe("p2pkh");
    expect(r.evidence[0]!.reason).toMatch(/scriptSig/);
  });

  it("P2PK is detected from the locking script", () => {
    const pub = Buffer.from(key("p2pk").publicKey).toString("hex");
    expect(classifyLockingScript(`0x21${pub}ac`)).toEqual({ type: "p2pk", exposedInScript: true });
    expect(classifyLockingScript(`0x0014${"11".repeat(20)}`).exposedInScript).toBe(false);
  });

  it("never uses the word compromised", () => {
    const r = classifyExposure(SRC, [spendTx("02".repeat(32), SRC)]);
    expect(JSON.stringify(r)).not.toMatch(/compromis/i);
  });
});

describe("scanAddress", () => {
  it("pages through confirmed history and totals UTXOs", async () => {
    const page1 = Array.from({ length: 25 }, (_, i) => receiveTx(i.toString(16).padStart(64, "0"), SRC));
    const lastId = page1[24]!.txid;
    const { e, calls } = mockEsplora((url) => {
      if (url.endsWith(`/address/${SRC}/txs`)) return { status: 200, body: page1 };
      if (url.endsWith(`/address/${SRC}/txs/chain/${lastId}`)) return { status: 200, body: [spendTx("ff".repeat(32), SRC)] };
      if (url.endsWith(`/address/${SRC}/utxo`)) {
        return { status: 200, body: [
          { txid: "cc".repeat(32), vout: 1, value: 70000, status: { confirmed: true } },
          { txid: "cc".repeat(32), vout: 0, value: 50000, status: { confirmed: true } },
        ] };
      }
    });
    const r = await scanAddress(SRC, e);
    expect(r.status).toBe("exposed");
    expect(r.evidence[0]!.txid).toBe("ff".repeat(32));
    expect(r.totalSats).toBe(120000n);
    expect(r.utxos.map((u) => u.vout)).toEqual([0, 1]);
    expect(calls.some((c) => c.includes("/txs/chain/"))).toBe(true);
  });
});

describe("checkHarbor (§7.2)", () => {
  const fresh = addrOf("fresh-harbor");
  it("accepts a fresh P2WPKH address", async () => {
    const { e } = mockEsplora((url) => (url.endsWith(`/address/${fresh}/txs`) ? { status: 200, body: [] } : undefined));
    expect(await checkHarbor(fresh, [SRC], e)).toEqual({ ok: true, reasons: [] });
  });
  it("rejects history, reuse of a source, P2TR and garbage", async () => {
    const { e } = mockEsplora(() => ({ status: 200, body: [receiveTx("01".repeat(32), fresh)] }));
    expect((await checkHarbor(fresh, [], e)).reasons[0]).toMatch(/history/);
    expect((await checkHarbor(SRC, [SRC], e)).reasons).toContain("harbor must differ from every source address");
    const p2tr = "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c";
    expect((await checkHarbor(p2tr, [], e)).reasons[0]).toMatch(/P2TR/);
    expect((await checkHarbor("bc1qnotsignet", [], e)).ok).toBe(false);
  });
});

describe("fees, spends and status", () => {
  it("uses max(fastestFee, floor) × multiplier", async () => {
    const { e } = mockEsplora((url) => (url.endsWith("/v1/fees/recommended") ? { status: 200, body: { fastestFee: 7 } } : undefined));
    expect(await recommendedFeeRate(e, 2, 2)).toBe(14);
    const low = mockEsplora(() => ({ status: 200, body: { fastestFee: 1 } }));
    expect(await recommendedFeeRate(low.e, 2, 2)).toBe(4);
  });
  it("falls back to /fee-estimates on plain Esplora", async () => {
    const { e } = mockEsplora((url) => (url.endsWith("/fee-estimates") ? { status: 200, body: { "1": 3.5, "6": 1 } } : undefined));
    expect(await recommendedFeeRate(e, 2, 2)).toBe(7);
  });
  it("checks outspends", async () => {
    const { e } = mockEsplora((url) => ({ status: 200, body: { spent: url.includes("/outspend/1") } }));
    expect(await inputsUnspent([{ txid: "aa".repeat(32), vout: 0 }], e)).toBe(true);
    expect(await inputsUnspent([{ txid: "aa".repeat(32), vout: 0 }, { txid: "aa".repeat(32), vout: 1 }], e)).toBe(false);
  });
  it("reads tx status", async () => {
    const { e } = mockEsplora(() => ({ status: 200, body: { confirmed: true, block_height: 42 } }));
    expect(await txStatus("aa".repeat(32), e)).toEqual({ confirmed: true, blockHeight: 42 });
  });
});

describe("broadcast (§9.5 error mapping)", () => {
  const harbor = addrOf("harbor");
  const utxos = utxosFor("source", [100_000n]);
  const pre = presign({ utxos, srcKey: key("source"), harbor });
  const fin = attachFeeAndFinalize({
    partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: outputsCommitment(pre.outputs),
    feeUtxo: utxosFor("fee", [50_000n])[0]!, feeKey: key("fee"), changeAddress: addrOf("chg"), feeRateSatVb: 2,
  });

  it("returns the txid on success and posts raw hex without 0x", async () => {
    const { e, f } = mockEsplora((_u, init) => (init?.method === "POST" ? { status: 200, body: fin.txid } : undefined));
    expect(await broadcast(fin.txHex, e)).toBe(fin.txid);
    expect((f.mock.calls[0]![1] as RequestInit).body).toBe(fin.txHex.slice(2));
  });
  it("treats already-known as success", async () => {
    const { e } = mockEsplora(() => ({ status: 400, body: "sendrawtransaction RPC error: {\"code\":-27,\"message\":\"Transaction already in block chain\"}" }));
    expect(await broadcast(fin.txHex, e)).toBe(fin.txid);
  });
  it("maps spent inputs and mempool conflicts", async () => {
    const moved = mockEsplora(() => ({ status: 400, body: "bad-txns-inputs-missingorspent" }));
    await expect(broadcast(fin.txHex, moved.e)).rejects.toBeInstanceOf(AlreadyMovedError);
    const conflict = mockEsplora(() => ({ status: 400, body: "txn-mempool-conflict" }));
    await expect(broadcast(fin.txHex, conflict.e)).rejects.toBeInstanceOf(MempoolConflictError);
  });
});

describe("rate limits and fallback (§9.5)", () => {
  it("backs off on 429 and then succeeds", async () => {
    let n = 0;
    const { e, sleep } = mockEsplora(() => (n++ < 2 ? { status: 429, body: "slow down" } : { status: 200, body: { spent: false } }));
    expect(await inputsUnspent([{ txid: "aa".repeat(32), vout: 0 }], e)).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
  it("switches to the fallback after repeated 5xx", async () => {
    const { e, calls } = mockEsplora(
      (url) => (url.startsWith("https://e1") ? { status: 503, body: "down" } : { status: 200, body: { spent: false } }),
      { fallback: "https://e2/api", maxRetries: 2 },
    );
    expect(await inputsUnspent([{ txid: "aa".repeat(32), vout: 0 }], e)).toBe(true);
    expect(calls.filter((c) => c.includes("e1")).length).toBe(3);
    expect(calls.at(-1)).toContain("https://e2/api");
  });
  it("backoff grows from about 1 s to a 30 s cap", () => {
    expect(backoffMs(0, () => 1)).toBe(1000);
    expect(backoffMs(3, () => 1)).toBe(8000);
    expect(backoffMs(10, () => 1)).toBe(30000);
    expect(backoffMs(10, () => 0)).toBe(15000);
  });
});
