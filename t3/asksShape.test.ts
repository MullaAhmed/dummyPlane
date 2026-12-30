// What a chat asks stands in the Chat view as on its card: at the field's width, with no box of its own.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n");
const ASKS = '[data-slot="composer-banner-attachment"]:has([data-dp-blocked], [data-pending-user-input-toggle])';

it("gives a question and a Blocked notice the field's width and no edge", () => {
  expect(css).toContain(`html[data-dp-framed] ${ASKS} {\n  --chat-composer-drawer-inset: 0px;\n}`);
  expect(css).toContain(`html[data-dp-framed] ${ASKS} [data-composer-banner-surface]::before {\n  border-color: transparent;\n  box-shadow: none;\n}`);
});

it("finds them by marks the page and its slot draw", () => {
  expect(readFileSync("src/t3-overrides/apps/web/src/components/chat/ChatBannerLane.tsx", "utf8")).toContain('data-dp-blocked=""');
});

it("puts a question's count and Skip all at its foot, and at its head only while it is folded", () => {
  const put = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx"].edits.map(([, to]: [string, string]) => to).join("\n");
  expect(put).toContain("{isCollapsed && prompt.questions.length > 1 ? (");
  expect(put).toContain("{isCollapsed && prompt.dismissible ? (");
  const foot = put.slice(put.indexOf('data-dp-question-foot=""'));
  expect(foot).toContain("Question {questionIndex + 1} of {prompt.questions.length}");
  expect(foot).toContain("data-pending-user-input-dismiss");
  expect(foot).toContain("if (mayAnswer(prompt.requestId)) onDismiss(prompt.requestId);");
});
