// What a chat asks stands in the Chat view as on its card: at the field's width, with no box of its own.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n");
const ASKS = '[data-slot="composer-banner-attachment"]:has([data-dp-blocked], [data-pending-user-input-toggle])';

it("gives a question and a Blocked notice the field's width and no edge", () => {
  expect(css).toContain(`html[data-dp-framed] ${ASKS} {\n  --chat-composer-drawer-inset: 0px;\n}`);
  const surface = css.slice(css.indexOf(`html[data-dp-framed] ${ASKS} [data-composer-banner-surface]::before {`));
  expect(surface.slice(0, surface.indexOf("}"))).toContain("border-color: transparent;\n  box-shadow: none;");
});

it("stands what asks on the app's one glass, in a question, a Blocked notice and an approval's dock", () => {
  const surface = css.slice(css.indexOf(`html[data-dp-framed] ${ASKS} [data-composer-banner-surface]::before {`));
  const dock = readFileSync("t3/cohesive.css", "utf8").replace(/\r\n/g, "\n").match(/html\[data-dp-ground\] \[data-dp-dock\] > div::before \{[\s\S]*?\n\}/)![0];
  for (const rule of [surface.slice(0, surface.indexOf("}")), dock]) {
    expect(rule).toContain("background-color: var(--dp-pane);");
    expect(rule).toContain("backdrop-filter: var(--dp-over-blur);");
    expect(rule).not.toMatch(/--glass-(blur|opacity|saturation)/);
  }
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
