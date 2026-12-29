// What the Chat view's page says of a question, in the card's words (the ComposerPendingUserInputPanel.tsx patch).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chatMessages } from "../src/chat/messages";
import { messages } from "../src/i18n";

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const put = (file: string) => patches[`apps/web/src/components/chat/${file}`]!.edits.map(([, to]) => to).join("\n");

describe("what waits, as on the card", () => {
  const card = messages(chatMessages);

  it("counts a question and skips several in the card's words, amber with its mark", () => {
    const panel = put("ComposerPendingUserInputPanel.tsx");
    expect(card.question.place(1, 2)).toBe("Question 1 of 2");
    expect(panel).toContain("Question {questionIndex + 1} of {prompt.questions.length}");
    expect(panel).toContain(`{prompt.questions.length > 1 ? "${card.question.skipAll}" : "${card.question.skip}"}`);
    expect(panel).toContain("<MessageCircleQuestionIcon />");
    expect(panel).toContain("text-warning-foreground");
  });
});
