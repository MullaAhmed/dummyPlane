// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import type { Place } from "./doc";
import { go, heldTo, pathOf, readPath, routeStore, startRoute } from "./route";

const place = (id: string, canvases: string[], more: Partial<Place> = {}): Place => ({ id, name: id, path: `C:/${id}`, missing: false, tabs: [{ id: `${id}-code`, projectId: id, name: "Code", kind: "code", folder: null }, ...canvases.map((one) => ({ id: one, projectId: id, name: one, kind: "canvas" as const, folder: null }))], ...more });
const PLACES = [place("a", ["a1", "a2"]), place("b", ["b1"]), place("gone", ["g1"], { missing: true })];

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, "", "/app/");
  routeStore.setState(readPath("/app/"), true);
});

it("is the address, both ways", () => {
  for (const path of ["/app/", "/app/a", "/app/a/a2", "/app/a/code", "/app/a/chats", "/app/a/chats/t%201", "/app/a/a2/n%201"]) expect(pathOf(readPath(path))).toBe(path);
  expect(readPath("/app/a/chats/t%201")).toMatchObject({ page: "chats", threadId: "t 1" });
  expect(readPath("/elsewhere/a").projectId).toBeNull();
  expect(readPath("/app/%zz").projectId).toBeNull();
});

it("holds to what is there: a canvas or a project gone gives way, one whose folder is missing never opens", () => {
  expect(heldTo(PLACES, readPath("/app/"))).toMatchObject({ projectId: "a", canvasId: "a1" });
  expect(heldTo(PLACES, readPath("/app/a/closed"))).toMatchObject({ projectId: "a", canvasId: "a1" });
  expect(heldTo(PLACES, readPath("/app/gone/g1"))).toMatchObject({ projectId: "a" });
  expect(heldTo(PLACES, readPath("/app/b/memory"))).toMatchObject({ projectId: "b", canvasId: "b1", page: "memory" });
  expect(heldTo([], readPath("/app/a"))).toMatchObject({ projectId: null, canvasId: null });
});

it("opens a terminal large over its canvas, which Back closes, and drops it with the canvas", () => {
  expect(heldTo(PLACES, readPath("/app/a/a2/n"))).toMatchObject({ canvasId: "a2", terminalId: "n" });
  expect(heldTo(PLACES, readPath("/app/a/closed/n")).terminalId).toBeUndefined();
  go({ projectId: "a", canvasId: "a2" });
  go({ terminalId: "n" });
  expect(location.pathname).toBe("/app/a/a2/n");
  go({ page: "code" });
  expect([location.pathname, routeStore.getState().terminalId]).toEqual(["/app/a/code", undefined]);
});

it("comes back to the canvas this browser had open in each project", () => {
  go({ projectId: "a", canvasId: "a2" });
  go({ projectId: "b", canvasId: "b1" });
  expect(heldTo(PLACES, readPath("/app/a"))).toMatchObject({ canvasId: "a2" });
  expect(heldTo(PLACES, readPath("/app/"))).toMatchObject({ projectId: "b" });
});

it("follows Back, and forgets a chat's name with its page", () => {
  const stop = startRoute(() => PLACES);
  go({ projectId: "a", canvasId: "a1", page: "chats", threadId: "t" });
  expect(location.pathname).toBe("/app/a/chats/t");
  go({ page: null });
  expect(location.pathname).toBe("/app/a/a1");
  expect(routeStore.getState().threadId).toBeNull();
  history.replaceState(null, "", "/app/b");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(routeStore.getState()).toMatchObject({ projectId: "b", canvasId: "b1" });
  stop();
});
