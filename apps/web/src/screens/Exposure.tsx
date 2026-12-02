import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, short, type Exposure as Report, type Identity } from "../api";
import { Button, Card, ChainLink, Display, ErrorLine, Panel, Pill, inputCls } from "../components/ui";
import { HexIcon } from "../components/icons";

const TYPE_LABEL: Record<string, string> = { p2pkh: "P2PKH", p2wpkh: "P2WPKH", p2tr: "Taproot", p2sh: "P2SH", p2wsh: "P2WSH", p2pk: "P2PK" };

export function Exposure({ identity }: { identity?: Identity }) {
  const [input, setInput] = useState("");
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => { if (!address && identity?.signetSource) setAddress(identity.signetSource); }, [identity, address]);
  const scan = useQuery({ queryKey: ["exposure", address], queryFn: () => api<Report>(`/api/exposure?address=${encodeURIComponent(address ?? "")}`), enabled: !!address });
  const harbor = useQuery({ queryKey: ["harbor"], queryFn: () => api<{ harbor: string; ok: boolean; reasons: string[] }>("/api/harbor"), retry: (n, e) => (e as { status?: number }).status !== 404 && n < 1 });
  const r = scan.data;
  const exposed = r?.status === "exposed";

  return (
    <div className="space-y-24">
      <section className="grid items-center gap-12 md:grid-cols-[1.1fr_1fr]">
        <div>
          <Display>
            {!r ? <>Is your key exposed?<br /><span className="text-ink/45">Scan any signet address.</span></> : exposed ? <>This key is on-chain.<br /><span className="text-ink/45">Move the coins first.</span></> : <>This key is hidden.<br /><span className="text-ink/45">Until you spend from it.</span></>}
          </Display>
          <p className="mt-6 max-w-md text-[16px] leading-relaxed text-muted">
            A quantum computer can derive the private key from an exposed public key. Casa moves the coins to a harbor before anyone gets that chance.
          </p>
          <form className="mt-8 flex max-w-lg flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (input.trim()) setAddress(input.trim()); }}>
            <input aria-label="signet address" className={`${inputCls} min-w-0 flex-1`} value={input} onChange={(e) => setInput(e.target.value)} placeholder={identity?.signetSource ?? "tb1q…"} />
            <Button type="submit" tone="primary" arrow>Scan</Button>
            {identity?.signetSource && <Button tone="plain" onClick={() => { setInput(""); setAddress(identity.signetSource!); }}>My source</Button>}
          </form>
          <ErrorLine error={scan.error} />
        </div>

        <Card glow className="md:ml-auto md:w-[420px]" title="Source" right={<span className="font-mono text-[12px] text-dim">{r ? short(r.address, 4) : "—"}</span>}>
          <div className="mb-5 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-panel border border-edge bg-chip px-3 py-2 text-[14px]"><HexIcon />Bitcoin signet{r ? ` · ${TYPE_LABEL[r.type] ?? r.type}` : ""}</span>
            {r && (exposed ? <Pill tone="danger">Key exposed</Pill> : <Pill tone="muted">Hidden until spent</Pill>)}
          </div>
          <div className="font-mono text-[37px] leading-none tracking-tight text-text" aria-live="polite">
            {scan.isFetching ? <span className="breathe text-dim">…</span> : r ? Number(r.totalSats).toLocaleString() : "0"}
            <span className="ml-2 text-[14px] text-dim">sats</span>
          </div>
          <Panel className="mt-5">
            <div className="text-[12px] text-muted">Address</div>
            <div className="mt-0.5 break-all font-mono text-[12px] text-text/90">{r?.address ?? "Scan an address to see whether its public key is on-chain."}</div>
          </Panel>
          {r && (
            <ul className="mt-4 divide-y divide-ink/5">
              {r.evidence.length === 0 && <li className="py-2.5 text-[13px] text-muted">No spend found: spending from it would put the key in the mempool.</li>}
              {r.evidence.map((e, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-2.5">
                  <span><span className="block text-[13px] text-text">{e.txid ? "Spent" : "Locking script"}</span><span className="font-mono text-[11px] text-dim">public key revealed</span></span>
                  {e.txid ? <ChainLink value={e.txid} kind="tx" chain="btc" n={4} /> : <span className="text-[11px] text-dim">{e.reason}</span>}
                </li>
              ))}
              <li className="flex items-center justify-between py-2.5 text-[13px]">
                <span className="text-text">{r.utxos.length} unspent output{r.utxos.length === 1 ? "" : "s"}</span>
                <span className="text-muted">{exposed ? "at risk" : "safe for now"}</span>
              </li>
            </ul>
          )}
          <p className="mt-4 text-center text-[13px] text-muted">{!r ? "Nothing scanned yet." : exposed ? "Public key exposed. Never “compromised”: not yet." : "Hidden until spent."}</p>
        </Card>
      </section>

      <section className="grid gap-10 md:grid-cols-[1.1fr_1fr]">
        <div>
          <h2 className="text-[31px] font-light tracking-display text-text">Harbor it here.</h2>
          <p className="mt-3 max-w-md text-[16px] text-muted">A fresh address whose public key has never touched the chain. Fixed today, it can never be changed by a keeper.</p>
        </div>
        <Card title="Harbor" right={harbor.data && (harbor.data.ok ? <Pill tone="ok">Fresh · key hidden</Pill> : <Pill tone="danger">Refused</Pill>)}>
          {harbor.data ? (
            <>
              <Panel>
                <div className="text-[12px] text-muted">P2WPKH address</div>
                <div className="mt-0.5 break-all font-mono text-[12px]"><ChainLink value={harbor.data.harbor} kind="address" chain="btc" n={14} /></div>
              </Panel>
              {harbor.data.ok
                ? <p className="mt-4 text-[13px] text-muted">Receives funds with its key hidden until spent. Move them to a post-quantum output once one exists.</p>
                : <ul className="mt-4 space-y-1 text-[13px] text-danger">{harbor.data.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
            </>
          ) : harbor.isLoading ? (
            <Panel className="breathe text-[13px] text-muted">Checking the harbor address…</Panel>
          ) : harbor.error && (harbor.error as { status?: number }).status === 404 ? (
            <Panel className="text-[13px] text-muted">Hidden on the public preview until a plan is released: the harbor address stays private, like the rest of the sealed bundle.</Panel>
          ) : harbor.error ? <ErrorLine error={harbor.error} /> : <p className="text-[13px] text-muted">No harbor configured.</p>}
        </Card>
      </section>
    </div>
  );
}
