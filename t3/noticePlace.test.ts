// @vitest-environment happy-dom
// The page's notices stand at the bottom right, in the window and in a paired browser, over the message field whatever its
// height: the rule that places them, the script that measures and the one that says where they move go together. Held to the
// top and the foot, the empty box swallowed every press.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { noticePlace, watchNotices, type Room } from "./noticePlace";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
const put = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/ui/toast.tsx"].edits.map(([, to]: [string, string]) => to).join("\n");

it("places the notices' box by one end alone, so that empty it is 0 px high", () => {
  const rules = [...css.matchAll(/html\[data-dp-framed\][^{},]*\[data-slot="toast-viewport"\] \{([^}]*)\}/g)];
  // One rule, the window's and a browser's.
  expect(rules).toHaveLength(1);
  expect(rules[0]![1]).toMatch(/top: auto;/);
  expect(rules[0]![1]).toMatch(/bottom: var\(--dp-notice-foot, 4\.5rem\);/);
  expect(rules[0]![1]).toMatch(/right: var\(--dp-notice-right, 1\.5rem\);/);
  expect(rules[0]![1]).not.toMatch(/height:/);
});

it("says bottom right on every page of ours, as the rule places them, and has their box measured", () => {
  expect(put).toContain('(globalThis as { __dpBridge?: unknown }).__dpBridge ? "bottom-right" : "top-right"');
  expect(put).not.toContain("inWindow");
  expect(put).toContain("ref={dpWatch}");
});

describe("where the notices stand", () => {
  /** The Chat view at 1440x900 under the bar and beside the rail, its field at rest. */
  const chat: Room = { page: { width: 1394, height: 858 }, field: { top: 730, bottom: 838 }, send: 798, notices: 64, reach: 0 };
  const box = (room: Room) => {
    const { foot, right } = noticePlace(room);
    return { top: room.page.height - foot - room.notices, bottom: room.page.height - foot, left: room.page.width - right - 336, right: room.page.width - right };
  };

  it("is over the field, however high it is", () => {
    for (const top of [730, 600, 400, 200]) expect(box({ ...chat, field: { top, bottom: 838 } }), `a field from ${top}`).toMatchObject({ bottom: top - 12, right: 1370 });
  });

  it("is the page's foot where there is no field, or one in the middle with room under it", () => {
    expect(noticePlace({ ...chat, field: null })).toEqual({ foot: 72, right: 24 });
    expect(noticePlace({ ...chat, field: { top: 376, bottom: 482 } })).toEqual({ foot: 72, right: 24 });
  });

  it("is never on the app's own notices: over the field with room between, else beside them", () => {
    expect(box({ ...chat, reach: 420 })).toMatchObject({ bottom: 718, right: 1370 });
    const high = { ...chat, field: { top: 480, bottom: 838 }, reach: 420 };
    // The app's stand from 1034 to 1370.
    expect(box(high)).toMatchObject({ bottom: 468, right: 1022 });
  });

  it("is never on Send, not even of a field as high as the page", () => {
    for (const send of [798, null]) {
      const at = box({ ...chat, field: { top: 40, bottom: 838 }, send });
      expect(at.bottom).toBeLessThanOrEqual((send ?? 782) - 12);
      expect(at.top).toBeGreaterThan(52);
    }
    // On a phone there is no beside.
    expect(box({ page: { width: 390, height: 844 }, field: { top: 150, bottom: 836 }, send: 796, notices: 120, reach: 0 }).bottom).toBe(784);
  });
});

describe("the notices' box", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("follows the field while a notice stands, and is left alone with none", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div data-slot="composer-shell"></div><div id="box"></div>';
    const [shell, box] = [document.querySelector<HTMLElement>("[data-slot]")!, document.querySelector<HTMLElement>("#box")!];
    let top = innerHeight - 128;
    const read = vi.fn(() => ({ top, bottom: innerHeight - 20, height: innerHeight - 20 - top }) as DOMRect);
    shell.getBoundingClientRect = read;
    const stop = watchNotices(box, () => 0);
    expect(read).not.toHaveBeenCalled();
    box.append(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(0);
    expect(box.style.getPropertyValue("--dp-notice-foot")).toBe("140px");
    // Lines are written, or another chat opens: no news of either is needed.
    top -= 200;
    await vi.advanceTimersByTimeAsync(200);
    expect(box.style.getPropertyValue("--dp-notice-foot")).toBe("340px");
    box.replaceChildren();
    await vi.advanceTimersByTimeAsync(0);
    const reads = read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(reads);
    stop();
  });
});
