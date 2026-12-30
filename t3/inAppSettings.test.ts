import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appPageOf, settingAsked } from "./inApp";

describe("the page's settings, in dummyPlane's window", () => {
  it("are dummyPlane's, however they are asked for", () => {
    for (const to of ["/settings", "/settings/general", "/settings/providers/"]) expect(appPageOf({ to }), to).toBe("settings");
    expect(appPageOf({ href: "/settings/appearance#sidebar-row-layout" })).toBe("settings");
    for (const to of ["/", "/settingsx", "/pull-requests", "settings"]) expect(appPageOf({ to }), to).toBeNull();
    expect(appPageOf(undefined)).toBeNull();
  });

  it("say which row was asked for", () => {
    expect(settingAsked({ to: "/settings/voice", hash: "read-aloud" })).toEqual({ page: "voice", row: "read-aloud" });
    expect(settingAsked({ href: "/settings/appearance#word-wrap" })).toEqual({ page: "appearance", row: "word-wrap" });
    expect(settingAsked({ to: "/settings" })).toEqual({ page: "", row: "" });
  });

  it("are asked at the router, by the one patch", () => {
    const { patches } = JSON.parse(readFileSync("t3/manifest.json", "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
    expect(patches["apps/web/src/components/sidebar/mainAppLocation.ts"]!.edits.join("")).toContain("opensInApp?.(options)");
  });
});
