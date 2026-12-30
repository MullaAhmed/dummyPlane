// What a new chat runs on, in the page (`./newModel.ts`), and the patches that lead there: upstream's modules are not in every
// checkout, so the patches' own lines are read.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { draftMode, optionsUpTo } from "./newMode";
import { AS_STARTED, asStarted, newModels } from "./newModel";

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const made = (file: string) => (patches[`apps/web/src/${file}`]?.edits ?? []).map(([, replace]) => replace).join("\n");

it("shows a new chat on what the app starts one on in its project, the same object until the app says another", () => {
  const models = newModels();
  expect(models.of("api")).toBeNull();
  const said = { api: { slug: "claude-haiku-5-5", name: "Haiku 5.5", effort: "low" }, web: { slug: "kimi-k3", name: "kimi-k3" } };
  expect(models.take(said)).toBe(true);
  const shown = models.of("api");
  expect(shown).toEqual({ instanceId: "claudeAgent", model: "claude-haiku-5-5", options: [{ id: "effort", value: "low" }] });
  expect(models.of("web")).toEqual({ instanceId: "claudeAgent", model: "kimi-k3" });
  expect(models.models().map(({ slug }) => slug)).toEqual(["claude-haiku-5-5", "kimi-k3"]);
  expect(models.take(structuredClone(said))).toBe(false);
  expect(models.of("api")).toBe(shown);
  expect(models.of("other")).toBeNull();
  expect(models.of(null)).toBeNull();
});

it("shows the window that comes with a model's name", () => {
  const models = newModels();
  models.take({ api: { slug: "claude-sonnet-4-6", name: "Sonnet 4.6", effort: "high", contextWindow: "1m" }, web: { slug: "claude-opus-5-6", name: "Opus 5.6", contextWindow: 1 } });
  expect(models.of("api")?.options).toEqual([{ id: "effort", value: "high" }, { id: "contextWindow", value: "1m" }]);
  expect(models.of("web")).not.toHaveProperty("options");
});

it("reads what the app says, and trusts none of it", () => {
  const models = newModels();
  models.take({ a: null, b: "opus", c: { slug: 1, name: "x" }, d: { slug: "", name: "x" } });
  expect(models.models()).toEqual([]);
  models.take(undefined);
  expect(models.of("a")).toBeNull();
});

it("marks a chat nobody picked a model for, as the app reads it", () => {
  expect(asStarted({ instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "effort", value: "high" }] })).toEqual({ instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: AS_STARTED, value: true }] });
  // The gate's own word for it.
  expect(readFileSync(join(__dirname, "../src/engine/clientGate.ts"), "utf8")).toContain(`const AS_STARTED = "${AS_STARTED}";`);
  expect(made("components/chat/useComposerSend.ts")).toContain("modelSelectionExplicit !== true\n        ? dpAsStarted(dpShownSelection)");
});

it("takes no model from another chat: neither the last one picked nor the one on screen", () => {
  expect(made("composerDraftStore.ts")).toContain("const stickyMap = dpNone ? {} : state.stickyModelSelectionByProvider;");
  expect(made("composerDraftStore.ts")).toContain("opts?.explicit !== true) return;");
  expect(made("components/ChatView.tsx")).toContain("useDpNewModel(draftThread?.projectId ?? null)");
});

it("offers Plan only for a new chat first, as the strictest, and shows it as picked", () => {
  const options = [{ mode: "approval-required", label: "Ask first" }, { mode: "auto", label: "Auto" }];
  const plan = { label: "Plan only", description: "Changes nothing" };
  expect(optionsUpTo(options, "approval-required", "Its preset", plan)).toEqual([{ mode: "plan", ...plan }, options[0], { ...options[1], disabledReason: "Its preset" }]);
  expect(optionsUpTo(options, "auto", "", null)).toEqual(options);
  expect([draftMode("approval-required", "plan"), draftMode("auto", "default"), draftMode("auto", undefined)]).toEqual(["plan", "auto", "auto"]);
  expect(made("components/chat/useComposerSend.ts")).toContain("isLocalDraftThread ? activeThread.interactionMode : DEFAULT_INTERACTION_MODE");
});
