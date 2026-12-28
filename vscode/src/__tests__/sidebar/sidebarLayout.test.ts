import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { __mock, Uri } from "vscode";
import { JSDOM } from "jsdom";
import packageJson from "../../../package.json";
import { SidebarViewProvider } from "../../sidebar/SidebarViewProvider.js";

const uri = Uri.file("/workspace/doc.md");
const base = { author: "Alice Martin", timestamp: "2026-03-09T12:00:00Z" };
const comments = [
  { ...base, id: "first", text: "First", line: 2, type: "clarity", severity: "high", selected_text: "some <text>" },
  { ...base, id: "lost", text: "Lost", line: 4, type: "issue", x_reanchor_status: "orphaned", timestamp: "2026-03-08T12:00:00Z" },
  { ...base, id: "done", text: "Done", line: 6, resolved: true, timestamp: "2026-03-11T12:00:00Z" },
  { ...base, id: "last", text: "Last", line: 8, timestamp: "2026-03-10T12:00:00Z" },
  { ...base, id: "reply", text: "A reply", reply_to: "first" },
];

describe("sidebar layout", () => {
  let provider: SidebarViewProvider;
  let webview: { html: string; options: unknown; onDidReceiveMessage: (handler: (message: object) => Promise<void>) => void; postMessage: ReturnType<typeof vi.fn> };
  let send: (message: object) => Promise<void>;
  // VS Code keeps the state of a webview when its HTML is replaced
  let state: unknown;
  let posted: Array<Record<string, unknown>>;

  function open(list: object[] = comments) {
    const store = {
      onDidChange: () => new vscode.Disposable(() => {}),
      get: () => ({ comments: list }),
    };
    provider = new SidebarViewProvider(store as never, Uri.file("/workspace/ext"));
    webview = {
      html: "",
      options: undefined,
      onDidReceiveMessage: (handler) => {
        send = (message) => handler({ documentUri: uri.toString(), ...message });
      },
      postMessage: vi.fn(),
    };
    provider.resolveWebviewView({ webview } as never, {} as never, {} as never);
  }

  /** Run the page of the sidebar, as VS Code does on every refresh. */
  async function render() {
    await provider.refresh();
    const { window } = new JSDOM(webview.html, {
      runScripts: "dangerously",
      pretendToBeVisual: true,
      beforeParse(page) {
        page.Element.prototype.scrollIntoView = () => {};
        (page as unknown as Record<string, unknown>).CSS = { escape: (value: string) => value.replace(/["\\]/g, "\\$&") };
        (page as unknown as Record<string, unknown>).acquireVsCodeApi = () => ({
          getState: () => state,
          setState: (value: unknown) => { state = value; },
          postMessage: (message: Record<string, unknown>) => { posted.push(message); },
        });
      },
    });
    return window.document;
  }

  const ids = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>(".comment.root")].map((element) => element.dataset.id);
  const click = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector)!.click();
  const selected = (page: Document) => ids(page).filter((id) =>
    page.querySelector(`[data-id="${id}"]`)!.closest(".thread")!.classList.contains("selected"));

  beforeEach(() => {
    __mock.reset();
    __mock.configuration.set("sidemark.author", "Tester");
    vscode.window.activeTextEditor = {
      document: { uri, languageId: "markdown", lineCount: 20 },
    } as never;
    state = undefined;
    posted = [];
    open();
  });

  afterEach(() => provider.dispose());

  for (const density of ["expanded", "compact"] as const) {
    describe(`${density} view`, () => {
      beforeEach(() => __mock.configuration.set("sidemark.sidebarDensity", density));

      it("lists every comment in document order, with its type and status", async () => {
        const page = await render();
        expect(ids(page)).toEqual(["first", "lost", "done", "last"]);
        // The bar on the left tells the status
        const bars = [...page.querySelectorAll<HTMLElement>(".thread")]
          .map((thread) => page.defaultView!.getComputedStyle(thread).getPropertyValue("--status"));
        expect(bars).toEqual(["#3794ff", "#d9822b", "#4fa82e", "#3794ff"]);
        expect(page.querySelector(".summary")!.textContent).toBe("2 open · 1 resolved · 1 orphaned");
        expect(page.querySelector(".section")).toBeNull();
        const type = density === "compact" ? ".row-type" : ".badge.type";
        expect([...page.querySelectorAll(type)].map((element) => element.textContent)).toEqual(["clarity", "issue"]);
      });

      it("shows a resolved and orphaned comment as resolved, but still tells that it is orphaned", async () => {
        const lost = comments[1];
        for (const resolved of [true, false]) {
          open([{ ...lost, resolved }]);
          const page = await render();
          const thread = page.querySelector<HTMLElement>(".thread")!;
          expect(page.defaultView!.getComputedStyle(thread).getPropertyValue("--status")).toBe(resolved ? "#4fa82e" : "#d9822b");
          expect(page.querySelector(".summary")!.textContent)
            .toBe(resolved ? "0 open · 1 resolved" : "0 open · 0 resolved · 1 orphaned");
          expect(page.querySelector(".badge.orphaned")).not.toBeNull();
          expect(page.querySelector(".badge.resolved") !== null).toBe(resolved);
          expect(page.querySelector(".btn-secondary")!.textContent).toBe("Reanchor");
          await provider.setContent("byStatus");
          expect((await render()).querySelector<HTMLElement>(".section")!.dataset.section).toBe(resolved ? "resolved" : "orphaned");
          await provider.setContent("all");
        }
      });

      it("hides resolved comments", async () => {
        await provider.setContent("unresolved");
        expect(ids(await render())).toEqual(["first", "lost", "last"]);
      });

      it("groups by status, with resolved comments collapsed", async () => {
        await provider.setContent("byStatus");
        const page = await render();
        const sections = [...page.querySelectorAll<HTMLElement>(".section")];
        expect(sections.map((section) => [section.dataset.section, ids(section), section.classList.contains("collapsed")]))
          .toEqual([["orphaned", ["lost"], false], ["open", ["first", "last"], false], ["resolved", ["done"], true]]);
        expect(page.querySelector(".summary")).toBeNull();
      });

      it("sorts by date whatever the content", async () => {
        await send({ type: "sort", sortMode: "date" });
        expect(ids(await render())).toEqual(["done", "last", "first", "lost"]);
        await provider.setContent("unresolved");
        expect(ids(await render())).toEqual(["last", "first", "lost"]);
        await provider.setContent("byStatus");
        expect(ids((await render()).querySelector('[data-section="open"]')!)).toEqual(["last", "first"]);
      });

      it("reveals a comment that is in a collapsed section", async () => {
        await provider.setContent("byStatus");
        const page = await render();
        page.defaultView!.dispatchEvent(new (page.defaultView as unknown as typeof globalThis).MessageEvent("message", {
          data: { type: "highlightComment", commentId: "done" },
        }));
        expect(page.querySelector('[data-section="resolved"]')!.classList.contains("collapsed")).toBe(false);
        expect(selected(page)).toEqual(["done"]);
        expect(page.querySelector(".thread.highlighted [data-id='done']")).not.toBeNull();
      });
    });
  }

  it("opens one thread at a time in the compact view, and keeps it after a refresh", async () => {
    await provider.setDensity("compact");
    let page = await render();
    expect(selected(page)).toEqual([]);

    click(page, ".row");
    expect(posted).toEqual([expect.objectContaining({ type: "navigate", commentId: "first" })]);
    page = await render();
    expect(selected(page)).toEqual(["first"]);
    expect(page.querySelector(".row")!.getAttribute("aria-expanded")).toBe("true");

    click(page, ".row");
    expect(selected(page)).toEqual([]);
    expect(posted).toHaveLength(1);
  });

  it("keeps the selected comment when the view changes", async () => {
    click(await render(), '[data-id="last"] .comment-main');
    await provider.setDensity("compact");
    expect(selected(await render())).toEqual(["last"]);
  });

  it("remembers collapsed sections, but opens them all while filtering", async () => {
    await provider.setContent("byStatus");
    click(await render(), '[data-section="open"] .section-header');
    const collapsed = (page: Document) =>
      [...page.querySelectorAll<HTMLElement>(".section.collapsed")].map((section) => section.dataset.section);
    expect(collapsed(await render())).toEqual(["open", "resolved"]);
    await send({ type: "setFilter", filterText: "alice" });
    expect(collapsed(await render())).toEqual([]);
  });

  it("saves the layout for the user, unless the workspace overrides it", async () => {
    await provider.setDensity("compact");
    __mock.workspaceConfiguration.set("sidemark.sidebarDensity", "compact");
    await provider.setDensity("expanded");
    expect(__mock.configurationUpdates).toEqual([
      { key: "sidemark.sidebarDensity", value: "compact", target: vscode.ConfigurationTarget.Global },
      { key: "sidemark.sidebarDensity", value: "expanded", target: vscode.ConfigurationTarget.Workspace },
    ]);
  });

  it("does not write showResolved when it does not change", async () => {
    await provider.setContent("byStatus");
    expect(__mock.configurationUpdates.map(({ key }) => key)).toEqual(["sidemark.sidebarGroupByStatus"]);
  });

  it("shows the commented text and escapes the content of the sidecar", async () => {
    const id = `a'b"c\\d<e`;
    open([{ ...base, id, text: "<b>Text</b>", line: 1, selected_text: "<i>quote</i>", type: "<u>", severity: "\"><s>" }]);
    const page = await render();
    expect(page.querySelector(".quote")!.textContent).toBe("“<i>quote</i>”");
    expect(page.querySelector("b, i, u, s")).toBeNull();
    click(page, 'button[title="Resolve"]');
    expect(posted).toEqual([expect.objectContaining({ type: "resolve", commentId: id })]);
  });

  it("declares every title bar command, and hides them from the command palette", async () => {
    const { commands, menus } = packageJson.contributes;
    const declared = commands.map(({ command }) => command).filter((command) => command.startsWith("mrsf.sidebar."));
    expect(menus.commandPalette).toEqual(declared.map((command) => ({ command, when: "false" })));
    const used = [...menus["view/title"], ...menus["mrsf.sidebar.content"]]
      .flatMap((item) => ("command" in item ? [item.command] : []));
    expect([...used].sort()).toEqual([...declared].sort());
  });
});
