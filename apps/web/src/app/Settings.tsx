import { clearToken, getToken, type Identity } from "../api";
import { Button, Card, ChainLink, Copy, Display, Pill, Sub } from "../components/ui";
import { NETWORK, addressLink } from "../network";
import { READ_ONLY_NOTE } from "../mode";

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <li className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="text-[13px] text-ink/60">{k}</span><span className="flex items-center gap-2">{children}</span></li>
);

export function Settings({ identity, readOnly, connected }: { identity?: Identity; readOnly: boolean; connected: boolean }) {
  return (
    <div className="space-y-12">
      <section>
        <Display>This machine.<br /><span className="text-ink/45">Keys never reach the browser.</span></Display>
        <Sub className="max-w-lg">Keys live in ~/.config/casa and never reach the browser. This page only shows what the local process reports.</Sub>
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Identity" right={<Pill tone={identity?.pqc?.registered && identity.pqc.matches ? "ok" : "muted"}>ML-DSA-87 {identity?.pqc?.registered ? (identity.pqc.matches ? "registered" : "mismatch") : "not registered"}</Pill>}>
          {identity ? (
            <ul className="divide-y divide-ink/5">
              <Row k="Owner (EVM)"><ChainLink value={identity.evm} kind="address" n={6} /><Copy value={identity.evm} /></Row>
              <Row k="Owner (QoreChain)"><span className="font-mono text-[12px] text-text">{identity.cosmos.slice(0, 10)}…{identity.cosmos.slice(-6)}</span><Copy value={identity.cosmos} /></Row>
              <Row k="Balance"><span className="font-mono text-[12px] text-text">{identity.balance}</span></Row>
              <Row k="EVM window"><span className="font-mono text-[12px] text-text">{identity.window?.live ? `${Number(identity.window.remainingBlocks).toLocaleString()} blocks · ${identity.window.remainingTxs} tx` : "closed"}</span></Row>
              <Row k="Signet source">{identity.signetSource ? <ChainLink value={identity.signetSource} kind="address" chain="btc" n={6} /> : <span className="text-ink/60">not set</span>}</Row>
              <Row k="Signet harbor">{identity.signetHarbor ? <ChainLink value={identity.signetHarbor} kind="address" chain="btc" n={6} /> : <span className="text-ink/60">{identity.harborHidden ? "hidden until release" : "not set"}</span>}</Row>
            </ul>
          ) : <p className="breathe text-[13px] text-muted">Loading…</p>}
        </Card>
        <div className="space-y-6">
          <Card title="Session">
            <ul className="divide-y divide-ink/5">
              <Row k="Mode">{readOnly ? <Pill tone="ok">Read-only preview</Pill> : <Pill tone="ok">Local · casa serve</Pill>}</Row>
              <Row k="Live feed"><span className={`text-[13px] ${connected ? "text-brass" : "text-danger"}`}>{connected ? "connected" : "offline"}</span></Row>
              <Row k="Token">{readOnly ? <span className="text-[12px] text-ink/60">not needed</span> : <Button tone="plain" disabled={!getToken()} onClick={() => { clearToken(); location.reload(); }}>Forget token</Button>}</Row>
            </ul>
            {readOnly && <p className="mt-3 text-[12px] text-ink/60">{READ_ONLY_NOTE}</p>}
          </Card>
          <Card title="Network" right={<Pill tone="warn">Testnet</Pill>}>
            <ul className="divide-y divide-ink/5">
              <Row k="Chain"><span className="font-mono text-[12px] text-text">{NETWORK.chain} · EVM {NETWORK.evmChainId}</span></Row>
              <Row k="Bitcoin"><span className="font-mono text-[12px] text-text">{NETWORK.bitcoin}</span></Row>
              {NETWORK.contracts.map((c) => <Row key={c.address} k={c.name}><a href={addressLink(c.address)} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-text/90 underline decoration-ink/15 underline-offset-4 hover:decoration-brass">{c.address.slice(0, 8)}…{c.address.slice(-6)}</a></Row>)}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
