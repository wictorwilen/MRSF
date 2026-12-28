# Changelog

All notable changes to the **Sidemark** VS Code extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Compact sidebar view, with one line per comment and the thread of the selected one (`sidemark.sidebarDensity`).
- Sidebar menu to show all comments, unresolved ones only, or comments grouped by status (`sidemark.sidebarGroupByStatus`).

### Changed
- Redesigned sidebar: theme colors, monochrome icons instead of emoji, author initials, the commented text, and actions shown on hover or keyboard focus.
- Editor icons: the filled bubble of the sidebar, colored by status, in the gutter, line previews and hovers. The Markdown preview uses the same icons, a plain (+), and shows a count only when a line has several messages.
- Moved the general sidebar actions to the native title bar of the view.

### Fixed
- A comment that is both resolved and orphaned has the color of a resolved one in the sidebar, the editor and the Markdown preview, and is counted and grouped with them. The sidebar still shows its "orphaned" badge and the Reanchor button.
- Escape comment IDs and severities from the sidecar in the sidebar page.

## [0.6.1] - 2026-11-03

### Changed
- Rebuilt against `@mrsf/cli` 0.8.0 with the clarified UTF-16 column contract.
- Require VS Code 1.137 or later and compile against the matching API declarations.

### Fixed
- Track the first source edit even when VS Code delivers its dirty-state change separately from the content change. Verify clean reloads against disk, preserve edit ordering during that check, and finish queued edits before save-time reanchoring.
- Capture automatically populated selected text from the requested line, not the preceding line.
- Coalesce background store/settings refresh bursts to reduce overlapping Markdown Preview reloads.
- Render preview comments after delayed Markdown loading and content updates without requiring a resize.
- Dispose preview observers and queued rendering when the webview closes.
- Preserve document identity for empty previews and load configured YAML/JSON sidecars through the store.
- Follow modern Markdown Preview tabs, bind actions and navigation to their documents, and refresh all visible source editors.
- Keep inline-only preview comments interactive and honor resolved-comment visibility and the host URI scheme.
- Handle sidebar jump requests even when preview annotations are hidden or filtered out.
- Identify the unsupported hybrid Markdown Editor in the sidebar instead of reporting that no Markdown file is open.
- Use native preview comment links so VS Code handles trusted clicks without navigating the preview frame away.
- Refresh Text Editor hovers at the hovered comment after Resolve/Unresolve without moving the mouse or changing the cursor selection.
- Keep preview gutter badges stationary on hover so pointer clicks reliably reach the comment.
- Replay sidebar highlighting for every preview comment click, including repeated clicks on the same comment.
- Keep preview controls stable during host layout measurements and unchanged-size notifications, and preserve native (+) link dispatch.
- Keep comment tooltips inside the Markdown Preview pane, opening right-gutter tooltips inward and constraining placement and text wrapping in narrow panes.

### Validation
- Exercise native Markdown Text Editor editing before, after and inside all seven Unicode spans, boundary-insertion affinity, undo restoration, UTF-16 selection-comment persistence and save-time reanchoring. Verify that the loaded hybrid Markdown Editor reports unsupported integration without stale threads, and that returning to Text Editor restores comments and hovers.
- Expand the real-host suite with a long Unicode document, seven explicit UTF-16 selections, Unicode authors/comments, reply/edit persistence, Resolve/Unresolve, anchor/source preservation and modern-preview document switching.
- Wait for actionable real pointer targets, verify fresh sidebar highlight requests independently of animation timing, and capture viewport/frame layout in failure diagnostics.
- Wait for native focus through the webview iframe chain between pointer-down and pointer release, and before Enter activation. Keep refreshed Unicode text assertions inside replacement-aware frame checks.
- Attach Playwright before preview creation, wait for fully loaded visible frames containing the expected content, and wait for an actual workspace watcher readiness event before the single external sidecar edit. Capture lifecycle diagnostics even when cold hydration or external updates fail before the interaction workflow.
- Add real-script DOM regressions and an isolated VS Code host smoke test.
- Verify native preview comment links and immediate hover Resolve/Unresolve updates with real input in Windows VS Code 1.137 and 1.138 hosts.
- Verify consecutive gutter clicks, inline click/Enter activation, and (+) comment persistence on the clicked source line.
- Check tooltip bounds for both gutters at 260px and 650px widths, including long text and short viewports.
- Automatic document tracking across multiple legacy command-opened previews and hybrid Markdown Editor integration remain unsupported. Use modern Markdown Preview or Text Editor for document-aware review workflows; exhaustive visual parity and macOS compatibility are not claimed.

## [0.5.1] - 2026-08-18

### Added
- New comments, replies, and edit ownership use repository-local Git `user.name` when `sidemark.author` is empty.

## [0.5.0] - 2026-08-18

### Changed
- Reanchoring now uses the Anchor Mesh implementation from `@mrsf/cli` 0.7.0, combining Git revision evidence, Markdown structure, bounded text matching, confidence calibration, and comment landmarks.
- Weak or conflicting relocations are presented for review rather than applied automatically.

## [0.4.4] - 2026-03-30

### Fixed
- Reanchor comments when a Markdown file is reloaded after an external disk write, such as an AI agent updating the file directly.
- Avoid using the live line-tracker heuristic for clean-document external reloads, which could leave anchors on the wrong lines after large replacements.
- Preserve existing live tracking behavior for normal dirty edits while skipping the external-reload reanchor path for undo and redo events.

## [0.1.0] - 2026-03-03

### Added
- Gutter icons for commented lines (open, resolved, orphaned, multiple)
- Inline background highlights for column-span comments
- Rich hover cards with threaded comments, timestamps, badges, and action links
- Sidebar panel with comment listing, sorting (by line/date), and resolved-comment filter toggle
- Commands: Add Line Comment, Add Comment on Selection, Reply, Resolve, Unresolve, Delete
- Interactive reanchor review with old/new anchor decorations and accept/reject controls
- Automatic reanchoring on save (configurable via `sidemark.reanchorOnSave`)
- Anchor drift detection with status bar warning
- Staleness warnings for comments referencing a different git commit than HEAD
- Status bar with comment count, spinner during operations, and stale/drift indicators
- Context menu integration for Markdown files
- Editor line-number context menu for adding line comments
- Configurable settings: author, showResolved, gutterIcons, inlineHighlights, reanchorThreshold, reanchorAutoAcceptScore, reanchorOnSave
