import type { BundleV1, Hex } from "../src/index.js";

export const PLAN_ID: Hex = "0x1111111111111111111111111111111111111111111111111111111111111111";
export const OTHER_PLAN: Hex = "0x2222222222222222222222222222222222222222222222222222222222222222";

export function sampleBundle(planId: Hex = PLAN_ID): BundleV1 {
  return {
    v: "casa-bundle-v1",
    planId,
    qoreChainId: "qorechain-diana",
    btc: {
      network: "signet",
      partialTxHex: "0x0200000000010100",
      prevouts: [{ script: "0x0014aabbccddeeff00112233445566778899aabbccdd", value: 120000n }],
      outputs: [{ script: "0x00141122334455667788990011223344556677889900", value: 120000n }],
      harbor: "tb1qzyg3x3z4vqyjxyzvv4ukgr0xqp7xjfv9vw9nk5",
      createdAt: 1764280000,
    },
  };
}
