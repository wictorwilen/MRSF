import { describe, it, expect } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { createPathGuard, checkRequest } from "../guard.js";

const req = (headers: Record<string, string>) => ({ headers }) as any;

describe("path guard", () => {
  it("rejects outside paths, traversal, symlinks and non-markdown", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mrsf-guard-"));
    try {
      await fs.symlink("/etc", path.join(dir, "link"));
      const g = await createPathGuard(dir);
      await expect(g.checkArgs({ document: "a.md" })).resolves.toBeUndefined();
      await expect(g.checkArgs({ document: "/etc/passwd" })).rejects.toThrow();
      await expect(g.checkArgs({ document: "../x.md" })).rejects.toThrow();
      await expect(g.checkArgs({ document: "link/hosts.md" })).rejects.toThrow();
      await expect(g.checkArgs({ cwd: "/", document: "a.md" })).rejects.toThrow();
      await expect(g.checkArgs({ document: "notes.txt" })).rejects.toThrow(/Markdown/);
      await expect(g.checkArgs({ files: ["/etc"] })).rejects.toThrow();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("request checks", () => {
  const o = { allowedHosts: ["localhost", "127.0.0.1"], token: "s3cret" };
  it("enforces Host, Origin and token", () => {
    const ok = { host: "localhost:3001", authorization: "Bearer s3cret" };
    expect(checkRequest(req(ok), o)).toBeNull();
    expect(checkRequest(req({ ...ok, host: "evil.com" }), o)).toMatch(/Host/);
    expect(checkRequest(req({ ...ok, origin: "http://evil.com" }), o)).toMatch(/Origin/);
    expect(checkRequest(req({ host: "localhost" }), o)).toBe("Unauthorized");
  });
});
