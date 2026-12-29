// The Chat view's approval row, as the card draws an approval (the TimelinePendingApprovalRow.tsx patch).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chatMessages } from "../src/chat/messages";
import { messages } from "../src/i18n";

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const put = (file: string) => patches[`apps/web/src/components/chat/${file}`]!.edits.map(([, to]) => to).join("\n");

describe("an approval, as on the card", () => {
  const card = messages(chatMessages);

  it("gives an approval the card's icon of its kind and its \"Why:\"", () => {
    const row = put("TimelinePendingApprovalRow.tsx");
    for (const icon of ["SquareTerminalIcon", "FilePenIcon", "ShieldQuestionIcon"]) expect(row).toContain(`<${icon} `);
    expect(row).toContain(`"${card.approval.reason} "`);
    expect(row).not.toContain("rounded-xl");
  });

  it("stands on glass over the app's background, down to the message field and no slab to the window's foot", () => {
    const css = readFileSync(join(__dirname, "cohesive.css"), "utf8").replace(/\r/g, "");
    expect(css).toContain("html[data-dp-ground] [data-dp-dock] > div {\n  background-color: transparent;");
    expect(css).toContain("html[data-dp-ground] [data-dp-dock] > div::before {");
    expect(readFileSync(join(__dirname, "../src/t3-overrides/apps/web/src/components/chat/ChatBannerLane.tsx"), "utf8")).toMatch(/data-dp-dock="">[^<]*(?:\{\/\*[^*]*\*\/\}\s*)?<div className="[^"]*bg-background"/);
  });
});
