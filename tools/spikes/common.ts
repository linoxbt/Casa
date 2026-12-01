import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadOrCreateIdentity, type Identity, type Role } from "@casa/qore";
import { loadOrCreateBtcKey, type BtcKey } from "@casa/btc";

/** Repo root, so cards/ and deployments/ resolve the same from any working directory. */
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
process.env.CASA_CARDS_DIR ??= join(REPO_ROOT, "cards");
process.env.CASA_DEPLOYMENTS ??= join(REPO_ROOT, "deployments", "qorechain-diana.json");

/** The 9 QoreChain identities of spec §17 (owner, 5 keepers, solver, deployer, treasury). */
export const QORE_IDS: { role: Role; name: string }[] = [
  { role: "treasury", name: "main" },
  { role: "deployer", name: "main" },
  { role: "owner", name: "main" },
  { role: "solver", name: "main" },
  ...[1, 2, 3, 4, 5].map((i) => ({ role: "keeper" as Role, name: `k${i}` })),
];

/** Signet keys: the owner's exposed source and fresh harbor, one fee wallet per keeper. */
export const BTC_LABELS = ["owner-source", "owner-harbor", ...[1, 2, 3, 4, 5].map((i) => `k${i}-fee`)];

export async function allIdentities(): Promise<Map<string, Identity>> {
  const m = new Map<string, Identity>();
  for (const { role, name } of QORE_IDS) m.set(`${role}-${name}`, await loadOrCreateIdentity(role, name));
  return m;
}

export function allBtcKeys(): Map<string, BtcKey> {
  return new Map(BTC_LABELS.map((l) => [l, loadOrCreateBtcKey(l)]));
}

export const esplora = () => ({
  base: process.env.ESPLORA_URL ?? "https://mempool.space/signet/api",
  fallback: process.env.ESPLORA_FALLBACK_URL || undefined,
});

export function step(msg: string) {
  console.log(`\n▶ ${msg}`);
}
