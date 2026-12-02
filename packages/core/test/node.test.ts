import { describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertPrivateFile, ensurePrivateDir } from "../src/node.js";

const root = mkdtempSync(join(tmpdir(), "casa-node-"));

describe("ensurePrivateDir", () => {
  it("creates missing directories with mode 0700", () => {
    const d = join(root, "a", "b");
    ensurePrivateDir(d);
    expect(statSync(d).mode & 0o777).toBe(0o700);
  });
  it("leaves an existing directory's mode alone, but refuses a world-writable one or a symlink", () => {
    const shared = join(root, "shared");
    mkdirSync(shared);
    chmodSync(shared, 0o755);
    ensurePrivateDir(shared);
    expect(statSync(shared).mode & 0o777).toBe(0o755);
    const ww = join(root, "ww");
    mkdirSync(ww);
    chmodSync(ww, 0o777);
    expect(() => ensurePrivateDir(ww)).toThrow(/world-writable/);
    const link = join(root, "link");
    symlinkSync(shared, link);
    expect(() => ensurePrivateDir(link)).toThrow(/symlink/);
  });
});

describe("assertPrivateFile", () => {
  it("accepts a 0600 file, refuses group/other bits and symlinks", () => {
    const f = join(root, "k.json");
    writeFileSync(f, "{}", { mode: 0o600 });
    expect(() => assertPrivateFile(f)).not.toThrow();
    chmodSync(f, 0o644);
    expect(() => assertPrivateFile(f)).toThrow(/readable by others/);
    chmodSync(f, 0o600);
    const link = join(root, "k-link.json");
    symlinkSync(f, link);
    expect(() => assertPrivateFile(link)).toThrow(/symlink/);
  });
});
