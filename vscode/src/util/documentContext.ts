import * as vscode from "vscode";

export const MARKDOWN_PREVIEW = "vscode.markdown.preview.editor";

export function isLegacyMarkdownPreview(input: unknown): input is vscode.TabInputWebview {
  return input instanceof vscode.TabInputWebview && input.viewType === "mainThreadWebview-markdown.preview";
}

/** The command that shows a line in a custom editor, if its extension declares support for Sidemark. */
export function findRevealCommand(viewType: string): string | undefined {
  return vscode.extensions.all
    .flatMap(({ packageJSON }) => packageJSON.sidemark?.markdownEditors ?? [])
    .find((editor) => editor.viewType === viewType)?.revealCommand;
}

interface CustomEditorDocument {
  uri: vscode.Uri;
  viewType: string;
}

const announcedDocumentEmitter = new vscode.EventEmitter<void>();
let announcedDocument: CustomEditorDocument | undefined;

/** Called by a declared custom editor when its diff becomes active, and without a URI when it no longer is. */
export function setActiveDocument(uri?: vscode.Uri, viewType?: string): void {
  announcedDocument = uri && viewType && findRevealCommand(viewType) ? { uri, viewType } : undefined;
  announcedDocumentEmitter.fire();
}

/**
 * The document of the active custom editor. VS Code gives no input for the tab of a diff between
 * custom editors, so their extension announces it.
 * See https://github.com/microsoft/vscode/issues/271526
 */
export function getActiveCustomEditor(): CustomEditorDocument | undefined {
  const tab = vscode.window.tabGroups.activeTabGroup?.activeTab;
  if (tab?.input instanceof vscode.TabInputCustom) return tab.input;
  return tab && !tab.input ? announcedDocument : undefined;
}

export function resolveDocumentUri(fallback?: vscode.Uri): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup?.activeTab?.input;
  const customEditor = getActiveCustomEditor();
  if (customEditor) {
    return customEditor.viewType === MARKDOWN_PREVIEW || findRevealCommand(customEditor.viewType) ? customEditor.uri : undefined;
  }
  if (input instanceof vscode.TabInputText) {
    const document = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === input.uri.toString());
    return document?.languageId === "markdown" ? input.uri : undefined;
  }
  if (input && !isLegacyMarkdownPreview(input)) {
    return undefined;
  }
  const editor = vscode.window.activeTextEditor;
  if (!input && editor) return editor.document.languageId === "markdown" ? editor.document.uri : undefined;
  if (!input && fallback) return fallback;
  const candidates = new Map<string, vscode.Uri>();
  for (const document of vscode.workspace.textDocuments) {
    if (document.languageId === "markdown") candidates.set(document.uri.toString(), document.uri);
  }
  for (const visible of vscode.window.visibleTextEditors) {
    if (visible.document.languageId === "markdown") candidates.set(visible.document.uri.toString(), visible.document.uri);
  }
  return candidates.size === 1 ? candidates.values().next().value : undefined;
}

export function onDidChangeDocumentContext(listener: () => void): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.window.tabGroups.onDidChangeTabs(listener),
    vscode.window.tabGroups.onDidChangeTabGroups(listener),
    vscode.window.onDidChangeActiveTextEditor(listener),
    announcedDocumentEmitter.event(listener),
  );
}