import { existsSync, lstatSync, mkdirSync, chmodSync, readFileSync } from "node:fs";
import { parseDeployments, type Deployments } from "./contracts.js";

/** Node-only: reads deployments/qorechain-diana.json (or $CASA_DEPLOYMENTS). */
export function loadDeployments(path: string = process.env.CASA_DEPLOYMENTS ?? "deployments/qorechain-diana.json"): Deployments {
  return parseDeployments(JSON.parse(readFileSync(path, "utf8")));
}

const myUid = (): number | undefined => (typeof process.getuid === "function" ? process.getuid() : undefined);

/**
 * Directory for secret files (identities, signet keys). A directory we create gets mode 0700. A
 * directory that already exists is never chmod-ed (it may not be ours, e.g. a shared parent), but
 * it is refused when it is a symlink, not a directory, owned by another user, or world-writable.
 */
export function ensurePrivateDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700); // the umask may have dropped bits; this directory is ours
    return;
  }
  const st = lstatSync(dir);
  if (st.isSymbolicLink()) throw new Error(`${dir} is a symlink; refusing to keep keys there`);
  if (!st.isDirectory()) throw new Error(`${dir} is not a directory`);
  const uid = myUid();
  if (uid !== undefined && st.uid !== uid) throw new Error(`${dir} is owned by another user (uid ${st.uid}); refusing to keep keys there`);
  if (st.mode & 0o002) throw new Error(`${dir} is world-writable; refusing to keep keys there`);
}

/**
 * Checks a secret file before reading it: a regular file (lstat, so a symlink is refused), owned by
 * this process's user, and not readable or writable by group or others.
 */
export function assertPrivateFile(path: string): void {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) throw new Error(`${path} is a symlink; refusing to read a key through it`);
  if (!st.isFile()) throw new Error(`${path} is not a regular file`);
  const uid = myUid();
  if (uid !== undefined && st.uid !== uid) throw new Error(`${path} is owned by another user (uid ${st.uid}); refusing to load it`);
  const mode = st.mode & 0o777;
  if (mode & 0o077) throw new Error(`${path} is readable by others (mode ${mode.toString(8)}); chmod 600 it`);
}
