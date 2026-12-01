// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {CasaKeepers} from "../src/CasaKeepers.sol";
import {CasaPlans} from "../src/CasaPlans.sol";
import {CoalmineRung} from "../src/CoalmineRung.sol";
import {CoalmineRegistry} from "../src/CoalmineRegistry.sol";

/// Deploys Casa to qorechain-diana (spec 6.8, as amended in v1.2):
///   CasaKeepers → CoalmineRegistry → rung 1 (primary) + rung 2 (backup), both NOT activated
///   → CasaPlans → keepers.setPlans(plans) → deployments/qorechain-diana.json
/// The deployer needs a registered ML-DSA key and a short, unscoped EVM window.
///
///   forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast --private-key <hex>
/// Optional env: RUNG_PARAMS (default ../tools/coalmine/rung-40.json), MIN_BOND_WEI,
/// EXIT_DELAY_SEC, MIN_FEE_PER_SHARE_WEI, MIN_HEARTBEAT_SEC.
contract Deploy is Script {
    function run() external {
        string memory path = vm.envOr("RUNG_PARAMS", string("../tools/coalmine/rung-40.json"));
        string memory json = vm.readFile(path);
        CoalmineRegistry.CurveParams memory c = CoalmineRegistry.CurveParams({
            p: vm.parseUint(vm.parseJsonString(json, ".p")),
            a: vm.parseUint(vm.parseJsonString(json, ".a")),
            b: vm.parseUint(vm.parseJsonString(json, ".b")),
            n: vm.parseUint(vm.parseJsonString(json, ".n")),
            gx: vm.parseUint(vm.parseJsonString(json, ".Gx")),
            gy: vm.parseUint(vm.parseJsonString(json, ".Gy"))
        });
        uint16 bits = uint16(vm.parseJsonUint(json, ".bits"));

        uint256 minBond = vm.envOr("MIN_BOND_WEI", uint256(10 ether));
        uint64 exitDelay = uint64(vm.envOr("EXIT_DELAY_SEC", uint256(1 days)));
        uint256 minFee = vm.envOr("MIN_FEE_PER_SHARE_WEI", uint256(0.5 ether));
        uint64 minHeartbeat = uint64(vm.envOr("MIN_HEARTBEAT_SEC", uint256(600)));

        vm.startBroadcast();
        CasaKeepers keepers = new CasaKeepers(minBond, exitDelay);
        CoalmineRegistry registry = new CoalmineRegistry();
        (, address rung1) = registry.createRung(c, bits, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600);
        (, address rung2) = registry.createRung(c, bits, CoalmineRung.Category.CLASSICAL_BENCHMARK, 2, 600);
        CasaPlans plans = new CasaPlans(address(keepers), address(registry), minFee, minHeartbeat);
        keepers.setPlans(address(plans));
        vm.stopBroadcast();

        string memory o = "deployments";
        vm.serializeString(o, "chainId", "qorechain-diana");
        vm.serializeUint(o, "evmChainId", block.chainid);
        vm.serializeAddress(o, "casaKeepers", address(keepers));
        vm.serializeAddress(o, "casaPlans", address(plans));
        vm.serializeAddress(o, "coalmineRegistry", address(registry));
        vm.serializeAddress(o, "coalmineRung", rung1);
        vm.serializeAddress(o, "coalmineRungBackup", rung2);
        vm.serializeString(o, "rungParams", path);
        vm.serializeUint(o, "rungBits", bits);
        vm.serializeAddress(o, "deployer", msg.sender);
        string memory out = vm.serializeUint(o, "deployedAtBlock", block.number);
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume)) {
            vm.writeJson(out, "../deployments/qorechain-diana.json");
        } else {
            console2.log("Dry run: deployments/qorechain-diana.json not written");
        }

        console2.log("CasaKeepers      ", address(keepers));
        console2.log("CoalmineRegistry ", address(registry));
        console2.log("rung 1 (primary) ", rung1);
        console2.log("rung 2 (backup)  ", rung2);
        console2.log("CasaPlans        ", address(plans));
        console2.log("Do not call activate() until the demo recording starts.");
    }
}
