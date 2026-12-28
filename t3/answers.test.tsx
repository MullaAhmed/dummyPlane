// @vitest-environment happy-dom
// The Chat view's approval buttons (src/t3-overrides), drawn as the page draws them: upstream's module is not in this
// checkout, so its buttons are stood in for, each answering for the request it was drawn with.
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

type Props = { requestId: string; onRespondToApproval: (id: string, decision: string) => Promise<unknown> };
const Upstream = ({ requestId, onRespondToApproval }: Props) => (
  <>
    <button onClick={() => void onRespondToApproval(requestId, "decline")}>Decline</button>
    <button onClick={() => void onRespondToApproval(requestId, "accept")}>Approve</button>
  </>
);
const modules: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsx,
  "dp:answers": answers,
  [`t3-upstream:${FILE}`]: { ComposerPendingApprovalActions: Upstream },
  "~/components/ui/button": { Button: "button" },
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
  return ids[0] ? <Actions key={keyed ? ids[0] : "same"} requestId={ids[0]} onRespondToApproval={respond} /> : null;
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

it.each([true, false])("a double click on Approve answers one, and the next once it can have been read (keyed: %s)", async (keyed) => {
  await open(keyed);
  await clickAt(button("Approve"), 1);
  await clickAt(button("Approve"), 2);
  expect(answered).toEqual([["a1", "accept"]]);
  expect(button("Approve").getAttribute("aria-disabled")).toBe("true");
  await wait(READ);
  await clickAt(button("Approve"), 1);
  expect(answered).toEqual([["a1", "accept"], ["a2", "accept"]]);
});

it.each([true, false])("Enter held down on Approve answers one (keyed: %s)", async (keyed) => {
  await open(keyed);
  await enterOn(button("Approve"));
  await enterOn(button("Approve"), true);
  await wait(READ);
  await enterOn(button("Approve"), true);
  expect(answered).toEqual([["a1", "accept"]]);
  await enterUp();
  await enterOn(button("Approve"));
  expect(answered).toHaveLength(2);
});
