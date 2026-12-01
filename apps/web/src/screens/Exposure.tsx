import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Exposure as Report, type Identity } from "../api";
import { Button, Card, ChainLink, Chip, ErrorLine, Field, inputCls } from "../components/ui";

const TYPE_LABEL: Record<string, string> = { p2pkh: "P2PKH", p2wpkh: "P2WPKH", p2tr: "P2TR", p2sh: "P2SH", p2wsh: "P2WSH", p2pk: "P2PK" };

export function Exposure({ identity }: { identity?: Identity }) {
  const [input, setInput] = useState("");
  const [address, setAddress] = useState<string | null>(null);
  const scan = useQuery({ queryKey: ["exposure", address], queryFn: () => api<Report>(`/api/exposure?address=${address}`), enabled: !!address });
  const harbor = useQuery({ queryKey: ["harbor"], queryFn: () => api<{ harbor: string; ok: boolean; reasons: string[] }>("/api/harbor") });

  return (
    <div className="space-y-4">
      <p className="font-sans text-sm text-muted">A quantum computer can derive the private key from an exposed public key.</p>
      <Card title="Scan a signet address">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setAddress(input.trim() || identity?.signetSource || null); }}>
          <Field label="address">
            <input className={`${inputCls} w-[30rem] max-w-full`} value={input} onChange={(e) => setInput(e.target.value)} placeholder={identity?.signetSource ?? "tb1q…"} />
          </Field>
          <Button type="submit">Scan</Button>
          {identity?.signetSource && <Button tone="muted" onClick={() => { setInput(identity.signetSource!); setAddress(identity.signetSource!); }}>my source</Button>}
        </form>
        <ErrorLine error={scan.error} />
      </Card>

      {!address && <p className="font-sans text-sm text-muted">Scan a signet address to see whether its public key is on-chain.</p>}
      {scan.isFetching && <p className="pulse text-sm text-muted">scanning…</p>}
      {scan.data && (
        <Card
          title={<span>address · {TYPE_LABEL[scan.data.type] ?? scan.data.type}</span>}
          right={scan.data.status === "exposed" ? <Chip tone="danger">key exposed</Chip> : <Chip tone="muted">hidden until spent</Chip>}
        >
          <div className="space-y-2 text-sm">
            <div><ChainLink value={scan.data.address} kind="address" chain="btc" n={12} /></div>
            <div className="text-muted">{Number(scan.data.totalSats).toLocaleString()} sats in {scan.data.utxos.length} UTXO(s)</div>
            {scan.data.evidence.length > 0 && (
              <ul className="space-y-1 border-t border-line pt-2">
                {scan.data.evidence.map((e, i) => (
                  <li key={i} className="flex flex-wrap gap-2 text-xs">
                    {e.txid ? <ChainLink value={e.txid} kind="tx" chain="btc" /> : <span className="text-muted">locking script</span>}
                    <span className="font-sans text-muted">{e.reason}</span>
                  </li>
                ))}
              </ul>
            )}
            {scan.data.status === "hidden_until_spent" && <p className="font-sans text-xs text-muted">No spend found. Spending from it will put the key in the mempool.</p>}
          </div>
        </Card>
      )}

      <Card title="harbor" right={harbor.data && (harbor.data.ok ? <Chip tone="ok">fresh · key hidden</Chip> : <Chip tone="danger">refused</Chip>)}>
        {harbor.data ? (
          <div className="space-y-1 text-sm">
            <ChainLink value={harbor.data.harbor} kind="address" chain="btc" n={12} />
            {harbor.data.ok
              ? <p className="font-sans text-xs text-muted">P2WPKH, never used. It receives funds with its key hidden until spent; move them to a post-quantum output once one exists.</p>
              : <ul className="text-xs text-danger">{harbor.data.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          </div>
        ) : <ErrorLine error={harbor.error} />}
      </Card>
    </div>
  );
}
