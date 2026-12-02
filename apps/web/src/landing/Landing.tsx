// The public landing page. Independent from the app: its own nav, its own footer, no API calls.
// Layout follows the Framer template Merito section by section: guilloché hero with a stat row, a
// black "choose" picker, step cards, rules in plain words, a black record table with a certificate,
// an interactive calculator, a list beside a feature card, FAQ, a colour band CTA and a black footer.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CasaLogo, CasaMark, Arrow, Check, Lock, KeyIcon, Shield, Node, Canary, Pulse, Scan, Doc, Close, Menu } from "../components/icons";
import { useFocusTrap } from "../components/a11y";
import { Guilloche, PillLink, Ruler, TwoTone } from "../components/ornament";
import { NETWORK, REPO, addressLink } from "../network";
import { demoHref, href } from "../router";

const NAV: [string, string][] = [["how", "How it works"], ["triggers", "Triggers"], ["exposure", "Exposure"], ["coalmine", "Coalmine"], ["faq", "FAQ"]];
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
const W = ({ children, className = "" }: { children: ReactNode; className?: string }) => <div data-reveal className={`reveal mx-auto max-w-page px-5 md:px-8 ${className}`}>{children}</div>;
const H = "text-[37px] leading-[1.05] md:text-[52px] md:leading-[1.08]";
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { const on = () => setScrolled(scrollY > 10); on(); addEventListener("scroll", on, { passive: true }); return () => removeEventListener("scroll", on); }, []);
  useEffect(() => { const m = matchMedia("(min-width: 1280px)"); const on = () => { if (m.matches) setMenu(false); }; m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, []);
  useFocusTrap(panel, menu, { onEscape: () => setMenu(false) });
  const go = (id: string) => { setMenu(false); scrollTo(id); };
  return (
    <header className={`sticky top-0 z-40 border-b transition ${scrolled || menu ? "border-edge bg-bg/95 backdrop-blur-md" : "border-transparent bg-bg"}`}>
      <div ref={panel}>
        <div className="mx-auto flex h-[72px] max-w-page items-center justify-between gap-3 px-5 md:px-8">
          <a href="#/" onClick={(e) => { e.preventDefault(); go("top"); }} aria-label="Casa home"><CasaLogo size="h-8" /></a>
          <nav aria-label="sections" className="hidden items-center gap-8 text-[15px] text-ink/70 lg:flex">
            {NAV.map(([id, l]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); scrollTo(id); }} className="transition hover:text-ink">{l}</a>)}
          </nav>
          <div className="flex items-center gap-2 sm:gap-5">
            <a href={demoHref("overview")} className="hidden items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-[14px] font-medium text-ink transition hover:border-ink/40 sm:inline-flex"><span className="h-1.5 w-1.5 rounded-full bg-gold" />Live demo</a>
            <a href={href("overview")} className="hidden text-[15px] text-ink/70 hover:text-ink xl:block">Open app</a>
            <PillLink href={href("plans", "new")} className="hidden min-[400px]:inline-flex">Seal a plan</PillLink>
            <button type="button" onClick={() => setMenu((x) => !x)} aria-label={menu ? "close menu" : "open menu"} aria-expanded={menu} aria-controls="landing-menu"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge bg-ink/[0.03] text-ink transition hover:bg-ink/[0.07] xl:hidden">
              {menu ? <Close className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
        {menu && (
          <nav id="landing-menu" aria-label="menu" className="max-h-[calc(100vh-72px)] overflow-y-auto border-t border-edge bg-bg px-5 pb-6 pt-2 shadow-[0_18px_30px_-18px_rgba(10,10,10,.25)] xl:hidden">
            <ul className="divide-y divide-ink/10">
              {NAV.map(([id, l]) => (
                <li key={id}><a href={`#${id}`} onClick={(e) => { e.preventDefault(); go(id); }} className="flex items-center justify-between py-3.5 text-[17px] font-medium text-ink">{l}<Arrow className="h-4 w-4 text-ink/60" /></a></li>
              ))}
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              <a href={demoHref("overview")} onClick={() => setMenu(false)} className="inline-flex items-center gap-2 rounded-full border border-ink/15 px-4 py-2.5 text-[15px] font-medium text-ink"><span className="h-1.5 w-1.5 rounded-full bg-gold" />Live demo</a>
              <a href={href("overview")} onClick={() => setMenu(false)} className="inline-flex items-center rounded-full border border-ink/15 px-4 py-2.5 text-[15px] font-medium text-ink">Open app</a>
              <PillLink href={href("plans", "new")} onClick={() => setMenu(false)}>Seal a plan</PillLink>
            </div>
          </nav>
        )}
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section>
      <W className="grid items-center gap-10 pb-12 pt-14 lg:grid-cols-[1.2fr_1fr] lg:pt-20">
        <div>
          <h1 className="font-display text-[40px] font-medium leading-[1.06] tracking-[-0.03em] text-ink sm:text-[50px] lg:text-[55px] xl:text-[61px]">
            Keep your bitcoin.<br />
            <span className="text-ink/45">Pre-sign the escape.<br />Seal it to five keepers.<br />Leave before it breaks.</span>
          </h1>
          <div className="mt-9 flex flex-wrap gap-3">
            <PillLink href={href("overview")}>Open Casa</PillLink>
            <PillLink tone="light" href={demoHref("overview")}>See the live demo</PillLink>
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-[560px]">
          <Guilloche size={560} className="!h-auto !w-full aspect-square">
            <div className="font-display text-[59px] font-medium leading-none tracking-[-0.03em] text-ink md:text-[77px]">3 of 5</div>
            <div className="mt-2 text-[16px] text-ink/65">keepers open the escape</div>
          </Guilloche>
          <div className="absolute bottom-6 right-0 flex items-center gap-3 rounded-xl border border-edge bg-white py-2.5 pl-2.5 pr-4 shadow-[0_12px_30px_-12px_rgba(10,10,10,.25)] md:bottom-10">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-ink text-white"><Check className="h-4 w-4" /></span>
            <span className="text-[14px] font-medium text-ink">10,000 sats escaped to the harbor <span className="font-normal text-ink/60">· signet, E1</span></span>
          </div>
        </div>
      </W>
      <W>
        <dl className="grid grid-cols-2 border-t border-edge lg:grid-cols-4">
          {[["5", "keepers bonded on chain"], ["3 of 5", "shares open the escape"], ["4,627 B", "ML-DSA-87 owner signature"], ["1,786 B", "ML-KEM sealed share"]].map(([v, l], i) => (
            <div key={l} className={`py-7 ${i ? "lg:border-l lg:border-edge lg:pl-8" : ""} ${i % 2 ? "border-l border-edge pl-6 lg:pl-8" : ""}`}>
              <dt className="font-display text-[31px] font-medium leading-none tracking-[-0.03em] text-ink md:text-[37px]">{v}</dt>
              <dd className="mt-2 text-[15px] text-ink/65">{l}</dd>
            </div>
          ))}
        </dl>
      </W>
    </section>
  );
}

type Trig = "Panic" | "Heartbeat" | "Coalmine";
const TRIG: Record<Trig, { icon: typeof Pulse; who: string; wait: string; signed: string; note: string }> = {
  Panic: { icon: Pulse, who: "You", wait: "None", signed: "ML-DSA-87", note: "You sign a panic with your post-quantum key. The plan triggers in that transaction." },
  Heartbeat: { icon: Lock, who: "Anyone, once you go quiet", wait: "20 blocks after the period ends", signed: "Your check-ins", note: "Check in every day or week. Miss the period and anyone can trigger the plan." },
  Coalmine: { icon: Canary, who: "A solved rung", wait: "20 blocks", signed: "By your policy", note: "A broken curve puzzle triggers the plan if your policy says act; otherwise it warns or asks you." },
};

function Picker() {
  const [t, setT] = useState<Trig>("Panic");
  const [k, setK] = useState(3);
  const x = TRIG[t];
  return (
    <section id="triggers" className="scroll-mt-16 bg-night text-white">
      <W className="py-20 md:py-24">
        <TwoTone dark a="Choose your trigger." b="Every rule updates as you pick." className={H} />
        <div className="mt-10 flex flex-wrap items-center justify-between gap-4">
          <div role="tablist" aria-label="trigger" className="flex flex-wrap gap-2">
            {(Object.keys(TRIG) as Trig[]).map((n) => (
              <button key={n} role="tab" aria-selected={t === n} type="button" onClick={() => setT(n)}
                className={`rounded-full border px-5 py-2.5 text-[16px] font-medium transition ${t === n ? "border-white bg-white text-ink" : "border-white/20 text-white hover:border-white/45"}`}>{n}</button>
            ))}
          </div>
          <span className="text-[14px] text-white/60">Mix any of them in one plan</span>
        </div>
        <Ruler className="mt-10 text-white" />
        <div role="radiogroup" aria-label="threshold" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[2, 3, 4, 5].map((n) => (
            <button key={n} role="radio" aria-checked={k === n} type="button" onClick={() => setK(n)}
              className={`rounded-xl py-5 text-center transition ${k === n ? "bg-gold text-ink" : "text-white hover:bg-white/5"}`}>
              <span className="block font-display text-[37px] font-medium leading-none tracking-[-0.03em] md:text-[44px]">{n} of 5</span>
              <span className={`mt-2 block text-[15px] ${k === n ? "text-ink/70" : "text-white/60"}`}>{n === 3 ? "default" : n === 5 ? "everyone" : n === 2 ? "fewest" : "stricter"}</span>
            </button>
          ))}
        </div>
        <div className="mt-8 grid gap-3 lg:grid-cols-[1fr_1fr_1fr_1.25fr]">
          {[["Who pulls it", x.who, x.icon], ["Wait before release", x.wait, Shield], ["Signed by", x.signed, KeyIcon], ["Shares to open", `${k} of 5`, Node], ["Keepers allowed offline", String(5 - k), People2], ["Destination", "Your harbor only", Lock]].map(([l, v, I], i) => {
            const Icon = I as typeof Pulse;
            return (
              <div key={l as string} className={`rounded-2xl bg-night2 p-5 ${i === 3 ? "lg:col-start-1" : ""}`}>
                <div className="flex items-center gap-3 text-[15px] text-white/60"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-night3 text-white"><Icon className="h-4 w-4" /></span>{l as string}</div>
                <div className="mt-5 font-display text-[26px] font-medium leading-tight tracking-[-0.03em] text-white md:text-[29px]">{v as string}</div>
              </div>
            );
          }).slice(0, 6)}
          <div className="rounded-2xl bg-white p-6 text-ink lg:col-start-4 lg:row-span-2 lg:row-start-1">
            <div className="text-[17px] font-medium">{t}, {k} of 5</div>
            <div className="mt-3 font-display text-[74px] font-medium leading-none tracking-[-0.04em] md:text-[88px]">{k}/5</div>
            <p className="mt-4 text-[16px] leading-relaxed text-ink/65">{x.note} Then {k} keepers post their shares and the escape is broadcast to your harbor.</p>
            <PillLink href={href("plans", "new", { trigger: t === "Coalmine" ? "coalmine" : t.toLowerCase(), k: String(k) })} className="mt-6">Seal this plan</PillLink>
          </div>
        </div>
        <p className="mt-8 text-[15px] text-white/60">Testnet only. Casa runs on {NETWORK.chain} and Bitcoin signet. No real funds.</p>
        <div className="mt-12 flex flex-col gap-6 border-t border-white/10 pt-10 lg:flex-row lg:items-center lg:justify-between">
          <TwoTone dark a="Built on open standards" b="you can check yourself." className="text-[22px] leading-tight md:text-[24px]" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {["QoreChain", "ML-DSA-87", "ML-KEM-1024", "Bitcoin signet", "Shamir 3-of-5"].map((n) => <div key={n} className="rounded-xl bg-night2 px-5 py-4 text-center font-mono text-[13px] text-white/85">{n}</div>)}
          </div>
        </div>
      </W>
    </section>
  );
}
function People2({ className = "" }: { className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8M16 6.5l4 4M20 6.5l-4 4" /></svg>;
}

const STEPS: { n: string; t: string; d: string; icon: typeof Scan; chip: ReactNode }[] = [
  { n: "01", t: "Scan", d: "Check whether your address already shows its public key.", icon: Scan, chip: <><span className="h-2 w-2 rounded-full bg-danger" />P2TR · exposed</> },
  { n: "02", t: "Pre-sign", d: "Sign one transaction per coin, paying your fresh harbor address.", icon: Doc, chip: <span className="font-mono text-[11px]">SINGLE | ANYONECANPAY</span> },
  { n: "03", t: "Seal", d: "Encrypt the bundle, split its key 3-of-5, seal each share to a keeper.", icon: Lock, chip: <span className="flex gap-1">{[1, 1, 1, 1, 1].map((_, i) => <span key={i} className="h-2 w-2 rounded-full bg-gold" />)}</span> },
  { n: "04", t: "Release", d: "On a trigger, three keepers rebuild it and broadcast to your harbor.", icon: Arrow, chip: <><Check className="h-3.5 w-3.5" />Confirmed at harbor</> },
];

function How() {
  return (
    <section id="how" className="scroll-mt-16">
      <W className="py-20 md:py-28">
        <TwoTone a="From exposure to harbor." b="Four steps. Nothing moves until you say." className={H} />
        <Ruler className="mt-12 text-ink" />
        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ n, t, d, icon: Icon, chip }, i) => (
            <div key={n} className={`lift flex min-h-[280px] flex-col justify-between rounded-2xl p-6 ${i === 0 ? "bg-white" : "bg-white/70"} border border-edge`}>
              <div className="flex items-center justify-between">
                <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${i === 0 ? "bg-gold text-ink" : "bg-ink text-white"}`}><Icon className="h-4 w-4" /></span>
                <span className="font-mono text-[12px] text-ink/60">{n}</span>
              </div>
              <div>
                <span className="inline-flex items-center gap-2 rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink/75">{chip}</span>
                <div className="mt-5 font-display text-[24px] font-medium tracking-[-0.025em] text-ink">{t}</div>
                <p className="mt-2 text-[15px] leading-relaxed text-ink/65">{d}</p>
              </div>
            </div>
          ))}
        </div>
      </W>
    </section>
  );
}

function Rules() {
  const can = [["Check its sealed envelope", Check], ["Post its share after a trigger", Node], ["Broadcast with its own fee input", Arrow], ["Earn the keeper fee pool", KeyIcon]] as const;
  const cannot = [["Change where the coins go", Close], ["Open a share on its own", Lock], ["Leak early and keep its bond", Shield], ["See or use your keys", KeyIcon]] as const;
  return (
    <section className="bg-white">
      <W className="py-20 md:py-28">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <TwoTone a="Rules in plain words." b="Know what every button does." className={H} />
          <PillLink tone="light" href={demoHref("txs")}>Verify every transaction</PillLink>
        </div>
        <div className="mt-12 grid gap-3 md:grid-cols-2">
          {[["Keepers to open", "3", "of 5 post a share", "Any two together learn nothing"], ["Keys on any server", "0", "keys never leave your machine", "The web app only shows and asks"]].map(([l, big, sub, foot]) => (
            <div key={l} className="rounded-2xl bg-panel p-7">
              <div className="flex items-start justify-between gap-4"><span className="text-[19px] font-medium text-ink">{l}</span><span className="text-right text-[16px] text-ink/65">{sub}</span></div>
              <div className="mt-6 font-display text-[88px] font-medium leading-none tracking-[-0.04em] text-ink md:text-[110px]">{big}</div>
              <Ruler n={60} className="mt-6 text-ink" />
              <div className="mt-5 text-[16px] font-medium text-ink">{foot}</div>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {([["A keeper can", can, "bg-ink text-white"], ["A keeper cannot", cannot, "bg-danger text-white"]] as const).map(([t, items, badge]) => (
            <div key={t} className="rounded-2xl border border-edge p-6">
              <div className="flex items-center gap-3 font-display text-[24px] font-medium tracking-[-0.025em] text-ink"><span className={`flex h-8 w-8 items-center justify-center rounded-lg ${badge}`}>{t.endsWith("cannot") ? <Close className="h-4 w-4" /> : <Check className="h-4 w-4" />}</span>{t}</div>
              <ul className="mt-6 grid gap-4 sm:grid-cols-2">
                {items.map(([l, I]) => <li key={l} className="flex items-center gap-3 text-[16px] font-medium text-ink"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-panel text-ink/70"><I className="h-4 w-4" /></span>{l}</li>)}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded-2xl border border-edge p-6"><div className="flex items-center justify-between"><span className="text-[19px] font-medium text-ink">Cancel</span><span className="rounded-full bg-panel px-3 py-1 text-[13px] text-ink/70">Soft</span></div><p className="mt-3 text-[16px] leading-relaxed text-ink/65">Signed with ML-DSA-87. Honest keepers stop. The pre-signed transaction stays valid until its source coins are spent.</p></div>
          <div className="rounded-2xl border border-gold p-6"><div className="flex items-center justify-between"><span className="text-[19px] font-medium text-ink">Revoke</span><span className="rounded-full bg-gold px-3 py-1 text-[13px] text-ink">Final</span></div><p className="mt-3 text-[16px] leading-relaxed text-ink/65">Spends every source coin to a fresh address with SIGHASH_ALL. Once it confirms, the escape can never be broadcast.</p></div>
        </div>
      </W>
    </section>
  );
}

// The real E1 run (2 Dec 2026): every row links to its transaction.
const RECORD: [string, string, string, string, boolean][] = [
  ["Plan sealed", "QoreChain", "0xa7f1ca610cb46cec235ec5abbb1e4eaec1aa21cce18d099f25989fcc07d9d501", "13:47", true],
  ["ML-DSA-87 panic", "QoreChain", "0x10d03974ce6960bafda8a38015d0f4198d96ee6854938e14ca5d28c50970eb7e", "13:47", true],
  ["Share #3 posted (1 of 3) · k3", "QoreChain", "0xbb5a5fe5cbb1de417e00664ba415a8cfdce4494d30c4a09d670adba38ec43360", "13:47", true],
  ["Share #5 posted (2 of 3) · k5", "QoreChain", "0x417373a6a8ea819f79ecb5c784c32789d3a3df4de92c51e824dc5115c0ef2eee", "13:47", true],
  ["Share #1 posted (3 of 3) · k1", "QoreChain", "0x24eab0979f28168a835ac3c7590995686f4d639a60cef99ffde6c486919956ad", "14:10", true],
  ["Escape broadcast", "Bitcoin signet", "0811d7f2b50b2271e60b91db85f5cae20b27199889b491e50e77a95f2bd372a3", "block 333,426", false],
];
const txUrl = (chain: string, h: string) => chain === "Bitcoin signet" ? `https://mempool.space/signet/tx/${h}` : `https://explore.qore.network/tx/${h}`;

function Record() {
  return (
    <section className="bg-night text-white">
      <W className="py-20 md:py-28">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <TwoTone dark a="A real escape, on the record." b="Run on testnet on 2 December 2026." className={H} />
          <PillLink tone="ghost" href={demoHref("escape")}>Replay it in the demo</PillLink>
        </div>
        <div className="mt-12 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <div>
            <div className="hidden grid-cols-[1.4fr_1fr_1.2fr_1fr] gap-4 px-4 pb-3 text-[14px] text-white/60 md:grid"><span>Step</span><span>Chain</span><span>Reference</span><span className="text-right">When</span></div>
            <ul className="space-y-2">
              {RECORD.map(([s, c, r, w, ok]) => (
                <li key={s} className="grid grid-cols-2 items-center gap-2 rounded-xl bg-night2 px-4 py-3.5 md:grid-cols-[1.4fr_1fr_1.2fr_1fr] md:gap-4">
                  <span className="flex items-center gap-3 text-[16px] font-medium"><span className={`flex h-6 w-6 items-center justify-center rounded-md ${ok ? "bg-night3 text-white" : "bg-gold text-ink"}`}>{ok ? <Check className="h-3.5 w-3.5" /> : <Arrow className="h-3.5 w-3.5" />}</span>{s}</span>
                  <span className="text-[15px] text-white/60">{c}</span>
                  <a href={txUrl(c, r)} target="_blank" rel="noreferrer" className="font-mono text-[13px] text-white/70 underline decoration-white/20 underline-offset-4 hover:text-white">{short(r)}</a>
                  <span className="text-right text-[15px] text-white/60">{w}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-8 grid grid-cols-3 gap-4">
              {[["3 of 5", "shares posted"], ["0", "outputs changed"], ["834", "sats fee, paid by the keeper"]].map(([v, l]) => (
                <div key={l}><dt className="font-display text-[33px] font-medium leading-none tracking-[-0.03em] md:text-[37px]">{v}</dt><dd className="mt-2 text-[15px] text-white/60">{l}</dd></div>
              ))}
            </dl>
            <p className="mt-6 text-[13px] text-white/60">Test E1 on qorechain-diana and Bitcoin signet. Click any hash to verify it.</p>
          </div>
          <div className="relative overflow-hidden rounded-2xl bg-white p-7 text-ink">
            <div className="pointer-events-none absolute -right-40 -top-40 opacity-50"><Guilloche size={420} /></div>
            <div className="relative">
              <div className="flex items-center justify-between"><span className="text-[18px] font-medium">Certificate of evacuation</span><span className="text-[14px] text-ink/60">Signet block 333,426</span></div>
              <div className="mt-10 font-display text-[33px] font-medium leading-tight tracking-[-0.03em] md:text-[40px]">Your harbor</div>
              <div className="text-[16px] text-ink/65">has received</div>
              <div className="mt-3 font-display text-[55px] font-medium leading-none tracking-[-0.04em] md:text-[66px]">10,000<span className="ml-2 text-[22px] text-ink/60">sats</span></div>
              <ul className="mt-8 divide-y divide-ink/10 border-y border-ink/10 text-[15px]">
                {[["Plan", "0x8d2e…e072"], ["Triggered by", "ML-DSA-87 panic"], ["Outputs", "unchanged ✓"]].map(([k, v]) => <li key={k} className="flex justify-between py-3"><span className="text-ink/60">{k}</span><span className="font-medium">{v}</span></li>)}
              </ul>
              <div className="mt-5 flex items-center justify-between text-[15px] font-medium"><a href="https://mempool.space/signet/tx/0811d7f2b50b2271e60b91db85f5cae20b27199889b491e50e77a95f2bd372a3" target="_blank" rel="noreferrer" className="underline decoration-ink/20 underline-offset-4">Verify on mempool.space</a><span className="h-7 w-7 rounded-full border-[5px] border-gold" aria-hidden /></div>
            </div>
          </div>
        </div>
      </W>
    </section>
  );
}

const TYPES = [
  { id: "P2PK", name: "Pay to public key", always: true, since: "since the coins arrived" },
  { id: "P2PKH", name: "Legacy", always: false, since: "" },
  { id: "P2WPKH", name: "SegWit", always: false, since: "" },
  { id: "P2TR", name: "Taproot", always: true, since: "since the coins arrived" },
];

function Calculator() {
  const [ty, setTy] = useState(3);
  const [spent, setSpent] = useState(false);
  const x = TYPES[ty];
  const exposed = x.always || spent;
  const why = x.always ? `The ${x.id === "P2TR" ? "output key is the address" : "public key is in the locking script"}: anyone can read it ${x.since}.`
    : spent ? "Spending from an address puts its public key on chain. Every coin still there is exposed." : "Only a hash of the key is public. It appears in the mempool when you spend, for a few minutes.";
  return (
    <section id="exposure" className="scroll-mt-16">
      <W className="py-20 md:py-28">
        <TwoTone a="Is your key already out?" b="Pick your address, the answer follows." className={H} />
        <div className="mt-12 grid overflow-hidden rounded-2xl border border-edge lg:grid-cols-[1.4fr_1fr]">
          <div className="bg-white p-6 md:p-8">
            <div className="text-[16px] text-ink/65">Address type</div>
            <div role="radiogroup" aria-label="address type" className="mt-3 flex flex-wrap gap-2">
              {TYPES.map((t, i) => (
                <button key={t.id} role="radio" aria-checked={ty === i} type="button" onClick={() => setTy(i)}
                  className={`rounded-full border px-4 py-2 text-[15px] font-medium transition ${ty === i ? "border-ink bg-ink text-white" : "border-edge text-ink hover:border-ink/30"}`}>{t.name} <span className={`font-mono text-[12px] ${ty === i ? "text-white/70" : "text-ink/60"}`}>{t.id}</span></button>
              ))}
            </div>
            <div className="mt-10 flex items-center justify-between"><span className="text-[16px] text-ink/65">Have you ever spent from this address?</span><span className="font-display text-[31px] font-medium tracking-[-0.03em] text-ink">{x.always ? "n/a" : spent ? "Yes" : "No"}</span></div>
            <Ruler className="mt-4 text-ink" />
            <div className="mt-4 flex gap-2">
              {[["No", false], ["Yes", true]].map(([l, v]) => (
                <button key={l as string} type="button" disabled={x.always} aria-pressed={spent === v} onClick={() => setSpent(v as boolean)}
                  className={`rounded-full border px-5 py-2 text-[15px] font-medium transition disabled:opacity-35 ${spent === v && !x.always ? "border-ink bg-ink text-white" : "border-edge text-ink"}`}>{l as string}</button>
              ))}
            </div>
            <p className="mt-10 text-[14px] text-ink/60">A quantum attacker starts from a public key. Casa can't hide a key that is already out; it moves the coins first.</p>
          </div>
          <div className={`flex flex-col justify-between p-6 md:p-8 ${exposed ? "bg-gold" : "bg-night text-white"}`}>
            <div>
              <div className="text-[17px] font-medium">Your key is</div>
              <div className="mt-3 font-display text-[59px] font-medium leading-none tracking-[-0.04em] md:text-[77px]" aria-live="polite">{exposed ? "Exposed" : "Hidden"}</div>
              <p className={`mt-4 text-[16px] leading-relaxed ${exposed ? "text-ink/70" : "text-white/65"}`}>{why}</p>
            </div>
            <PillLink href={href("exposure")} tone={exposed ? "dark" : "light"} className="mt-8 self-start">Scan an address</PillLink>
          </div>
        </div>
        <p className="mt-4 text-[14px] text-ink/60">A guide only. The Exposure page checks a real address against the chain.</p>
      </W>
    </section>
  );
}

function Coalmine() {
  const rungs = NETWORK.contracts.filter((c) => c.name.startsWith("Coalmine rung"));
  return (
    <section id="coalmine" className="scroll-mt-16 bg-white">
      <W className="py-20 md:py-28">
        <TwoTone a="A canary for the curve." b="When a puzzle breaks, plans react." className={H} />
        <div className="mt-12 grid gap-6 lg:grid-cols-[1fr_1.6fr]">
          <ul className="space-y-2">
            {rungs.map((r, i) => (
              <li key={r.address}>
                <a href={addressLink(r.address)} target="_blank" rel="noreferrer" className={`flex items-center justify-between gap-3 rounded-xl px-4 py-4 transition ${i === 0 ? "bg-panel" : "hover:bg-panel"}`}>
                  <span className="flex items-center gap-4"><span className="font-display text-[31px] font-medium leading-none text-brass">{i + 1}</span><span><span className="block text-[17px] font-medium text-ink">Rung {i + 1}</span><span className="font-mono text-[12px] text-ink/60">{short(r.address)} · 40-bit</span></span></span>
                  <span className="text-[15px] font-medium text-ink">{i ? "Backup" : "Bound to plans"}</span>
                </a>
              </li>
            ))}
            <li className="flex items-center justify-between rounded-xl border border-dashed border-edge px-4 py-4 text-ink/60"><span className="text-[17px]">Larger rungs</span><span className="text-[14px]">curated per network</span></li>
          </ul>
          <div className="relative grid overflow-hidden rounded-2xl bg-panel md:grid-cols-[1fr_1.2fr]">
            <div className="flex items-center justify-center p-6"><Guilloche size={300} color="#83632A"><Canary className="h-10 w-10 text-ink" /></Guilloche></div>
            <div className="flex flex-col justify-center p-7">
              <p className="font-display text-[24px] font-medium leading-snug tracking-[-0.025em] text-ink md:text-[28px]">Today's 40-bit rung is a classical benchmark a laptop can solve. It shows the wiring, not a quantum result.</p>
              <dl className="mt-6 space-y-2 text-[15px]">
                {[["Warn me", "advisory only"], ["Ask me", "waits for your approval"], ["Act", "triggers after 20 blocks"]].map(([k, v]) => <div key={k} className="flex justify-between border-b border-ink/10 pb-2"><dt className="font-medium text-ink">{k}</dt><dd className="text-ink/60">{v}</dd></div>)}
              </dl>
            </div>
          </div>
        </div>
      </W>
    </section>
  );
}

const QA: [string, string][] = [
  ["Does Casa hold my bitcoin?", "No. Your coins stay where they are. Casa pre-signs transactions that can only pay your own harbor address, then seals them. Nobody, including the keepers, can change where they go."],
  ["What is a harbor?", "A fresh address whose public key has never touched the chain. It is fixed when you seal the plan. When post-quantum outputs exist on Bitcoin, you move the coins on from there."],
  ["What can a keeper do on its own?", "Nothing useful. One share reveals nothing. If its share turns up before a trigger, anyone can prove the leak on chain and the keeper loses its bond."],
  ["Why QoreChain?", "It verifies ML-DSA-87 signatures natively and registers ML-KEM keys. The owner's actions (panic, approve, cancel, heartbeat) are signed with ML-DSA-87 and each keeper's share travels in an ML-KEM-1024 envelope. Two parts are still classical: keepers post their shares with ordinary transactions, and the Bitcoin escape itself is an ECDSA-signed transaction, which is why it pays a fresh harbor address."],
  ["Is this ready for real money?", "No. Casa runs on the qorechain-diana testnet and Bitcoin signet only. It is a hackathon build and has not been audited."],
  ["What happens if I cancel?", "Honest keepers stop and the plan closes. The pre-signed transaction stays valid until its source coins are spent, so use Revoke for a hard stop."],
];

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="scroll-mt-16">
      <W className="grid gap-10 py-20 md:py-28 lg:grid-cols-[1fr_1.4fr]">
        <div>
          <TwoTone a="Questions, answered." b="In plain words." className={H} />
          <div className="mt-10 max-w-[300px] rounded-2xl bg-white p-6 text-[20px] font-medium leading-snug tracking-[-0.02em] text-ink">Testnet only.<br /><span className="text-ink/60">No real funds, ever.</span></div>
        </div>
        <div className="border-t border-ink/10">
          {QA.map(([q, a], i) => (
            <div key={q} className="border-b border-ink/10">
              <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} className="flex w-full items-center justify-between gap-6 py-6 text-left">
                <span className="font-display text-[20px] font-medium tracking-[-0.02em] text-ink md:text-[24px]">{q}</span>
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[19px] leading-none ${open === i ? "bg-gold text-ink" : "bg-white text-ink"}`} aria-hidden>{open === i ? "−" : "+"}</span>
              </button>
              {open === i && <p className="-mt-2 max-w-2xl pb-6 text-[16px] leading-relaxed text-ink/65">{a}</p>}
            </div>
          ))}
        </div>
      </W>
    </section>
  );
}

function Cta() {
  return (
    <section className="overflow-hidden bg-gold">
      <W className="grid items-center gap-6 py-16 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <TwoTone a="Leave before the key breaks." b="Your keys. Your exit." className="text-[40px] leading-[1.06] md:text-[55px]" />
          <PillLink href={href("overview")} className="mt-9">Open Casa</PillLink>
        </div>
        <div className="mx-auto w-full max-w-[460px]">
          <Guilloche size={460} color="#0A0A0A" className="!h-auto !w-full aspect-square opacity-90">
            <div className="font-display text-[66px] font-medium leading-none tracking-[-0.04em] text-ink md:text-[77px]">0</div>
            <div className="mt-2 text-[17px] font-medium text-ink/70">keys on any server</div>
          </Guilloche>
        </div>
      </W>
    </section>
  );
}

function Footer() {
  const cols: [string, [string, string][]][] = [
    ["App", [["Live demo", demoHref("overview")], ["Overview", href("overview")], ["Exposure", href("exposure")], ["Plans", href("plans")], ["Live", href("live")]]],
    ["Network", [["Keepers", href("keepers")], ["Coalmine", href("coalmine")], ["Explorer", addressLink(NETWORK.contracts[0].address)]]],
    ["Project", [["Every transaction", demoHref("txs")], ["Source (GitHub)", REPO]]],
  ];
  return (
    <footer className="bg-night text-white">
      <W className="pb-10 pt-16">
        <div className="flex flex-col justify-between gap-12 lg:flex-row">
          <div>
            <span className="inline-flex items-center gap-2"><CasaMark className="h-8 w-auto text-white" /><span className="font-brand text-[20px] font-semibold tracking-[-0.05em]">casa</span></span>
            <p className="mt-5 font-display text-[24px] font-medium leading-tight tracking-[-0.025em] text-white/45">Keys on this machine.<br />Coins out in time.</p>
          </div>
          <div className="grid grid-cols-2 gap-10 sm:grid-cols-3">
            {cols.map(([h, links]) => (
              <div key={h} className="flex flex-col gap-3">
                <span className="text-[15px] text-white/60">{h}</span>
                {links.map(([l, u]) => <a key={l} href={u} {...(u.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})} className="text-[16px] text-white/90 hover:text-gold">{l}</a>)}
              </div>
            ))}
          </div>
        </div>
        <p className="mt-14 max-w-3xl border-t border-white/10 pt-8 text-[14px] leading-relaxed text-white/60">
          Casa is a hackathon build on test networks: {NETWORK.chain} (EVM {NETWORK.evmChainId}) and Bitcoin signet. It holds no
          funds and has not been audited. The 40-bit Coalmine rung is a classical benchmark, not a quantum result. Cancel is
          soft; only a revoke on Bitcoin makes a pre-signed escape invalid.
        </p>
        <div className="mt-10 flex flex-wrap justify-between gap-4 text-[14px] text-white/60"><span>© 2026 Casa · MIT licensed</span><span>Testnet only</span></div>
      </W>
    </footer>
  );
}

export function Landing({ anchor }: { anchor?: string }) {
  useEffect(() => { if (anchor && NAV.some(([id]) => id === anchor)) setTimeout(() => scrollTo(anchor), 50); else scrollTo("top"); }, [anchor]);
  useEffect(() => { document.title = "Casa · a post-quantum escape for Bitcoin"; }, []);
  useEffect(() => {
    const els = document.querySelectorAll("[data-reveal]");
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <div id="top" className="min-h-screen bg-bg">
      <Nav />
      <main><Hero /><Picker /><How /><Rules /><Record /><Calculator /><Coalmine /><Faq /><Cta /></main>
      <Footer />
    </div>
  );
}
