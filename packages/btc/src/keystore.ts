// Signet keys (spec §4): stored like identities, in <dir>/btc-<label>.json with mode 0600.
// The owner's source key is the exposed key being protected; the harbor key is generated once and
// only its address is used. Never print a WIF.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ECPair, NETWORK, p2wpkhScript, scriptToAddress, type ECPairInterface } from "./common.js";

const LABEL_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const defaultKeyDir = () => (process.env.CASA_IDENTITY_DIR ?? join(homedir(), ".config", "casa")).replace(/^~\//, `${homedir()}/`);

export function btcKeyPath(label: string, dir = defaultKeyDir()): string {
  if (!LABEL_RE.test(label)) throw new Error("key label: lowercase letters, digits and dashes");
  return join(dir, `btc-${label}.json`);
}

export interface BtcKey {
  label: string;
  key: ECPairInterface;
  address: string;
}

function wrap(label: string, key: ECPairInterface): BtcKey {
  return { label, key, address: scriptToAddress(p2wpkhScript(key.publicKey))! };
}

/** Creates a fresh key, or imports `wif` (e.g. an existing exposed signet key). Refuses to overwrite. */
export function createBtcKey(label: string, opts: { dir?: string; wif?: string } = {}): BtcKey {
  const dir = opts.dir ?? defaultKeyDir();
  const path = btcKeyPath(label, dir);
  if (existsSync(path)) throw new Error(`${path} already exists; refusing to overwrite a key`);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const key = opts.wif ? ECPair.fromWIF(opts.wif, NETWORK) : ECPair.makeRandom({ network: NETWORK });
  if (!key.compressed) throw new Error("only compressed keys (P2WPKH)");
  writeFileSync(path, JSON.stringify({ version: 1, label, network: "signet", wif: key.toWIF() }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return wrap(label, key);
}

export function loadBtcKey(label: string, dir = defaultKeyDir()): BtcKey {
  const path = btcKeyPath(label, dir);
  const mode = statSync(path).mode & 0o777;
  if (mode & 0o077) throw new Error(`${path} is readable by others (mode ${mode.toString(8)}); chmod 600 it`);
  const f = JSON.parse(readFileSync(path, "utf8")) as { label: string; wif: string; network: string };
  if (f.label !== label || f.network !== "signet") throw new Error(`${path} doesn't match ${label}`);
  return wrap(label, ECPair.fromWIF(f.wif, NETWORK));
}

export function loadOrCreateBtcKey(label: string, dir = defaultKeyDir()): BtcKey {
  return existsSync(btcKeyPath(label, dir)) ? loadBtcKey(label, dir) : createBtcKey(label, { dir });
}
