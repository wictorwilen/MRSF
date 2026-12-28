import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { __mock, EventEmitter, Selection, Position, Uri } from "vscode";

const mockBuildReviewSnapshot = vi.fn();
const mockToCommentMap = vi.fn();

vi.mock("../../util/reviewSnapshot.js", () => ({
  buildReviewSnapshot: (...args: unknown[]) => mockBuildReviewSnapshot(...args),
  toCommentMap: (...args: unknown[]) => mockToCommentMap(...args),
}));

import { GutterDecorationProvider } from "../../decorations/GutterDecorationProvider.js";

function makeEditor(uri: Uri, lines = ["alpha", "beta text", "gamma", "delta"]) {
  return {
    document: {
      uri,
      languageId: "markdown",
      lineCount: lines.length,
      lineAt: (line: number) => ({ text: lines[line] ?? "" }),
    },
    selection: new Selection(new Position(0, 0), new Position(0, 0)),
    setDecorations: vi.fn(),
    revealRange: vi.fn(),
  };
}

describe("GutterDecorationProvider", () => {
  it("updates every visible source editor while preview has focus", () => {
    const first = makeEditor(Uri.file("/workspace/first.md"));
    const second = makeEditor(Uri.file("/workspace/second.md"));
    const changed = new EventEmitter<Uri>();
    const provider = new GutterDecorationProvider({ onDidChange: changed.event, get: () => null } as never, Uri.file("/ext"));
    vscode.window.visibleTextEditors = [first, second] as never;
    changed.fire(first.document.uri);
    expect(first.setDecorations).toHaveBeenCalledTimes(5);
    expect(second.setDecorations).toHaveBeenCalledTimes(5);
    provider.dispose();
  });

  beforeEach(() => {
    __mock.reset();
    vi.clearAllMocks();
    __mock.configuration.set("sidemark.gutterIcons", true);
    __mock.configuration.set("sidemark.showResolved", true);
  });

  it("creates the expected decoration types from extension media icons", () => {
    const store = { onDidChange: vi.fn().mockReturnValue(new vscode.Disposable()) };

    new GutterDecorationProvider(store as never, Uri.file("/ext"));

    expect(__mock.decorations).toHaveLength(5);
    expect(__mock.decorations[0]?.options).toMatchObject({
      gutterIconPath: expect.objectContaining({ fsPath: "/ext/media/icons/comment-open.svg" }),
      gutterIconSize: "contain",
    });
    expect(__mock.decorations[3]?.options).toMatchObject({
      gutterIconPath: expect.objectContaining({ fsPath: "/ext/media/icons/comment-multiple.svg" }),
    });
  });

  it("applies open, resolved, orphaned, and multiple gutter decorations with previews", () => {
    const uri = Uri.file("/workspace/doc.md");
    const editor = makeEditor(uri);
    const doc = { comments: [{ id: "c1" }, { id: "c2" }, { id: "c3" }, { id: "c4" }, { id: "c5" }] };
    const comments = new Map([
      ["c1", { id: "c1", author: "Alice Example", text: "Open comment" }],
      ["c2", { id: "c2", author: "Bob Example", text: "Resolved comment", resolved: true }],
      ["c3", { id: "c3", author: "Carol Example", text: "Orphaned comment", x_reanchor_status: "orphaned" }],
      ["c4", { id: "c4", author: "Dan Example", text: "One" }],
      ["c5", { id: "c5", author: "Eve Example", text: "Two", resolved: true }],
    ]);
    const storeChange = new EventEmitter<Uri>();
    const store = {
      onDidChange: vi.fn().mockImplementation(storeChange.event),
      get: vi.fn().mockReturnValue(doc),
    };
    mockBuildReviewSnapshot.mockReturnValue({
      gutterMarks: [
        { line: 1, threadCount: 1, resolvedState: "open" },
        { line: 2, threadCount: 1, resolvedState: "resolved" },
        { line: 3, threadCount: 1, resolvedState: "open" },
        { line: 4, threadCount: 2, resolvedState: "mixed" },
      ],
      threadsByLine: [
        { line: 1, threads: [{ rootCommentId: "c1", commentIds: ["c1"] }] },
        { line: 2, threads: [{ rootCommentId: "c2", commentIds: ["c2"] }] },
        { line: 3, threads: [{ rootCommentId: "c3", commentIds: ["c3"] }] },
        { line: 4, threads: [{ rootCommentId: "c4", commentIds: ["c4", "c5"] }, { rootCommentId: "c5", commentIds: ["c5"] }] },
      ],
    });
    mockToCommentMap.mockReturnValue(comments);

    const provider = new GutterDecorationProvider(store as never, Uri.file("/ext"));
    provider.update(editor as never);

    expect(mockBuildReviewSnapshot).toHaveBeenCalledWith(editor.document, doc, true);
    expect(editor.setDecorations).toHaveBeenCalledTimes(5);
    const calls = vi.mocked(editor.setDecorations).mock.calls;
    // One gutter icon per status, then the previews
    expect(calls.slice(0, 4).map(([, options]) => options)).toEqual([1, 2, 3, 4].map((line) =>
      [{ range: expect.objectContaining({ start: expect.objectContaining({ line: line - 1 }) }) }]));
    expect(calls[4]?.[1].map((option: vscode.DecorationOptions) => option.renderOptions?.after?.contentText)).toEqual([
      "Alice: Open comment",
      "Bob: Resolved comment",
      "orphaned — Carol: Orphaned comment",
      "3 comments (1 open)",
    ]);

    vscode.window.activeTextEditor = editor as never;
    storeChange.fire(uri);
    expect(editor.setDecorations).toHaveBeenCalledTimes(10);
  });

  it("gives the resolved icon to a comment that is resolved and orphaned", () => {
    const uri = Uri.file("/workspace/doc.md");
    const editor = makeEditor(uri);
    const store = {
      onDidChange: vi.fn().mockReturnValue(new vscode.Disposable()),
      get: vi.fn().mockReturnValue({ comments: [{ id: "c1" }] }),
    };
    mockBuildReviewSnapshot.mockReturnValue({
      gutterMarks: [{ line: 1, threadCount: 1, resolvedState: "resolved" }],
      threadsByLine: [{ line: 1, threads: [{ rootCommentId: "c1", commentIds: ["c1"] }] }],
    });
    mockToCommentMap.mockReturnValue(new Map([
      ["c1", { id: "c1", author: "Alice Example", text: "Done", resolved: true, x_reanchor_status: "orphaned" }],
    ]));

    new GutterDecorationProvider(store as never, Uri.file("/ext")).update(editor as never);

    // Open, resolved, orphaned, multiple, then the previews
    const calls = vi.mocked(editor.setDecorations).mock.calls;
    expect(calls.map(([, options]) => options.length)).toEqual([0, 1, 0, 0, 1]);
    expect(calls[4]?.[1][0].renderOptions?.after?.contentText).toBe("orphaned — Alice: Done");
  });

  it("clears decorations when disabled or when there is no cached document", () => {
    const uri = Uri.file("/workspace/doc.md");
    const editor = makeEditor(uri);
    const store = {
      onDidChange: vi.fn().mockReturnValue(new vscode.Disposable()),
      get: vi.fn().mockReturnValue(null),
    };

    const provider = new GutterDecorationProvider(store as never, Uri.file("/ext"));

    __mock.configuration.set("sidemark.gutterIcons", false);
    provider.update(editor as never);
    expect(editor.setDecorations).toHaveBeenCalledTimes(5);
    for (const [, ranges] of vi.mocked(editor.setDecorations).mock.calls) {
      expect(ranges).toEqual([]);
    }

    vi.mocked(editor.setDecorations).mockClear();
    __mock.configuration.set("sidemark.gutterIcons", true);
    provider.update(editor as never);
    expect(editor.setDecorations).toHaveBeenCalledTimes(5);
    for (const [, ranges] of vi.mocked(editor.setDecorations).mock.calls) {
      expect(ranges).toEqual([]);
    }
  });

  it("updates only for active markdown editors and disposes all decorations", () => {
    const uri = Uri.file("/workspace/doc.md");
    const editor = makeEditor(uri);
    const nonMarkdownEditor = {
      ...editor,
      document: { ...editor.document, languageId: "plaintext" },
    };
    const store = {
      onDidChange: vi.fn().mockReturnValue(new vscode.Disposable()),
      get: vi.fn().mockReturnValue(null),
    };

    const provider = new GutterDecorationProvider(store as never, Uri.file("/ext"));
    vscode.window.activeTextEditor = nonMarkdownEditor as never;
    provider.updateActiveEditor();
    expect(editor.setDecorations).not.toHaveBeenCalled();

    vscode.window.activeTextEditor = editor as never;
    provider.updateActiveEditor();
    expect(editor.setDecorations).toHaveBeenCalledTimes(5);

    const disposeSpies = __mock.decorations.map((deco) => vi.spyOn(deco, "dispose"));
    provider.dispose();
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalled();
    }
  });
});