/**
 * SidebarViewProvider — webview-based sidebar showing threaded MRSF comments
 * for the active Markdown document.
 */
import * as vscode from "vscode";
import type { Comment, CommentSummary } from "@mrsf/cli";
import type { SidecarStore } from "../store/SidecarStore.js";
import { relativeTime, mrsfToVscodeRange } from "../util/positions.js";
import { resolveAuthor } from "../util/author.js";
import { setPreviewScrollTarget } from "../util/previewNavigation.js";
import { MARKDOWN_PREVIEW, isInActiveTextDiff, isLegacyMarkdownPreview, onDidChangeDocumentContext, resolveDocumentUri } from "../util/documentContext.js";

interface WebviewMessage {
  type: string;
  documentUri?: string;
  commentId?: string;
  parentId?: string;
  text?: string;
  filterText?: string;
  selectionStart?: number;
  selectionEnd?: number;
  line?: number;
  sortMode?: "line" | "date";
  showResolved?: boolean;
}

export class SidebarViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewType = "mrsf.commentsView";

  private view?: vscode.WebviewView;
  private disposables: vscode.Disposable[] = [];
  private currentDocUri?: vscode.Uri;
  private sortMode: "line" | "date" = "line";
  private filterQuery = "";
  private pendingFilterFocus = false;
  private pendingFilterSelectionStart?: number;
  private pendingFilterSelectionEnd?: number;
  private pendingHighlightCommentId?: string;
  private highlightRequestId = 0;
  private refreshGeneration = 0;
  private static readonly STATE_KEY = "mrsf.lastDocUri";

  constructor(
    private store: SidecarStore,
    private extensionUri: vscode.Uri,
    private workspaceState?: vscode.Memento,
  ) {
    // Restore last-known document URI from workspace state
    // (survives reload when only a preview tab is open).
    if (workspaceState) {
      const saved = workspaceState.get<string>(SidebarViewProvider.STATE_KEY);
      if (saved) {
        this.currentDocUri = vscode.Uri.parse(saved);
      }
    }
    this.disposables.push(
      this.store.onDidChange(() => this.refresh()),
    );
    this.disposables.push(
      onDidChangeDocumentContext(() => {
        this.currentDocUri = resolveDocumentUri(this.currentDocUri);
        this.persistDocUri();
        void this.refresh();
      }),
    );
    // Also detect when the visible editors list changes (e.g., opening
    // a markdown file side-by-side with preview), and retain the last
    // known markdown document URI.
    this.disposables.push(
      vscode.window.onDidChangeVisibleTextEditors(() => {
        if (this.currentDocUri) return; // already tracking
        this.currentDocUri = resolveDocumentUri();
        this.persistDocUri();
        void this.refresh();
      }),
    );
  }

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken,
  ): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };

    webviewView.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleMessage(msg),
      undefined,
      this.disposables,
    );

    this.currentDocUri = resolveDocumentUri(this.currentDocUri);
    this.persistDocUri();

    this.refresh();
  }

  /** Persist the current document URI so it survives window reload. */
  private persistDocUri(): void {
    if (this.workspaceState && this.currentDocUri) {
      this.workspaceState.update(
        SidebarViewProvider.STATE_KEY,
        this.currentDocUri.toString(),
      );
    }
  }

  async refresh(): Promise<void> {
    if (!this.view) return;
    const generation = ++this.refreshGeneration;

    if (!this.currentDocUri) {
      const input = vscode.window.tabGroups.activeTabGroup?.activeTab?.input;
      const isMarkdownEditor = input instanceof vscode.TabInputCustom && input.viewType === "vscode.markdown.editor";
      this.view.webview.html = this.getEmptyHtml(isMarkdownEditor
        ? "Sidemark comments are not supported in Markdown Editor."
        : "No Markdown file open");
      return;
    }

    let doc = this.store.get(this.currentDocUri);
    if (!doc) {
      doc = await this.store.ensureLoaded(this.currentDocUri);
      if (generation !== this.refreshGeneration) return;
    }

    if (!doc) {
      this.view.webview.html = this.getNoSidecarHtml();
      return;
    }

    // Get document line count to detect structurally orphaned comments
    let docLineCount: number | undefined;
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.uri.toString() === this.currentDocUri.toString()) {
      docLineCount = editor.document.lineCount;
    }

    const currentAuthor = await resolveAuthor(this.currentDocUri, false);
    if (generation !== this.refreshGeneration) return;
    this.view.webview.html = this.getCommentsHtml(
      doc.comments,
      docLineCount,
      currentAuthor,
    );
  }

  /**
   * Reveal the sidebar and highlight a specific comment by ID.
   * Used during reanchor review to draw attention to the comment under review.
   */
  async highlightComment(commentId: string): Promise<void> {
    // Ensure the sidebar is visible
    await vscode.commands.executeCommand("mrsf.commentsView.focus");

    this.view?.webview.postMessage({
      type: "highlightComment",
      commentId,
    });
  }

  async revealComment(documentUri: vscode.Uri, commentId: string): Promise<void> {
    this.currentDocUri = documentUri;
    this.pendingHighlightCommentId = commentId;
    this.highlightRequestId += 1;
    this.refreshGeneration += 1;
    this.persistDocUri();
    await vscode.commands.executeCommand("mrsf.commentsView.focus");
    await this.refresh();
    if (this.currentDocUri?.toString() === documentUri.toString()) {
      await this.view?.webview.postMessage({ type: "highlightComment", commentId });
    }
  }

  private async handleMessage(msg: WebviewMessage): Promise<void> {
    const documentUri = this.currentDocUri;
    if (!documentUri || msg.documentUri !== documentUri.toString()) return;

    switch (msg.type) {
      case "resolve":
        if (msg.commentId) {
          await this.store.resolveComment(documentUri, msg.commentId);
        }
        break;
      case "unresolve":
        if (msg.commentId) {
          await this.store.unresolveComment(documentUri, msg.commentId);
        }
        break;
      case "delete":
        if (msg.commentId) {
          const confirmed = await vscode.window.showWarningMessage(
            "Delete this comment?",
            { modal: true },
            "Delete",
          );
          if (confirmed === "Delete") {
            await this.store.deleteComment(documentUri, msg.commentId);
          }
        }
        break;
      case "reply":
        if (msg.parentId && msg.text) {
          const author = await resolveAuthor(documentUri);
          if (!author) break;
          await this.store.replyToComment(
            documentUri,
            msg.parentId,
            msg.text,
            author,
          );
        }
        break;
      case "edit":
        if (msg.commentId && typeof msg.text === "string") {
          const actor = await resolveAuthor(documentUri);
          if (!actor) {
            break;
          }

          try {
            await this.store.editComment(documentUri, msg.commentId, {
              text: msg.text,
              actor,
            });
          } catch (err: unknown) {
            vscode.window.showErrorMessage(
              `Failed to edit comment: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        break;
      case "navigate":
        if (msg.commentId) {
          await this.navigateToComment(msg.commentId, documentUri);
        }
        break;
      case "init":
        await vscode.commands.executeCommand("mrsf.addLineComment", undefined, documentUri);
        break;
      case "addComment":
        await this.addCommentFromSidebar(documentUri);
        break;
      case "reanchor":
        await vscode.commands.executeCommand("mrsf.reanchor", documentUri);
        break;
      case "sort":
        if (msg.sortMode === "line" || msg.sortMode === "date") {
          this.sortMode = msg.sortMode;
          await this.refresh();
        }
        break;
      case "setFilter":
        this.filterQuery = msg.filterText ?? "";
        this.pendingFilterFocus = true;
        this.pendingFilterSelectionStart = msg.selectionStart;
        this.pendingFilterSelectionEnd = msg.selectionEnd;
        await this.refresh();
        break;
      case "toggleResolved": {
        const config = vscode.workspace.getConfiguration("sidemark");
        const current = config.get<boolean>("showResolved", true);
        await config.update("showResolved", !current, vscode.ConfigurationTarget.Workspace);
        await this.refresh();
        break;
      }
      case "toggleCommentsEnabled": {
        const config = vscode.workspace.getConfiguration("sidemark");
        const current = config.get<boolean>("commentsEnabled", true);
        await config.update("commentsEnabled", !current, vscode.ConfigurationTarget.Workspace);
        await this.refresh();
        break;
      }
    }
  }

  private async addCommentFromSidebar(documentUri = this.currentDocUri): Promise<void> {
    if (!documentUri) return;

    const selectedEditor = vscode.window.visibleTextEditors.find(
      (editor) =>
        editor.document.languageId === "markdown"
        && editor.document.uri.toString() === documentUri.toString()
        && !editor.selection.isEmpty,
    );

    if (selectedEditor) {
      // Showing the document would open it outside the diff, without the selection
      if (!isInActiveTextDiff(documentUri)) {
        await vscode.window.showTextDocument(selectedEditor.document, {
          viewColumn: selectedEditor.viewColumn,
          preserveFocus: false,
        });
      }
      await vscode.commands.executeCommand("mrsf.addInlineComment", documentUri);
      return;
    }

    await vscode.commands.executeCommand("mrsf.addLineComment", undefined, documentUri);
  }

  private async navigateToComment(commentId: string, documentUri = this.currentDocUri): Promise<void> {
    if (!documentUri) return;
    const comment = this.store.findComment(documentUri, commentId);
    if (!comment || comment.line == null) return;

    if (isInActiveTextDiff(documentUri)) {
      const editor = vscode.window.visibleTextEditors.find(
        ({ document }) => document.uri.toString() === documentUri.toString(),
      );
      const range = editor && mrsfToVscodeRange(comment, editor.document);
      if (editor && range) {
        editor.selection = new vscode.Selection(range.start, range.start);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
        await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
      }
      return;
    }

    // Check whether a source editor is already visible for this document
    const sourceEditorVisible = vscode.window.visibleTextEditors.some(
      (e) => e.document.uri.toString() === documentUri.toString(),
    );
    const previewVisible = vscode.window.tabGroups.all.some((group) =>
      group.tabs.some((tab) => tab.isActive && (
        (tab.input instanceof vscode.TabInputCustom && tab.input.viewType === MARKDOWN_PREVIEW
          && tab.input.uri.toString() === documentUri.toString())
        || isLegacyMarkdownPreview(tab.input)
      )),
    );
    if (previewVisible || !sourceEditorVisible) {
      setPreviewScrollTarget(documentUri, comment.line);
      await vscode.commands.executeCommand("markdown.preview.refresh");
    }

    if (sourceEditorVisible) {
      // Source editor is open (side-by-side or otherwise) — navigate
      // directly and let VS Code's scroll-sync handle the preview.
      const editor = await vscode.window.showTextDocument(documentUri, {
        preserveFocus: previewVisible,
      });
      const range = mrsfToVscodeRange(comment, editor.document);
      if (range) {
        editor.selection = new vscode.Selection(range.start, range.start);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
      }
    }
  }

  // ── HTML generation ─────────────────────────────────────────

  /**
   * Check whether a comment should be considered orphaned.
   * Either explicitly flagged via x_reanchor_status or structurally
   * orphaned (line beyond document bounds).
   */
  private isOrphaned(comment: Comment, docLineCount?: number): boolean {
    if ((comment as Record<string, unknown>).x_reanchor_status === "orphaned") {
      return true;
    }
    if (docLineCount != null && comment.line != null && comment.line > docLineCount) {
      return true;
    }
    return false;
  }

  private canEditComment(comment: Comment, currentAuthor?: string): boolean {
    return currentAuthor != null && currentAuthor === comment.author;
  }

  private parseFilterQuery(): { author?: string; keyword?: string } {
    const query = this.filterQuery.trim();
    if (query.length === 0) {
      return {};
    }

    const authorMatch = query.match(/(?:^|\s)author:(?:"([^"]+)"|(\S+))/i);
    const author = (authorMatch?.[1] ?? authorMatch?.[2])?.trim();
    const keyword = authorMatch
      ? `${query.slice(0, authorMatch.index ?? 0)} ${query.slice((authorMatch.index ?? 0) + authorMatch[0].length)}`
        .trim()
        .replace(/\s+/g, " ")
      : query;

    return {
      author: author && author.length > 0 ? author : undefined,
      keyword: keyword.length > 0 ? keyword.toLowerCase() : undefined,
    };
  }

  private threadMatchesFilter(thread: Comment[]): boolean {
    const { author, keyword } = this.parseFilterQuery();
    if (!author && !keyword) {
      return true;
    }

    return thread.some((comment) => {
      if (author && comment.author !== author) {
        return false;
      }
      if (!keyword) {
        return true;
      }

      const searchable = [
        comment.author,
        comment.text,
        comment.type,
        comment.severity,
      ]
        .filter((value): value is string => typeof value === "string" && value.length > 0)
        .join("\n")
        .toLowerCase();

      return searchable.includes(keyword);
    });
  }

  private getCommentsHtml(
    comments: Comment[],
    docLineCount?: number,
    currentAuthor?: string,
  ): string {
    const config = vscode.workspace.getConfiguration("sidemark");
    const commentsEnabled = config.get<boolean>("commentsEnabled", true);
    const showResolved = config.get<boolean>("showResolved", true);
    const threads = this.buildThreads(comments);

    // Filter threads based on showResolved setting
    const visibleThreads = (showResolved
      ? threads
      : threads.filter((thread) => !thread[0].resolved))
      .filter((thread) => this.threadMatchesFilter(thread));
    const summary = this.computeSummary(
      visibleThreads.map((thread) => thread[0]),
      docLineCount,
    );

    // Sort threads by current mode
    if (this.sortMode === "line") {
      visibleThreads.sort((a, b) => {
        const aLine = a[0].line ?? Number.MAX_SAFE_INTEGER;
        const bLine = b[0].line ?? Number.MAX_SAFE_INTEGER;
        return aLine - bLine;
      });
    } else {
      visibleThreads.sort((a, b) => {
        const aTime = new Date(a[0].timestamp).getTime();
        const bTime = new Date(b[0].timestamp).getTime();
        return bTime - aTime; // newest first
      });
    }

    const threadHtml = visibleThreads
      .map((thread) => this.renderThread(thread, docLineCount, currentAuthor))
      .join("");

    const lineActive = this.sortMode === "line" ? " active" : "";
    const dateActive = this.sortMode === "date" ? " active" : "";
    const commentsIcon = commentsEnabled ? "💬" : "🚫";
    const commentsTitle = commentsEnabled
      ? "Hide comments in editor and preview"
      : "Show comments in editor and preview";
    const commentsStatus = commentsEnabled
      ? ""
      : '<div class="info-banner">Comments are hidden in the editor and Markdown preview.</div>';
    const filterIcon = showResolved ? "👁" : "👁‍🗨";
    const filterTitle = showResolved ? "Hide resolved" : "Show resolved";
    const initialHighlightCommentId = this.pendingHighlightCommentId
      ? this.esc(this.pendingHighlightCommentId)
      : "";
    const shouldRefocusFilter = this.pendingFilterFocus ? "true" : "false";
    const filterSelectionStart = this.pendingFilterSelectionStart ?? "";
    const filterSelectionEnd = this.pendingFilterSelectionEnd ?? "";
    this.pendingHighlightCommentId = undefined;
    this.pendingFilterFocus = false;
    this.pendingFilterSelectionStart = undefined;
    this.pendingFilterSelectionEnd = undefined;

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>${this.getStyles()}</style>
</head>
<body
  data-highlight-comment-id="${initialHighlightCommentId}"
  data-highlight-request-id="${this.highlightRequestId}"
  data-refocus-filter="${shouldRefocusFilter}"
  data-filter-selection-start="${filterSelectionStart}"
  data-filter-selection-end="${filterSelectionEnd}"
>
  <div class="header">
    <span class="summary">${summary.open} open · ${summary.resolved} resolved${summary.orphaned > 0 ? ` · <span class="orphan-count">${summary.orphaned} orphaned</span>` : ""}</span>
    <div class="header-actions">
      <button class="btn-icon" onclick="postMessage({type:'toggleCommentsEnabled'})" title="${commentsTitle}">${commentsIcon}</button>
      <button class="btn-icon" onclick="postMessage({type:'toggleResolved'})" title="${filterTitle}">${filterIcon}</button>
      <button class="btn-icon" onclick="postMessage({type:'reanchor'})" title="Reanchor Comments">⚓</button>
      <button class="btn-icon" onclick="postMessage({type:'addComment'})" title="Add Comment">+</button>
    </div>
  </div>
  ${commentsStatus}
  <div class="sort-bar">
    <span class="sort-label">Sort:</span>
    <button class="sort-btn${lineActive}" onclick="postMessage({type:'sort',sortMode:'line'})" title="Sort by line number">Line</button>
    <button class="sort-btn${dateActive}" onclick="postMessage({type:'sort',sortMode:'date'})" title="Sort by date (newest first)">Date</button>
  </div>
  <div class="filter-bar">
    <input
      class="filter-input"
      type="search"
      value="${this.esc(this.filterQuery)}"
      placeholder="Filter comments (author:Name or keyword)"
      title="Filter comments by author or keyword"
      oninput="postMessage({type:'setFilter',filterText:this.value,selectionStart:this.selectionStart ?? this.value.length,selectionEnd:this.selectionEnd ?? this.value.length})"
    >
  </div>
  <div class="comments">
    ${threadHtml || `<div class="empty">${this.filterQuery.trim().length > 0 ? "No comments match the current filter" : "No comments yet"}</div>`}
  </div>
  <script>${this.getScript()}</script>
</body>
</html>`;
  }

  private getNoSidecarHtml(): string {
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <style>${this.getStyles()}</style>
</head>
<body>
  <div class="empty-state">
    <p>No MRSF sidecar found for this file.</p>
    <button class="btn-primary" onclick="postMessage({type:'init'})">Initialize Review</button>
  </div>
  <script>${this.getScript()}</script>
</body>
</html>`;
  }

  private getEmptyHtml(message: string): string {
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <style>${this.getStyles()}</style>
</head>
<body>
  <div class="empty-state"><p>${message}</p></div>
</body>
</html>`;
  }

  private renderThread(
    thread: Comment[],
    docLineCount?: number,
    currentAuthor?: string,
  ): string {
    const root = thread[0];
    const replies = thread.slice(1);
    const isOrphaned = this.isOrphaned(root, docLineCount);
    const canEditRoot = this.canEditComment(root, currentAuthor);

    const statusClass = isOrphaned
      ? "orphaned"
      : root.resolved
        ? "resolved"
        : "open";

    const statusIcon = isOrphaned ? "⚠️" : root.resolved ? "✅" : "💬";
    const badges = this.renderBadges(root, isOrphaned);
    const lineInfo = root.line != null ? `L${root.line}` : "doc";
    const time = relativeTime(root.timestamp);

    let html = /* html */ `
<div class="thread ${statusClass}">
  <div class="comment root" data-id="${root.id}">
    <div
      class="comment-main"
      role="button"
      tabindex="0"
      onclick="postMessage({type:'navigate',commentId:'${root.id}'})"
      onkeydown="handleCommentKeydown(event, '${root.id}')"
      title="Go to this comment in the document"
      aria-label="Go to comment by ${this.esc(root.author)} on ${lineInfo}"
    >
      <div class="comment-header">
        <span class="status-icon">${statusIcon}</span>
        <strong class="author">${this.esc(root.author)}</strong>
        <span class="meta">${time} · ${lineInfo}${badges}</span>
      </div>
      <div class="comment-text">${this.esc(root.text)}</div>
    </div>
    <div class="comment-actions">
      <button onclick="postMessage({type:'navigate',commentId:'${root.id}'})" title="Go to this comment in the document">📍</button>
      ${!root.resolved ? `<button onclick="postMessage({type:'resolve',commentId:'${root.id}'})" title="Resolve">✅</button>` : `<button onclick="postMessage({type:'unresolve',commentId:'${root.id}'})" title="Unresolve">🔄</button>`}
      <button onclick="toggleReply('${root.id}')" title="Reply">💬</button>
      ${canEditRoot ? `<button onclick="toggleEdit('${root.id}')" title="Edit">✏️</button>` : ""}
      <button onclick="postMessage({type:'delete',commentId:'${root.id}'})" title="Delete">🗑️</button>
      ${isOrphaned ? `<button onclick="postMessage({type:'reanchor'})" title="Reanchor to fix orphaned anchor">⚓</button>` : ""}
    </div>
    <div class="reply-input" id="reply-${root.id}" style="display:none;">
      <textarea
        placeholder="Reply..."
        rows="2"
        title="Reply (Ctrl+Enter / Cmd+Enter)"
        onkeydown="handleReplyKeydown(event, '${root.id}')"
      ></textarea>
      <button onclick="sendReply('${root.id}')" title="Reply">Reply</button>
    </div>
    ${canEditRoot ? `
    <div class="edit-input" id="edit-${root.id}" style="display:none;">
      <textarea
        placeholder="Edit comment..."
        rows="3"
        title="Save changes (Ctrl+Enter / Cmd+Enter)"
        onkeydown="handleEditKeydown(event, '${root.id}')"
      ></textarea>
      <div class="composer-actions">
        <button onclick="cancelEdit('${root.id}')" title="Cancel">Cancel</button>
        <button onclick="saveEdit('${root.id}')" title="Save">Save</button>
      </div>
    </div>` : ""}
  </div>`;

    for (const reply of replies) {
      const rTime = relativeTime(reply.timestamp);
      const canEditReply = this.canEditComment(reply, currentAuthor);
      html += /* html */ `
  <div class="comment reply" data-id="${reply.id}">
    <div class="comment-header">
      <strong class="author">${this.esc(reply.author)}</strong>
      <span class="meta">${rTime}</span>
    </div>
    <div class="comment-text">${this.esc(reply.text)}</div>
    <div class="comment-actions">
      ${canEditReply ? `<button onclick="toggleEdit('${reply.id}')" title="Edit">✏️</button>` : ""}
      <button onclick="postMessage({type:'delete',commentId:'${reply.id}'})" title="Delete">🗑️</button>
    </div>
    ${canEditReply ? `
    <div class="edit-input" id="edit-${reply.id}" style="display:none;">
      <textarea
        placeholder="Edit comment..."
        rows="3"
        title="Save changes (Ctrl+Enter / Cmd+Enter)"
        onkeydown="handleEditKeydown(event, '${reply.id}')"
      ></textarea>
      <div class="composer-actions">
        <button onclick="cancelEdit('${reply.id}')" title="Cancel">Cancel</button>
        <button onclick="saveEdit('${reply.id}')" title="Save">Save</button>
      </div>
    </div>` : ""}
  </div>`;
    }

    html += `</div>`;
    return html;
  }

  private renderBadges(comment: Comment, isOrphaned = false): string {
    const parts: string[] = [];
    if (isOrphaned) parts.push(`<span class="badge orphaned">orphaned</span>`);
    if (comment.type) parts.push(`<span class="badge type">${this.esc(comment.type)}</span>`);
    if (comment.severity)
      parts.push(`<span class="badge severity-${comment.severity}">${this.esc(comment.severity)}</span>`);
    return parts.length > 0 ? " " + parts.join(" ") : "";
  }

  private buildThreads(comments: Comment[]): Comment[][] {
    const roots = comments.filter((c) => !c.reply_to);
    const replyMap = new Map<string, Comment[]>();
    for (const c of comments) {
      if (c.reply_to) {
        const list = replyMap.get(c.reply_to) || [];
        list.push(c);
        replyMap.set(c.reply_to, list);
      }
    }

    return roots.map((root) => {
      const replies = (replyMap.get(root.id) || []).sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      );
      return [root, ...replies];
    });
  }

  private computeSummary(comments: Comment[], docLineCount?: number): { open: number; resolved: number; orphaned: number } {
    let open = 0;
    let resolved = 0;
    let orphaned = 0;
    for (const c of comments) {
      if (!c.reply_to) {
        if (this.isOrphaned(c, docLineCount)) orphaned++;
        else if (c.resolved) resolved++;
        else open++;
      }
    }
    return { open, resolved, orphaned };
  }

  private esc(text: string): string {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  private getStyles(): string {
    return /* css */ `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        font-family: var(--vscode-font-family);
        font-size: var(--vscode-font-size);
        color: var(--vscode-foreground);
        background: var(--vscode-sideBar-background);
        padding: 8px;
      }
      .header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 4px 0 8px;
        border-bottom: 1px solid var(--vscode-panel-border);
        margin-bottom: 8px;
      }
      .summary {
        font-size: 0.85em;
        opacity: 0.8;
      }
      .header-actions {
        display: flex;
        gap: 4px;
      }
      .btn-icon {
        background: var(--vscode-button-background);
        color: var(--vscode-button-foreground);
        border: none;
        border-radius: 3px;
        width: 24px;
        height: 24px;
        cursor: pointer;
        font-size: 16px;
        line-height: 24px;
        text-align: center;
      }
      .btn-icon:hover { background: var(--vscode-button-hoverBackground); }
      .sort-bar {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 4px 0 6px;
        margin-bottom: 4px;
      }
      .info-banner {
        margin: 0 0 8px;
        padding: 6px 8px;
        border-radius: 4px;
        background: var(--vscode-editorInfo-background, rgba(0, 122, 204, 0.12));
        color: var(--vscode-editorInfo-foreground, var(--vscode-foreground));
        font-size: 0.8em;
      }
      .sort-label {
        font-size: 0.8em;
        opacity: 0.6;
        margin-right: 2px;
      }
      .sort-btn {
        background: transparent;
        color: var(--vscode-foreground);
        border: 1px solid var(--vscode-panel-border);
        border-radius: 3px;
        padding: 1px 8px;
        cursor: pointer;
        font-size: 0.8em;
        opacity: 0.7;
      }
      .sort-btn:hover { opacity: 1; }
      .sort-btn.active {
        background: var(--vscode-button-background);
        color: var(--vscode-button-foreground);
        border-color: var(--vscode-button-background);
        opacity: 1;
      }
      .filter-bar {
        margin-bottom: 8px;
      }
      .filter-input {
        width: 100%;
        background: var(--vscode-input-background);
        color: var(--vscode-input-foreground);
        border: 1px solid var(--vscode-input-border);
        border-radius: 3px;
        padding: 5px 8px;
        font-family: var(--vscode-font-family);
        font-size: var(--vscode-font-size);
      }
      .btn-primary {
        background: var(--vscode-button-background);
        color: var(--vscode-button-foreground);
        border: none;
        border-radius: 3px;
        padding: 6px 14px;
        cursor: pointer;
        font-size: 13px;
      }
      .btn-primary:hover { background: var(--vscode-button-hoverBackground); }

      .thread {
        border: 1px solid var(--vscode-panel-border);
        border-radius: 4px;
        margin-bottom: 8px;
        overflow: hidden;
      }
      .thread.open { border-left: 3px solid var(--vscode-editorInfo-foreground); }
      .thread.resolved { border-left: 3px solid #28a745; }
      .thread.orphaned { border-left: 3px solid #ff9800; }

      .comment { padding: 8px; }
      .comment.reply {
        background: var(--vscode-editor-background);
        border-top: 1px solid var(--vscode-panel-border);
        padding-left: 20px;
      }
      .comment-header {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        margin-bottom: 4px;
      }
      .comment-main {
        border-radius: 3px;
        cursor: pointer;
        padding: 2px;
        margin: -2px -2px 4px;
      }
      .comment-main:hover {
        background: var(--vscode-list-hoverBackground, var(--vscode-toolbar-hoverBackground));
      }
      .comment-main:focus {
        outline: 1px solid var(--vscode-focusBorder);
        outline-offset: 1px;
      }
      .author { font-size: 0.9em; }
      .meta { font-size: 0.8em; opacity: 0.7; }
      .status-icon { font-size: 14px; }
      .comment-text {
        font-size: 0.9em;
        line-height: 1.4;
        white-space: pre-wrap;
        word-break: break-word;
        margin-bottom: 4px;
      }
      .comment-actions {
        display: flex;
        gap: 4px;
      }
      .comment-actions button {
        background: none;
        border: none;
        cursor: pointer;
        font-size: 13px;
        padding: 2px 4px;
        border-radius: 3px;
        opacity: 0.6;
      }
      .comment-actions button:hover { opacity: 1; background: var(--vscode-toolbar-hoverBackground); }

      .badge {
        display: inline-block;
        font-size: 0.75em;
        padding: 1px 5px;
        border-radius: 3px;
        background: var(--vscode-badge-background);
        color: var(--vscode-badge-foreground);
      }
      .severity-high { background: #d32f2f; color: #fff; }
      .severity-medium { background: #f57c00; color: #fff; }
      .severity-low { background: #616161; color: #fff; }
      .badge.orphaned { background: #ff9800; color: #fff; }
      .orphan-count { color: #ff9800; font-weight: bold; }

      .reply-input,
      .edit-input {
        margin-top: 6px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .reply-input textarea,
      .edit-input textarea {
        background: var(--vscode-input-background);
        color: var(--vscode-input-foreground);
        border: 1px solid var(--vscode-input-border);
        border-radius: 3px;
        padding: 4px 6px;
        font-family: var(--vscode-font-family);
        font-size: var(--vscode-font-size);
        resize: vertical;
      }
      .reply-input button,
      .composer-actions button {
        align-self: flex-end;
        background: var(--vscode-button-background);
        color: var(--vscode-button-foreground);
        border: none;
        border-radius: 3px;
        padding: 3px 10px;
        cursor: pointer;
        font-size: 12px;
      }
      .composer-actions {
        display: flex;
        justify-content: flex-end;
        gap: 4px;
      }

      .empty, .empty-state {
        text-align: center;
        padding: 20px;
        opacity: 0.6;
      }
      .empty-state button { margin-top: 10px; }
      @keyframes highlight-pulse {
        0% { background-color: var(--vscode-editor-findMatchHighlightBackground, rgba(255, 200, 0, 0.4)); }
        100% { background-color: transparent; }
      }
      .thread.highlighted {
        animation: highlight-pulse 2s ease-out;
        border-left-color: var(--vscode-editorWarning-foreground, #ff9800) !important;
        border-left-width: 3px !important;
      }
    `;
  }

  private getScript(): string {
    return /* js */ `
      const vscode = acquireVsCodeApi();

      function postMessage(msg) {
        vscode.postMessage({ ...msg, documentUri: ${JSON.stringify(this.currentDocUri?.toString() ?? "").replace(/</g, "\\u003c")} });
      }

      function restoreFilterFocus() {
        if (document.body.dataset.refocusFilter !== 'true') {
          return;
        }

        const input = document.querySelector('.filter-input');
        if (!(input instanceof HTMLInputElement)) {
          return;
        }

        const start = Number.parseInt(document.body.dataset.filterSelectionStart || '', 10);
        const end = Number.parseInt(document.body.dataset.filterSelectionEnd || '', 10);

        requestAnimationFrame(() => {
          input.focus();
          input.setSelectionRange(
            Number.isFinite(start) ? start : input.value.length,
            Number.isFinite(end) ? end : input.value.length,
          );
        });
      }

      function handleCommentKeydown(event, commentId) {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }

        event.preventDefault();
        postMessage({ type: 'navigate', commentId });
      }

      function handleReplyKeydown(event, parentId) {
        if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) {
          return;
        }

        event.preventDefault();
        sendReply(parentId);
      }

      function handleEditKeydown(event, commentId) {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelEdit(commentId);
          return;
        }

        if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) {
          return;
        }

        event.preventDefault();
        saveEdit(commentId);
      }

      function highlightCommentThread(commentId) {
        if (!commentId) {
          return;
        }

        document.querySelectorAll('.thread.highlighted').forEach(el => {
          el.classList.remove('highlighted');
        });

        const commentEl = document.querySelector('[data-id="' + commentId + '"]');
        if (!commentEl) {
          return;
        }

        const threadEl = commentEl.closest('.thread');
        if (!threadEl) {
          return;
        }

        void threadEl.offsetWidth;
        threadEl.classList.add('highlighted');
        threadEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }

      function toggleReply(parentId) {
        const el = document.getElementById('reply-' + parentId);
        const editEl = document.getElementById('edit-' + parentId);
        if (editEl) {
          editEl.style.display = 'none';
        }
        if (el) {
          el.style.display = el.style.display === 'none' ? 'flex' : 'none';
          if (el.style.display === 'flex') {
            el.querySelector('textarea').focus();
          }
        }
      }

      function toggleEdit(commentId) {
        const el = document.getElementById('edit-' + commentId);
        const replyEl = document.getElementById('reply-' + commentId);
        if (replyEl) {
          replyEl.style.display = 'none';
        }
        if (!el) {
          return;
        }

        const textarea = el.querySelector('textarea');
        const commentText = document.querySelector('.comment[data-id="' + commentId + '"] .comment-text');
        if (el.style.display === 'none') {
          if (textarea) {
            textarea.value = commentText ? commentText.textContent || '' : '';
            el.style.display = 'flex';
            textarea.focus();
            textarea.selectionStart = textarea.value.length;
            textarea.selectionEnd = textarea.value.length;
          }
          return;
        }

        el.style.display = 'none';
      }

      function cancelEdit(commentId) {
        const el = document.getElementById('edit-' + commentId);
        if (el) {
          el.style.display = 'none';
        }
      }

      function saveEdit(commentId) {
        const el = document.getElementById('edit-' + commentId);
        const textarea = el?.querySelector('textarea');
        if (textarea && textarea.value.trim()) {
          postMessage({
            type: 'edit',
            commentId,
            text: textarea.value.trim(),
          });
          el.style.display = 'none';
        }
      }

      function sendReply(parentId) {
        const el = document.getElementById('reply-' + parentId);
        const textarea = el?.querySelector('textarea');
        if (textarea && textarea.value.trim()) {
          postMessage({
            type: 'reply',
            parentId: parentId,
            text: textarea.value.trim(),
          });
          textarea.value = '';
          el.style.display = 'none';
        }
      }

      // Listen for messages from the extension (e.g., highlight)
      window.addEventListener('message', (event) => {
        const msg = event.data;
        if (msg.type === 'highlightComment' && msg.commentId) {
          highlightCommentThread(msg.commentId);
        }
      });

      const initialHighlightCommentId = document.body.dataset.highlightCommentId;
      if (initialHighlightCommentId) {
        requestAnimationFrame(() => {
          highlightCommentThread(initialHighlightCommentId);
        });
      }
      restoreFilterFocus();
    `;
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
