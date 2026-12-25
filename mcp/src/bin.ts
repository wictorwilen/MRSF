/**
 * @mrsf/mcp — CLI entry-point.
 *
 * Starts the MRSF MCP server with either stdio (default) or SSE transport.
 *
 * Usage:
 *   mrsf-mcp                      # stdio transport (Claude Desktop / Cursor)
 *   mrsf-mcp --transport sse      # SSE transport on --port 3001
 *   mrsf-mcp --transport sse --port 8080
 *   mrsf-mcp --transport sse --host 0.0.0.0 --token <secret>   # token required for non-loopback hosts
 *
 * SSE options: --host (default 127.0.0.1), --token (or MRSF_MCP_TOKEN),
 * --allowed-host (repeatable), --root (workspace root, default cwd).
 * In SSE mode all paths are confined to the workspace root.
 */

import { createMrsfServer } from "./server.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import http from "node:http";
import path from "node:path";
import { createPathGuard, checkRequest, isLoopbackHost } from "./guard.js";

// ── Arg parsing ──────────────────────────────────────────────────────
const args = process.argv.slice(2);

function getArg(name: string): string | undefined {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

const transport = getArg("transport") ?? "stdio";
const port = parseInt(getArg("port") ?? "3001", 10);

function getArgs(name: string): string[] {
  const out: string[] = [];
  args.forEach((a, i) => { if (a === `--${name}` && args[i + 1]) out.push(args[i + 1]); });
  return out;
}

// ── Launch ───────────────────────────────────────────────────────────
const pathGuard = transport === "sse"
  ? await createPathGuard(path.resolve(getArg("root") ?? process.cwd()))
  : undefined;
const server = createMrsfServer({ pathGuard });

if (transport === "stdio") {
  const stdioTransport = new StdioServerTransport();
  await server.connect(stdioTransport);
} else if (transport === "sse") {
  // SSE transport over HTTP
  let sseTransport: SSEServerTransport | null = null;

  const host = getArg("host") ?? "127.0.0.1";
  const token = getArg("token") ?? process.env.MRSF_MCP_TOKEN;
  if (!isLoopbackHost(host) && !token) {
    console.error("Refusing to listen on a non-loopback host without --token (or MRSF_MCP_TOKEN).");
    process.exit(1);
  }
  const allowedHosts = ["localhost", "127.0.0.1", "::1", host.replace(/^\[|\]$/g, "").toLowerCase(), ...getArgs("allowed-host").map((h) => h.toLowerCase())];

  const httpServer = http.createServer(async (req, res) => {
    const rejection = checkRequest(req, { allowedHosts, token });
    if (rejection) {
      res.writeHead(rejection === "Unauthorized" ? 401 : 403);
      res.end(rejection);
      return;
    }
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);

    if (url.pathname === "/sse") {
      sseTransport = new SSEServerTransport("/messages", res);
      await server.connect(sseTransport);
    } else if (url.pathname === "/messages" && req.method === "POST") {
      if (sseTransport) {
        await sseTransport.handlePostMessage(req, res);
      } else {
        res.writeHead(503);
        res.end("Server not connected");
      }
    } else {
      res.writeHead(404);
      res.end("Not found");
    }
  });

  httpServer.listen(port, host, () => {
    console.error(`MRSF MCP server (SSE) listening on http://${host.includes(":") ? `[${host}]` : host}:${port}/sse (workspace root: ${pathGuard?.root})`);
  });
} else {
  console.error(`Unknown transport: ${transport}. Use 'stdio' or 'sse'.`);
  process.exit(1);
}
