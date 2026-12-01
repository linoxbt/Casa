// Coalmine claim (spec §11.2): solve → commit(keccak(abi.encode(d, solver, salt))) → wait
// commitDelay blocks → ML-DSA-87 sign claimMessage(d) → reveal(d, salt, sig).
//   pnpm --filter @casa/tools claim -- --rung 3 [--activate]
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { encodeAbiParameters, keccak256, type Hex } from "viem";
import { coalmineRegistryAbi, coalmineRungAbi } from "@casa/core";
import {
  ensurePqcRegistered,
  explorerTx,
  loadDeploymentsFile,
  loadOrCreateIdentity,
  pqSign,
  publicClient,
  sendEvm,
  solverWindow,
} from "@casa/qore";
import { solve } from "./solve.js";
import type { Curve } from "./ec.js";

export async function claimRung(o: { rungId: bigint; activate: boolean; log?: (m: string) => void }) {
  const log = o.log ?? console.log;
  const d = loadDeploymentsFile();
  const pub = publicClient();
  const solver = await loadOrCreateIdentity("solver", "main");
  const rung = (await pub.readContract({ address: d.coalmineRegistry, abi: coalmineRegistryAbi, functionName: "rungOf", args: [o.rungId] })) as Hex;
  if (/^0x0+$/.test(rung)) throw new Error(`rung ${o.rungId} doesn't exist`);
  const read = <T>(fn: string, args: unknown[] = []) => pub.readContract({ address: rung, abi: coalmineRungAbi, functionName: fn as never, args: args as never }) as Promise<T>;

  const reg = await ensurePqcRegistered(solver);
  if (reg) log(`solver ML-DSA-87 key registered: ${explorerTx(reg.txHash)}`);
  const win = solverWindow(rung);

  let state = Number(await read<number>("state"));
  if (state === 0) {
    if (!o.activate) throw new Error(`rung ${o.rungId} is not activated (pass --activate)`);
    const { hash } = await sendEvm(solver, { address: rung, abi: coalmineRungAbi, functionName: "activate" }, win);
    log(`activate ${explorerTx(hash)}`);
    state = 1;
  }
  if (state === 2) throw new Error(`rung ${o.rungId} is already broken`);

  const curve: Curve = {
    p: await read("p"), a: await read("a"), b: await read("b"), n: await read("n"),
    gx: await read("gx"), gy: await read("gy"), bits: Number(await read("bits")),
  };
  const P = [await read<bigint>("px"), await read<bigint>("py")] as const;
  log(`target P = (${P[0]}, ${P[1]}) on a ${curve.bits}-bit curve`);
  const { d: solution, ms } = solve(curve, P);
  log(`solved d = ${solution} in ${(ms / 1000).toFixed(2)} s (baby-step giant-step, this machine)`);

  const salt = `0x${randomBytes(32).toString("hex")}` as Hex;
  const commitment = keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "address" }, { type: "bytes32" }], [solution, solver.evm, salt]));
  const c = await sendEvm(solver, { address: rung, abi: coalmineRungAbi, functionName: "commit", args: [commitment] }, win);
  log(`commit ${explorerTx(c.hash)}`);
  const delay = BigInt(await read<bigint>("commitDelay"));
  while ((await pub.getBlockNumber()) < c.receipt.blockNumber + delay) await new Promise((r) => setTimeout(r, 1000));

  const message = await read<Hex>("claimMessage", [solution]);
  const sig = pqSign(solver, message);
  log(`claim message ${message} signed with ML-DSA-87 (${(sig.length - 2) / 2} bytes)`);
  const r = await sendEvm(solver, { address: rung, abi: coalmineRungAbi, functionName: "reveal", args: [solution, salt, sig], gas: 3_000_000n }, win);
  log(`reveal ${explorerTx(r.hash)} (gas used ${r.receipt.gasUsed})`);
  const broken = await read<boolean>("isBroken", [o.rungId]);
  log(`rung ${o.rungId} broken: ${broken}; category CLASSICAL_BENCHMARK (not a quantum result)`);
  return { rung, d: solution, solveMs: ms, revealTx: r.hash, broken };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({ options: { rung: { type: "string", default: "1" }, activate: { type: "boolean", default: false } } });
  await claimRung({ rungId: BigInt(values.rung!), activate: values.activate! });
}
