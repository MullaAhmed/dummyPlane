// @vitest-environment happy-dom
// A change to a waiting message that was not saved: why stands over the field that holds it (ChatBannerLane.tsx override), in
// the words the patch of useQueuedRunEdit.ts makes of the failure. Upstream's modules are not in this checkout: they are stood in for.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import { afterEach, expect, it } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FILE = "apps/web/src/components/chat/ChatBannerLane.tsx";
const Box = ({ children, role }: { children?: React.ReactNode; role?: string }) => <div role={role}>{children}</div>;
const modules: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsx,
  "~/components/chat/ComposerBanner": { ComposerBanner: { Attachment: Box, Root: Box, Row: Box, Icon: Box, Content: Box, Body: Box } },
};
const nothing = new Proxy({}, { get: () => () => null });
const code = ts.transpileModule(readFileSync(join(__dirname, "../src/t3-overrides", FILE), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const made = { exports: {} as { dpEditSaid: (threadId: string, why: string | null) => void; DpEditSaid: React.ComponentType<{ threadId: string }> } };
new Function("require", "module", "exports", code)((name: string) => modules[name] ?? nothing, made, made.exports);
const { dpEditSaid, DpEditSaid } = made.exports;

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const edits = patches["apps/web/src/components/chat/useQueuedRunEdit.ts"]?.edits ?? [];
/** The patch's own lines on what a save answered. */
const saidOf = (result: { _tag: string; is?: "lost" | "interrupted"; why?: string }) => {
  const [, lines] = edits.find(([find]) => find.includes('result._tag === "Failure"'))!;
  return new Function("result", "isAtomCommandOutcomeUnknown", "isAtomCommandInterrupted", "squashAtomCommandFailure", "thrownErrorMessage", "m", "msg", lines)(
    result,
    (one: typeof result) => one.is === "lost",
    (one: typeof result) => one.is === "interrupted",
    (one: typeof result) => (one.why === undefined ? undefined : new Error(one.why)),
    (error?: Error) => error?.message,
    (words: string) => words,
    (words: string) => words,
  ) as string | null;
};

let root: Root | undefined;
const shown = () => document.querySelector("[role=alert]")?.textContent ?? null;
async function open(threadId: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await React.act(async () => root!.render(<DpEditSaid threadId={threadId} />));
}
afterEach(async () => {
  await React.act(async () => {
    root?.unmount();
    dpEditSaid("t-1", null);
  });
  document.body.replaceChildren();
});

it("says at the field why the change is not saved, and that it is still there, until the next save", async () => {
  await open("t-1");
  expect(shown()).toBeNull();
  await React.act(async () => dpEditSaid("t-1", saidOf({ _tag: "Failure", why: "dummyPlane keeps this off in its Chat view" })));
  expect(shown()).toBe("Your change is not saved" + "dummyPlane keeps this off in its Chat view. It is still in the field.");
  await React.act(async () => dpEditSaid("t-1", null));
  expect(shown()).toBeNull();
});

it("says it in the chat whose message it is, not in another", async () => {
  await open("t-2");
  await React.act(async () => dpEditSaid("t-1", "The engine is off."));
  expect(shown()).toBeNull();
});

it("has words for every failure: the gate's or the engine's own, a lost connection, and none given", () => {
  expect(saidOf({ _tag: "Success" })).toBeNull();
  expect(saidOf({ _tag: "Failure", why: "This message is no longer queued." })).toBe("This message is no longer queued.");
  expect(saidOf({ _tag: "Failure", is: "lost", why: "socket closed" })).toMatch(/^The connection was lost before the engine answered/);
  expect(saidOf({ _tag: "Failure" })).toBe("Could not save the edited queued message.");
  expect(saidOf({ _tag: "Failure", is: "interrupted", why: "All fibers interrupted" })).toBe("Could not save the edited queued message.");
});

it("says it there while the change is open, and clears it as one opens and at each save", () => {
  const written = edits.map(([, to]) => to).join("\n");
  expect(written).toContain("(current ? dpEditSaid : setThreadError)(");
  expect(written).toMatch(/const beginEdit = [\s\S]*?dpEditSaid\(activeThreadId, null\)/);
  expect(written).toMatch(/dpEditSaid\(editing\.threadId, null\);\n\s*const draftBeforeSave/);
});
