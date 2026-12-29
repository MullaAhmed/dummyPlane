/** Which messages of a chat are the app's to open, never sent (2026-12-29: `/resume` answered "isn't available"). */
import { expect, it } from "vitest";
import { appCommand } from "./appCommandText";

it("takes `/resume`, with words to search, and the plain ones of the app's", () => {
  expect(appCommand("/resume")).toEqual({ name: "resume", words: "" });
  expect(appCommand("  /resume sign in ")).toEqual({ name: "resume", words: "sign in" });
  expect(appCommand("/plugins")).toEqual({ name: "plugin", words: "" });
  expect(appCommand("/config")).toEqual({ name: "config", words: "" });
});

it("sends everything else as it is", () => {
  for (const text of ["/clear", "/compact", "/config autoCompact=false", "/resumed", "please /resume", "/model"]) expect(appCommand(text)).toBeNull();
});
