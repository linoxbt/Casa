// Keeper KEM keys and recipient cards (spec §4, §6.2, §9.2).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchKemKey, fetchPqcStatus, msg, pqcStatusPublicKey, type EncodeObject } from "@qorechain/sdk";
import {
  ALGORITHM_ML_KEM_1024,
  signRecipientCard,
  verifyRecipientCard,
  type RecipientCard,
  type SealRecipient,
} from "@qorechain/qoreseal";
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { keccak256, bytesToHex } from "viem";
import { hexToBytesStrict, type Hex } from "@casa/core";
import { loadConfig, type QoreConfig } from "./config.js";
import type { Identity } from "./identity.js";
import { sendNative, type NativeTxResult } from "./tx.js";
import { timedFetch } from "./util.js";

const CARD_NAME_RE = /^[a-z0-9-]{1,32}$/;

/** Card names become file names: lowercase letters, digits and dashes only, at most 32. */
export function assertCardName(name: string): void {
  if (typeof name !== "string" || !CARD_NAME_RE.test(name)) throw new Error("card name: lowercase letters, digits and dashes, at most 32");
}

const bytesEq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

function sealKeysOf(id: Identity) {
  if (!id.seal) throw new Error(`${id.role}-${id.name} has no QoreSeal keys (keepers only)`);
  return id.seal;
}

/** keccak256 of the ML-KEM-1024 public key: the value CasaKeepers.register stores. */
export function kemKeyHash(mlkemPublicKey: Uint8Array): Hex {
  return keccak256(bytesToHex(mlkemPublicKey));
}

/**
 * MsgRegisterKEMKey as a registry message object. QoreSeal's buildRegisterKemKeyMessage returns
 * pre-encoded protobuf bytes, which EthNativeSigner's registry would re-encode as an empty message
 * (the chain then refuses it: "empty address string").
 */
export function registerKemKeyMsg(id: Identity): EncodeObject {
  const keys = sealKeysOf(id);
  return msg.pqc.registerKemKey({ sender: id.cosmos, algorithmId: ALGORITHM_ML_KEM_1024, publicKey: keys.mlkemPublicKey });
}

/** Registers (or replaces) the keeper's ML-KEM-1024 key. Hybrid-signed. Idempotent. */
export async function ensureKemRegistered(id: Identity, cfg: QoreConfig = loadConfig()): Promise<NativeTxResult | null> {
  const keys = sealKeysOf(id);
  const onChain = await fetchKemKey({ rest: cfg.rest, address: id.cosmos, fetch: timedFetch() });
  if (onChain.found && onChain.key && bytesEq(onChain.key.publicKey, keys.mlkemPublicKey)) return null;
  return sendNative(id, [registerKemKeyMsg(id)], { mode: "hybrid", cfg });
}

/**
 * The keeper's signed recipient card, signed with the unified account's own keys: the eth_secp256k1
 * classical key and the ML-DSA-87 key registered for the same qor1 address.
 */
export function makeCard(id: Identity, cfg: QoreConfig = loadConfig()): RecipientCard {
  const keys = sealKeysOf(id);
  const classicalKey = classicalKeyFromPrivate(hexToBytesStrict(id.account.privateKey), "eth_secp256k1");
  return signRecipientCard({ chainId: cfg.chainId, address: id.cosmos, keys, classicalKey, pqKey: id.account.pqc });
}

export function publishCard(id: Identity, cfg: QoreConfig = loadConfig()): { card: RecipientCard; path: string } {
  assertCardName(id.name);
  const card = makeCard(id, cfg);
  if (!existsSync(cfg.cardsDir)) mkdirSync(cfg.cardsDir, { recursive: true });
  const path = join(cfg.cardsDir, `${id.name}.json`);
  writeFileSync(path, JSON.stringify(card, null, 2) + "\n");
  return { card, path };
}

export function readCard(name: string, cfg: QoreConfig = loadConfig()): RecipientCard {
  assertCardName(name);
  return JSON.parse(readFileSync(join(cfg.cardsDir, `${name}.json`), "utf8")) as RecipientCard;
}

/**
 * Owner-side check before sealing to a keeper (§6.2): the card verifies against the ML-DSA-87 and
 * ML-KEM keys registered on chain for that address, and keccak(KEM key) equals the hash the keeper
 * bonded in CasaKeepers (when given). Any mismatch means the owner refuses that keeper.
 */
export async function verifyKeeperCard(
  card: RecipientCard,
  opts: {
    address: string;
    /**
     * keccak(KEM key) the keeper bonded in CasaKeepers. Required: omitting it throws, unless
     * `allowUnbonded` is set (only for checking a keeper before it registers, e.g. a spike).
     */
    expectedKemKeyHash?: Hex;
    allowUnbonded?: boolean;
    cfg?: QoreConfig;
  },
): Promise<{ recipient: SealRecipient; kemKeyHash: Hex }> {
  if (!opts.expectedKemKeyHash && !opts.allowUnbonded) {
    throw new Error("verifyKeeperCard needs expectedKemKeyHash (the hash bonded in CasaKeepers)");
  }
  const cfg = opts.cfg ?? loadConfig();
  const [pq, kem] = await Promise.all([
    fetchPqcStatus({ rest: cfg.rest, address: opts.address, fetch: timedFetch() }),
    fetchKemKey({ rest: cfg.rest, address: opts.address, fetch: timedFetch() }),
  ]);
  const pqPublicKey = pqcStatusPublicKey(pq);
  if (!pq.registered || !pqPublicKey) throw new Error(`${opts.address}: no ML-DSA-87 key on chain`);
  if (!kem.found || !kem.key) throw new Error(`${opts.address}: no ML-KEM key on chain`);
  const recipient = verifyRecipientCard({
    card, chainId: cfg.chainId, address: opts.address, pqPublicKey, mlkemPublicKey: kem.key.publicKey,
  });
  const hash = kemKeyHash(kem.key.publicKey);
  if (opts.expectedKemKeyHash && hash.toLowerCase() !== opts.expectedKemKeyHash.toLowerCase()) {
    throw new Error(`${opts.address}: KEM key on chain doesn't match the hash bonded in CasaKeepers`);
  }
  return { recipient, kemKeyHash: hash };
}

/** Whether the keeper's current QoreSeal KEM key is the one registered on chain. */
export async function kemRegistration(id: Identity, cfg: QoreConfig = loadConfig()): Promise<{ registered: boolean; matches: boolean }> {
  const onChain = await fetchKemKey({ rest: cfg.rest, address: id.cosmos, fetch: timedFetch() });
  if (!onChain.found || !onChain.key) return { registered: false, matches: false };
  return { registered: true, matches: !!id.seal && bytesEq(onChain.key.publicKey, id.seal.mlkemPublicKey) };
}
