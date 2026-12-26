/** Styles of the sidebar webview. The colors come from the VS Code theme, but for the avatars and the status bar. */
export const sidebarStyles = /* css */ `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    --muted: var(--vscode-descriptionForeground);
    --separator: var(--vscode-sideBarSectionHeader-border, var(--vscode-panel-border));
    --error: var(--vscode-list-errorForeground, #f88070);
    --warning: var(--vscode-list-warningForeground, #cca700);
    --success: var(--vscode-gitDecoration-addedResourceForeground, #81b88b);
    padding: 0;
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
  }
  button { border: none; background: transparent; color: inherit; font: inherit; cursor: pointer; }
  button:focus-visible,
  .comment-main:focus-visible {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  .icon {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* ── Toolbar ── */
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 2;
    padding: 6px 14px 8px;
    background: var(--vscode-sideBar-background);
    border-bottom: 1px solid var(--separator);
  }
  .toolbar-row { display: flex; gap: 6px; }
  .filter {
    flex: 1;
    min-width: 0;
    height: 26px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
    color: var(--muted);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 4px;
  }
  .filter:focus-within { border-color: var(--vscode-focusBorder); }
  .filter .icon { width: 14px; height: 14px; }
  .filter-input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--vscode-input-foreground);
    font: inherit;
  }
  .filter-input::placeholder,
  textarea::placeholder { color: var(--vscode-input-placeholderForeground); }
  .sort-btn {
    flex: none;
    height: 26px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 6px;
    border-radius: 4px;
    font-size: 0.92em;
  }
  .sort-btn:hover,
  .btn-text:hover,
  .comment-actions button:hover { background: var(--vscode-toolbar-hoverBackground); }
  .summary { margin-top: 8px; font-size: 0.92em; color: var(--muted); }
  .orphan-count { color: var(--warning); }
  .info-banner {
    padding: 8px 14px;
    font-size: 0.92em;
    color: var(--muted);
    border-bottom: 1px solid var(--separator);
  }

  /* ── Sections ── */
  .section h2 { font-size: inherit; }
  .section-header {
    width: 100%;
    height: 30px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 14px 0 10px;
    font-size: 0.92em;
    font-weight: 600;
    border-bottom: 1px solid var(--separator);
  }
  .section-name { text-transform: capitalize; }
  .section-count { margin-left: auto; font-weight: 400; color: var(--muted); }
  .section.orphaned .section-name { color: var(--warning); }
  .section.collapsed .section-header .icon { transform: rotate(-90deg); }
  .section.collapsed .section-body { display: none; }

  /* ── Threads ── */
  .thread {
    --tint: transparent;
    background: var(--tint);
    border-bottom: 1px solid var(--separator);
    position: relative;
  }
  .thread::before {
    content: "";
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: 0;
    width: 4px;
    border-radius: 0 2px 2px 0;
    background: var(--status);
  }
  /* The status, in the colors of the icons of the editor and of the preview */
  .thread.open { --status: #3794ff; }
  .thread.resolved { --status: #4fa82e; }
  .thread.orphaned { --status: #d9822b; }
  .thread:hover { --tint: var(--vscode-list-hoverBackground); }
  .thread.selected { --tint: var(--vscode-list-inactiveSelectionBackground); }
  .thread-body { padding: 12px 14px; }
  .comment { position: relative; }
  .comment.reply { margin: 12px 0 0 32px; }
  .comment-main { cursor: pointer; }
  .comment-header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
    white-space: nowrap;
  }
  .avatar {
    flex: none;
    width: 24px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    font-size: 10px;
    font-weight: 600;
    color: #fff;
  }
  .reply .avatar { width: 18px; height: 18px; font-size: 8px; }
  .avatar-0 { background: #3d6a96; }
  .avatar-1 { background: #7a4f9a; }
  .avatar-2 { background: #2f7561; }
  .avatar-3 { background: #9a4a5c; }
  .avatar-4 { background: #8a5a2b; }
  .avatar-5 { background: #4f5f8f; }
  .author { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
  .meta,
  .location { flex: none; font-size: 0.92em; color: var(--muted); }
  .location { margin-left: auto; font-variant-numeric: tabular-nums; }
  .quote {
    margin-top: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.92em;
    color: var(--muted);
  }
  .comment-text {
    margin-top: 6px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .reply .comment-text { margin-top: 2px; }

  .badges { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 8px; }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 0.92em;
    color: var(--muted);
    text-transform: capitalize;
  }
  .badge .icon { width: 13px; height: 13px; }
  .badge[class*="severity-"]::before,
  .dot {
    content: "";
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
  }
  .severity-high { color: var(--error); }
  .severity-medium { color: var(--warning); }
  .severity-low { color: var(--muted); }
  .badge.orphaned { color: var(--warning); }
  .badge.resolved { color: var(--success); }

  /* Shown on hover and on keyboard focus, over the tint of the thread */
  .comment-actions {
    position: absolute;
    top: 0;
    right: -4px;
    display: flex;
    border-radius: 4px;
    background: linear-gradient(var(--tint), var(--tint)), var(--vscode-sideBar-background);
    opacity: 0;
  }
  .comment:hover > .comment-actions,
  .comment:focus-within > .comment-actions { opacity: 1; }
  /* Shorten the name of the author rather than cover the date */
  .expanded .root:hover .location,
  .expanded .root:focus-within .location { display: none; }
  .expanded .root:hover .comment-header,
  .expanded .root:focus-within .comment-header { padding-right: 100px; }
  .reply:hover .comment-header,
  .reply:focus-within .comment-header { padding-right: 52px; }
  .comment-actions button {
    width: 24px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
  }

  /* ── Compact view ── */
  .compact .thread { border-bottom: none; }
  .compact .thread:not(.selected) .thread-body { display: none; }
  .compact .thread-body { padding: 4px 14px 12px 50px; }
  .compact .comment.reply { margin-left: 0; }
  .compact .root .avatar,
  .compact .root .location { display: none; }
  .compact .root .comment-actions {
    position: static;
    margin: 8px 0 0 -4px;
    background: none;
    opacity: 1;
  }
  .row {
    width: 100%;
    min-height: 28px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 14px 0 8px;
    text-align: left;
  }
  .row .icon { width: 14px; height: 14px; }
  .row-location {
    flex: none;
    min-width: 26px;
    display: flex;
    justify-content: flex-end;
    font-size: 0.92em;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .row-location .icon { color: var(--warning); }
  .row-mark { flex: none; width: 14px; display: flex; justify-content: center; color: var(--success); }
  .row-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row-type { flex: none; font-size: 0.85em; color: var(--muted); text-transform: capitalize; }

  /* ── Forms and buttons ── */
  .reply-input,
  .edit-input { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
  .expanded .reply-input { margin-left: 32px; }
  textarea {
    width: 100%;
    padding: 6px 8px;
    resize: vertical;
    font: inherit;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--separator));
    border-radius: 4px;
  }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .composer-actions { display: flex; justify-content: flex-end; gap: 6px; }
  .btn-primary,
  .btn-secondary,
  .btn-text { padding: 4px 12px; border-radius: 4px; font-size: 0.92em; }
  .btn-primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .btn-primary:hover { background: var(--vscode-button-hoverBackground); }
  .btn-secondary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
  }
  .btn-secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }

  .empty,
  .empty-state { padding: 32px 14px; text-align: center; color: var(--muted); }
  .empty-state button { margin-top: 12px; }

  @keyframes highlight-pulse {
    0% { background-color: var(--vscode-editor-findMatchHighlightBackground, rgba(255, 200, 0, 0.4)); }
    100% { background-color: var(--tint); }
  }
  .thread.highlighted { animation: highlight-pulse 2s ease-out; }
`;
