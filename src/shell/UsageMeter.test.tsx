// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentsStore } from "@/agents/agentsStore";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { codexUsageStore } from "@/usage/codexUsage";
import { geminiUsageStore } from "@/usage/geminiUsage";
import { usageStore } from "@/usage/usageStore";
import { UsageMeter } from "./UsageMeter";
import { tabTo } from "@/components/ui/tabTo";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STATUS = {
  session_id: "s1",
  model: { id: "claude-haiku-5-5", display_name: "Haiku 5.5" },
  cost: { total_api_duration_ms: 95_000, total_cost_usd: 0.00738, total_duration_ms: 3_900_000, total_lines_added: 12, total_lines_removed: 3 },
  context_window: { total_input_tokens: 67_785, total_output_tokens: 4_200, used_percentage: 7 },
  rate_limits: { five_hour: { resets_at: 4102444800, used_percentage: 29 }, seven_day: { resets_at: 4102531200, used_percentage: 93 } },
  prompt_cache: { warm: true, hit_ratio: 0.48, expires_at: 4102444800, ttl: "1h" },
};

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  mockIPC(() => undefined);
  usageStore.setState({ sessions: {}, accountLimits: {}, nodeAccounts: {} });
  codexUsageStore.setState({ plan: null, threads: {} });
  geminiUsageStore.setState({ sessions: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true });
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<UsageMeter />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.replaceChildren();
});

const meter = () => host.querySelector<HTMLButtonElement>("[data-usage]")!;
const hint = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;

it("is not drawn until a Claude session has sent figures, whatever is running or missing", async () => {
  mockIPC((cmd) => (cmd === "diagnostics" ? { gitBash: null } : undefined));
  expect(meter()).toBeNull();
  await act(async () => terminalStatusStore.getState().set("batman", { state: "running" }));
  expect(meter()).toBeNull();
  expect(host.textContent).toBe("");
});

it("is not drawn on a PC without a CLI whose usage it reads, figures or not", async () => {
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: STATUS }, 1_000));
  expect(meter()).not.toBeNull();
  await act(async () => agentsStore.setState({ agents: [{ id: "claude", available: false }, { id: "opencode", available: true }] }));
  expect(meter()).toBeNull();
  await act(async () => agentsStore.setState({ agents: [], loaded: false }));
  expect(meter()).toBeNull();
});

it("draws Codex's plan windows under its own name, where Codex is installed and has reported them", async () => {
  await act(async () => agentsStore.setState({ agents: [{ id: "claude", available: false }, { id: "codex", available: true }], loaded: true }));
  expect(meter()).toBeNull();
  await act(async () =>
    codexUsageStore.getState().apply(
      {
        nodeId: "n1",
        sessionId: "t1",
        planType: "plus",
        primary: { usedPercent: 12.5, windowMinutes: 300, resetsAt: null },
        secondary: { usedPercent: 40, windowMinutes: 10080, resetsAt: null },
        tokens: { input: 900, cachedInput: 0, output: 100, reasoning: 0, total: 1000 },
        contextWindow: null,
      },
      1_000,
    ),
  );
  expect(meter()).not.toBeNull();
  expect(meter().textContent).toMatch(/Codex/);
  expect(meter().textContent).toMatch(/5 hours\s*13\s*%/);
  expect(meter().textContent).toMatch(/Week\s*40\s*%/);
  // Claude's are not there: it is not installed, and sent nothing.
  expect(meter().textContent).not.toMatch(/Claude/);
});

it("shows what Gemini's conversations used, in tokens and with no bar: it exposes no plan windows", async () => {
  await act(async () => agentsStore.setState({ agents: [{ id: "claude", available: false }, { id: "gemini", available: true }], loaded: true }));
  expect(meter()).toBeNull();
  await act(async () =>
    geminiUsageStore.getState().apply({ nodeId: "n1", sessionId: "s1", tokens: { input: 900, output: 100, cached: 0, thoughts: 0, tool: 0, total: 1000 }, model: "gemini-3-pro" }, 1_000),
  );
  expect(meter().textContent).toBe("Gemini usage");
  expect(meter().querySelector("[data-tone]")).toBeNull();
  await act(async () => meter().click());
  const detail = document.querySelector("[data-usage-detail]")!;
  expect(detail.textContent).toMatch(/Gemini tokens\s*Tokens this run\s*1[.,\s\u202f]?0{3}|Gemini tokens[\s\S]*Tokens this run/);
});

it("names its source, in the title bar and in its hint", async () => {
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: STATUS }, 1_000));
  expect(meter().textContent).toMatch(/^Claude/);
  expect(meter().hasAttribute("title"), "a hint, not a native title").toBe(false);
  await act(async () => tabTo(meter()));
  expect(hint()).toContain("Claude plan");
});

it("keeps a session's use reachable without plan limits, in one line where the limits would be", async () => {
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: { ...STATUS, rate_limits: undefined } }, 1_000));
  expect(meter().textContent).toBe("Claude usage");
  await act(async () => meter().click());
  const detail = document.querySelector("[data-usage-detail]")!;
  expect(detail.querySelector("[data-no-limits]")!.textContent).toBe("Claude has not sent its plan limits");
  expect(detail.textContent).toContain("Total cost");
  for (const row of ["Session (5 h)", "Week (all models)", "Week (Fable)"]) expect(detail.textContent).not.toContain(row);
});

it("shows the session's and the week's use of the plan in the title bar, then the detail on a click", async () => {
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: STATUS }, 1_000));
  expect(meter().textContent).toContain("Session 29%");
  expect(meter().textContent).toContain("Week 93%");
  expect(meter().querySelector('[data-tone="over"]')).not.toBeNull();
  await act(async () => meter().click());
  const detail = document.querySelector("[data-usage-detail]")!.textContent!;
  for (const piece of ["Session (5 h)", "Week (all models)", "Week (Fable)", "Total cost", "$0.0074", "API time", "1 min", "Elapsed time", "1 h 05", "+12", "−3", "Haiku 5.5", "67.8 k", "CO₂", "Batman", "warm", "48%"]) {
    expect(detail).toContain(piece);
  }
});

it("shows the new account's use after a /login in an agent, though it is lower and resets earlier", async () => {
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: STATUS, account: "old" }, 1_000));
  expect(meter().textContent).toContain("Session 29%");
  const login = { ...STATUS, rate_limits: { five_hour: { resets_at: 4102441200, used_percentage: 4 }, seven_day: { resets_at: 4102500000, used_percentage: 12 } } };
  // The status line drawn right after the /login still carries the old account's limits: the meter waits.
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: STATUS, account: "new" }, 2_000));
  expect(meter().textContent).not.toContain("29%");
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: login, account: "new" }, 3_000));
  expect(meter().textContent).toContain("Session 4%");
  expect(meter().textContent).toContain("Week 12%");
});

it("opens the 30-day tokens from the detail, and comes back to it", async () => {
  mockIPC((cmd) => (cmd === "token_usage" ? { days: [], sessions: [], models: [], filesScanned: 0, truncated: false } : undefined));
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: STATUS }, 1_000));
  await act(async () => meter().click());
  const link = [...document.querySelectorAll<HTMLButtonElement>("[data-usage-detail] button")].find((b) => b.textContent?.includes("Tokens over 30 days"))!;
  await act(async () => link.click());
  expect(document.querySelector("[data-tokens]")).not.toBeNull();
  expect(document.querySelector("[data-usage-detail]")).toBeNull();
  // The link is gone: the keyboard is on Back, not on the page behind the popover.
  expect(document.activeElement).toBe(document.querySelector('[data-tokens] [aria-label="Usage"]'));
  await act(async () => document.querySelector<HTMLButtonElement>('[data-tokens] [aria-label="Usage"]')!.click());
  expect(document.querySelector("[data-usage-detail]")).not.toBeNull();
  // Back gives it to the link that opened the tokens.
  expect(document.activeElement).toBe(document.querySelector("[data-tokens-link]"));
});

it("says why the Fable week is missing and where CO₂ comes from in words, not in native titles", async () => {
  await act(async () => usageStore.getState().apply({ nodeId: "batman", status: STATUS }, 1_000));
  await act(async () => meter().click());
  const detail = document.querySelector<HTMLElement>("[data-usage-detail]")!;
  expect(detail.querySelector("[title]")).toBeNull();
  expect(detail.querySelector("[data-not-sent-why]")!.textContent).toContain("/usage");
  expect(detail.querySelector("[data-co2-source]")!.textContent).toContain("Estimate");
});
