/**
 * The chat list's rows, one design with the canvas agents' (./agentRows.ts): what our patches of the page leave, run or
 * read on the vendored files where the page's source is synced (`node t3/sync.mjs`); without it those are skipped, and the
 * build still refuses a patch that does not fit.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { applyEdits } from "./edits.mjs";

const VENDOR = resolve(__dirname, "../vendor/t3code");
const synced = existsSync(VENDOR);
const { patches } = JSON.parse(readFileSync(resolve(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const folder = mkdtempSync(join(tmpdir(), "dp-rows-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A file of the page's as the build reads it. */
function patched(file: string): string {
  const applied = applyEdits(readFileSync(join(VENDOR, file), "utf8"), patches[file]?.edits ?? []);
  if (!applied.ok) throw new Error(`${file}: a patch does not fit`);
  return applied.code!;
}

const ROW = "apps/web/src/components/sidebar/SidebarThreadRow.tsx";
const LIST = "apps/web/src/components/Sidebar.tsx";

/** Each of `parts` stands in `code`, one after the other. */
function inOrder(code: string, parts: readonly string[]) {
  let from = 0;
  for (const part of parts) {
    const at = code.indexOf(part, from);
    expect(at, part).toBeGreaterThanOrEqual(0);
    from = at + part.length;
  }
}

interface Layouts {
  DEFAULT_SIDEBAR_ROW_LAYOUT: unknown;
  resolveSidebarRowLayout: (stored: Record<string, readonly string[]>) => Record<"top" | "middle" | "bottom" | "hidden", readonly { id: string }[]>;
  storedSidebarRowLayout: (layout: unknown) => Record<string, readonly string[]>;
  isDefaultSidebarRowLayout: (layout: unknown) => boolean;
}

describe.skipIf(!synced)("the row's layout", () => {
  const load = async () => {
    const at = join(folder, "threadRowLayout.ts");
    // Its one import is its labels' marker, which the folder has no package for.
    writeFileSync(at, patched("packages/client-runtime/src/threadRowLayout.ts").replace('import { msg } from "gt-i18n";', "const msg: (...words: unknown[]) => any = () => () => \"\";"));
    return (await import(/* @vite-ignore */ pathToFileURL(at).href)) as Layouts;
  };
  const ids = (layout: ReturnType<Layouts["resolveSidebarRowLayout"]>) => Object.fromEntries((["top", "middle", "bottom", "hidden"] as const).map((line) => [line, layout[line].map((one) => one.id)]));

  it("is ours by default, in the list and in Settings alike: mark, name and state; then task and project", async () => {
    const { resolveSidebarRowLayout, storedSidebarRowLayout, isDefaultSidebarRowLayout, DEFAULT_SIDEBAR_ROW_LAYOUT } = await load();
    expect(ids(resolveSidebarRowLayout({}))).toEqual({
      top: ["agents", "title", "spacer", "terminals", "subagents", "pullRequest", "issues", "time"],
      middle: [],
      bottom: ["environment", "spacer", "projectName"],
      hidden: ["projectIcon", "branch"],
    });
    // Settings' Reset gives this back, and stores nothing.
    expect(storedSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUT)).toEqual({});
    expect(isDefaultSidebarRowLayout(resolveSidebarRowLayout({}))).toBe(true);
  });

  it("keeps the arrangement a person saved", async () => {
    const { resolveSidebarRowLayout, isDefaultSidebarRowLayout } = await load();
    // As the editor saves it: every item on a line.
    const theirs = { top: ["projectIcon", "projectName", "spacer", "time"], middle: ["title"], bottom: ["branch:wide", "spacer", "terminals", "subagents", "pullRequest", "issues", "agents"], hidden: ["environment:wide"] };
    const layout = resolveSidebarRowLayout(theirs);
    expect(ids(layout)).toEqual({ top: ["projectIcon", "projectName", "spacer", "time"], middle: ["title"], bottom: ["branch", "spacer", "terminals", "subagents", "pullRequest", "issues", "agents"], hidden: ["environment"] });
    expect(isDefaultSidebarRowLayout(layout)).toBe(false);
  });
});

describe.skipIf(!synced)("a chat's row", () => {
  it("starts with its dot and the layout's line, and ends with the pin, the draft and the state", () => {
    inOrder(patched(ROW), ['{titleLine === "top" ? dpDot : null}', '{renderLine("top", topTokens)}', "{pinIndicator}", "{hostPressureIcon}", "{draftIndicator}", "group/sidebar-status-slot"]);
  });

  it("starts the same way when settled, grouped or found by a search", () => {
    const row = patched(ROW);
    inOrder(row, ["{dpDot}", "{dpLead ? nodeFor(dpLead) : null}", "{title}"]);
    inOrder(row, ["export const SidebarSearchResultRow", "data-dp-dot", "<SidebarProviderStack thread={thread}", "{thread.title}"]);
  });

  it("never steps back in the list, as a canvas agent's never does: a settled or snoozed one does", () => {
    expect(patched(ROW)).toContain('const shouldRecede = !props.dpShort && variantAction !== "settle" && shouldRecedeThreadListRow({');
  });

  it("has no mark beside its state's word", () => {
    const row = patched(ROW);
    expect(row).not.toContain('<TopStatusIcon icon={topStatus.icon} className="size-4" />');
    expect(row).not.toContain('<TopStatusIcon icon={topStatus.icon} className="size-3" />');
    expect(row).not.toContain("<TopStatusIcon icon={dpNeeds.icon}");
  });

  it("names its project only of another project, unless the person arranged the rows", () => {
    expect(patched(ROW)).toContain("return props.projectDisplayName && (dpAway || !isDefaultSidebarRowLayout(props.layout)) ? (");
  });

  it('has "Chats" over it: the list says whether a chat stands under the canvas agents, a search included', () => {
    const list = patched(LIST);
    expect(list).toContain("agentRows?.(at, threadSearchQuery, !isSearchingThreads || threadSearchResults.length > 0)");
    inOrder(list, ["agentRows?.(at, threadSearchQuery", "threadSearchResults.map((thread, index)"]);
  });
});

describe.skipIf(!synced)("the list's foot", () => {
  it("holds no Settings, Pull requests, Issues nor Usage in the app's window; a utility page keeps its Back, a browser all four", () => {
    inOrder(patched("apps/web/src/components/sidebar/SidebarChrome.tsx"), ["{isOnUtilityPage ? (", "<T>Back</T>", "__dpBridge?.inWindow ? null : (", "icon={<SettingsIcon />}", "onClick={handlePullRequestsClick}", "onClick={handleIssuesClick}", "onClick={handleUsageClick}"]);
  });
});

describe.skipIf(!synced)("a working chat", () => {
  it("stays in its place in the list: the section that folds it away is off until a person turns it on", () => {
    expect(patched("packages/contracts/src/settings.ts")).toContain("sidebarWorkingShelfEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),");
  });
});
