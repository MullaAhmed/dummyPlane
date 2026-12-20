// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import { KitView } from "../KitView";

/** A Table in a node too narrow for its columns: the prose folds under the lead. */

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
/** happy-dom lays nothing out: the width a table is given is said here. */
const give = (width: number) => Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });

const mounted: (() => void)[] = [];
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
  else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

async function show(text: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KitView text={text} />));
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}
const click = (element: Element | null | undefined) => act(async () => void element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));

const TABLE = [
  "root = Stack([t])",
  't = Table([Col("Change", ["Split the mission board", "Cache the parsed catalog"]), Col("What you\'d see", ["Each lane keeps its own cards apart", "The picker opens at once, not late"]), Col("Saves, est.", ["a little", "a lot"]), Col("Main risk", ["Two boards could drift out of step", "A stale entry until the next start"]), Col("Call", [Tag("Skip", "neutral"), Tag("Do", "success")])])',
].join("\n");

const headers = (host: HTMLElement) => [...host.querySelectorAll("th")].map((th) => th.textContent);
const rows = (host: HTMLElement) => [...host.querySelectorAll("tbody tr")];
const subs = (row: Element) => [...row.querySelectorAll("td.dp-table-host .dp-table-sub")].map((sub) => [sub.querySelector(".dp-table-sub-label")?.textContent, sub.lastChild?.textContent]);

describe("a Table that does not fit", () => {
  it("folds its columns of prose under the lead, each with its name", async () => {
    give(528);
    const host = await show(TABLE);
    expect(headers(host)).toEqual(["Change", "Saves, est.", "Call"]);
    expect(host.querySelector("[data-dp-table]")?.getAttribute("data-folded")).toBe("2");
    expect(rows(host).map(subs)).toEqual([
      [["What you'd see", "Each lane keeps its own cards apart"], ["Main risk", "Two boards could drift out of step"]],
      [["What you'd see", "The picker opens at once, not late"], ["Main risk", "A stale entry until the next start"]],
    ]);
    expect(rows(host)[0].querySelector("td")?.className).toContain("dp-table-lead");
  });

  it("says it is tight when what may not fold still has no room, and kit.css then lets the words give way", async () => {
    const run = 'root = Stack([Table([Col("Test", ["keeps the query"]), Col("Status", [Tag("Failed", "danger")]), Col("Time, ms", [412], "number")])])';
    const tight = async (width: number) => {
      give(width);
      return (await show(run)).querySelector("[data-dp-table]")!.hasAttribute("data-tight");
    };
    expect([await tight(272), await tight(528)]).toEqual([true, false]);
    expect(readSource("openui/kit/kit.css")).toMatch(/\[data-tight\] [^{]*:is\(\.dp-table-host, \.dp-table-lead\) \{\s*min-width: 0;\s*overflow-wrap: break-word;\s*\}/);
  });

  it("shows every column where nothing is laid out", async () => {
    give(0);
    const host = await show(TABLE);
    expect(headers(host)).toEqual(["Change", "What you'd see", "Saves, est.", "Main risk", "Call"]);
    expect(host.querySelector("[data-dp-table]")?.hasAttribute("data-folded")).toBe(false);
    expect(host.querySelector(".dp-table-sub")).toBeNull();
  });

  it("still sorts by a header that is shown, the folded lines going with their row", async () => {
    give(528);
    const host = await show(TABLE);
    await click([...host.querySelectorAll("th")].find((th) => th.textContent === "Change")!.querySelector("button"));
    const first = rows(host)[0];
    expect(first.querySelector("td")?.textContent).toContain("Cache the parsed catalog");
    expect(subs(first)[1]).toEqual(["Main risk", "A stale entry until the next start"]);
  });
});
