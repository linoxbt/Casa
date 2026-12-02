// The keeper's evacuation step (§7.4, §9.5) with its I/O injected, so the error handling is
// unit-tested: which input was missing, who spent the source, which fee UTXO to try next.
import { AlreadyMovedError, MempoolConflictError, type SpendCheck, type Utxo } from "@casa/btc";

export interface ExecDeps {
  /** The plan's user (source) outpoints, in pair order. */
  userOutpoints: { txid: string; vout: number }[];
  /** Outspends of the source compared with the committed outputs (mempool included). */
  checkSourceSpends(): Promise<{ unspent: boolean[]; result: SpendCheck }>;
  /** Confirmed fee UTXOs big enough to use, best first. */
  feeUtxos(): Promise<Utxo[]>;
  /** Finalizes the still-unspent pairs with this fee UTXO; null when nothing is left. */
  finalize(unspent: boolean[], feeUtxo: Utxo): { txHex: `0x${string}`; txid: string } | null;
  broadcast(txHex: `0x${string}`): Promise<string>;
  classifyMissingInputs(user: { txid: string; vout: number }[], fee: { txid: string; vout: number }): Promise<"user" | "fee" | "unknown">;
  /** Called once per source spend that doesn't honour the bundle. */
  onAlert?(txid: string): void;
}

export type ExecOutcome =
  | { kind: "broadcast"; txid: string; feeUtxo: Utxo; alert?: string }
  | { kind: "already-moved"; txids: string[] }
  | { kind: "spent-elsewhere"; txid: string }
  | { kind: "no-fee-utxo" }
  | { kind: "retry-later"; reason: string; alert?: string };

const opKey = (o: { txid: string; vout: number }) => `${o.txid}:${o.vout}`;

export async function executeEvacuation(d: ExecDeps, maxRounds = 4): Promise<ExecOutcome> {
  const tried = new Set<string>();
  let alert: string | undefined;
  const raise = (txid: string) => {
    if (alert === txid) return;
    alert = txid;
    d.onAlert?.(txid);
  };
  for (let round = 0; round < maxRounds; round++) {
    const spends = await d.checkSourceSpends();
    if (spends.result.kind === "spent-elsewhere") {
      raise(spends.result.txid);
      // Nothing left to save: report the foreign spend. Otherwise evacuate what is still there.
      if (!spends.unspent.some(Boolean)) return { kind: "spent-elsewhere", txid: spends.result.txid };
    }
    if (!spends.unspent.some(Boolean)) return { kind: "already-moved", txids: spends.result.kind === "evacuated" ? spends.result.txids : [] };

    const fee = (await d.feeUtxos()).find((u) => !tried.has(opKey(u)));
    if (!fee) return tried.size > 0 ? { kind: "retry-later", reason: "every fee UTXO was refused", alert } : { kind: "no-fee-utxo" };
    tried.add(opKey(fee));
    const fin = d.finalize(spends.unspent, fee);
    if (!fin) return { kind: "already-moved", txids: [] };
    try {
      const txid = await d.broadcast(fin.txHex);
      return { kind: "broadcast", txid, feeUtxo: fee, alert };
    } catch (err) {
      if (err instanceof AlreadyMovedError) {
        // "missing inputs": the source moved, or only the keeper's fee input did.
        const which = await d.classifyMissingInputs(d.userOutpoints, fee);
        if (which === "user") tried.delete(opKey(fee)); // the fee UTXO is fine; re-check the source
        if (which === "unknown") return { kind: "retry-later", reason: "missing inputs, but every input looks unspent", alert };
        continue;
      }
      if (err instanceof MempoolConflictError) {
        // Inspect the conflicting spend: the next round's checkSourceSpends sees mempool spends of
        // the source. If the source is untouched, the conflict is on the fee input: try another.
        continue;
      }
      throw err;
    }
  }
  return { kind: "retry-later", reason: `no broadcast after ${maxRounds} rounds`, alert };
}
