// The Chat view's permission picker says what the card's does (the ComposerFooterControls.tsx and runtimeModeConfig.ts patches).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chatMessages } from "../src/chat/messages";
import { messages } from "../src/i18n";

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const put = (file: string) => patches[`apps/web/src/components/chat/${file}`]!.edits.map(([, to]) => to).join("\n");

describe("the permission picker in the card's words", () => {
  const card = messages(chatMessages).mode;

  it("is headed as the card's list, and lists its modes by name", () => {
    expect(put("ComposerFooterControls.tsx")).toContain(card.hint);
    expect(put("ComposerFooterControls.tsx")).toContain("data-dp-permissions");
    for (const name of [card.names.asks, card.names.edits]) expect(put("runtimeModeConfig.ts")).toContain(`label: "${name}",`);
  });

  it("says of each, in a new chat too, the card's lines", () => {
    for (const mode of ["asks", "edits", "auto"] as const) expect(put("runtimeModeConfig.ts")).toContain(`description: "${card.does[mode].join(". ")}",`);
  });
});
