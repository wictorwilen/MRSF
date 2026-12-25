# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.8.2] - 2026-12-25

### Fixed
- Emit TypeScript declarations without invoking `npx`, avoiding a Windows build warning.
- Load the bundled MCP server library in a standalone Node.js ESM process.
- Publish to the official npm registry with public access and normalized executable and repository metadata.
- Use a portable filesystem fixture for the workspace guard test.

## [0.8.1] - 2026-12-25

### Security
- SSE transport (`--transport sse`) previously listened on all network interfaces without authentication, and tools accepted any `cwd` or absolute `document` path (CWE-306, CWE-22). Users of SSE mode should upgrade; the default stdio transport was not affected.
- SSE now binds to `127.0.0.1` by default; `--host` selects another address, which requires `--token` (or `MRSF_MCP_TOKEN`).
- Requests with an unexpected `Host` (DNS rebinding) or a foreign `Origin` are rejected, and a bearer token is enforced when configured. `--allowed-host` adds permitted hosts.
- All tool and resource paths are confined to a workspace root fixed at startup (`--root`, default: the start directory), including symlink and `..` escapes, and only Markdown documents and MRSF sidecars are accepted.
- `SECURITY.md` now documents that SSE mode opens a network port.

## [0.8.0] - 2026-11-03

### Changed
- Rebuilt against `@mrsf/cli` 0.8.0, including the clarified UTF-16 column contract and updated schema.

## [0.7.0] - 2026-08-18

### Changed
- Rebuilt against `@mrsf/cli` 0.7.0, providing Anchor Mesh reanchoring for MCP file operations.
- Uncertain relocations may now be returned as `ambiguous` or `fuzzy` instead of being accepted from weak exact evidence.

## [0.6.1] - 2026-06-28

### Changed
- Rebuilt against `@mrsf/cli` 0.6.0 (picks up the §7.4 re-anchoring proximity-guard fix and the Node-free `@mrsf/cli/browser` exports).

### Added
- Documented the concurrency & write-conflict contract: single-process serialized/atomic `writeSidecar` (last-write-wins) and the cross-process optimistic-concurrency guard (`version` / `expectedVersion`, `version-mismatch` conflicts), with a recommended watch/reload/retry pattern (issue #17).

## [0.6.0] - 2026-06-27

### Added
- Buffer-aware tools with optional inline `documentText` on add, update, and reanchor operations.
- Optimistic-concurrency `expectedVersion` sidecar-hash checks with conflict errors.
- Sidecar content hash returned in responses.
- Documented re-read-after-mutation pattern.
- Validation `code` surfaced in diagnostics.
