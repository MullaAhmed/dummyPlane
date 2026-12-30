// @vitest-environment happy-dom
// The page's two buttons (the ComposerModelEffort.tsx override): what they say, and where a pick goes. Upstream's modules are not
// in this checkout: they are stood in for, each part drawn open.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as model from "./model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type Any = Record<string, unknown> & { children?: React.ReactNode };
const Box = ({ children }: Any) => <div>{children}</div>;
const Trigger = ({ children, render }: Any) => React.cloneElement(render as React.ReactElement<Any>, {}, children);
const Radios = React.createContext<{ value: string; pick: (value: string) => void }>({ value: "", pick: () => {} });
const store = { setProviderModelOptions: vi.fn() };
const toast = vi.fn();
const modules: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsx,
  "dp:model": model,
  "@base-ui/react/slider": { Slider: { Root: ({ children, onValueCommitted, value }: Any) => <button data-stops={String(value)} onClick={() => (onValueCommitted as (at: number) => void)(0)}>{children}</button>, Control: Box, Track: Box, Indicator: Box, Thumb: Box } },
  "~/components/chat/ComposerControl": { ComposerControl: ({ children, ...rest }: Any) => <button aria-label={rest["aria-label"] as string} disabled={rest.disabled as boolean}>{children}</button> },
  "~/components/chat/composerEventScope": { useComposerMenuProps: () => ({}) },
  "~/components/ui/menu": {
    Menu: Box, MenuPopup: Box, MenuGroup: Box, MenuGroupLabel: Box, MenuSeparator: Box, MenuRadioItemIndicator: () => null, MenuTrigger: Trigger,
    MenuSearchInput: ({ value, onChange, onKeyDown }: Any) => <input role="searchbox" value={value as string} onChange={onChange as never} onKeyDown={onKeyDown as never} />,
    MenuItem: ({ children, onClick, ...rest }: Any) => <button data-older-models="" aria-expanded={rest["aria-expanded"] as boolean} onClick={onClick as never}>{children}</button>,
    MenuRadioGroup: ({ children, value, onValueChange }: Any) => <Radios value={{ value: value as string, pick: onValueChange as never }}>{children}</Radios>,
    MenuRadioItem: ({ children, value }: Any) => {
      const group = React.useContext(Radios);
      return <button role="menuitemradio" aria-checked={group.value === value} onClick={() => group.pick(value as string)}>{children}</button>;
    },
  },
  "~/components/ui/popover": { Popover: Box, PopoverPopup: Box, PopoverTrigger: Trigger },
  "~/components/ui/shared-tooltip": { SharedTooltipTrigger: ({ children, label }: Any) => <div title={label as string}>{children}</div> },
  "~/components/ui/switch": { Switch: ({ checked, onCheckedChange, ...rest }: Any) => <button role="switch" aria-checked={checked as boolean} aria-label={rest["aria-label"] as string} onClick={() => (onCheckedChange as (on: boolean) => void)(!checked)} /> },
  "~/components/ui/toggle-group": {
    ToggleGroup: ({ children, value, onValueChange }: Any) => <Radios value={{ value: (value as string[])[0]!, pick: (one) => (onValueChange as (next: string[]) => void)([one]) }}>{children}</Radios>,
    ToggleGroupItem: ({ children, value }: Any) => {
      const group = React.useContext(Radios);
      return <button data-size={value as string} aria-pressed={group.value === value} onClick={() => group.pick(value as string)}>{children}</button>;
    },
  },
  "~/components/ui/toast": { toastManager: { add: toast } },
  "~/composerDraftStore": { useComposerDraftStore: { getState: () => store } },
};
const nothing = new Proxy({}, { get: (_, key) => (key === "__esModule" ? true : () => null), ownKeys: () => [] });
const code = ts.transpileModule(readFileSync(join(__dirname, "../src/t3-overrides/apps/web/src/components/chat/ComposerModelEffort.tsx"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const made = { exports: {} as { DpModelAndEffort: React.ComponentType<Any>; useDpModels: (threadId: string | null, provider: string) => { models: unknown; said: unknown } } };
new Function("require", "module", "exports", code)((name: string) => modules[name] ?? nothing, made, made.exports);
const { DpModelAndEffort, useDpModels } = made.exports;

const offered = (id: string, name: string, more: Partial<model.Offered> = {}): model.Offered => ({ model: id, name, levels: ["low", "medium", "high"], usual: "medium", switches: [], ...more });
const FABLE = offered("claude-fable-5-2", "Fable 5.2", { switches: ["fast"] });
const models = {
  own: [offered("claude-opus-5-6", "Opus 5.6"), FABLE],
  proxy: [],
  older: [offered("claude-opus-4-8", "Opus 4.8")],
  searchFrom: 9,
  words: { model: "Model", modelHint: "Next turns", modelLater: "Next message", olderModels: "Older models", searchModels: "Search", noModel: "None", proxyModels: "Yours", effort: "Effort", effortHint: "Hard, next turns", effortLater: "Hard, next message", efforts: { low: "Low", medium: "Medium", high: "High" }, switches: { fast: { name: "Fast", does: "Faster" }, ultracode: { name: "Ultracode", does: "Many" }, contextWindow: { name: "Context window", does: "How much" } }, failed: "Not changed" },
} satisfies model.Models;

let root: Root;
let host: HTMLElement;
let answer: string | null;
const pickModel = vi.fn(() => Promise.resolve(answer));
const onDraftModel = vi.fn();
const traits = { provider: "claudeAgent", instanceId: "i", model: "claude-fable-5-2", draftId: "d-1", modelOptions: [{ id: "effort", value: "high" }, { id: "fastMode", value: true }] };
const draw = (props: Any = {}) =>
  React.act(async () => root.render(<DpModelAndEffort models={models} said={null} threadId={null} traits={null} model="" name="" onDraftModel={onDraftModel} size="sm" align="end" disabled={false} held={false} open onOpenChange={() => {}} {...props} />));
const labels = () => [...host.querySelectorAll("button[aria-label]:not([role])")].map((one) => one.getAttribute("aria-label"));
const press = (at: string) => React.act(async () => void host.querySelector<HTMLElement>(at)!.click());
const row = (name: string) => [...host.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((one) => one.textContent === name);

beforeEach(() => {
  answer = null;
  (window as { __dpBridge?: unknown }).__dpBridge = { subscribe: () => () => {}, models: () => models, modelOf: (id: string) => (id === "t" ? FABLE : null), pickModel };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await React.act(async () => root.unmount());
  document.body.replaceChildren();
  delete (window as { __dpBridge?: unknown }).__dpBridge;
  vi.clearAllMocks();
});

it("says the model and the effort of a chat with a card as the app does, and hands the app each pick", async () => {
  await draw({ said: { ...FABLE, effort: "high", fast: true }, threadId: "t" });
  expect(labels()).toEqual(["Model: Fable 5.2", "Effort: High, Fast"]);
  expect(host.textContent).toContain("Next turns");
  await React.act(async () => row("Opus 5.6")!.click());
  await press('[role="switch"][aria-label="Fast"]');
  await press("[data-stops]");
  expect(pickModel.mock.calls).toEqual([["t", { model: "claude-opus-5-6" }], ["t", { fast: false }], ["t", { effort: "low" }]]);
  expect(onDraftModel).not.toHaveBeenCalled();
  expect(store.setProviderModelOptions).not.toHaveBeenCalled();
});

it("says why a pick was not made", async () => {
  answer = "Not changed";
  await draw({ said: { ...FABLE, effort: "high" }, threadId: "t" });
  await press('[role="switch"]');
  expect(toast).toHaveBeenCalledWith({ type: "error", title: "Not changed" });
});

it("says a pick counts from the next message while the chat works", async () => {
  await draw({ said: { ...FABLE, effort: "high", works: true }, threadId: "t" });
  expect(host.textContent).toContain("Next message");
  expect(host.textContent).toContain("Hard, next message");
});

it("reads and writes the page's own draft for a chat not started yet, and drops nothing of it", async () => {
  await draw({ traits, model: "claude-fable-5-2", name: "Claude Fable 5.2" });
  expect(labels()).toEqual(["Model: Fable 5.2", "Effort: High, Fast"]);
  await React.act(async () => row("Opus 5.6")!.click());
  expect(onDraftModel).toHaveBeenCalledWith("claude-opus-5-6");
  await press("[data-stops]");
  expect(store.setProviderModelOptions).toHaveBeenCalledWith("d-1", "claudeAgent", [{ id: "fastMode", value: true }, { id: "effort", value: "low" }], { instanceId: "i", model: "claude-fable-5-2", persistSticky: true });
  expect(pickModel).not.toHaveBeenCalled();
});

it("folds the older models behind their row, unless the one in use is among them", async () => {
  await draw({ said: { ...FABLE, effort: "high" }, threadId: "t" });
  expect(row("Opus 4.8")).toBeUndefined();
  await press("[data-older-models]");
  expect(row("Opus 4.8")).toBeDefined();
  await draw({ key: "other", said: { ...models.older[0], effort: "high" }, threadId: "t" });
  expect(row("Opus 4.8")!.getAttribute("aria-checked")).toBe("true");
});

it("leaves the page's own button until the app said its list, and to a provider that is not Claude", async () => {
  const seen: unknown[] = [];
  const Look = ({ provider }: { provider: string }) => (seen.push(useDpModels("t", provider)), null);
  await React.act(async () => root.render(<><Look provider="claudeAgent" /><Look provider="codex" /></>));
  expect(seen.slice(0, 2)).toEqual([{ models, said: FABLE }, { models: null, said: FABLE }]);
  delete (window as { __dpBridge?: unknown }).__dpBridge;
  seen.length = 0;
  await React.act(async () => root.render(<Look key="alone" provider="claudeAgent" />));
  expect(seen[0]).toEqual({ models: null, said: null });
});

it("offers the context window where the model has a choice, and hands the app the pick, or the draft", async () => {
  const windows = [{ id: "200k", name: "200k", usual: true as const }, { id: "1m", name: "1M" }];
  const older = offered("claude-opus-4-6", "Opus 4.6", { windows });
  const marked = () => host.querySelector('[data-size][aria-pressed="true"]')?.textContent;
  await draw({ said: { ...FABLE, effort: "high" }, threadId: "t" });
  expect(host.querySelector("[data-size]")).toBeNull();
  await draw({ said: { ...older, effort: "high", contextWindow: "200k" }, threadId: "t" });
  expect(marked()).toBe("200k");
  await press('[data-size="1m"]');
  expect(pickModel).toHaveBeenCalledExactlyOnceWith("t", { contextWindow: "1m" });
  const draft = { ...traits, model: older.model, modelOptions: [{ id: "effort", value: "high" }] };
  await draw({ models: { ...models, older: [older] }, traits: draft, model: older.model, name: older.name });
  expect(marked()).toBe("200k");
  await press('[data-size="1m"]');
  expect(store.setProviderModelOptions.mock.lastCall![2]).toEqual([{ id: "effort", value: "high" }, { id: "contextWindow", value: "1m" }]);
  await draw({ models: { ...models, older: [older] }, traits: { ...draft, modelOptions: [{ id: "contextWindow", value: "1m" }] }, model: older.model, name: older.name });
  expect(marked()).toBe("1M");
});
