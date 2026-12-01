import type { Hex } from "./constants.js";

export interface BtcOutput {
  script: Hex;
  value: bigint;
}

export interface BundleV1 {
  v: "casa-bundle-v1";
  planId: Hex;
  qoreChainId: string;
  btc: {
    network: "signet";
    partialTxHex: Hex;
    prevouts: BtcOutput[];
    outputs: BtcOutput[];
    harbor: string;
    createdAt: number;
  };
}
