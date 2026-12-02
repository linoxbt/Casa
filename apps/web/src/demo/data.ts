// Real runs on qorechain-diana and Bitcoin signet, 2 December 2026. Every hash below is on chain;
// nothing here is invented. The demo app reads live state where it can and falls back to these.
import { NETWORK } from "../network";

export const QX = (h: string) => `https://explore.qore.network/tx/${h}`;
export const QA = (a: string) => `https://explore.qore.network/address/${a}`;
export const MS = (h: string) => `https://mempool.space/signet/tx/${h}`;
export const MA = (a: string) => `https://mempool.space/signet/address/${a}`;

export const OWNER = { evm: "0x411e09928a9eb23F2f9Df0Dda4de71C9FA93CE5d", qor: "qor1gy0qny52n6er7tua7rw6fhn3e8af8njalm0xcy", pqRegisterTx: "8AA2DBD7D799E3143A769B92A32975164E4C9A77508002516239FC2B38C06B8B" };
export const SOURCE = "tb1q7s5jscv82kqlemp5gjhxs7qus2cnz75xujhjrf";
export const HARBOR = "tb1qlpcsjvwmzq99wxw0kgn929hp9r3maem6jc73ul";
export const K1_FEE = "tb1qg7wq0u694en2ap3ke7dj3s0v62c8uz54djgm6q";

export type Step = { t: string; title: string; detail: string; chain: "QoreChain" | "Bitcoin signet" | "Off-chain"; tx?: string; link?: string; who: string };

export const E1 = {
  planId: "0x8d2e69f4ce98ffd6c03e38638504c73055db301b53069d79ef25ec624365e072",
  evacTx: "0811d7f2b50b2271e60b91db85f5cae20b27199889b491e50e77a95f2bd372a3",
  evacBlock: 333426,
  bundleBytes: 841,
  envelopeBytes: [1786, 1786, 1786, 1786, 1786],
  outputsCommitment: "0x8b4f3b4264609936043f406e1c0c0c9fa57e428deb3f3294a51f98f1c2f7ca78",
  panicMessage: "0x434153413a76313a50414e494300000000000000000000000000000000000000000000000000000000000026486aef120985c23055b2e46698c28344ff57c27c6d8d2e69f4ce98ffd6c03e38638504c73055db301b53069d79ef25ec624365e0720000000000000000000000000000000000000000000000000000000000000000",
  evac: {
    inputs: [{ address: SOURCE, value: 10_000, who: "Exposed source (owner, pre-signed)" }, { address: K1_FEE, value: 1_015_027, who: "Keeper k1's fee coin" }],
    outputs: [{ address: HARBOR, value: 10_000, who: "Harbor (owner): fixed when the plan was sealed" }, { address: K1_FEE, value: 1_014_193, who: "Keeper k1's change" }],
    fee: 834,
  },
  steps: [
    { t: "13:46", who: "Owner", chain: "Off-chain", title: "Pre-sign the escape", detail: "The owner's 10,000-sat signet coin is paired with one output paying the harbor the full amount, signed SIGHASH_SINGLE | ANYONECANPAY. The owner pays no fee." },
    { t: "13:47", who: "Owner", chain: "QoreChain", title: "Seal the plan", detail: "841-byte encrypted bundle, key split 3-of-5, each share sealed to one keeper in a 1,786-byte ML-KEM-1024 + X25519 envelope. createPlan stores the bundle hash, share commitments and outputs commitment.", tx: "0xa7f1ca610cb46cec235ec5abbb1e4eaec1aa21cce18d099f25989fcc07d9d501" },
    { t: "13:47", who: "Keepers k1–k5", chain: "Off-chain", title: "Five keepers check their envelopes", detail: "Each keeper opens its own envelope, checks the plan id, index and share commitment, and acknowledges. 5 of 5 acknowledged." },
    { t: "13:47", who: "Owner", chain: "QoreChain", title: "Panic, signed with ML-DSA-87", detail: "A 4,627-byte ML-DSA-87 signature over the 129-byte message below, verified on chain by the pqcVerify precompile. No grace period for a panic.", tx: "0x10d03974ce6960bafda8a38015d0f4198d96ee6854938e14ca5d28c50970eb7e" },
    { t: "13:47", who: "Keeper k3", chain: "QoreChain", title: "Share #3 posted (1 of 3)", detail: "Accepted because it hashes to its on-chain commitment.", tx: "0xbb5a5fe5cbb1de417e00664ba415a8cfdce4494d30c4a09d670adba38ec43360" },
    { t: "13:47", who: "Keeper k5", chain: "QoreChain", title: "Share #5 posted (2 of 3)", detail: "Second share accepted. Three keepers raced for the last one and ran out of gas; keepers now add gas headroom and retry.", tx: "0x417373a6a8ea819f79ecb5c784c32789d3a3df4de92c51e824dc5115c0ef2eee" },
    { t: "14:10", who: "Keeper k1", chain: "QoreChain", title: "Share #1 posted (3 of 3): RELEASED", detail: "The third share releases the plan. The bundle key is now public, so any keeper can rebuild the escape.", tx: "0x24eab0979f28168a835ac3c7590995686f4d639a60cef99ffde6c486919956ad" },
    { t: "14:10", who: "Keeper k1", chain: "Bitcoin signet", title: "Escape broadcast", detail: "k1 rebuilt the bundle, checked the outputs commitment, added its own fee input and change, re-verified the owner's signature and broadcast.", tx: "0811d7f2b50b2271e60b91db85f5cae20b27199889b491e50e77a95f2bd372a3" },
    { t: "14:10", who: "Keeper k1", chain: "QoreChain", title: "Execution reported", detail: "reportExecution records the signet txid against the plan.", tx: "0x9a71ae05906a2aa347cfcd5cf3c2250acab1214a3d3e2d8ef6f4540ca08b15b8" },
    { t: "14:23", who: "Bitcoin", chain: "Bitcoin signet", title: "Confirmed at the harbor", detail: "Confirmed in signet block 333,426: 10,000 sats at the harbor, exactly as pre-signed.", tx: "0811d7f2b50b2271e60b91db85f5cae20b27199889b491e50e77a95f2bd372a3" },
  ] as Step[],
};

export const E3 = {
  planId: "0xdd7af6c74417e162db0d6d7c274feeeaa1e2d0b30f29bfb2377f2dd2f5fe13ee",
  leaker: "k5", leakerEvm: "0xef7EFc40EEC89239aEa76348A4155e4886059b13", shareIdx: 4,
  steps: [
    { t: "1", who: "Owner", chain: "QoreChain", title: "Plan sealed to k1–k5", detail: "A plan with synthetic Bitcoin inputs on the v1.4 contracts: it tests the QoreChain side only and can never be broadcast.", tx: "0x16085809380880678b5112564fc65190bb2d8ceb2cd0c398e78a02a5f9625888" },
    { t: "2", who: "Keeper k5", chain: "Off-chain", title: "k5 leaks its share", detail: "k5 opens its envelope and publishes share #5 (33 bytes) before any trigger: exactly what a dishonest keeper might do." },
    { t: "3", who: "Anyone", chain: "QoreChain", title: "Leak proven with reportLeak", detail: "The share matches its on-chain commitment, so the leak is provable. Plan → COMPROMISED, k5 deactivated for good, its 0.2 QOR bond burned (paid to nobody), the 0.3 QOR fee pool forfeited.", tx: "0x88045edd92969a2d60d20e50db5f26727f0a31b5f532639c944d21a3bba3188d" },
    { t: "4", who: "Anyone", chain: "QoreChain", title: "A second report is refused", detail: "One proven leak per plan: reporting another keeper's share on the compromised plan reverts with OutsideLeakWindow. The owner deals every share, so it could fake leaks; v1.3 makes that earn nothing." },
    { t: "5", who: "Operator", chain: "QoreChain", title: "Replacement keeper k6 bonded", detail: "k6, with its ML-DSA-87 and ML-KEM-1024 keys already registered, bonds 0.2 QOR, so five keepers are active again.", tx: "0xa56af445394e86bf51c1790cbc1f1c02dc7307c669e337ac9de46fc71d3aa493" },
  ] as Step[],
};

export const E4 = {
  planId: "0x8e4bb114f85020d2f3bb68e9c823ba36fd10b204c612e106e58adabb26aca975",
  createTx: "0xe55672747fb5cd1fd0aad7c341adb703b5a17050b2436e9f2f1b2bfac39a2e2a",
  attempts: [
    { what: "Panic signed by a random ML-DSA-87 key", who: "Attacker with their own PQ key", result: "BadPqcSignature", refused: true },
    { what: "Panic from the owner's ECDSA account, empty PQ signature", who: "Thief holding the owner's classical key", result: "BadPqcSignature", refused: true },
    { what: "Panic from the owner's ECDSA account, 4,627 zero bytes", who: "Thief holding the owner's classical key", result: "BadPqcSignature", refused: true },
    { what: "Genuine owner panic (simulated with eth_call)", who: "Owner", result: "accepted", refused: false },
    { what: "Genuine owner CANCEL, ML-DSA-87", who: "Owner", result: "CANCELLED", refused: false, tx: "0xf923f0de34b9537c6eb51f33426d840759823b156c50dcda6fbc6eff167b67ca" },
    { what: "The earlier valid panic signature, replayed after CANCEL", who: "Replay attacker", result: "WrongState", refused: true },
    { what: "Owner withdraws the refunded 0.3 QOR fee pool", who: "Owner", result: "withdrawn", refused: false, tx: "0xb194df9531e72d36ae32c13e77df1710c6a6c0588bcc76bb60231ec7b40d8125" },
  ],
};

export const KEEPERS = [
  { name: "k1", evm: "0xC60ce90b06F9f676142dFfB94cfcf6f0Fea585A5", status: "active", note: "Broadcast E1's escape" },
  { name: "k2", evm: "0xe9Ff165152564B4A09E8Ca6931d38ED7aFD6580a", status: "active", note: "" },
  { name: "k3", evm: "0xFC186B5B93285aEced989Fb0220fA0d0a3B8326C", status: "active", note: "Posted E1's first share" },
  { name: "k4", evm: "0x7C3fB9A36E1E5999aac8bF94297A0C819019128F", status: "active", note: "" },
  { name: "k5", evm: "0xef7EFc40EEC89239aEa76348A4155e4886059b13", status: "slashed", note: "Leaked a share in E3 (v1.4): bond burned" },
  { name: "k6", evm: "0x2c9AAbd3556EE1b4D72b036757D4dE4210478237", status: "active", note: "Replaced k5 after E3" },
];

/** Every transaction the demo cites, newest last. */
export const ALL_TXS: { run: string; step: string; chain: string; hash: string; href: string }[] = [
  { run: "Setup", step: "Owner registers its ML-DSA-87 key", chain: "QoreChain", hash: OWNER.pqRegisterTx, href: QX(OWNER.pqRegisterTx) },
  ...E1.steps.filter((s) => s.tx).map((s) => ({ run: "E1 panic escape · v1.2", step: s.title, chain: s.chain, hash: s.tx!, href: s.chain === "Bitcoin signet" ? MS(s.tx!) : QX(s.tx!) })),
  { run: "E4 forgery · v1.4", step: "Plan created", chain: "QoreChain", hash: E4.createTx, href: QX(E4.createTx) },
  ...E4.attempts.filter((a) => a.tx).map((a) => ({ run: "E4 forgery · v1.4", step: a.what, chain: "QoreChain", hash: a.tx!, href: QX(a.tx!) })),
  ...E3.steps.filter((s) => s.tx).map((s) => ({ run: "E3 leak · v1.4", step: s.title, chain: s.chain, hash: s.tx!, href: QX(s.tx!) })),
].filter((x, i, a) => a.findIndex((y) => y.hash === x.hash && y.step === x.step) === i);

export const CONTRACTS = NETWORK.contracts;
