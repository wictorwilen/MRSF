/**
 * SidebarViewProvider — webview-based sidebar showing threaded MRSF comments
 * for the active Markdown document.
 */
import * as vscode from "vscode";
import type { Comment, CommentSummary } from "@mrsf/cli";
import type { SidecarStore } from "../store/SidecarStore.js";
import { relativeTime, mrsfToVscodeRange } from "../util/positions.js";
import { resolveAuthor } from "../util/author.js";
import { icon } from "./icons.js";
import { sidebarScript } from "./sidebarScript.js";
import { sidebarStyles } from "./sidebarStyles.js";
import { setPreviewScrollTarget } from "../util/previewNavigation.js";
import { MARKDOWN_PREVIEW, isLegacyMarkdownPreview, onDidChangeDocumentContext, resolveDocumentUri } from "../util/documentContext.js";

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
}

export type SidebarDensity = "expanded" | "compact";
export type SidebarContent = "all" | "unresolved" | "byStatus";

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
    }
  }

  // ── Title bar actions ───────────────────────────────────────

  async setDensity(density: SidebarDensity): Promise<void> {
    await this.updateSidebarSetting("sidebarDensity", density);
  }

  /** Choose which threads the sidebar lists, and whether it groups them. */
  async setContent(content: SidebarContent): Promise<void> {
    await this.setShowResolved(content !== "unresolved");
    await this.updateSidebarSetting("sidebarGroupByStatus", content === "byStatus");
  }

  async setCommentsEnabled(enabled: boolean): Promise<void> {
    await vscode.workspace.getConfiguration("sidemark")
      .update("commentsEnabled", enabled, this.workspaceTarget());
    await this.refresh();
  }

  async reanchor(): Promise<void> {
    if (!this.currentDocUri) return;
    await vscode.commands.executeCommand("mrsf.reanchor", this.currentDocUri);
  }

  private async setShowResolved(showResolved: boolean): Promise<void> {
    const config = vscode.workspace.getConfiguration("sidemark");
    // Leave the workspace settings alone when the value is already right
    if (config.get<boolean>("showResolved", true) === showResolved) return;
    await config.update("showResolved", showResolved, this.workspaceTarget());
  }

  /** Workspace settings can only be written when a folder is open. */
  private workspaceTarget(): vscode.ConfigurationTarget {
    return vscode.workspace.workspaceFolders?.length
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global;
  }

  /** Layout is a personal preference: save it for the user, unless the workspace overrides it. */
  private async updateSidebarSetting(key: string, value: unknown): Promise<void> {
    const config = vscode.workspace.getConfiguration("sidemark");
    const target = config.inspect(key)?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global;
    await config.update(key, value, target);
    await this.refresh();
  }

  async addCommentFromSidebar(documentUri = this.currentDocUri): Promise<void> {
    if (!documentUri) return;

    const selectedEditor = vscode.window.visibleTextEditors.find(
      (editor) =>
        editor.document.languageId === "markdown"
        && editor.document.uri.toString() === documentUri.toString()
        && !editor.selection.isEmpty,
    );

    if (selectedEditor) {
      await vscode.window.showTextDocument(selectedEditor.document, {
        viewColumn: selectedEditor.viewColumn,
        preserveFocus: false,
      });
      await vscode.commands.executeCommand("mrsf.addInlineComment", documentUri);
      return;
    }

    await vscode.commands.executeCommand("mrsf.addLineComment", undefined, documentUri);
  }

  private async navigateToComment(commentId: string, documentUri = this.currentDocUri): Promise<void> {
    if (!documentUri) return;
    const comment = this.store.findComment(documentUri, commentId);
    if (!comment || comment.line == null) return;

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

    const compact = config.get<SidebarDensity>("sidebarDensity", "expanded") === "compact";
    const groupByStatus = config.get<boolean>("sidebarGroupByStatus", false);
    const render = (list: Comment[][]) => list
      .map((thread) => this.renderThread(thread, compact, docLineCount, currentAuthor))
      .join("");
    const threadHtml = groupByStatus
      ? this.renderSections(visibleThreads, render, docLineCount)
      : render(visibleThreads);

    const isFiltering = this.filterQuery.trim().length > 0;
    const sortByLine = this.sortMode === "line";
    const sortTitle = sortByLine
      ? "Sorted by line number. Click to sort by date, newest first."
      : "Sorted by date, newest first. Click to sort by line number.";
    const commentsStatus = commentsEnabled
      ? ""
      : '<div class="info-banner">Comments are hidden in the editor and Markdown preview.</div>';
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
  <style>${sidebarStyles}</style>
</head>
<body
  class="${compact ? "compact" : "expanded"}"
  data-filtering="${isFiltering}"
  data-highlight-comment-id="${initialHighlightCommentId}"
  data-highlight-request-id="${this.highlightRequestId}"
  data-refocus-filter="${shouldRefocusFilter}"
  data-filter-selection-start="${filterSelectionStart}"
  data-filter-selection-end="${filterSelectionEnd}"
>
  <div class="toolbar">
    <div class="toolbar-row">
      <label class="filter">
        ${icon("search")}
        <input
          class="filter-input"
          type="search"
          value="${this.esc(this.filterQuery)}"
          placeholder="Filter by text or author"
          aria-label="Filter comments"
          title="Filter by text, type, severity or author (author:Name)"
          oninput="postMessage({type:'setFilter',filterText:this.value,selectionStart:this.selectionStart ?? this.value.length,selectionEnd:this.selectionEnd ?? this.value.length})"
        >
      </label>
      <button class="sort-btn" onclick="postMessage({type:'sort',sortMode:'${sortByLine ? "date" : "line"}'})" title="${sortTitle}">${icon("sort")}${sortByLine ? "Line" : "Date"}</button>
    </div>
    ${groupByStatus ? "" : `<div class="summary">${summary.open} open · ${summary.resolved} resolved${summary.orphaned > 0 ? ` · <span class="orphan-count">${summary.orphaned} orphaned</span>` : ""}</div>`}
  </div>
  ${commentsStatus}
  <div class="comments">
    ${threadHtml || `<div class="empty">${isFiltering ? "No comments match the current filter" : "No comments yet"}</div>`}
  </div>
  <script>${sidebarScript(this.currentDocUri?.toString())}</script>
</body>
</html>`;
  }

  private getNoSidecarHtml(): string {
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <style>${sidebarStyles}</style>
</head>
<body>
  <div class="empty-state">
    <p>No MRSF sidecar found for this file.</p>
    <button class="btn-primary" onclick="postMessage({type:'init'})">Initialize Review</button>
  </div>
  <script>${sidebarScript(this.currentDocUri?.toString())}</script>
</body>
</html>`;
  }

  private getEmptyHtml(message: string): string {
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <style>${sidebarStyles}</style>
</head>
<body>
  <div class="empty-state"><p>${message}</p></div>
</body>
</html>`;
  }

  private renderSections(
    threads: Comment[][],
    render: (threads: Comment[][]) => string,
    docLineCount?: number,
  ): string {
    return (["orphaned", "open", "resolved"] as const)
      .map((status) => {
        const list = threads.filter(([root]) => this.getStatus(root, docLineCount) === status);
        if (list.length === 0) return "";
        return /* html */ `
<section class="section ${status}" data-section="${status}">
  <h2><button class="section-header" aria-expanded="true" onclick="toggleSection('${status}')">${icon("chevron")}<span class="section-name">${status}</span><span class="section-count">${list.length}</span></button></h2>
  <div class="section-body">${render(list)}</div>
</section>`;
      })
      .join("");
  }

  private getStatus(root: Comment, docLineCount?: number): "orphaned" | "open" | "resolved" {
    if (this.isOrphaned(root, docLineCount)) return "orphaned";
    return root.resolved ? "resolved" : "open";
  }

  private renderThread(
    thread: Comment[],
    compact: boolean,
    docLineCount?: number,
    currentAuthor?: string,
  ): string {
    const [root, ...replies] = thread;
    const status = this.getStatus(root, docLineCount);
    const isOrphaned = status === "orphaned";
    const location = root.line != null ? `Line ${root.line}` : "Document";
    const id = this.jsArg(root.id);

    return /* html */ `
<div class="thread ${status}">
  ${compact ? this.renderRow(root, isOrphaned) : ""}
  <div class="thread-body">
    <div class="comment root" data-id="${this.esc(root.id)}">
      <div
        class="comment-main"
        role="button"
        tabindex="0"
        onclick="openComment(${id})"
        onkeydown="handleCommentKeydown(event, ${id})"
        title="Go to this comment in the document"
        aria-label="Go to comment by ${this.esc(root.author)} on ${location}"
      >
        <div class="comment-header">
          ${this.renderAvatar(root.author)}
          <strong class="author">${this.esc(root.author)}</strong>
          <span class="meta">${relativeTime(root.timestamp)}</span>
          <span class="location">${location}</span>
        </div>
        ${root.selected_text ? `<div class="quote">“${this.esc(root.selected_text.slice(0, 200))}”</div>` : ""}
        <div class="comment-text">${this.esc(root.text)}</div>
        ${this.renderBadges(root, isOrphaned)}
      </div>
      ${isOrphaned ? `<button class="btn-secondary" onclick="postMessage({type:'reanchor'})" title="Reanchor to fix orphaned anchor">${icon("anchor")}Reanchor</button>` : ""}
      <div class="comment-actions">
        <button onclick="toggleReply(${id})" title="Reply" aria-label="Reply">${icon("reply")}</button>
        ${root.resolved
          ? `<button onclick="postMessage({type:'unresolve',commentId:${id}})" title="Unresolve" aria-label="Unresolve">${icon("undo")}</button>`
          : `<button onclick="postMessage({type:'resolve',commentId:${id}})" title="Resolve" aria-label="Resolve">${icon("check")}</button>`}
        ${this.renderOwnActions(root, currentAuthor)}
      </div>
      <div class="reply-input" id="reply-${this.esc(root.id)}" style="display:none;">
        <textarea
          placeholder="Reply..."
          rows="2"
          title="Reply (Ctrl+Enter / Cmd+Enter)"
          onkeydown="handleReplyKeydown(event, ${id})"
        ></textarea>
        <div class="composer-actions">
          <button class="btn-text" onclick="toggleReply(${id})" title="Cancel">Cancel</button>
          <button class="btn-primary" onclick="sendReply(${id})" title="Reply">Reply</button>
        </div>
      </div>
      ${this.renderEditor(root, currentAuthor)}
    </div>
    ${replies.map((reply) => this.renderReply(reply, currentAuthor)).join("")}
  </div>
</div>`;
  }

  /** One-line summary of a thread, used by the compact view. */
  private renderRow(root: Comment, isOrphaned: boolean): string {
    const mark = root.resolved
      ? icon("check")
      : root.severity ? `<span class="dot severity-${this.esc(root.severity)}"></span>` : "";
    const location = isOrphaned ? icon("warning") : `${root.line ?? "–"}`;
    return /* html */ `<button class="row" aria-expanded="false" onclick="toggleRow(${this.jsArg(root.id)})" title="${this.esc(root.author)}${isOrphaned ? " · orphaned" : ""}">
    <span class="row-location">${location}</span>
    <span class="row-mark">${mark}</span>
    <span class="row-text">${this.esc(root.text)}</span>
    ${root.type ? `<span class="row-type">${this.esc(root.type)}</span>` : ""}
  </button>`;
  }

  private renderReply(reply: Comment, currentAuthor?: string): string {
    return /* html */ `
    <div class="comment reply" data-id="${this.esc(reply.id)}">
      <div class="comment-header">
        ${this.renderAvatar(reply.author)}
        <strong class="author">${this.esc(reply.author)}</strong>
        <span class="meta">${relativeTime(reply.timestamp)}</span>
      </div>
      <div class="comment-text">${this.esc(reply.text)}</div>
      <div class="comment-actions">${this.renderOwnActions(reply, currentAuthor)}</div>
      ${this.renderEditor(reply, currentAuthor)}
    </div>`;
  }

  private renderOwnActions(comment: Comment, currentAuthor?: string): string {
    const id = this.jsArg(comment.id);
    return `${this.canEditComment(comment, currentAuthor)
      ? `<button onclick="toggleEdit(${id})" title="Edit" aria-label="Edit">${icon("edit")}</button>`
      : ""}<button onclick="postMessage({type:'delete',commentId:${id}})" title="Delete" aria-label="Delete">${icon("trash")}</button>`;
  }

  private renderEditor(comment: Comment, currentAuthor?: string): string {
    if (!this.canEditComment(comment, currentAuthor)) return "";
    const id = this.jsArg(comment.id);
    return /* html */ `
      <div class="edit-input" id="edit-${this.esc(comment.id)}" style="display:none;">
        <textarea
          placeholder="Edit comment..."
          rows="3"
          title="Save changes (Ctrl+Enter / Cmd+Enter)"
          onkeydown="handleEditKeydown(event, ${id})"
        ></textarea>
        <div class="composer-actions">
          <button class="btn-text" onclick="cancelEdit(${id})" title="Cancel">Cancel</button>
          <button class="btn-primary" onclick="saveEdit(${id})" title="Save">Save</button>
        </div>
      </div>`;
  }

  /** Initials on a color derived from the name, so that an author keeps the same one. */
  private renderAvatar(author: string): string {
    const words = author.replace(/\(.*?\)/g, " ").split(/[\s._-]+/).filter(Boolean);
    const initials = [words[0], words.length > 1 ? words[words.length - 1] : undefined]
      .map((word) => (word ? Array.from(word)[0].toUpperCase() : ""))
      .join("") || "?";
    let hash = 0;
    for (const char of author) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
    return `<span class="avatar avatar-${hash % 6}" aria-hidden="true">${this.esc(initials)}</span>`;
  }

  private renderBadges(comment: Comment, isOrphaned = false): string {
    const parts: string[] = [];
    if (comment.severity) {
      const severity = this.esc(comment.severity);
      parts.push(`<span class="badge severity-${severity}">${severity}</span>`);
    }
    if (comment.type) parts.push(`<span class="badge type">${this.esc(comment.type)}</span>`);
    if (isOrphaned) parts.push(`<span class="badge orphaned">${icon("warning")}orphaned</span>`);
    if (comment.resolved) parts.push(`<span class="badge resolved">${icon("check")}resolved</span>`);
    return parts.length > 0 ? `<div class="badges">${parts.join("")}</div>` : "";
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

  /** A JavaScript string literal for an inline handler: IDs come from the sidecar, so they are not trusted. */
  private jsArg(value: string): string {
    const escaped = JSON.stringify(value).slice(1, -1).replace(/'/g, "\\'");
    return `'${this.esc(escaped)}'`;
  }

  private esc(text: string): string {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
