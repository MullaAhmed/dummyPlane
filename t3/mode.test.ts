import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asker, chatModeNamed, modeShown, type ModeWords } from "./mode";

const words: ModeWords = {
  names: { auto: "Auto", edits: "Edit files", asks: "Ask first", plan: "Plan only" },
  does: { auto: ["Runs"], edits: ["Changes"], asks: ["Asks"], plan: ["Plans"] },
  later: "From its next turn",
  then: "{now}, then {next} from its next turn",
  failed: "Could not change its permissions",
  onPc: "On the PC",
};

describe("the page's permissions", () => {
  it("say the mode in force, Plan only too", () => {
    const shown = modeShown({ now: "plan" }, words, false);
    expect(shown.value).toBe("plan");
    expect(shown.options.map((one) => one.label)).toEqual(["Plan only", "Ask first", "Edit files", "Auto"]);
  });

  it("say a looser one as what comes, beside the one in force", () => {
    const shown = modeShown({ now: "asks", next: "auto", later: ["edits", "auto"] }, words, false);
    expect(shown).toMatchObject({ value: "auto", now: "asks" });
    expect(shown.options.find((one) => one.mode === "auto")).toMatchObject({ label: "Ask first, then Auto from its next turn", description: "From its next turn. Runs" });
    expect(shown.options.find((one) => one.mode === "plan")?.description).toBe("Plans");
  });

  it("offer nothing looser in a paired browser", () => {
    expect(modeShown({ now: "edits" }, words, true).options.filter((one) => one.disabledReason).map((one) => one.mode)).toEqual(["auto"]);
  });

  it("read the page's own names, and never full access", () => {
    expect(["approval-required", "auto-accept-edits", "auto", "plan", "asks", "full-access", "x"].map(chatModeNamed)).toEqual(["asks", "edits", "auto", "plan", "asks", null, null]);
  });
});

describe("a pick", () => {
  it("fails at once with no app to hear it, and after a while with no answer", async () => {
    expect(await asker(() => false, 5).ask("t", "asks")).toBe("");
    expect(await asker(() => true, 5).ask("t", "asks")).toBe("");
  });

  it("ends on the app's own answer", async () => {
    const said: { mode: { ask: number } }[] = [];
    const asks = asker((message) => (said.push(message as never), true), 1000);
    const one = asks.ask("t", "asks");
    const two = asks.ask("t", "auto");
    asks.answered({ ask: said[1]!.mode.ask, why: "no" });
    asks.answered({ ask: said[0]!.mode.ask, why: null });
    expect(await Promise.all([one, two])).toEqual([null, "no"]);
  });
});

/** A draft kept by the page (a paired browser keeps them for good) must not change a started chat's mode with a message. */
describe("the page's own draft of a mode", () => {
  const { patches } = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
  const edits = (file: string) => patches[`apps/web/src/components/${file}`]?.edits.map(([, now]) => now).join("\n") ?? "";

  it("is not read, nor sent, for a thread the engine has", () => {
    const view = edits("ChatView.tsx");
    expect(view).toContain("(isServerThread ? null : composerRuntimeMode) ??");
    expect(view).not.toMatch(/setThread(Runtime|Interaction)Mode\(/);
    expect(patches["apps/web/src/components/ChatView.tsx"]?.edits.map(([was]) => was).join("\n")).toMatch(/input\.runtimeMode !== serverThread[\s\S]*input\.interactionMode !== serverThread/);
  });

  it("is not written for one: the pick goes to the app", () => {
    expect(edits("chat/useComposerSelection.ts")).toContain("dpPickMode(");
  });
});
