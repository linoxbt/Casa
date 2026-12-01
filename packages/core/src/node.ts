import { readFileSync } from "node:fs";
import { parseDeployments, type Deployments } from "./contracts.js";

/** Node-only: reads deployments/qorechain-diana.json (or $CASA_DEPLOYMENTS). */
export function loadDeployments(path: string = process.env.CASA_DEPLOYMENTS ?? "deployments/qorechain-diana.json"): Deployments {
  return parseDeployments(JSON.parse(readFileSync(path, "utf8")));
}
