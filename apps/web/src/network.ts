// Deployed testnet contracts, read from the repository's deployment record (single source).
import dep from "../../../deployments/qorechain-diana.json";
import { EXPLORER } from "./api";

export const NETWORK = {
  chain: dep.chainId,
  evmChainId: dep.evmChainId,
  bitcoin: "signet",
  contracts: [
    { name: "CasaPlans", address: dep.casaPlans, role: "Plans, triggers, shares" },
    { name: "CasaKeepers", address: dep.casaKeepers, role: "Bonds, cards, slashing" },
    { name: "CoalmineRegistry", address: dep.coalmineRegistry, role: "Canary rungs" },
    { name: "Coalmine rung 1", address: dep.coalmineRung, role: `${dep.rungBits}-bit, classical benchmark` },
    { name: "Coalmine rung 2", address: dep.coalmineRungBackup, role: "Backup rung" },
  ],
} as const;
export const addressLink = (a: string) => `${EXPLORER}/address/${a}`;
export const REPO = "https://github.com/linoxbt/Casa";
