import { expect, it } from "vitest";
import { isWidthKey, layoutHash, layoutOf, panelWidthsToDrop, readWidth, splitKeyOf, widthsOf } from "./layout";

it("reads a width as the page writes it or as a page says it, and nothing else", () => {
  expect(readWidth("356")).toBe(356);
  expect(readWidth(356.4)).toBe(356);
  expect(readWidth(" 540 ")).toBe(540);
  for (const bad of ["", "wide", "-3", "12", "99999", "1e9", "3 5", Number.NaN, Number.POSITIVE_INFINITY, null, undefined, {}, [], "NaN"]) expect(readWidth(bad)).toBeNull();
});

it("knows the page's column keys, and no other", () => {
  expect(isWidthKey("chat_thread_sidebar_width")).toBe(true);
  expect(isWidthKey("t3code:preview-panel-width")).toBe(true);
  expect(isWidthKey("t3code:settings")).toBe(false);
  expect(isWidthKey("__proto__")).toBe(false);
  expect(isWidthKey(3)).toBe(false);
  expect(splitKeyOf("chat_thread_sidebar_width")).toBe("t3:chat_thread_sidebar_width");
});

it("carries the widths in an address fragment and reads the same back", () => {
  const widths = { chat_thread_sidebar_width: 356, "t3code:preview-panel-width": 600 };
  const hash = layoutHash(widths);
  expect(hash.startsWith("#dp-layout=")).toBe(true);
  expect(hash).not.toMatch(/[{}":]/);
  expect(layoutOf(hash)).toEqual(widths);
});

it("carries nothing when nothing is kept, and drops what is no column's or no width", () => {
  expect(layoutHash({})).toBe("");
  expect(layoutHash({ other: 300, chat_thread_sidebar_width: "wide" })).toBe("");
  expect(layoutOf(layoutHash({ other: 300, chat_thread_sidebar_width: 300 }))).toEqual({ chat_thread_sidebar_width: 300 });
});

it("reads no harm from a fragment of anyone's making", () => {
  expect(layoutOf("")).toEqual({});
  expect(layoutOf("#other=1")).toEqual({});
  expect(layoutOf("#dp-layout=%7Bnot json")).toEqual({});
  expect(layoutOf("#dp-layout=%5B1%2C2%5D")).toEqual({});
  expect(layoutOf("#dp-layout=%22text%22")).toEqual({});
  const hostile = encodeURIComponent(JSON.stringify({ __proto__: { polluted: 1 }, constructor: 5, chat_thread_sidebar_width: "<script>", "t3code.fileExplorerWidth": 220 }));
  expect(layoutOf(`#dp-layout=${hostile}`)).toEqual({ "t3code.fileExplorerWidth": 220 });
  expect(({} as { polluted?: number }).polluted).toBeUndefined();
});

it("knows the right panel's width of each thread, as the page keys it, and keeps the latest 30 of them", () => {
  const key = "t3code:preview-panel-width:9fb8d1d1-6363-428f-83c1-0c647c948a43:52a24079-2cc5-41df-be3c-844ffba9b3e3";
  expect(isWidthKey(key)).toBe(true);
  expect(isWidthKey("t3code:preview-panel-width:")).toBe(false);
  expect(isWidthKey("t3code:preview-panel-width:a b")).toBe(false);
  expect(isWidthKey(`t3code:preview-panel-width:${"x".repeat(201)}`)).toBe(false);
  expect(layoutOf(layoutHash({ [key]: 640 }))).toEqual({ [key]: 640 });
  const sizes: Record<string, number> = { "chat-dock": 300, "t3:chat_thread_sidebar_width": 300 };
  for (let i = 0; i < 33; i++) sizes[`t3:t3code:preview-panel-width:env:thread-${i}`] = 500 + i;
  // The oldest three go; nothing else is touched.
  expect(panelWidthsToDrop(sizes)).toEqual(["t3:t3code:preview-panel-width:env:thread-0", "t3:t3code:preview-panel-width:env:thread-1", "t3:t3code:preview-panel-width:env:thread-2"]);
  expect(Object.keys(widthsOf(sizes))).toHaveLength(34);
  expect(widthsOf({ "chat-dock": 300, "t3:other": 200, "t3:chat_thread_sidebar_width": 412 })).toEqual({ chat_thread_sidebar_width: 412 });
});
