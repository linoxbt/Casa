import { useQuery } from "@tanstack/react-query";
import { api, type Identity, type Keeper } from "../api";
import { Card, ChainLink, Display, ErrorLine, KV, Pill, Sub } from "../components/ui";

export function Keepers() {
  const identity = useQuery({ queryKey: ["identity"], queryFn: () => api<Identity>("/api/identity") });
  const q = useQuery({ queryKey: ["keepers"], queryFn: () => api<Keeper[]>("/api/keepers"), refetchInterval: 30_000 });
  const ks = q.data ?? [];
  const active = ks.filter((k) => k.active && !k.slashed).length;
  return (
    <div className="space-y-14">
      <section className="grid items-end gap-10 md:grid-cols-[1.2fr_1fr]">
        <div>
          <Display>Five keepers.<br /><span className="text-ink/45">None of them alone.</span></Display>
          <Sub className="max-w-lg">Each keeper bonds QOR, publishes a signed card and an ML-KEM-1024 key. Any three can open a released plan. None can change where the coins go.</Sub>
        </div>
        <KV items={[["Active", `${active} of ${ks.length || "—"}`], ["Minimum bond", identity.data?.params ? `${identity.data.params.minBondQor} QOR` : "—"], ["Envelope", "ML-KEM-1024"]]} />
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {q.isLoading && <Card><p className="breathe text-[13px] text-muted">Reading the keeper registry…</p></Card>}
        {ks.map((k, i) => (
          <div key={k.address} className={`lift rounded-2xl border bg-card p-5 ${k.slashed ? "border-danger/40" : "border-edge"}`}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-full border border-edge bg-ink/[0.04] font-mono text-[12px] text-text">{String(i + 1).padStart(2, "0")}</span>
                <span><span className="block text-[15px] font-medium text-text">{k.name ?? "Unknown keeper"}</span><ChainLink value={k.address} kind="address" n={4} /></span></span>
              {k.slashed ? <Pill tone="danger">Slashed</Pill> : k.active ? <Pill tone="ok">Active</Pill> : <Pill>Inactive</Pill>}
            </div>
            <div className="mt-6 font-mono text-[26px] font-light leading-none text-text">{k.bond}<span className="ml-2 text-[12px] text-ink/60">QOR bonded</span></div>
            <ul className="mt-5 divide-y divide-ink/5 text-[13px]">
              <li className="flex justify-between py-2.5"><span className="text-ink/60">Signed card</span><span className={k.cardValid ? "text-brass" : "text-danger"}>{k.cardValid ? "valid ✓" : "invalid ✗"}</span></li>
              <li className="flex justify-between py-2.5"><span className="text-ink/60">ML-KEM key on chain</span><span className={k.kemMatches ? "text-brass" : "text-danger"}>{k.kemMatches ? "matches ✓" : "differs ✗"}</span></li>
            </ul>
          </div>
        ))}
        <ErrorLine error={q.error} />
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <Card title="A keeper can">
          <ul className="space-y-2 text-[13px] leading-relaxed text-ink/60">
            <li>Check its sealed envelope when a plan is created, without opening it.</li>
            <li>Post its share once a plan is triggered and the grace period has passed.</li>
            <li>Rebuild the bundle with two others and broadcast the evacuation, adding a fee input of its own.</li>
          </ul>
        </Card>
        <Card title="A keeper cannot">
          <ul className="space-y-2 text-[13px] leading-relaxed text-ink/60">
            <li>Change the outputs: they are signed and committed on chain.</li>
            <li>Learn anything from its share alone, or with one other keeper.</li>
            <li>Leak a share early without risk: anyone can prove it on chain and the bond is slashed.</li>
          </ul>
        </Card>
      </section>
    </div>
  );
}
