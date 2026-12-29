// @vitest-environment happy-dom
// The Chat view's approval buttons (src/t3-overrides), drawn as the page draws them: the card's answers, all in sight,
// each answering for the request it was drawn with.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import { afterEach, expect, it } from "vitest";
import * as answers from "../src/lib/answerHold";
import { clickAt, enterOn, enterUp, wait } from "../src/lib/answerHold.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const READ = answers.ANSWER_HOLD_MS + 60;
const FILE = "apps/web/src/components/chat/ComposerPendingApprovalActions.tsx";

type Props = { requestId: string; canRespond: boolean; isResponding: boolean; onRespondToApproval: (id: string, decision: string) => Promise<unknown> };
type Drawn = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string };
const Button = ({ variant: _variant, size: _size, ...props }: Drawn) => <button {...props} />;
const modules: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsx,
  "dp:answers": answers,
  "lucide-react": { TriangleAlertIcon: () => null },
  "~/components/ui/button": { Button },
  "~/components/ui/shared-tooltip": { SharedTooltipTrigger: ({ render }: { render: React.ReactElement }) => render },
};
const code = ts.transpileModule(readFileSync(join(__dirname, "../src/t3-overrides", FILE), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const made = { exports: {} as { ComposerPendingApprovalActions: React.ComponentType<Props> } };
new Function("require", "module", "exports", code)((name: string) => modules[name], made, made.exports);
const Actions = made.exports.ComposerPendingApprovalActions;

let root: Root | undefined;
let answered: [string, string][] = [];
/** `keyed`: the page may draw the next request anew, or with the same buttons. */
function Queue({ keyed }: { keyed: boolean }) {
  const [ids, setIds] = React.useState(["a1", "a2"]);
  const respond = async (id: string, decision: string) => {
    answered.push([id, decision]);
    setIds((all) => all.filter((one) => one !== id));
  };
  return ids[0] ? <Actions key={keyed ? ids[0] : "same"} requestId={ids[0]} canRespond isResponding={false} onRespondToApproval={respond} /> : null;
}
async function open(keyed: boolean) {
  answered = [];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await React.act(async () => root!.render(<Queue keyed={keyed} />));
  await wait(READ);
}
afterEach(async () => {
  await React.act(async () => root?.unmount());
  document.body.replaceChildren();
});
const button = (text: string) => [...document.querySelectorAll("button")].find((each) => each.textContent === text)!;

it.each([true, false])("a double click on Allow answers one, and the next once it can have been read (keyed: %s)", async (keyed) => {
  await open(keyed);
  await clickAt(button("Allow"), 1);
  await clickAt(button("Allow"), 2);
  expect(answered).toEqual([["a1", "accept"]]);
  expect(button("Allow").getAttribute("aria-disabled")).toBe("true");
  await wait(READ);
  await clickAt(button("Allow"), 1);
  expect(answered).toEqual([["a1", "accept"], ["a2", "accept"]]);
});

it.each([true, false])("Enter held down on Allow answers one (keyed: %s)", async (keyed) => {
  await open(keyed);
  await enterOn(button("Allow"));
  await enterOn(button("Allow"), true);
  await wait(READ);
  await enterOn(button("Allow"), true);
  expect(answered).toEqual([["a1", "accept"]]);
  await enterUp();
  await enterOn(button("Allow"));
  expect(answered).toHaveLength(2);
});

it("shows the card's three answers, in the card's order, and no menu", async () => {
  await open(true);
  expect([...document.querySelectorAll("button")].map((each) => each.textContent)).toEqual(["Deny", "Allow for this chat", "Allow"]);
  await clickAt(button("Allow for this chat"), 1);
  await wait(READ);
  await clickAt(button("Deny"), 1);
  expect(answered).toEqual([["a1", "acceptForSession"], ["a2", "decline"]]);
});
