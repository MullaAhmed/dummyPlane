import { describe, expect, it } from "vitest";
import { parseArgs, UsageError } from "./lib/args.mjs";

describe("parseArgs", () => {
  it("installs the latest release and opens it by default", () => {
    expect(parseArgs([])).toEqual({ version: null, silent: false, launch: true, dryRun: false, platform: null, help: false, showVersion: false });
  });

  it("reads the flags", () => {
    expect(parseArgs(["--silent", "--no-launch", "--dry-run"])).toMatchObject({ silent: true, launch: false, dryRun: true });
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-v"]).showVersion).toBe(true);
    expect(parseArgs(["--installer-version"]).showVersion).toBe(true);
  });

  it("takes a value after a space or an =", () => {
    expect(parseArgs(["--version", "0.4.0"]).version).toBe("0.4.0");
    expect(parseArgs(["--version=0.4.0"]).version).toBe("0.4.0");
  });

  it("refuses a flag without its value", () => {
    expect(() => parseArgs(["--version"])).toThrow(UsageError);
    expect(() => parseArgs(["--version", "--silent"])).toThrow(/needs a value/);
  });

  it("refuses an unknown flag", () => {
    expect(() => parseArgs(["--bogus"])).toThrow(/Unknown option --bogus/);
  });

  it("honours --platform only together with --dry-run", () => {
    expect(() => parseArgs(["--platform", "darwin-aarch64"])).toThrow(/--dry-run/);
    expect(parseArgs(["--dry-run", "--platform", "darwin-aarch64"]).platform).toBe("darwin-aarch64");
  });
});
