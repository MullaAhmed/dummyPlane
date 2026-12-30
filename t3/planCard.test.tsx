// @vitest-environment happy-dom
// A proposed plan's card over the Chat view's message field (ChatBannerLane.tsx override), drawn from what the app says of it
// (src/chat/client/plans.ts) and saying which button was pressed. Upstream's modules are not in this checkout: they are stood
// in for.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import { afterEach, expect, it, vi } from "vitest";
import * as answers from "../src/lib/answerHold";
import { clickAt, wait } from "../src/lib/answerHold.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FILE = "apps/web/src/components/chat/ChatBannerLane.tsx";
const READ = answers.ANSWER_HOLD_MS + 60;
const Box = ({ children, role, ...rest }: { children?: React.ReactNode; role?: string }) => (
  <div role={role} {...Object.fromEntries(Object.entries(rest).filter(([name]) => name.startsWith("aria-") || name.startsWith("data-")))}>
    {children}
  </div>
);
const Button = ({ variant, size: _size, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) => <button data-variant={variant} {...props} />;
const modules: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsx,
  "dp:answers": answers,
  "~/components/ui/button": { Button },
  "~/components/chat/ComposerBanner": { ComposerBanner: { Attachment: Box, Root: Box, Row: Box, Icon: Box, Content: Box, Body: Box, Scroll: Box } },
};
const nothing = new Proxy({}, { get: () => () => null });
const code = ts.transpileModule(readFileSync(join(__dirname, "../src/t3-overrides", FILE), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const made = { exports: {} as { DpAskedCard: React.ComponentType<{ threadRef: { threadId: string } }> } };
new Function("require", "module", "exports", code)((name: string) => modules[name] ?? nothing, made, made.exports);
const { DpAskedCard } = made.exports;

const plan = { key: "p-1", title: "Its plan is ready", how: "To change it, write what to change", write: "Change it", sending: "Sending…", go: [{ mode: "edits", label: "Go ahead, edit files", hint: "Changes files" }, { mode: "asks", label: "Go ahead, ask first" }] };
let planned: { plan: typeof plan; failed: { why: string } | null } | null = null;
let version = 0;
const heard = new Set<() => void>();
const say = (next: typeof planned) => {
  planned = next;
  version += 1;
  for (const one of heard) one();
};
const goAhead = vi.fn();
(window as unknown as { __dpBridge: unknown }).__dpBridge = { framed: true, subscribe: (listener: () => void) => (heard.add(listener), () => heard.delete(listener)), version: () => version, planAsked: () => planned, goAhead };

let root: Root | undefined;
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: string) => buttons().find((one) => one.textContent === label)!;
async function open() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await React.act(async () => root!.render(<DpAskedCard threadRef={{ threadId: "th-1" }} />));
}
afterEach(async () => {
  await React.act(async () => root?.unmount());
  document.body.replaceChildren();
  planned = null;
  goAhead.mockClear();
});

it("draws the card's title, line and buttons, the last one the main one, and says which was pressed", async () => {
  say({ plan, failed: null });
  await open();
  expect(document.querySelector("[data-dp-plan]")!.textContent).toContain("Its plan is ready");
  expect(buttons().map((one) => [one.textContent, one.dataset.variant])).toEqual([["Change it", "outline"], ["Go ahead, edit files", "outline"], ["Go ahead, ask first", "default"]]);
  // It came under the pointer: a press before it could be read answers nothing.
  await React.act(async () => clickAt(button("Go ahead, edit files")));
  expect(goAhead).not.toHaveBeenCalled();
  await wait(READ);
  await React.act(async () => clickAt(button("Go ahead, edit files")));
  expect(goAhead).toHaveBeenCalledWith("th-1", "p-1", "edits");
  expect(buttons().every((one) => one.disabled)).toBe(true);
  expect(document.body.textContent).toContain("Sending…");
  // It did not go: the buttons open again, and it says why.
  await React.act(async () => say({ plan, failed: { why: "Nothing was sent. Wait a moment, then press again" } }));
  expect(button("Go ahead, ask first").disabled).toBe(false);
  expect(document.querySelector("[role=alert]")!.textContent).toContain("Nothing was sent");
});

it("is not drawn once no plan waits, nor where the app says of none", async () => {
  await open();
  expect(document.querySelector("[data-dp-plan]")).toBeNull();
  await React.act(async () => say({ plan, failed: null }));
  expect(document.querySelector("[data-dp-plan]")).not.toBeNull();
  await React.act(async () => say(null));
  expect(document.querySelector("[data-dp-plan]")).toBeNull();
});
