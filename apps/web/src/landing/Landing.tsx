// The public landing page. Independent from the app: its own nav, its own footer, no API calls.
// Structure follows the Held template section by section (hero card, giant mono figure with tabs,
// key-values beside a moving icon band, numbered steps beside status rows, hidden tiles, grid CTA).
import { useEffect, useState, type ReactNode } from "react";
import { CasaLogo, CasaMark, Arrow, HexIcon, Lock, KeyIcon, Shield, Node, Canary, Phone, Pulse } from "../components/icons";
import { NETWORK, REPO, addressLink } from "../network";
import { href } from "../router";

const NAV: [string, string][] = [["exposure", "Exposure"], ["escape", "How it works"], ["keepers", "Keepers"], ["coalmine", "Coalmine"], ["faq", "FAQ"]];
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

const OpenCasa = ({ children = "Open Casa", className = "" }: { children?: ReactNode; className?: string }) => (
  <a href={href("overview")} className={`inline-flex items-center gap-2 rounded-full border border-moss bg-olive/60 px-5 py-2.5 text-[15px] font-medium text-text transition hover:border-lime/60 ${className}`}>
    {children} <Arrow />
  </a>
);
const Ghost = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="rounded-full border border-edge bg-chip/50 px-5 py-2.5 text-[15px] font-medium text-text transition hover:bg-chip">{children}</button>
);
const H = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <h2 className={`font-display text-[30px] font-light leading-[1.1] tracking-h2 text-text md:text-[34px] ${className}`}>{children}</h2>
);
const Lede = ({ children, className = "" }: { children: ReactNode; className?: string }) => <p className={`mt-3 text-[17px] leading-relaxed text-white/60 md:text-[18px] ${className}`}>{children}</p>;
const Mono = ({ children, className = "" }: { children: ReactNode; className?: string }) => <span className={`font-mono text-[13px] text-white/50 ${className}`}>{children}</span>;
const Section = ({ id, children, className = "" }: { id?: string; children: ReactNode; className?: string }) => (
  <section id={id} className={`mx-auto max-w-page scroll-mt-24 px-6 ${className}`}>{children}</section>
);
const Tag = ({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "lime" | "warn" }) => (
  <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] ${tone === "lime" ? "border-moss text-lime" : tone === "warn" ? "border-warn/40 text-warn" : "border-edge text-muted"}`}>{children}</span>
);

function Nav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { const on = () => setScrolled(scrollY > 12); on(); addEventListener("scroll", on, { passive: true }); return () => removeEventListener("scroll", on); }, []);
  return (
    <header className={`sticky top-0 z-40 transition ${scrolled ? "border-b border-edge bg-bg/80 backdrop-blur-md" : "border-b border-transparent"}`}>
      <div className="mx-auto flex max-w-page items-center justify-between gap-6 px-6 py-5">
        <a href="#/" onClick={(e) => { e.preventDefault(); scrollTo("top"); }} aria-label="Casa home"><CasaLogo size="h-8" /></a>
        <nav aria-label="sections" className="hidden items-center gap-7 text-[15px] text-white/60 md:flex">
          {NAV.map(([id, l]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); scrollTo(id); }} className="transition hover:text-text">{l}</a>)}
        </nav>
        <OpenCasa />
      </div>
    </header>
  );
}

/** Hero card: an example sealed plan, in the shape of Held's wallet card. */
function PlanCard() {
  return (
    <div className="card-glow relative w-full max-w-[420px] rounded-[22px] border border-edge bg-card/90 p-6 shadow-[0_30px_80px_-30px_rgba(0,0,0,.8)]">
      <div className="flex items-center justify-between"><span className="text-[15px] font-medium text-text">Casa</span><Mono>plan 0x6aef…7c6d</Mono></div>
      <div className="mt-5 flex items-center justify-between">
        <span className="inline-flex items-center gap-2 rounded-panel border border-edge bg-chip px-3 py-2 text-[15px]"><HexIcon />Bitcoin signet</span>
        <Tag tone="lime">Sealed</Tag>
      </div>
      <div className="mt-5 font-mono text-[40px] font-light leading-none tracking-tight text-text">84,000<span className="ml-2 text-[15px] text-dim">sats</span></div>
      <div className="mt-5 rounded-panel border border-edge bg-panel px-4 py-3">
        <div className="text-[13px] text-muted">Harbor address</div>
        <div className="mt-0.5 font-mono text-[13px] text-white/80">tb1q 9h4x .. 2kq8 f0za</div>
      </div>
      <ul className="mt-3 divide-y divide-white/5 text-[14px]">
        <li className="flex items-center justify-between py-3"><span><span className="block text-text">Keepers</span><Mono className="text-[12px]">3 of 5 to release</Mono></span><span className="flex gap-1">{[1, 1, 1, 0, 0].map((x, i) => <span key={i} className={`h-2 w-2 rounded-full ${x ? "bg-lime" : "bg-white/15"}`} />)}</span></li>
        <li className="flex items-center justify-between py-3"><span><span className="block text-text">Coalmine rung 1</span><Mono className="text-[12px]">40-bit canary</Mono></span><span className="text-text">Armed</span></li>
      </ul>
      <p className="mt-2 text-center text-[14px] text-muted">Sealed. Waiting for a trigger.</p>
    </div>
  );
}

function Hero() {
  return (
    <Section className="grid items-center gap-14 pb-28 pt-16 md:grid-cols-[1.15fr_1fr] md:pt-24">
      <div>
        <h1 className="font-display text-[46px] font-light leading-[1] tracking-[-0.045em] text-text sm:text-[56px] md:text-[64px]">
          Your bitcoin leaves<br className="hidden sm:block" /> before its key<br className="hidden sm:block" /> breaks, with Casa
        </h1>
        <p className="mt-6 max-w-[440px] text-[17px] leading-relaxed text-white/60">
          A pre-signed escape for exposed Bitcoin keys, sealed to five keepers with post-quantum
          cryptography. No custody. No new address to trust tomorrow.
        </p>
        <div className="mt-8 flex flex-wrap gap-3"><OpenCasa /><Ghost onClick={() => scrollTo("escape")}>How it works</Ghost></div>
        <div className="mt-10 flex flex-wrap gap-x-6 gap-y-2"><Mono>ML-DSA-87</Mono><Mono>ML-KEM-1024</Mono><Mono>3-of-5 Shamir</Mono><Mono>Bitcoin signet</Mono></div>
      </div>
      <div className="flex justify-center md:justify-end"><PlanCard /></div>
    </Section>
  );
}

const ADDRESS_TYPES = [
  { name: "Pay to public key", code: "P2PK", big: "Day 0", addr: "04 678a fd..  8f6e 5f9d", body: "The public key sits in the locking script. It has been readable since the coins arrived, including the earliest coins ever mined." },
  { name: "Taproot", code: "P2TR", big: "Day 0", addr: "tb1p 5d7r .. 9x2k q0w3", body: "The output key is the address. A quantum attacker does not need to wait for a spend." },
  { name: "Fresh SegWit", code: "P2WPKH", big: "At spend", addr: "tb1q 7s5j .. hjrf 2c8a", body: "Only a hash is public until you spend. Then the key sits in the mempool for minutes. Reused addresses stay exposed forever." },
];

function Exposure() {
  const [t, setT] = useState(1);
  const a = ADDRESS_TYPES[t];
  return (
    <Section id="exposure" className="py-24">
      <H>Is your key already out?</H>
      <Lede>Quantum attacks start from a public key. Some outputs show it from day one.</Lede>
      <div className="mt-14"><Mono>{a.addr}</Mono></div>
      <div className="mt-2 font-mono text-[72px] font-light leading-[1] tracking-[-0.04em] text-neon sm:text-[104px] md:text-[120px]" aria-live="polite">{a.big}</div>
      <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-white/60">{a.body}</p>
      <div role="tablist" aria-label="address types" className="mt-10 grid grid-cols-3 gap-4 md:gap-6">
        {ADDRESS_TYPES.map((x, i) => (
          <button key={x.code} role="tab" aria-selected={i === t} type="button" onClick={() => setT(i)}
            className={`border-t pt-4 text-left transition ${i === t ? "border-white/70" : "border-white/10 hover:border-white/30"}`}>
            <span className={`block text-[14px] font-medium ${i === t ? "text-text" : "text-white/60"}`}>{x.name}</span>
            <Mono className="text-[12px]">{x.code}</Mono>
          </button>
        ))}
      </div>
      <a href={href("exposure")} className="mt-10 inline-flex items-center gap-2 text-[15px] text-text underline decoration-white/20 underline-offset-[6px] hover:decoration-lime">Scan an address <Arrow /></a>
    </Section>
  );
}

const BAND = [Lock, KeyIcon, Node, Shield, Phone, Canary, Lock, KeyIcon, Node, Shield, Phone, Canary];
const Band = ({ reverse = false }: { reverse?: boolean }) => (
  <div className="flex w-max gap-4" style={{ animation: `band 28s linear infinite${reverse ? " reverse" : ""}` }}>
    {[...BAND, ...BAND].map((Icon, i) => (
      <span key={i} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-edge bg-white/[0.04] text-white/60"><Icon className="h-[18px] w-[18px]" /></span>
    ))}
  </div>
);

function Keepers() {
  return (
    <Section id="keepers" className="grid items-center gap-14 py-24 md:grid-cols-2">
      <div>
        <H>Nobody holds the escape.</H>
        <Lede>Its key is split five ways and each share is sealed to one keeper with ML-KEM-1024.</Lede>
        <dl className="mt-7 flex flex-wrap gap-x-8 gap-y-2">
          {[["Keepers", "Five"], ["Release", "Any three"], ["Bond", "5 QOR each"]].map(([k, v]) => (
            <div key={k} className="flex items-baseline gap-2"><dt className="text-[14px] font-medium text-text">{k}</dt><dd className="font-mono text-[13px] text-white/50">{v}</dd></div>
          ))}
        </dl>
        <p className="mt-7 max-w-md text-[15px] leading-relaxed text-white/50">
          If a keeper's share turns up before a trigger, anyone can prove the leak on chain and the keeper loses its bond.
          Two keepers together learn nothing.
        </p>
      </div>
      <div className="relative overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_18%,#000_82%,transparent)]" aria-hidden>
        <div className="space-y-4"><Band /><Band reverse /></div>
      </div>
    </Section>
  );
}

const FEED: [string, string, string][] = [
  ["Rung 1 broken", "0x5fb6…d873", "Verified"],
  ["Share 01 posted", "keeper k1", "Verified"],
  ["Share 02 posted", "keeper k3", "Verified"],
  ["Share 03 posted", "keeper k4", "Pending"],
  ["Evacuation", "tb1q 9h4x…f0za", "Pending"],
];

function Escape() {
  return (
    <Section id="escape" className="py-24">
      <H>You sign the escape once.</H>
      <Lede>Today, while your key is still yours alone.</Lede>
      <div className="mt-14 grid gap-14 md:grid-cols-2">
        <div>
          <ol className="space-y-6">
            {[
              ["Pre-sign", "Each coin is paired with one output to your harbor and signed SIGHASH_SINGLE | ANYONECANPAY."],
              ["Seal", "The signed transactions go into an AES-256-GCM bundle. Its key is split 3-of-5 and sealed to the keepers."],
              ["Release", "Nothing moves until a trigger. Then any three keepers rebuild the bundle and broadcast it."],
            ].map(([t, d], i) => (
              <li key={t} className="grid grid-cols-[2.75rem_1fr]">
                <Mono className="pt-0.5">{String(i + 1).padStart(2, "0")}</Mono>
                <span><span className="block text-[15px] font-medium text-text">{t}</span><span className="text-[15px] leading-relaxed text-white/60">{d}</span></span>
              </li>
            ))}
          </ol>
          <a href={href("plans", "new")} className="mt-9 inline-flex rounded-full border border-edge bg-chip/60 px-5 py-2.5 text-[15px] font-medium text-text hover:bg-chip">Seal a plan</a>
        </div>
        <div>
          <p className="mb-4 text-[15px] text-white/60">Keepers broadcast it. They cannot redirect it.</p>
          <div className="space-y-2.5">
            {FEED.map(([t, m, s]) => (
              <div key={t} className="flex items-center justify-between gap-3 rounded-panel border border-edge bg-card px-4 py-3.5">
                <span className="flex min-w-0 items-baseline gap-3"><span className="text-[15px] font-medium text-text">{t}</span><Mono className="truncate">{m}</Mono></span>
                <Tag tone={s === "Verified" ? "lime" : "muted"}>{s}</Tag>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[13px] text-white/40">The outputs were fixed when you signed. A keeper only adds a fee input of its own.</p>
        </div>
      </div>
    </Section>
  );
}

function Triggers() {
  const items = [
    { icon: Pulse, t: "Panic", k: "You", d: "Sign with your ML-DSA-87 key and the plan triggers at once, with no grace period. The signature is 4,627 bytes and checked by a precompile.", tag: "Immediate" },
    { icon: Lock, t: "Missed heartbeat", k: "Silence", d: "Check in every day or week. If you stop, keepers may release after the period ends. For lost keys and lost owners.", tag: "1 day · 7 days" },
    { icon: Canary, t: "Coalmine canary", k: "The curve", d: "A broken on-chain rung means elliptic curves are weakening. Your policy decides: warn me, ask me, or act.", tag: "By policy" },
  ];
  return (
    <Section className="py-24">
      <H>Three ways out.</H>
      <Lede>Pick any mix when you seal the plan. Each one is checked on chain.</Lede>
      <div className="mt-12 grid gap-4 md:grid-cols-3">
        {items.map(({ icon: Icon, t, k, d, tag }) => (
          <div key={t} className="flex flex-col rounded-[22px] border border-edge bg-card p-6">
            <div className="flex items-center justify-between">
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-edge bg-white/[0.04] text-text"><Icon className="h-[18px] w-[18px]" /></span>
              <Tag>{tag}</Tag>
            </div>
            <div className="mt-8 text-[17px] font-medium text-text">{t}</div>
            <Mono className="mt-0.5">Trigger: {k.toLowerCase()}</Mono>
            <p className="mt-4 text-[15px] leading-relaxed text-white/60">{d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Coalmine() {
  const rungs = NETWORK.contracts.filter((c) => c.name.startsWith("Coalmine rung"));
  return (
    <Section id="coalmine" className="grid gap-14 py-24 md:grid-cols-[1fr_1.1fr]">
      <div>
        <H>A canary in the coal mine.</H>
        <Lede>Elliptic-curve puzzles on chain, each with a bounty. When one is solved, the contract records it and plans that listen react.</Lede>
        <dl className="mt-7 flex flex-wrap gap-x-8 gap-y-2">
          {[["Warn me", "advisory"], ["Ask me", "your approval"], ["Act", "20-block grace"]].map(([k, v]) => (
            <div key={k} className="flex items-baseline gap-2"><dt className="text-[14px] font-medium text-text">{k}</dt><dd className="font-mono text-[13px] text-white/50">{v}</dd></div>
          ))}
        </dl>
        <p className="mt-7 max-w-md rounded-panel border border-warn/25 bg-warn/[0.04] px-4 py-3 text-[14px] leading-relaxed text-white/70">
          Today's 40-bit rung is a classical benchmark a laptop can solve. It shows the wiring, not a quantum result.
        </p>
      </div>
      <div className="rounded-[22px] border border-edge bg-card p-6">
        <div className="flex items-center justify-between"><span className="text-[15px] font-medium text-text">Coalmine</span><Mono>{NETWORK.chain}</Mono></div>
        <div className="mt-5 space-y-2.5">
          {rungs.map((r, i) => (
            <a key={r.address} href={addressLink(r.address)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 rounded-panel border border-edge bg-panel px-4 py-3.5 transition hover:border-white/20">
              <span className="flex items-center gap-3">
                <Mono className="text-white/40">{String(i + 1).padStart(2, "0")}</Mono>
                <span><span className="block text-[15px] font-medium text-text">Rung {i + 1}</span><Mono className="text-[12px]">{r.address.slice(0, 6)}…{r.address.slice(-4)}</Mono></span>
              </span>
              <span className="flex items-center gap-2"><Tag>40-bit</Tag><Tag tone={i ? "muted" : "lime"}>{i ? "Backup" : "Bound to plans"}</Tag></span>
            </a>
          ))}
          <div className="flex items-center justify-between rounded-panel border border-dashed border-edge px-4 py-3.5 text-white/40">
            <span className="text-[15px]">Larger rungs</span><Mono>curated per network</Mono>
          </div>
        </div>
        <p className="mt-5 text-[14px] text-muted">Every plan binds its rung address when it is sealed.</p>
      </div>
    </Section>
  );
}

function Shares() {
  return (
    <Section className="py-24">
      <H>Lose the key, not the coins.</H>
      <Lede>Five sealed shares. Any three open the escape.</Lede>
      <div className="mt-12 rounded-[22px] border border-edge bg-card p-6">
        <div className="flex items-center justify-between"><span className="text-[15px] font-medium text-text">Release key</span><Mono>3 of 5 shares</Mono></div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[1, 0, 1, 1, 0].map((on, i) => (
            <div key={i} className="flex items-center gap-3 rounded-panel border border-edge bg-tile px-4 py-3.5 font-mono text-[13px]">
              <span className="text-white/40">{String(i + 1).padStart(2, "0")}</span>
              <span className={`tracking-[0.25em] ${on ? "text-neon" : "text-white/60"}`}>••••••</span>
            </div>
          ))}
        </div>
        <p className="mt-5 font-mono text-[13px] text-white/50">Hidden until a trigger.</p>
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {[["1,786 bytes", "per sealed share: ML-KEM-1024 + X25519 envelope"], ["4,627 bytes", "per owner signature: ML-DSA-87, FIPS 204"], ["0 keys", "on any server. Signing happens in your terminal"]].map(([n, d]) => (
          <div key={n} className="rounded-panel border border-edge px-5 py-4"><div className="font-mono text-[22px] font-light text-text">{n}</div><div className="mt-1 text-[14px] text-white/50">{d}</div></div>
        ))}
      </div>
    </Section>
  );
}

function Honesty() {
  return (
    <Section className="py-24">
      <H>Cancel is not revoke.</H>
      <Lede>Casa says exactly what each button does.</Lede>
      <div className="mt-12 grid gap-4 md:grid-cols-2">
        <div className="rounded-[22px] border border-edge bg-card p-6">
          <div className="flex items-center justify-between"><span className="text-[17px] font-medium text-text">Cancel</span><Tag>Soft</Tag></div>
          <p className="mt-4 text-[15px] leading-relaxed text-white/60">Signed with ML-DSA-87. Honest keepers stop. The pre-signed transaction stays valid until its source coins are spent.</p>
        </div>
        <div className="rounded-[22px] border border-moss/70 bg-card p-6">
          <div className="flex items-center justify-between"><span className="text-[17px] font-medium text-text">Revoke</span><Tag tone="lime">Final</Tag></div>
          <p className="mt-4 text-[15px] leading-relaxed text-white/60">Spends every source coin to a fresh address with SIGHASH_ALL. Once it confirms, the escape can never be broadcast.</p>
        </div>
      </div>
    </Section>
  );
}

function Stack() {
  return (
    <Section className="grid gap-14 py-24 md:grid-cols-[1fr_1.2fr]">
      <div>
        <H>Post-quantum where it counts.</H>
        <Lede>Owner signatures and keeper envelopes use NIST's new standards. Bitcoin stays Bitcoin.</Lede>
        <dl className="mt-8 space-y-3">
          {[["Signatures", "ML-DSA-87 · FIPS 204"], ["Envelopes", "ML-KEM-1024 + X25519"], ["Chain", `${NETWORK.chain} · EVM ${NETWORK.evmChainId}`], ["Bitcoin", NETWORK.bitcoin]].map(([k, v]) => (
            <div key={k} className="flex items-baseline gap-3 border-b border-white/5 pb-3"><dt className="w-28 text-[14px] font-medium text-text">{k}</dt><dd className="font-mono text-[13px] text-white/50">{v}</dd></div>
          ))}
        </dl>
      </div>
      <div className="rounded-[22px] border border-edge bg-card p-6">
        <div className="flex items-center justify-between"><span className="text-[15px] font-medium text-text">Contracts</span><Tag tone="warn">Testnet</Tag></div>
        <ul className="mt-4 divide-y divide-white/5">
          {NETWORK.contracts.map((c) => (
            <li key={c.address}>
              <a href={addressLink(c.address)} target="_blank" rel="noreferrer" className="group flex items-center justify-between gap-3 py-3">
                <span><span className="block text-[15px] text-text">{c.name}</span><span className="text-[13px] text-white/45">{c.role}</span></span>
                <Mono className="group-hover:text-text">{c.address.slice(0, 6)}…{c.address.slice(-4)}</Mono>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

const QA: [string, string][] = [
  ["Does Casa hold my bitcoin?", "No. Your coins stay where they are. Casa pre-signs transactions that can only pay your own harbor address, then seals them. Nobody, including the keepers, can change where they go."],
  ["What is a harbor?", "A fresh address whose public key has never touched the chain. It is fixed when you seal the plan. When post-quantum outputs exist on Bitcoin, you move the coins on from there."],
  ["What can a keeper do on its own?", "Nothing useful. One share reveals nothing. If its share turns up before a trigger, anyone can prove the leak on chain and the keeper loses its bond. A released transaction can only add a fee input."],
  ["Why QoreChain?", "It verifies ML-DSA-87 signatures natively and carries ML-KEM key registration, so the owner's panic and the keepers' envelopes are post-quantum from end to end."],
  ["Is this ready for real money?", "No. Casa runs on the qorechain-diana testnet and Bitcoin signet only. It is a hackathon build and has not been audited."],
  ["What happens if I cancel?", "Honest keepers stop and the plan closes. The pre-signed transaction stays valid until its source coins are spent, so use Revoke if you need a hard stop."],
];

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <Section id="faq" className="grid gap-14 py-24 md:grid-cols-[1fr_1.6fr]">
      <div><H>Questions.</H><Lede>Short answers. The protocol notes have the long ones.</Lede></div>
      <div className="divide-y divide-white/10 border-y border-white/10">
        {QA.map(([q, a], i) => (
          <div key={q}>
            <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} className="flex w-full items-center justify-between gap-4 py-5 text-left">
              <span className="text-[16px] font-medium text-text">{q}</span>
              <span className={`font-mono text-[18px] text-white/50 transition ${open === i ? "rotate-45" : ""}`} aria-hidden>+</span>
            </button>
            {open === i && <p className="-mt-1 pb-5 pr-8 text-[15px] leading-relaxed text-white/60">{a}</p>}
          </div>
        ))}
      </div>
    </Section>
  );
}

// Final CTA over a square grid with a few olive-bordered cells (Held's closing section).
const CELLS = new Set(["0-2", "1-1", "3-0", "3-3", "1-10", "2-10", "3-9", "4-6", "0-8"]);
function FinalCta() {
  const cols = 12, rows = 5;
  return (
    <section className="relative mx-auto max-w-[1120px] overflow-hidden px-6 py-28">
      <div className="pointer-events-none absolute inset-x-6 top-1/2 grid -translate-y-1/2 [mask-image:radial-gradient(ellipse_at_center,#000_45%,transparent_78%)]" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }} aria-hidden>
        {Array.from({ length: rows * cols }, (_, i) => {
          const k = `${Math.floor(i / cols)}-${i % cols}`;
          return <div key={k} className={`aspect-[1.55] border-[0.5px] ${CELLS.has(k) ? "border-[#4d5a1e]" : "border-white/[0.045]"}`} />;
        })}
      </div>
      <div className="relative text-center">
        <CasaMark className="mx-auto mb-7 h-12 w-auto text-text" />
        <h2 className="font-display text-[34px] font-light leading-[1.05] tracking-[-0.035em] text-text md:text-[42px]">Casa stays on your machine.</h2>
        <p className="mt-3 text-[17px] text-white/60">No account. You sign every escape.</p>
        <OpenCasa className="mt-7" />
      </div>
    </section>
  );
}

function Footer() {
  const cols: [string, [string, string][]][] = [
    ["App", [["Overview", href("overview")], ["Exposure", href("exposure")], ["Plans", href("plans")], ["Live", href("live")]]],
    ["Network", [["Keepers", href("keepers")], ["Coalmine", href("coalmine")], ["Explorer", addressLink(NETWORK.contracts[0].address)], ["Source", REPO]]],
  ];
  return (
    <footer className="border-t border-white/5">
      <div className="mx-auto flex max-w-page flex-col justify-between gap-12 px-6 pb-12 pt-16 md:flex-row md:items-end">
        <div>
          <CasaMark className="h-9 w-auto text-text" />
          <div className="mt-3 font-mono text-[13px] text-white/50">Keys on this machine.</div>
          <p className="mt-8 max-w-sm text-[12px] leading-relaxed text-white/35">
            Testnet only: qorechain-diana and Bitcoin signet. Not audited, not production-safe. The 40-bit
            Coalmine rung is a classical benchmark, not a quantum result. MIT licensed.
          </p>
        </div>
        <div className="flex gap-16">
          {cols.map(([h, links]) => (
            <div key={h} className="flex flex-col gap-2.5 md:items-end">
              <span className="mb-1 font-mono text-[12px] text-white/40">{h}</span>
              {links.map(([l, u]) => <a key={l} href={u} {...(u.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})} className="text-[15px] text-text/90 hover:text-lime">{l}</a>)}
            </div>
          ))}
        </div>
      </div>
    </footer>
  );
}

export function Landing({ anchor }: { anchor?: string }) {
  useEffect(() => { if (anchor && NAV.some(([id]) => id === anchor)) setTimeout(() => scrollTo(anchor), 50); else scrollTo("top"); }, [anchor]);
  useEffect(() => { document.title = "Casa · a post-quantum escape for Bitcoin"; }, []);
  return (
    <div id="top" className="min-h-screen">
      <Nav />
      <main>
        <Hero /><Exposure /><Keepers /><Escape /><Triggers /><Coalmine /><Shares /><Honesty /><Stack /><Faq /><FinalCta />
      </main>
      <Footer />
    </div>
  );
}
