export type Hex = `0x${string}`;

export const QORE_CHAIN_ID = "qorechain-diana";
export const QORE_EVM_CHAIN_ID = 9800n;

/** Domain tags. Every one of these must match the Solidity source byte for byte. */
export const TAG = {
  OWNER: "CASA:v1:",
  PLAN: "CASA:v1:PLAN",
  SHARE: "CASA:v1:SHARE",
  OUTPUTS: "CASA:v1:OUTPUTS",
  BUNDLE: "CASA:v1:BUNDLE",
  BUNDLE_VERSION: "casa-bundle-v1",
} as const;

export const KEY_BYTES = 32;
export const SHARE_BYTES = 33; // shamir-secret-sharing: secret length + 1
export const SHARE_PLAINTEXT_BYTES = 32 + 1 + SHARE_BYTES; // planId ‖ uint8 idx ‖ share
export const GCM_NONCE_BYTES = 12;

const HEX_RE = /^0x[0-9a-fA-F]*$/;

export function isHex(x: unknown): x is Hex {
  return typeof x === "string" && HEX_RE.test(x) && x.length % 2 === 0;
}

export function assertBytes32(x: string, what: string): asserts x is Hex {
  if (!isHex(x) || x.length !== 66) throw new Error(`${what} must be a 0x-prefixed 32-byte hex string`);
}
