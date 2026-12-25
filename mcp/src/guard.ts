/**
 * Workspace confinement and HTTP request checks for the network (SSE) transport.
 */

import path from "node:path";
import fs from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

const DOC_EXTENSIONS = [".md", ".markdown", ".mdx", ".review.yaml", ".review.yml", ".review.json"];

/** Resolve symlinks for the nearest existing ancestor of `p`. */
async function realResolve(p: string): Promise<string> {
  const missing: string[] = [];
  let current = path.resolve(p);
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...missing.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export interface PathGuard {
  root: string;
  /** Throws if `cwd`/`target` resolves outside the workspace root. */
  check(base: string | undefined, target: string | undefined, requireDocument: boolean): Promise<void>;
  /** Validate the path-like fields of a tool's arguments. */
  checkArgs(args: unknown): Promise<void>;
  /** Validate a resource path (relative to the root). */
  checkResource(p: string): Promise<void>;
}

export async function createPathGuard(rootDir: string): Promise<PathGuard> {
  const root = await realResolve(rootDir);

  const guard: PathGuard = {
    root,
    async check(base, target, requireDocument) {
      const baseDir = await realResolve(path.resolve(root, base ?? "."));
      if (!isInside(root, baseDir)) {
        throw new Error(`Path is outside the workspace root: ${base}`);
      }
      if (target === undefined) return;
      const full = await realResolve(path.resolve(baseDir, target));
      if (!isInside(root, full)) {
        throw new Error(`Path is outside the workspace root: ${target}`);
      }
      if (requireDocument) {
        const lower = full.toLowerCase();
        if (!DOC_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
          throw new Error(`Only Markdown documents and MRSF sidecars are allowed: ${target}`);
        }
      }
    },
    async checkArgs(args) {
      if (!args || typeof args !== "object") return;
      const a = args as Record<string, unknown>;
      const cwd = typeof a.cwd === "string" ? a.cwd : undefined;
      await guard.check(cwd, undefined, false);
      for (const key of ["document", "oldDocument", "newDocument"]) {
        if (typeof a[key] === "string") await guard.check(cwd, a[key] as string, true);
      }
      if (Array.isArray(a.files)) {
        for (const f of a.files) {
          if (typeof f === "string") await guard.check(cwd, f, false);
        }
      }
    },
    async checkResource(p) {
      await guard.check(undefined, p, true);
    },
  };
  return guard;
}

// ---------------------------------------------------------------------------
// HTTP checks
// ---------------------------------------------------------------------------

export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "::1" || h === "127.0.0.1" || h.startsWith("127.");
}

function hostnameOf(hostHeader: string): string {
  try {
    return new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return "";
  }
}

export function tokenMatches(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Returns an error message if the request must be rejected, otherwise null.
 * Rejects unexpected Host headers (DNS rebinding), foreign Origins and
 * missing/incorrect bearer tokens.
 */
export function checkRequest(
  req: IncomingMessage,
  opts: { allowedHosts: string[]; token?: string },
): string | null {
  const hostHeader = req.headers.host;
  if (!hostHeader || !opts.allowedHosts.includes(hostnameOf(hostHeader))) {
    return "Forbidden: unexpected Host header";
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let originHost = "";
    try {
      originHost = new URL(origin).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    } catch {
      /* invalid origin */
    }
    if (!opts.allowedHosts.includes(originHost)) return "Forbidden: foreign Origin";
  }
  if (opts.token) {
    const auth = req.headers.authorization;
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
    if (!tokenMatches(bearer, opts.token)) return "Unauthorized";
  }
  return null;
}
