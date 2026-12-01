// Identities (spec §4). One BIP-39 mnemonic per actor derives everything QoreChain needs:
// the unified account (qor1… and 0x… are the same key), its ML-DSA-87 key, and for keepers the
// QoreSeal keys. Mnemonics live in <identityDir>/<role>-<name>.json with mode 0600 and are never
// printed or logged.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deriveUnifiedAccount, generateMnemonic, qoreAddresses, validateMnemonic, type UnifiedAccount } from "@qorechain/sdk";
import { deriveSealKeys, type SealKeyPair } from "@qorechain/qoreseal";
import type { Hex } from "@casa/core";
import { loadConfig } from "./config.js";

export type Role = "owner" | "keeper" | "solver" | "deployer" | "treasury";
export const ROLES: readonly Role[] = ["owner", "keeper", "solver", "deployer", "treasury"];

interface IdentityFile {
  version: 1;
  role: Role;
  name: string;
  mnemonic: string;
  /** QoreSeal key index (keepers). Moving to the next index rotates the KEM key. */
  sealIndex: number;
  createdAt: string;
}

export interface Identity {
  role: Role;
  name: string;
  cosmos: string;
  evm: Hex;
  /** Secret material: never log. */
  account: UnifiedAccount;
  /** Keepers only. */
  seal?: SealKeyPair;
  sealIndex: number;
}

/** Public view, safe to print. */
export function describeIdentity(id: Identity): { role: Role; name: string; cosmos: string; evm: Hex } {
  return { role: id.role, name: id.name, cosmos: id.cosmos, evm: id.evm };
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function identityPath(role: Role, name: string, dir = loadConfig().identityDir): string {
  if (!ROLES.includes(role)) throw new Error(`unknown role ${role}`);
  if (!NAME_RE.test(name)) throw new Error("identity name: lowercase letters, digits and dashes, at most 32");
  return join(dir, `${role}-${name}.json`);
}

function ensureDir(dir: string) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** Creates a new identity file. Refuses to overwrite an existing one. */
export async function createIdentity(role: Role, name: string, dir = loadConfig().identityDir): Promise<Identity> {
  const path = identityPath(role, name, dir);
  if (existsSync(path)) throw new Error(`${path} already exists; refusing to overwrite a key`);
  ensureDir(dir);
  const file: IdentityFile = {
    version: 1,
    role,
    name,
    mnemonic: generateMnemonic(256),
    sealIndex: 0,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return fromFile(file);
}

export async function loadIdentity(role: Role, name: string, dir = loadConfig().identityDir): Promise<Identity> {
  const path = identityPath(role, name, dir);
  const mode = statSync(path).mode & 0o777;
  if (mode & 0o077) throw new Error(`${path} is readable by others (mode ${mode.toString(8)}); chmod 600 it`);
  const file = JSON.parse(readFileSync(path, "utf8")) as IdentityFile;
  if (file.version !== 1 || file.role !== role || file.name !== name) throw new Error(`${path} doesn't match ${role}-${name}`);
  return fromFile(file);
}

export async function loadOrCreateIdentity(role: Role, name: string, dir = loadConfig().identityDir): Promise<Identity> {
  return existsSync(identityPath(role, name, dir)) ? loadIdentity(role, name, dir) : createIdentity(role, name, dir);
}

export function listIdentities(dir = loadConfig().identityDir): { role: Role; name: string }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => /^([a-z]+)-([a-z0-9-]+)\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m && ROLES.includes(m[1] as Role))
    .map((m) => ({ role: m[1] as Role, name: m[2]! }));
}

async function fromFile(f: IdentityFile): Promise<Identity> {
  if (!validateMnemonic(f.mnemonic)) throw new Error(`identity ${f.role}-${f.name}: invalid mnemonic`);
  const account = await deriveUnifiedAccount(f.mnemonic, 0);
  return {
    role: f.role,
    name: f.name,
    cosmos: account.cosmos,
    evm: account.evm as Hex,
    account,
    seal: f.role === "keeper" ? deriveSealKeys({ mnemonic: f.mnemonic, index: f.sealIndex }) : undefined,
    sealIndex: f.sealIndex,
  };
}

/** qor1… ⇄ 0x… for a unified account (same 20 bytes). */
export function evmOf(cosmos: string): Hex {
  return qoreAddresses({ cosmos }).evm as Hex;
}
export function cosmosOf(evm: string): string {
  return qoreAddresses({ evm }).cosmos;
}
