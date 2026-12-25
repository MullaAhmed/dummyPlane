import { afterEach, expect, it, vi } from "vitest";
import { endsOf, pictureEnds } from "./pictureEnds";

afterEach(() => vi.unstubAllGlobals());

it("finds the lightest and the darkest colour among a picture's pixels, by how light each reads", () => {
  // A pure green reads lighter than a pure red or blue.
  expect(endsOf([200, 0, 0, 255, 0, 200, 0, 255, 0, 0, 200, 255, 30, 20, 10, 255])).toEqual({ light: "#00C800", dark: "#1E140A" });
  expect(endsOf([])).toBeNull();
});

it("answers null, never an error, where a picture cannot be read: the edge is then held over the worst picture", async () => {
  expect(await pictureEnds(new Blob(["x"]))).toBeNull();
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("OffscreenCanvas", class {});
  vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("not a picture")));
  expect(await pictureEnds(new Blob(["x"]))).toBeNull();
  expect(warned).toHaveBeenCalledWith(expect.stringContaining("not a picture"));
});
