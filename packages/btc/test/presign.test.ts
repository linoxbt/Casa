import { describe, expect, it } from "vitest";
import { Transaction } from "bitcoinjs-lib";
import { outputsCommitment } from "@casa/core";
import {
  OutputsMismatchError,
  addressToScript,
  attachFeeAndFinalize,
  buildRevocation,
  MAX_FEE_RATE,
  MIN_REVOCATION_FEE_SATS,
  checkBundleHarbor,
  checkPairing,
  checkStandardness,
  estimateVsize,
  presign,
  selectPairs,
  strip0x,
  toHex,
  userOutpoints,
  verifyUserSignatures,
} from "../src/index.js";
import { addrOf, key, mutate, scureVerifies, utxosFor } from "./helpers.js";

const SRC = "source";
const HARBOR = addrOf("harbor");
const FEE = "keeper-fee";

function setup(values: bigint[]) {
  const utxos = utxosFor(SRC, values);
  const pre = presign({ utxos, srcKey: key(SRC), harbor: HARBOR });
  const commitment = outputsCommitment(pre.outputs);
  return { utxos, pre, commitment };
}

function finalize(values: bigint[], feeRate = 2, feeValue = 50_000n) {
  const s = setup(values);
  const [feeUtxo] = utxosFor(FEE, [feeValue]);
  const fin = attachFeeAndFinalize({
    partialTxHex: s.pre.partialTxHex,
    prevouts: s.pre.prevouts,
    outputsCommitment: s.commitment,
    feeUtxo: feeUtxo!,
    feeKey: key(FEE),
    changeAddress: addrOf("keeper-change"),
    feeRateSatVb: feeRate,
  });
  return { ...s, feeUtxo: feeUtxo!, fin };
}

const SIZES = [[120_000n], [120_000n, 5_000n, 1_000_000n], Array.from({ length: 7 }, (_, i) => 10_000n * BigInt(i + 1))];

describe("B1: output i = harbor, value of input i", () => {
  it.each(SIZES.map((v) => [v.length, v]))("k=%i", (_k, values) => {
    const { pre } = setup(values as bigint[]);
    const tx = Transaction.fromHex(strip0x(pre.partialTxHex));
    expect(tx.version).toBe(2);
    expect(tx.locktime).toBe(0);
    expect(tx.ins.every((i) => i.sequence === 0xfffffffd)).toBe(true);
    (values as bigint[]).forEach((v, i) => {
      expect(tx.outs[i]!.value).toBe(v);
      expect(toHex(tx.outs[i]!.script)).toBe(toHex(addressToScript(HARBOR)));
      expect(pre.outputs[i]!.value).toBe(v);
    });
    checkPairing(pre.partialTxHex, pre.prevouts, HARBOR);
    expect(verifyUserSignatures(pre.partialTxHex, pre.prevouts, values.length)).toBe(true);
  });

  it("signs with SIGHASH_SINGLE|ANYONECANPAY, checked by an independent sighash implementation", () => {
    const { pre } = setup(SIZES[1]!);
    pre.prevouts.forEach((p, i) => expect(scureVerifies(pre.partialTxHex, i, p)).toBe(true));
  });
});

describe("B2: a keeper fee input and change output keep every user signature valid", () => {
  it.each(SIZES.flatMap((v) => [1, 2, 13.5, 50].map((r) => [v.length, r, v] as const)))("k=%i at %f sat/vB", (k, rate, values) => {
    const { pre, fin, feeUtxo } = finalize([...values], rate, 200_000n);
    expect(verifyUserSignatures(fin.txHex, pre.prevouts, k)).toBe(true);
    pre.prevouts.forEach((p, i) => expect(scureVerifies(fin.txHex, i, p)).toBe(true));
    expect(scureVerifies(fin.txHex, k, feeUtxo)).toBe(true); // keeper input, SIGHASH_ALL
    const tx = Transaction.fromHex(strip0x(fin.txHex));
    expect(tx.ins.length).toBe(k + 1);
    expect(tx.outs.length).toBe(k + 1);
    expect(tx.outs[k]!.value).toBe(feeUtxo.value - fin.feeSats);
    expect(fin.feeRate).toBeGreaterThanOrEqual(rate * 0.99);
    expect(fin.feeSats).toBe(BigInt(Math.ceil(rate * estimateVsize(k))));
  });

  it("a second keeper can replace the fee input (RBF) and user signatures still hold", () => {
    const { pre, commitment } = finalize([100_000n, 200_000n]);
    const [other] = utxosFor("keeper-2", [80_000n]);
    const fin2 = attachFeeAndFinalize({
      partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: commitment,
      feeUtxo: other!, feeKey: key("keeper-2"), changeAddress: addrOf("keeper-2-change"), feeRateSatVb: 20,
    });
    expect(verifyUserSignatures(fin2.txHex, pre.prevouts, 2)).toBe(true);
  });
});

describe("B3: changing any user output breaks a user signature", () => {
  const values = [100_000n, 200_000n, 300_000n];
  const k = values.length;

  it("value +1 / −1, script, or swapping outputs", () => {
    const { pre, fin } = finalize(values);
    const attacker = addressToScript(addrOf("attacker"));
    for (let i = 0; i < k; i++) {
      for (const d of [1n, -1n]) {
        const t = mutate(fin.txHex, (tx) => { tx.outs[i]!.value += d; });
        expect(verifyUserSignatures(t, pre.prevouts, k)).toBe(false);
        expect(scureVerifies(t, i, pre.prevouts[i]!)).toBe(false);
      }
      const t = mutate(fin.txHex, (tx) => { tx.outs[i]!.script = attacker; });
      expect(verifyUserSignatures(t, pre.prevouts, k)).toBe(false);
    }
    const swapped = mutate(fin.txHex, (tx) => { [tx.outs[0], tx.outs[1]] = [tx.outs[1]!, tx.outs[0]!]; });
    expect(verifyUserSignatures(swapped, pre.prevouts, k)).toBe(false);
  });

  it("moving the keeper's change into a user slot, or reordering pairs' outputs only", () => {
    const { pre, fin } = finalize(values);
    const t = mutate(fin.txHex, (tx) => { [tx.outs[0], tx.outs[k]] = [tx.outs[k]!, tx.outs[0]!]; });
    expect(verifyUserSignatures(t, pre.prevouts, k)).toBe(false);
  });

  it("a user input's sequence, the tx version or locktime, or a wrong amount", () => {
    const { pre, fin } = finalize(values);
    expect(verifyUserSignatures(mutate(fin.txHex, (tx) => { tx.ins[1]!.sequence = 0xffffffff; }), pre.prevouts, k)).toBe(false);
    expect(verifyUserSignatures(mutate(fin.txHex, (tx) => { tx.locktime = 1; }), pre.prevouts, k)).toBe(false);
    expect(verifyUserSignatures(mutate(fin.txHex, (tx) => { tx.version = 1; }), pre.prevouts, k)).toBe(false);
    const wrongAmount = pre.prevouts.map((p, i) => (i === 2 ? { ...p, value: p.value + 1n } : p));
    expect(verifyUserSignatures(fin.txHex, wrongAmount, k)).toBe(false);
  });

  it("moving a whole pair (input and output together) keeps it valid", () => {
    const { pre } = setup(values);
    const sub = selectPairs(pre.partialTxHex, [2, 0]);
    expect(verifyUserSignatures(sub, [pre.prevouts[2]!, pre.prevouts[0]!], 2)).toBe(true);
  });
});

describe("B4: the keeper never signs outputs that don't match the commitment", () => {
  it("refuses a wrong commitment", () => {
    const { pre } = setup([100_000n]);
    const [feeUtxo] = utxosFor(FEE, [50_000n]);
    const wrong = outputsCommitment([{ script: toHex(addressToScript(addrOf("attacker"))), value: 100_000n }]);
    expect(() =>
      attachFeeAndFinalize({
        partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: wrong,
        feeUtxo: feeUtxo!, feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 2,
      }),
    ).toThrow(OutputsMismatchError);
  });

  it("refuses a bundle whose outputs were swapped for another plan's", () => {
    const a = setup([100_000n]);
    const b = presign({ utxos: utxosFor(SRC, [100_000n]), srcKey: key(SRC), harbor: addrOf("other-harbor") });
    const [feeUtxo] = utxosFor(FEE, [50_000n]);
    expect(() =>
      attachFeeAndFinalize({
        partialTxHex: b.partialTxHex, prevouts: b.prevouts, outputsCommitment: a.commitment,
        feeUtxo: feeUtxo!, feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 2,
      }),
    ).toThrow(OutputsMismatchError);
  });

  it("refuses broken user signatures even with a matching commitment", () => {
    const { pre, commitment } = setup([100_000n, 50_000n]);
    const broken = mutate(pre.partialTxHex, (tx) => { tx.ins[0]!.witness[0]![10]! ^= 1; });
    const [feeUtxo] = utxosFor(FEE, [50_000n]);
    expect(() =>
      attachFeeAndFinalize({
        partialTxHex: `0x${broken}`, prevouts: pre.prevouts, outputsCommitment: commitment,
        feeUtxo: feeUtxo!, feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 2,
      }),
    ).toThrow(/signatures/);
  });
});

describe("B5: standardness", () => {
  it("final transactions are standard", () => {
    for (const v of SIZES) {
      const { fin, pre, feeUtxo } = finalize(v, 2, 100_000n);
      const std = checkStandardness(fin.txHex, [...pre.prevouts, feeUtxo]);
      expect(std).toMatchObject({ ok: true, reasons: [] });
      expect(std.feeRate).toBeGreaterThanOrEqual(1);
    }
  });

  it("refuses a fee UTXO that would leave dust change", () => {
    expect(() => finalize([100_000n], 2, 500n)).toThrow(/too small/);
  });

  it("flags dust, version 1 and a negative fee", () => {
    const { fin, pre, feeUtxo } = finalize([100_000n]);
    const v1 = mutate(fin.txHex, (tx) => { tx.version = 1; tx.outs[0]!.value = 100n; });
    const r = checkStandardness(v1, [...pre.prevouts, feeUtxo]);
    expect(r.ok).toBe(false);
    expect(r.reasons.join()).toMatch(/version/);
    expect(r.reasons.join()).toMatch(/dust/);
    expect(checkStandardness(fin.txHex, [pre.prevouts[0]!, { ...feeUtxo, value: 1n }]).reasons.join()).toMatch(/exceed/);
  });

  it("the partial (zero-fee) transaction alone is not standard: a keeper must add the fee", () => {
    const { pre } = setup([100_000n]);
    expect(checkStandardness(pre.partialTxHex, pre.prevouts).ok).toBe(false);
  });
});

describe("partial evacuation when some source UTXOs already moved", () => {
  it("finalizes only the unspent pairs, after checking the full commitment", () => {
    const { pre, commitment } = setup([100_000n, 200_000n, 300_000n]);
    const [feeUtxo] = utxosFor(FEE, [50_000n]);
    const fin = attachFeeAndFinalize({
      partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: commitment,
      feeUtxo: feeUtxo!, feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 2, onlyPairs: [0, 2],
    });
    const tx = Transaction.fromHex(strip0x(fin.txHex));
    expect(tx.ins.length).toBe(3);
    expect(tx.outs[1]!.value).toBe(300_000n);
    expect(verifyUserSignatures(fin.txHex, [pre.prevouts[0]!, pre.prevouts[2]!], 2)).toBe(true);
    expect(userOutpoints(fin.txHex, 2).map((o) => o.txid)).toEqual(
      [0, 2].map((i) => userOutpoints(pre.partialTxHex)[i]!.txid),
    );
  });

  it("rejects bad selections", () => {
    const { pre, commitment } = setup([100_000n, 200_000n]);
    const [feeUtxo] = utxosFor(FEE, [50_000n]);
    const base = {
      partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: commitment,
      feeUtxo: feeUtxo!, feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 2,
    };
    expect(() => attachFeeAndFinalize({ ...base, onlyPairs: [] })).toThrow();
    expect(() => attachFeeAndFinalize({ ...base, onlyPairs: [0, 0] })).toThrow();
    expect(() => attachFeeAndFinalize({ ...base, onlyPairs: [2] })).toThrow();
  });
});

describe("presign input rules", () => {
  it("rejects bad inputs", () => {
    const utxos = utxosFor(SRC, [100_000n]);
    expect(() => presign({ utxos: [], srcKey: key(SRC), harbor: HARBOR })).toThrow(/no UTXOs/);
    expect(() => presign({ utxos: utxosFor("someone-else", [100_000n]), srcKey: key(SRC), harbor: HARBOR })).toThrow(/not locked/);
    expect(() => presign({ utxos: utxosFor(SRC, [293n]), srcKey: key(SRC), harbor: HARBOR })).toThrow(/dust/);
    expect(() => presign({ utxos: [utxos[0]!, utxos[0]!], srcKey: key(SRC), harbor: HARBOR })).toThrow(/duplicate/);
    expect(() => presign({ utxos, srcKey: key(SRC), harbor: addrOf(SRC) })).toThrow(/differ/);
    const p2tr = "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c";
    expect(() => presign({ utxos, srcKey: key(SRC), harbor: p2tr })).toThrow(/P2WPKH/);
    expect(() => presign({ utxos: utxosFor(SRC, Array(101).fill(1000n)), srcKey: key(SRC), harbor: HARBOR })).toThrow(/at most/);
  });

  it("refuses a fee UTXO that is a user input or not the keeper's", () => {
    const { pre, commitment, utxos } = setup([100_000n]);
    const base = {
      partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: commitment,
      feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 2,
    };
    expect(() => attachFeeAndFinalize({ ...base, feeUtxo: utxos[0]! })).toThrow(/not locked to the fee key/);
    expect(() => attachFeeAndFinalize({ ...base, feeUtxo: utxosFor("x", [50_000n])[0]! })).toThrow(/not locked/);
    expect(() => attachFeeAndFinalize({ ...base, feeUtxo: utxosFor(FEE, [50_000n])[0]!, feeRateSatVb: 0.5 })).toThrow(/at least 1/);
  });
});

describe("revocation (SPEC_CHANGES §2)", () => {
  it("spends the same outpoints with SIGHASH_ALL, so it conflicts with the pre-signed tx", () => {
    const { pre, utxos } = setup([100_000n, 200_000n]);
    const rev = buildRevocation({ utxos, srcKey: key(SRC), to: addrOf("fresh"), feeRateSatVb: 5 });
    const tx = Transaction.fromHex(strip0x(rev.txHex));
    expect(tx.outs.length).toBe(1);
    expect(rev.value + rev.feeSats).toBe(300_000n);
    expect(userOutpoints(rev.txHex)).toEqual(userOutpoints(pre.partialTxHex));
    utxos.forEach((u, i) => expect(scureVerifies(rev.txHex, i, u)).toBe(true));
    expect(checkStandardness(rev.txHex, utxos).ok).toBe(true);
  });

  it("refuses to revoke back to the exposed source", () => {
    const { utxos } = setup([100_000n]);
    expect(() => buildRevocation({ utxos, srcKey: key(SRC), to: addrOf(SRC), feeRateSatVb: 2 })).toThrow(/fresh/);
  });
});

describe("fee caps", () => {
  it("refuses a fee rate over 500 sat/vB", () => {
    expect(MAX_FEE_RATE).toBe(500);
    expect(() => finalize([100_000n], 501, 10_000_000n)).toThrow(/cap/);
    expect(() => finalize([100_000n], 500, 10_000_000n)).not.toThrow();
  });
  it("never burns more than the fee UTXO minus dust, and honours maxFeeSats", () => {
    // 2 pairs at 250 sat/vB ≈ 49.6k sats of fee: a 50k fee UTXO would be left with dust.
    expect(() => finalize([100_000n], 250, 50_000n)).toThrow(/too small/);
    const { pre, commitment } = setup([100_000n]);
    expect(() => attachFeeAndFinalize({
      partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: commitment,
      feeUtxo: utxosFor(FEE, [200_000n])[0]!, feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 100, maxFeeSats: 5_000n,
    })).toThrow(/cap/);
  });
});

describe("B1 inside attachFeeAndFinalize: pairing, harbor, version, locktime, sequence", () => {
  const base = () => {
    const { pre, commitment } = setup([100_000n, 20_000n]);
    return {
      pre, commitment,
      args: {
        partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputsCommitment: commitment,
        feeUtxo: utxosFor(FEE, [50_000n])[0]!, feeKey: key(FEE), changeAddress: addrOf("c"), feeRateSatVb: 2,
      },
    };
  };
  it("accepts the plan's harbor and refuses another one", () => {
    const { args } = base();
    expect(() => attachFeeAndFinalize({ ...args, harbor: HARBOR })).not.toThrow();
    expect(() => attachFeeAndFinalize({ ...args, harbor: addrOf("other") })).toThrow(/harbor/);
  });
  it("refuses a non-zero locktime or a user input without the RBF sequence", () => {
    const { args } = base();
    const lt = `0x${mutate(args.partialTxHex, (tx) => { tx.locktime = 5; })}` as const;
    expect(() => attachFeeAndFinalize({ ...args, partialTxHex: lt })).toThrow(/locktime/);
    const sq = `0x${mutate(args.partialTxHex, (tx) => { tx.ins[1]!.sequence = 0xffffffff; })}` as const;
    expect(() => attachFeeAndFinalize({ ...args, partialTxHex: sq })).toThrow(/sequence/);
  });
  it("checkBundleHarbor: outputs must pay the harbor's script", () => {
    const { pre } = base();
    const btc = { partialTxHex: pre.partialTxHex, prevouts: pre.prevouts, outputs: pre.outputs, harbor: HARBOR };
    expect(() => checkBundleHarbor(btc)).not.toThrow();
    expect(() => checkBundleHarbor({ ...btc, harbor: addrOf("other") })).toThrow(/harbor/);
    expect(() => checkBundleHarbor({ ...btc, harbor: "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c" })).toThrow(/P2WPKH/);
    expect(() => checkBundleHarbor({ ...btc, harbor: "not-an-address" })).toThrow();
    const wrongValue = pre.outputs.map((o, i) => (i === 1 ? { ...o, value: o.value + 1n } : o));
    expect(() => checkBundleHarbor({ ...btc, outputs: wrongValue })).toThrow(/committed output 1/);
  });
});

describe("revocation fees and standardness", () => {
  const p2tr = "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c";
  it("sizes the fee from the destination script (a P2TR output is larger than P2WPKH)", () => {
    const { utxos } = setup([100_000n]);
    const a = buildRevocation({ utxos, srcKey: key(SRC), to: addrOf("fresh"), feeRateSatVb: 20 });
    const b = buildRevocation({ utxos, srcKey: key(SRC), to: p2tr, feeRateSatVb: 20 });
    expect(b.feeSats - a.feeSats).toBe(240n); // 12 more vbytes at 20 sat/vB
    for (const r of [a, b]) {
      const std = checkStandardness(r.txHex, utxos);
      expect(std.ok).toBe(true);
      expect(std.feeRate).toBeGreaterThanOrEqual(19.5);
    }
  });
  it("pays at least the minimum absolute fee and at least 1 sat/vB", () => {
    const { utxos } = setup([100_000n]);
    const r = buildRevocation({ utxos, srcKey: key(SRC), to: addrOf("fresh"), feeRateSatVb: 1 });
    expect(r.feeSats).toBe(MIN_REVOCATION_FEE_SATS);
    expect(() => buildRevocation({ utxos, srcKey: key(SRC), to: addrOf("fresh"), feeRateSatVb: 0.5 })).toThrow(/at least 1/);
    expect(() => buildRevocation({ utxos, srcKey: key(SRC), to: addrOf("fresh"), feeRateSatVb: 501 })).toThrow(/cap/);
  });
  it("refuses outputs that would be dust after the fee, and duplicate UTXOs", () => {
    const small = setup([700n]).utxos;
    expect(() => buildRevocation({ utxos: small, srcKey: key(SRC), to: addrOf("fresh"), feeRateSatVb: 1 })).toThrow(/too small/);
    const { utxos } = setup([100_000n]);
    expect(() => buildRevocation({ utxos: [utxos[0]!, utxos[0]!], srcKey: key(SRC), to: addrOf("fresh"), feeRateSatVb: 2 })).toThrow(/duplicate/);
  });
});
