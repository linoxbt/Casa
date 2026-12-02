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
import {
  InvalidAddressError,
  MAX_FEE_RATE_SAT_VB,
  addressToScript,
  addressUtxos,
  checkSourceSpends,
  classifyMissingInputs,
  parseFeeMultiplier,
  revocationFeeRate,
  spendHonoursBundle,
  toHex,
  validateAddress,
} from "../src/index.js";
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
      if (url.endsWith(`/address/${SRC}/txs/chain/${"ff".repeat(32)}`)) return { status: 200, body: [] };
      if (url.endsWith(`/address/${SRC}/utxo`)) {
        return { status: 200, body: [
          { txid: "cc".repeat(32), vout: 1, value: 70000, status: { confirmed: true } },
          { txid: "cc".repeat(32), vout: 0, value: 50000, status: { confirmed: true } },
          { txid: "dd".repeat(32), vout: 0, value: 9000, status: { confirmed: false } },
        ] };
      }
    });
    const r = await scanAddress(SRC, e);
    expect(r.status).toBe("exposed");
    expect(r.evidence[0]!.txid).toBe("ff".repeat(32));
    expect(r.totalSats).toBe(120000n);
    expect(r.utxos.map((u) => u.vout)).toEqual([0, 1]);
    expect(r.unconfirmedSats).toBe(9000n);
    expect(calls.some((c) => c.includes("/txs/chain/"))).toBe(true);
  });

  it("keeps paging past a short page and stops at an empty one", async () => {
    // A page of fewer than 25 used to end the scan; the spend is on the page after it.
    const p1 = [receiveTx("01".repeat(32), SRC)];
    const p2 = [receiveTx("02".repeat(32), SRC)];
    const { e } = mockEsplora((url) => {
      if (url.endsWith(`/address/${SRC}/txs`)) return { status: 200, body: p1 };
      if (url.endsWith(`/txs/chain/${"01".repeat(32)}`)) return { status: 200, body: p2 };
      if (url.endsWith(`/txs/chain/${"02".repeat(32)}`)) return { status: 200, body: [spendTx("03".repeat(32), SRC)] };
      if (url.endsWith(`/txs/chain/${"03".repeat(32)}`)) return { status: 200, body: [] };
      if (url.endsWith("/utxo")) return { status: 200, body: [] };
    });
    expect((await scanAddress(SRC, e)).status).toBe("exposed");
  });

  it("reports incomplete, never hidden, when the page cap is hit without evidence", async () => {
    let n = 0;
    const { e } = mockEsplora((url) => {
      if (url.includes("/txs")) return { status: 200, body: [receiveTx((++n).toString(16).padStart(64, "0"), SRC)] };
      if (url.endsWith("/utxo")) return { status: 200, body: [] };
    });
    const r = await scanAddress(SRC, e, { maxPages: 3 });
    expect(r.status).toBe("incomplete");
    expect(r.incomplete).toBe(true);
  });

  it("matches spends by script: an uppercase bech32 address is still exposed", async () => {
    const upper = SRC.toUpperCase();
    const script = toHex(addressToScript(SRC)).slice(2);
    const spend: EsploraTx = {
      txid: "04".repeat(32),
      vin: [{ txid: "aa".repeat(32), vout: 0, prevout: { scriptpubkey: script, scriptpubkey_address: SRC, value: 1000 } }],
      vout: [{ scriptpubkey: "", value: 900 }],
      status: { confirmed: true, block_height: 10 },
    };
    expect(classifyExposure(upper, [spend]).status).toBe("exposed");
    const { e, calls } = mockEsplora((url) => {
      if (url.endsWith(`/address/${upper}/txs`)) return { status: 200, body: [spend] };
      if (url.includes("/txs/chain/")) return { status: 200, body: [] };
      if (url.endsWith("/utxo")) return { status: 200, body: [] };
    });
    expect((await scanAddress(upper, e)).status).toBe("exposed");
    expect(calls.length).toBeGreaterThan(0);
  });

  it("rejects an invalid address before any request, and encodes path segments", async () => {
    const { e, f } = mockEsplora(() => ({ status: 200, body: [] }));
    await expect(scanAddress("../../tx/evil", e)).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(addressUtxos("bc1qnotsignet", e)).rejects.toBeInstanceOf(InvalidAddressError);
    expect(f).not.toHaveBeenCalled();
    expect(() => validateAddress(SRC)).not.toThrow();
  });
});

describe("addressUtxos", () => {
  const route = (url: string) => (url.endsWith("/utxo") ? { status: 200, body: [
    { txid: "cc".repeat(32), vout: 0, value: 50000, status: { confirmed: true } },
    { txid: "dd".repeat(32), vout: 0, value: 9000, status: { confirmed: false } },
  ] } : undefined);
  it("returns confirmed UTXOs only by default; the old behaviour stays available", async () => {
    const { e } = mockEsplora(route);
    expect((await addressUtxos(SRC, e)).map((u) => u.value)).toEqual([50000n]);
    expect((await addressUtxos(SRC, e, { confirmedOnly: false })).map((u) => u.value)).toEqual([50000n, 9000n]);
  });
  it("passes a per-attempt timeout signal to fetch", async () => {
    const { e, f } = mockEsplora(route);
    await addressUtxos(SRC, e);
    expect((f.mock.calls[0]![1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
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
  it("caps the fee rate at 500 sat/vB and validates the multiplier", async () => {
    const { e } = mockEsplora(() => ({ status: 200, body: { fastestFee: 100_000 } }));
    expect(await recommendedFeeRate(e, 2, 2)).toBe(MAX_FEE_RATE_SAT_VB);
    expect(await revocationFeeRate(e, 2, 2)).toBe(MAX_FEE_RATE_SAT_VB);
    await expect(recommendedFeeRate(e, 2, 0.5)).rejects.toThrow(/multiplier/);
    await expect(recommendedFeeRate(e, 2, 6)).rejects.toThrow(/multiplier/);
    await expect(recommendedFeeRate(e, 2, Number.NaN)).rejects.toThrow(/multiplier/);
    expect(parseFeeMultiplier(undefined)).toBe(2);
    expect(parseFeeMultiplier("3")).toBe(3);
    expect(() => parseFeeMultiplier("100")).toThrow();
    expect(() => parseFeeMultiplier("abc")).toThrow();
  });
  it("revocation rate is twice the evacuation rate", async () => {
    const { e } = mockEsplora(() => ({ status: 200, body: { fastestFee: 7 } }));
    expect(await revocationFeeRate(e, 2, 2)).toBe(28);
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
    const utxoSet = mockEsplora(() => ({ status: 400, body: "sendrawtransaction RPC error: {\"code\":-27,\"message\":\"Transaction outputs already in utxo set\"}" }));
    expect(await broadcast(fin.txHex, utxoSet.e)).toBe(fin.txid);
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

describe("missing inputs: user source vs keeper fee input (§9.5)", () => {
  const user = [{ txid: "aa".repeat(32), vout: 0 }, { txid: "aa".repeat(32), vout: 1 }];
  const fee = { txid: "ee".repeat(32), vout: 2 };
  const feeParent: EsploraTx = { txid: fee.txid, vin: [], vout: [0, 1, 2].map(() => ({ scriptpubkey: "", value: 1 })), status: { confirmed: true } };
  it("a spent source outpoint means the coins moved", async () => {
    const { e } = mockEsplora((url) => (url.includes("/outspend/") ? { status: 200, body: { spent: url.includes(`${"aa".repeat(32)}/outspend/1`), txid: "bb".repeat(32) } } : undefined));
    expect(await classifyMissingInputs(user, fee, e)).toBe("user");
  });
  it("only the fee outpoint spent: retry with another fee UTXO, not already-moved", async () => {
    const { e } = mockEsplora((url) => (url.includes("/outspend/") ? { status: 200, body: { spent: url.includes("ee".repeat(32)) } } : undefined));
    expect(await classifyMissingInputs(user, fee, e)).toBe("fee");
  });
  it("a fee outpoint whose parent is unknown is a fee problem too", async () => {
    const { e } = mockEsplora((url) => (url.includes("/outspend/") ? { status: 200, body: { spent: false } } : undefined));
    expect(await classifyMissingInputs(user, fee, e)).toBe("fee");
  });
  it("everything unspent and present is unknown (indexer lag)", async () => {
    const { e } = mockEsplora((url) => {
      if (url.includes("/outspend/")) return { status: 200, body: { spent: false } };
      if (url.endsWith(`/tx/${fee.txid}`)) return { status: 200, body: feeParent };
    });
    expect(await classifyMissingInputs(user, fee, e)).toBe("unknown");
  });
});

describe("theft detection: who spent the source (§9.5)", () => {
  const src = [{ txid: "aa".repeat(32), vout: 0 }, { txid: "aa".repeat(32), vout: 1 }];
  const harbor = toHex(addressToScript(addrOf("harbor")));
  const committed = [{ script: harbor, value: 100_000n }, { script: harbor, value: 50_000n }];
  const evac: EsploraTx = {
    txid: "e1".repeat(32),
    vin: [{ txid: "aa".repeat(32), vout: 1, prevout: null }, { txid: "ff".repeat(32), vout: 0, prevout: null }],
    vout: [{ scriptpubkey: harbor.slice(2), value: 50_000 }, { scriptpubkey: "0014" + "22".repeat(20), value: 1000 }],
    status: { confirmed: false },
  };
  const theft: EsploraTx = {
    txid: "e2".repeat(32),
    vin: [{ txid: "aa".repeat(32), vout: 0, prevout: null }, { txid: "aa".repeat(32), vout: 1, prevout: null }],
    vout: [{ scriptpubkey: "0014" + "66".repeat(20), value: 149_000 }],
    status: { confirmed: false },
  };
  it("a moved pair that pays the committed output honours the bundle; a sweep doesn't", () => {
    expect(spendHonoursBundle(evac, src, committed)).toBe(true);
    expect(spendHonoursBundle(theft, src, committed)).toBe(false);
    expect(spendHonoursBundle({ ...evac, vout: [{ ...evac.vout[0]!, value: 49_999 }, evac.vout[1]!] }, src, committed)).toBe(false);
  });
  it("checkSourceSpends reports spent-elsewhere with the spending txid", async () => {
    const { e } = mockEsplora((url) => {
      if (url.includes("/outspend/")) return { status: 200, body: { spent: true, txid: theft.txid } };
      if (url.endsWith(`/tx/${theft.txid}`)) return { status: 200, body: theft };
    });
    expect(await checkSourceSpends(src, committed, e)).toEqual({ unspent: [false, false], result: { kind: "spent-elsewhere", txid: theft.txid } });
  });
  it("checkSourceSpends reports evacuated when the spend pays the harbor", async () => {
    const { e } = mockEsplora((url) => {
      if (url.includes("/outspend/0")) return { status: 200, body: { spent: false } };
      if (url.includes("/outspend/1")) return { status: 200, body: { spent: true, txid: evac.txid } };
      if (url.endsWith(`/tx/${evac.txid}`)) return { status: 200, body: evac };
    });
    expect(await checkSourceSpends(src, committed, e)).toEqual({ unspent: [true, false], result: { kind: "evacuated", txids: [evac.txid] } });
  });
});
