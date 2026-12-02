// Every secret derivable from the identity directory, in the encodings a leak would likely take:
// mnemonics and WIFs, EVM private keys, ML-DSA-87 secret keys (a prefix), QoreSeal seeds and secret
// keys, and raw signet private keys. Used only to scan for leaks; never printed.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadBtcKey } from "@casa/btc";
import { listIdentities, loadConfig, loadIdentity } from "@casa/qore";

const MIN_LEN = 16;

/** hex (both cases) and base64 (unpadded) of a key, or of its first 48 bytes for long keys. */
function encodings(bytes: Uint8Array): string[] {
  const head = bytes.subarray(0, Math.min(bytes.length, 48));
  const hex = Buffer.from(head).toString("hex");
  return [hex, hex.toUpperCase(), Buffer.from(head).toString("base64").replace(/=+$/, ""), Buffer.from(head).toString("base64url").replace(/=+$/, "")];
}

export async function identitySecrets(dir = loadConfig().identityDir): Promise<string[]> {
  const out = new Set<string>();
  const add = (s: unknown) => { if (typeof s === "string" && s.length >= MIN_LEN) out.add(s); };
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
    add(j.mnemonic);
    add(j.wif);
  }
  for (const { role, name } of listIdentities(dir)) {
    const id = await loadIdentity(role, name, dir);
    const pk = id.account.privateKey.replace(/^0x/, "");
    add(pk);
    add(pk.toUpperCase());
    encodings(id.account.pqc.secretKey).forEach(add);
    if (id.seal) {
      for (const k of [id.seal.seed, id.seal.mlkemSecretKey, id.seal.x25519SecretKey]) encodings(k).forEach(add);
    }
  }
  for (const f of readdirSync(dir).filter((x) => /^btc-[a-z0-9-]+\.json$/.test(x))) {
    const key = loadBtcKey(f.slice(4, -5), dir).key;
    if (key.privateKey) encodings(key.privateKey).forEach(add);
  }
  return [...out];
}
