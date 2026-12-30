// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { accountsStore } from "@/accounts/store";
import type { EngineLink } from "@/engine/supervisor";
import { usageReadStore } from "@/engine/usageRead";
import { nodesStore } from "@/store/nodes";
import { codexUsageStore } from "@/usage/codexUsage";
import { engineUsageStore, forgetEngineUsage, type EngineReading } from "@/usage/engineUsage";
import { usageStore } from "@/usage/usageStore";
import { priceStore } from "./prices";
import { choosePeriod, forgetSpending } from "./spendingStore";
import { UsageWorkspace } from "./UsagePage";

vi.mock("@excalidraw/excalidraw", () => ({}));

/** The link to an engine that answers what each test says. */
const fake = vi.hoisted(() => {
  const heard = new Set<() => void>();
  return {
    link: { phase: "off" } as unknown,
    calls: [] as [string, Record<string, unknown>][],
    answers: {} as Record<string, (payload: Record<string, unknown>) => unknown>,
    connection: null as unknown,
    wanted: 0,
    retried: 0,
    heard,
    to(link: unknown, connection: unknown = null) {
      fake.link = link;
      fake.connection = connection;
      for (const listener of [...heard]) listener();
    },
  };
});
vi.mock("@/engine/link", () => ({
  engineLink: {
    get link() {
      return fake.link;
    },
    get connection() {
      return fake.connection;
    },
    onChange(listener: () => void) {
      fake.heard.add(listener);
      return () => fake.heard.delete(listener);
    },
    want: () => void (fake.wanted += 1),
    retryNow: () => void (fake.retried += 1),
  },
}));
vi.mock("@/engine/engine", async (real) => ({ ...(await real<typeof import("@/engine/engine")>()), ensureEngine: async () => connection }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const connection = {
  closed: false,
  call: async (tag: string, payload: Record<string, unknown>) => {
    fake.calls.push([tag, payload]);
    return fake.answers[tag]?.(payload) ?? {};
  },
};
const HOUR = 3_600_000;
const today = () => new Date().toLocaleDateString("en-CA");
const summary = (more: Record<string, unknown> = {}) => ({
  readAt: new Date().toISOString(),
  buckets: [
    { day: today(), provider: "claude", model: "claude-opus-5-6", totals: { uncachedInputTokens: 2_000_000, outputTokens: 400_000 }, costUsd: 18.1, records: 4, unpricedRecords: 0 },
    { day: today(), provider: "claude", model: "someone/theirs", totals: { uncachedInputTokens: 1_000 }, costUsd: 0, records: 1, unpricedRecords: 1, unpricedTokens: 1_000 },
  ],
  sources: [{ status: "ok" }],
  pricing: { status: "fresh" },
  ...more,
});
const chats = (windows: Record<string, number>, more: Partial<EngineReading> = {}): EngineReading => ({
  instanceId: "claudeAgent",
  home: "",
  login: null,
  windows: Object.entries(windows).map(([id, usedPercent]) => ({ id, label: id, usedPercent, resetsAt: Date.now() + 3 * HOUR })),
  checkedAt: Date.now(),
  trouble: null,
  ...more,
});

let host: HTMLDivElement;
let root: Root;
let absent = false;

beforeEach(async () => {
  absent = false;
  mockIPC((cmd) => {
    if (cmd === "engine_start" && absent) throw "engine-absent: 0.1.16";
    if (cmd === "token_usage") return { days: [], sessions: [{ sessionId: "s-chat", model: "claude-opus-5-6", counts: { input: 1000, output: 0, cacheRead: 0, cacheWrite: 0 } }], models: [], filesScanned: 1, truncated: false };
    return cmd === "engine_start" ? { url: "", kits: [] } : null;
  });
  Object.assign(fake, { link: { phase: "off" }, connection: null, calls: [], answers: { "server.getUsageSummary": () => summary() }, wanted: 0, retried: 0 });
  usageReadStore.setState({ answer: null });
  usageStore.setState({ sessions: {}, accountLimits: {}, nodeAccounts: {} });
  codexUsageStore.setState({ plan: null, threads: {} });
  accountsStore.setState({ active: null, profiles: [] });
  nodesStore.setState({ nodes: {} });
  forgetEngineUsage();
  forgetSpending();
  priceStore.setState({ prices: null });
  choosePeriod(30);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  clearMocks();
  vi.restoreAllMocks();
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const open = async () => {
  await act(async () => root.render(<UsageWorkspace />));
  await settle();
};
const connect = async () => {
  await act(async () => fake.to({ phase: "connected", generation: 1 } satisfies EngineLink, connection));
  await settle();
};
const read = async (readings: EngineReading[] = [chats({ five_hour: 42, seven_day: 31, seven_day_fable: 18 })]) => {
  usageReadStore.setState({ answer: "allowed" });
  engineUsageStore.setState({ readings });
  await open();
  await connect();
};
const one = (selector: string) => host.querySelector<HTMLElement>(selector);
const text = (selector: string) => one(selector)?.textContent ?? null;
const press = async (selector: string) => {
  await act(async () => one(selector)!.click());
  await settle();
};
const asked = (tag: string) => fake.calls.filter(([name]) => name === tag).map(([, payload]) => payload);

describe("the one question", () => {
  it("is the whole page while nothing is known, and nothing is started, read nor asked before the answer", async () => {
    await open();
    expect(text("[data-empty-pane]")).toContain("Read what your agents used?");
    expect(one("[data-usage-limits]")).toBeNull();
    expect(one("[data-section-actions]")!.textContent).toBe("");
    expect(fake.wanted).toBe(0);
    expect(fake.calls).toEqual([]);
  });

  it("keeps 'Not now' beside it, whose answer holds: the terminals' figures stay, and Allow with them", async () => {
    await open();
    await press("[data-usage-not-now]");
    expect(usageReadStore.getState().answer).toBe("denied");
    expect(localStorage.getItem("dp.usageRead")).toBe("denied");
    expect(text("[data-usage-spending]")).toContain("Not read: you said not now");
    expect(one("[data-usage-not-now]")).toBeNull();
    expect(asked("server.getUsageSummary")).toEqual([]);
    await press("[data-usage-allow]");
    expect(usageReadStore.getState().answer).toBe("allowed");
  });

  it("stands where the spending would, under the limits the terminals already told", async () => {
    await act(async () => codexUsageStore.setState({ plan: { planType: "plus", windows: [{ usedPercent: 74, windowMinutes: 300, resetsAt: null }], at: Date.now() } as never }));
    await open();
    expect(text("[data-usage-limits]")).toContain("5 hours");
    expect(text("[data-usage-spending] [data-usage-ask]")).toContain("Read what your agents used?");
  });

  it("is answered for the engine too, once: every Claude it runs may read, and the page then reads", async () => {
    fake.answers["server.getSettings"] = () => ({ providerInstances: { claudeAgent: { driver: "claudeAgent" }, "dp-1": { driver: "claudeAgent" } } });
    await open();
    await connect();
    await press("[data-usage-allow]");
    expect(asked("server.updateSettings").map((p) => (p.providerInstanceMutation as { instanceId: string; instance: unknown }).instanceId)).toEqual(["claudeAgent", "dp-1"]);
    expect(asked("server.getUsageSummary")).toHaveLength(1);
    expect(one("[data-usage-ask]")).toBeNull();
  });

  it("is taken back in the detail, and what was read goes with it", async () => {
    await read();
    expect(text('[data-stat="cost"]')).toContain("$18.10");
    await press('[data-usage-read] [role="switch"]');
    expect(usageReadStore.getState().answer).toBe("denied");
    expect(one('[data-stat="cost"]')).toBeNull();
    expect(one("[data-plan]"), "the engine's limits").toBeNull();
  });
});

describe("the limits", () => {
  it("name each window, how much of it is used and when it starts again; one nearly reached or reached says so", async () => {
    await read([chats({ five_hour: 100, seven_day: 92, seven_day_fable: 18 })]);
    const rows = [...host.querySelectorAll<HTMLElement>("[data-limit]")].map((row) => row.textContent);
    expect(rows[0]).toMatch(/^Session​?reached · resets .*100% used$/);
    expect(rows[1]).toMatch(/^Week, all modelsnearly reached · resets .*92% used$/);
    expect(rows[2]).toMatch(/^Week, Fableresets .*18% used$/);
    expect(host.textContent).not.toMatch(/\bleft\b|remaining/i);
  });

  it("have a column for each account, by the name the person gave it, and never its address", async () => {
    accountsStore.setState({ active: null, profiles: [{ id: "work", name: "Work", configDir: "D:/claude-work" }] as never });
    await read([chats({ five_hour: 42 }, { login: "me@example.com:" }), chats({ five_hour: 7 }, { instanceId: "dp-1", home: "D:/claude-work", login: "job@example.com:" })]);
    const names = [...host.querySelectorAll("[data-plan] h5")].map((name) => name.textContent);
    expect(names).toHaveLength(2);
    expect(names[1]).toBe("Claude · Work");
    expect(host.textContent).not.toContain("@");
  });

  it("say the age of a reading that is old, and none of a new one", async () => {
    await read([chats({ five_hour: 42 }, { checkedAt: Date.now() - 3 * HOUR })]);
    expect(text("[data-old]")).toBe("read 3 h ago");
    await act(async () => engineUsageStore.setState({ readings: [chats({ five_hour: 43 })] }));
    expect(one("[data-old]")).toBeNull();
  });

  it("tell a sign-in with no plan from limits that could not be read, and both from none known yet", async () => {
    await read([chats({}, { trouble: "noPlan" })]);
    expect(text("[data-usage-limits]")).toContain("Signed in without a plan");
    await act(async () => engineUsageStore.setState({ readings: [chats({}, { trouble: "failed" })] }));
    expect(text("[data-usage-limits]")).toContain("could not be read");
    await act(async () => engineUsageStore.setState({ readings: [] }));
    expect(text("[data-usage-limits]")).toContain("None known yet");
  });
});

describe("the spending", () => {
  it("shows the cost and the tokens of 30 days, a column a day and a row a model, a price that is not known said", async () => {
    await read();
    expect(asked("server.getUsageSummary")[0]).toMatchObject({ untilDay: today(), provisional: true });
    expect(text('[data-stat="cost"]')).toBe("Cost$18.10at API prices; a plan is not billed by it");
    expect(text('[data-stat="tokens"]')).toContain("2.4 M");
    expect(host.querySelectorAll("[data-bar]")).toHaveLength(30);
    expect([...host.querySelectorAll("[data-model]")].map((row) => row.textContent)).toEqual(["Opus 5.6Set price2.4 M$18.10", "someone/theirsSet price1.0 kno price"]);
    expect(text("[data-spending-note]")).toContain("1.0 k tokens whose price is not known");
  });

  it("reads another period when it is chosen, and keeps the one chosen when it is pressed again", async () => {
    await read();
    await press('[data-period="1"]');
    expect(asked("server.getUsageSummary").at(-1)).toMatchObject({ resolution: "hour" });
    expect(host.querySelectorAll("[data-bar]")).toHaveLength(24);
    await press('[data-period="1"]');
    expect(one('[data-period="1"]')!.getAttribute("aria-checked")).toBe("true");
  });

  it("says that nothing was used, in place of an empty chart", async () => {
    fake.answers["server.getUsageSummary"] = () => summary({ buckets: [] });
    await read();
    expect(text("[data-usage-spending]")).toContain("Nothing used in the last 30 days");
    expect(one("[data-chart]")).toBeNull();
  });

  it("reads both anew when the person asks, whatever their age", async () => {
    await read();
    fake.calls = [];
    await press('[aria-label="Read again"]');
    expect(asked("server.getUsageSummary")).toMatchObject([{ awaitRefresh: true }]);
    expect(asked("server.refreshProviders")).toMatchObject([{ limitsOnly: true, instanceId: "claudeAgent", fresh: true }]);
    expect(text("[data-usage-read-at]")).toBe("Read just now");
  });
});

describe("a model's own price", () => {
  /** An engine that keeps the prices it is given, null taking one out. */
  const keeping = (settings: { usagePriceOverrides?: Record<string, unknown>; usageModelAliases?: Record<string, unknown> } = {}) => {
    fake.answers["server.getSettings"] = () => settings;
    fake.answers["server.updateSettings"] = ({ patch }) => {
      for (const [key, change] of Object.entries((patch ?? {}) as Record<string, Record<string, unknown>>)) {
        const next = { ...(settings as Record<string, Record<string, unknown>>)[key], ...change };
        (settings as Record<string, unknown>)[key] = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== null));
      }
      return settings;
    };
  };
  const button = (model: string) => one(`[data-model="${model}"] [data-set-price]`)!;
  const write = (field: string, value: string) =>
    act(async () => {
      const input = document.querySelector<HTMLInputElement>(`[data-price="${field}"]`)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const send = async () => {
    await act(async () => document.querySelector<HTMLFormElement>("[data-price-dialog] form")!.requestSubmit());
    await settle();
  };
  const patches = () => asked("server.updateSettings").flatMap(({ patch }) => (Object.keys(patch as object).length > 0 ? [patch] : []));

  it("is offered on every row: always where no price is known, on hover and focus elsewhere", async () => {
    keeping();
    await read();
    expect(button("someone/theirs").textContent).toBe("Set price");
    expect(button("someone/theirs").className).not.toContain("opacity-0");
    expect(button("Opus 5.6").className.split(/\s+/)).toEqual(expect.arrayContaining(["opacity-0", "group-hover/model:opacity-100", "focus-visible:opacity-100"]));
    expect(button("Opus 5.6").getAttribute("aria-label")).toBe("Set the price of Opus 5.6");
  });

  it("is saved for the model, a blank cache price left to the input's, and everything is counted again", async () => {
    keeping();
    await read();
    await act(async () => button("someone/theirs").click());
    await send();
    expect(document.querySelector("[data-price-dialog] [role=alert]")?.textContent).toContain("Write the input and the output price");
    await write("input", "0,5");
    await write("output", "2");
    fake.calls = [];
    await send();
    expect(patches()).toEqual([{ usagePriceOverrides: { "someone/theirs": { inputCostPerMillionTokens: 0.5, outputCostPerMillionTokens: 2 } } }]);
    expect(asked("server.getUsageSummary")).toMatchObject([{ awaitRefresh: true }]);
    expect(document.querySelector("[data-price-dialog]")).toBeNull();
    expect(button("someone/theirs").textContent).toBe("Your price");
  });

  it("gives way to the known price again", async () => {
    keeping({ usagePriceOverrides: { "claude-opus-5-6": { inputCostPerMillionTokens: 1, outputCostPerMillionTokens: 2 } } });
    await read();
    expect(button("Opus 5.6").textContent).toBe("Your price");
    await act(async () => button("Opus 5.6").click());
    expect(document.querySelector<HTMLInputElement>('[data-price="output"]')!.value).toBe("2");
    await act(async () => document.querySelector<HTMLElement>("[data-price-usual]")!.click());
    await settle();
    expect(patches()).toEqual([{ usagePriceOverrides: { "claude-opus-5-6": null } }]);
    expect(button("Opus 5.6").textContent).toBe("Set price");
  });

  it("may be another model's: that one stays reachable, though its use stands in the other's row", async () => {
    keeping({ usageModelAliases: { "someone/preview": "claude-opus-5-6" } });
    await read();
    expect(text("[data-counted]")).toBe("someone/previewcounted as Opus 5.6Change");
    await press("[data-counted] [data-set-price]");
    expect(document.querySelector<HTMLInputElement>('[data-price="countedAs"]')!.value).toBe("claude-opus-5-6");
    await act(async () => document.querySelector<HTMLElement>("[data-price-usual]")!.click());
    await settle();
    expect(patches()).toEqual([{ usageModelAliases: { "someone/preview": null } }]);
    expect(one("[data-counted]")).toBeNull();
  });

  it("keeps the dialog and what was written when it is not saved", async () => {
    keeping();
    await read();
    fake.answers["server.updateSettings"] = () => {
      throw new Error("no");
    };
    await act(async () => button("someone/theirs").click());
    await write("input", "1");
    await write("output", "2");
    await send();
    expect(document.querySelector<HTMLInputElement>('[data-price="input"]')!.value).toBe("1");
  });
});

describe("the engine", () => {
  it("is started for the page once it may read, and not answering is said, with a way to try again", async () => {
    usageReadStore.setState({ answer: "allowed" });
    await open();
    expect(fake.wanted).toBe(1);
    await act(async () => fake.to({ phase: "waiting", attempt: 2, error: "socket closed" } satisfies EngineLink));
    expect(text("[data-usage-spending]")).toContain("Could not count what was used");
    const again = [...host.querySelectorAll<HTMLButtonElement>("[data-problem] button")].find((button) => button.textContent === "Try again")!;
    await act(async () => again.click());
    expect(fake.retried).toBe(1);
    await connect();
    expect(one("[data-problem]")).toBeNull();
    expect(text('[data-stat="cost"]')).toContain("$18.10");
  });

  it("is never downloaded by the page: not on this PC yet, it says when it comes", async () => {
    absent = true;
    usageReadStore.setState({ answer: "allowed" });
    await open();
    expect(text("[data-usage-spending]")).toContain("comes with your first chat");
    expect(one("[data-problem]")).toBeNull();
    expect(fake.wanted).toBe(0);
  });
});

it("names a chat in the detail by its agent, as a terminal, and reads the disk only once unfolded", async () => {
  const payload = { title: "Robin", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "th-1", sessionId: "s-chat" } };
  await act(async () => nodesStore.setState({ nodes: { n1: { id: "n1", workspaceId: "w1", kind: "terminal", payload } } as never }));
  await read();
  expect(one("[data-by-agent]")).toBeNull();
  await press("[data-usage-detail] h4 button");
  expect(text("[data-agent-row]")).toContain("Robin");
});
