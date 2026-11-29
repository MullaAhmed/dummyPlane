// Only the pure helpers: nothing here runs a setup or touches an app folder.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { download } from "./lib/download.mjs";
import { listsDummyPlane, windowsSetupArgs } from "./lib/install.mjs";

describe("windowsSetupArgs", () => {
  it("shows the wizard unless silent", () => {
    expect(windowsSetupArgs({ silent: false, launch: true })).toEqual([]);
    expect(windowsSetupArgs({ silent: false, launch: false })).toEqual([]);
  });

  it("runs /S, and /R opens the app it installed", () => {
    expect(windowsSetupArgs({ silent: true, launch: true })).toEqual(["/S", "/R"]);
    expect(windowsSetupArgs({ silent: true, launch: false })).toEqual(["/S"]);
  });
});

describe("listsDummyPlane", () => {
  it("reads tasklist's CSV", () => {
    expect(listsDummyPlane('"dummyplane.exe","4242","Console","1","180,000 K"\r\n')).toBe(true);
    expect(listsDummyPlane('"DummyPlane.EXE","4242","Console","1","180,000 K"\r\n')).toBe(true);
    expect(listsDummyPlane("INFO: No tasks are running which match the specified criteria.\r\n")).toBe(false);
    expect(listsDummyPlane("")).toBe(false);
  });
});

describe("download", () => {
  const body = Buffer.from("dummyPlane setup bytes");
  const answer = (headers = {}, status = 200) => async () => new Response(body, { status, headers });

  it("writes the file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dummyplane-download-"));
    try {
      const dest = join(dir, "setup.exe");
      expect(await download("https://example.invalid/setup.exe", dest, { fetchImpl: answer({ "content-length": String(body.length) }), tty: false })).toBe(body.length);
      expect(await readFile(dest)).toEqual(body);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses a download that stops short, or an error page", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dummyplane-download-"));
    try {
      const dest = join(dir, "setup.exe");
      await expect(download("https://example.invalid/setup.exe", dest, { fetchImpl: answer({ "content-length": "9999" }), tty: false })).rejects.toThrow(/stopped at/);
      await expect(download("https://example.invalid/setup.exe", dest, { fetchImpl: answer({}, 404), tty: false })).rejects.toThrow(/answered 404/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
