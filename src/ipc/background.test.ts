// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { AppError } from "./invoke";
import { BACKGROUND_EXTENSIONS, importBackground, readBackground, removeBackground } from "./background";

afterEach(() => clearMocks());

/** The frame `src-tauri/src/commands/output_image.rs` builds, which `read_background` answers too. */
const frame = (type: number, time: number[], image: number[]) => new Uint8Array([type, ...time, ...image]);

describe("the background commands", () => {
  it("imports the picture at a path and answers the bare name", async () => {
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      asked.push([cmd, args]);
      return "bg-1765961234567.jpg";
    });
    await expect(importBackground("D:/pictures/wall.JPEG")).resolves.toBe("bg-1765961234567.jpg");
    expect(asked).toEqual([["import_background", { path: "D:/pictures/wall.JPEG" }]]);
  });

  it("reads a picture by its name and decodes the frame", async () => {
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      asked.push([cmd, args]);
      return frame(1, [0, 0, 0, 0, 0, 0, 0, 7], [4, 5, 6]).buffer;
    });
    const image = await readBackground("bg-1.jpg");
    expect(asked).toEqual([["read_background", { name: "bg-1.jpg" }]]);
    expect(image.mime).toBe("image/jpeg");
    expect(image.modified).toBe(7);
    expect([...image.bytes]).toEqual([4, 5, 6]);
  });

  it("takes the plain array of numbers IPC may hand a raw answer over as", async () => {
    mockIPC(() => [2, 0, 0, 0, 0, 0, 0, 0, 9, 1, 2]);
    const image = await readBackground("bg-2.webp");
    expect(image.mime).toBe("image/webp");
    expect(image.modified).toBe(9);
    expect([...image.bytes]).toEqual([1, 2]);
  });

  it("removes a picture by its name", async () => {
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      asked.push([cmd, args]);
      return undefined;
    });
    await expect(removeBackground("bg-1.png")).resolves.toBeUndefined();
    expect(asked).toEqual([["remove_background", { name: "bg-1.png" }]]);
  });

  it("hands the command's refusal on as an AppError", async () => {
    mockIPC(() => Promise.reject({ kind: "invalidInput", message: "Only PNG, JPEG and WebP pictures can be a background" }));
    const refused = await importBackground("D:/pictures/anim.gif").catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AppError);
    expect((refused as AppError).kind).toBe("invalidInput");
  });

  it("refuses an answer that is not an image's frame", async () => {
    mockIPC(() => new ArrayBuffer(0));
    await expect(readBackground("bg-1.png")).rejects.toBeInstanceOf(AppError);
  });

  it("offers the types the command takes, and not a GIF", () => {
    expect([...BACKGROUND_EXTENSIONS]).toEqual(["png", "jpg", "jpeg", "webp"]);
  });
});
