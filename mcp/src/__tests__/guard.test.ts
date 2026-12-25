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
      const workspace = path.join(dir, "workspace");
      const outside = path.join(dir, "outside");
      const outsideDocument = path.join(outside, "outside.md");
      await fs.mkdir(workspace);
      await fs.mkdir(outside);
      await fs.writeFile(outsideDocument, "# Outside\n");
      await fs.symlink(outside, path.join(workspace, "link"), process.platform === "win32" ? "junction" : "dir");

      const g = await createPathGuard(workspace);
      await expect(g.checkArgs({ document: "a.md" })).resolves.toBeUndefined();
      await expect(g.checkArgs({ document: outsideDocument })).rejects.toThrow(/outside the workspace/);
      await expect(g.checkArgs({ document: "../outside/outside.md" })).rejects.toThrow(/outside the workspace/);
      await expect(g.checkArgs({ document: "link/outside.md" })).rejects.toThrow(/outside the workspace/);
      await expect(g.checkArgs({ cwd: outside, document: "a.md" })).rejects.toThrow(/outside the workspace/);
      await expect(g.checkArgs({ document: "notes.txt" })).rejects.toThrow(/Markdown/);
      await expect(g.checkArgs({ files: [outside] })).rejects.toThrow(/outside the workspace/);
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
