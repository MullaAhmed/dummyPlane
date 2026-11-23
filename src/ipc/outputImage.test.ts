// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { AppError } from "./invoke";
import { decodeOutputImage, readOutputImage, refusalOf } from "./outputImage";

afterEach(() => clearMocks());

/** The frame `src-tauri/src/commands/output_image.rs` builds (its test `frames_the_type_the_time_then_the_bytes` writes these same bytes). */
const frame = (type: number, time: number[], image: number[]) => new Uint8Array([type, ...time, ...image]);

describe("the command's answer", () => {
  it("reads the type, the modification time and the image's own bytes", () => {
    const image = decodeOutputImage(frame(2, [1, 2, 3, 4, 5, 6, 7, 8], [9, 9]).buffer);
    expect(image.mime).toBe("image/webp");
    expect(image.modified).toBe(0x0102030405060708);
    expect([...image.bytes]).toEqual([9, 9]);
  });

  it("knows each type the command numbers", () => {
    const mimes = [0, 1, 2, 3].map((type) => decodeOutputImage(frame(type, [0, 0, 0, 0, 0, 0, 0, 0], [1]).buffer).mime);
    expect(mimes).toEqual(["image/png", "image/jpeg", "image/webp", "image/gif"]);
  });

  it("takes a plain array of numbers, as IPC may hand a raw answer over, and a view of a larger buffer", () => {
    expect(decodeOutputImage([0, 0, 0, 0, 0, 0, 0, 0, 7, 5]).modified).toBe(7);
    const inner = frame(3, [0, 0, 0, 0, 0, 0, 0, 1], [4, 4, 4]);
    const outer = new Uint8Array(20);
    outer.set(inner, 5);
    const image = decodeOutputImage(outer.subarray(5, 5 + inner.length));
    expect(image.mime).toBe("image/gif");
    expect(image.modified).toBe(1);
    expect([...image.bytes]).toEqual([4, 4, 4]);
  });

  it("refuses a frame that is not one: an unknown type, a header with no image, nothing", () => {
    expect(() => decodeOutputImage(frame(9, [0, 0, 0, 0, 0, 0, 0, 0], [1]).buffer)).toThrow(AppError);
    expect(() => decodeOutputImage(frame(0, [0, 0, 0, 0, 0, 0, 0, 0], []).buffer)).toThrow(AppError);
    expect(() => decodeOutputImage(new ArrayBuffer(0))).toThrow(AppError);
  });

  it("asks the command for the path, and decodes what it answers", async () => {
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      asked.push([cmd, args]);
      return frame(0, [0, 0, 0, 0, 0, 0, 0, 3], [1, 2, 3]).buffer;
    });
    const image = await readOutputImage("D:/shots/a.png");
    expect(asked).toEqual([["read_output_image", { path: "D:/shots/a.png" }]]);
    expect(image).toMatchObject({ mime: "image/png", modified: 3 });
  });
});

describe("why an image is refused", () => {
  it("reads the command's kind: not found, too large, refused, anything else unreadable", async () => {
    const refusal = async (error: unknown) => {
      mockIPC(() => Promise.reject(error));
      return readOutputImage("D:/shots/a.png").then(
        () => "shown",
        (reason: unknown) => refusalOf(reason),
      );
    };
    expect(await refusal({ kind: "notFound", message: "Image not found" })).toBe("notFound");
    expect(await refusal({ kind: "invalidInput", message: "Only PNG, JPEG, WebP and GIF images can be shown" })).toBe("refused");
    expect(await refusal({ kind: "tooLarge", message: "The image is over 20 MB" })).toBe("tooLarge");
    expect(await refusal({ kind: "io", message: "Access is denied" })).toBe("unreadable");
    expect(await refusal("the bridge broke")).toBe("unreadable");
    expect(refusalOf(new Error("not an AppError"))).toBe("unreadable");
  });
});
