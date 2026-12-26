// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { accountsStore } from "@/accounts/store";
import { agentsStore } from "@/agents/agentsStore";
import { installPresetPlugin } from "@/agentPresets/installPlugin";
import { answerConfirm } from "@/components/confirm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { projectsStore } from "@/store/projects";
import type { AvailablePlugin, InstalledPlugin, PluginAction, PluginResult, PluginsList } from "./ipc";
import PluginsSection from "./PluginsSection";
import { resetStaleAgents } from "./pluginRestart";
import { usePlugins } from "./pluginsStore";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agentPresets/installPlugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agentPresets/installPlugin")>()),
  installPresetPlugin: vi.fn(async () => "t1"),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CAN = { switchHere: true, switchEverywhere: true, update: true, remove: true };
const plugin = (id: string, patch: Partial<InstalledPlugin> = {}): InstalledPlugin => ({
  id,
  name: id.split("@")[0],
  marketplace: id.split("@")[1],
  group: "here",
  on: true,
  decidedBy: "everywhere",
  onEverywhere: true,
  installs: ["everywhere"],
  otherProjects: [],
  brings: [],
  dataBytes: 0,
  hasOptions: false,
  can: CAN,
  ...patch,
});
/** Codex installs and removes, and has no command for more. */
const CODEX_CAN = { switchHere: false, switchEverywhere: false, update: false, remove: true };
const offered: AvailablePlugin = { id: "review@tools", name: "review", marketplace: "tools", description: "<b>Reviews</b> a diff", source: "https://example.com/review", installs: 1_300_000 };

let host: HTMLDivElement;
let root: Root;
let list: PluginsList;
let listError: unknown;
let answer: (action: PluginAction, cli: string) => PluginResult | Promise<PluginResult>;
/** What Codex has, and offers. */
let codex: PluginsList;
let codexOffers: AvailablePlugin[];
let runs: { cli: string; action: PluginAction; projectId: string | null; configDir: string | null }[];
let searches: { query: string; marketplace: string | null }[];

beforeEach(() => {
  runs = [];
  searches = [];
  listError = undefined;
  answer = () => ({ status: "done" });
  codex = { plugins: [plugin("browser@bundled", { can: CODEX_CAN })], marketplaces: [] };
  codexOffers = [];
  list = {
    plugins: [
      plugin("stripe@tools", {
        version: "0.11",
        description: "Payments",
        brings: [
          { kind: "skills", items: [{ name: "pay", description: "Takes a payment" }, { name: "refund" }] },
          { kind: "servers", items: [{ name: "stripe" }] },
        ],
      }),
      plugin("notion@tools", { on: false, onEverywhere: false }),
      plugin("caveman@caveman", { group: "elsewhere", on: false, decidedBy: undefined, onEverywhere: undefined, installs: [], otherProjects: ["D:/Projects/api"], can: { switchHere: false, switchEverywhere: false, update: false, remove: false } }),
      plugin("verbs@builtin", { name: "Spinner verbs", group: "builtIn", description: "The words beside the spinner", can: { switchHere: false, switchEverywhere: true, update: false, remove: false } }),
    ],
    marketplaces: [
      { name: "tools", source: "acme/tools", url: "https://github.com/acme/tools", own: true },
      { name: "empty", source: "acme/empty", own: true },
    ],
  };
  mockIPC((command, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (command) {
      case "plugins_list":
        if (listError) throw listError;
        return structuredClone(a.cli === "codex" ? codex : list);
      case "plugins_search":
        if (a.cli === "codex") return { plugins: codexOffers, total: codexOffers.length };
        searches.push({ query: String(a.query), marketplace: a.marketplace as string | null });
        return { plugins: a.query === "nothing" ? [] : [offered], total: a.query === "nothing" ? 0 : 5986 };
      case "plugins_run":
        runs.push({ cli: a.cli as string, action: a.action as PluginAction, projectId: a.projectId as string | null, configDir: a.configDir as string | null });
        return answer(a.action as PluginAction, a.cli as string);
      case "accounts_list":
        return { profiles: [], active: null };
      default:
        return undefined;
    }
  });
  agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true });
  accountsStore.setState({ profiles: [], active: null, loaded: true });
  projectsStore.setState({
    projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: "p1",
    view: "project",
  });
  usePlugins.setState({ byPlace: {}, busy: {}, problem: {}, changes: 0 });
  resetStaleAgents();
  vi.mocked(installPresetPlugin).mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  answerConfirm(false);
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
async function show() {
  await act(async () =>
    root.render(
      <>
        <PluginsSection />
        <ConfirmDialog />
      </>,
    ),
  );
  await settle();
  await settle();
}
const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
async function click(target: string | Element | null | undefined) {
  const element = typeof target === "string" ? $(target) : target;
  if (!element) throw new Error(`nothing to click: ${String(target)}`);
  await act(async () => (element as HTMLElement).click());
  await settle();
}
async function type(selector: string, value: string) {
  const field = $<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 230)));
  await settle();
}
const switchOf = (place: "here" | "everywhere") => $<HTMLButtonElement>(`[data-switch="${place}"] [role="switch"]`);

describe("the Library's Plugins", () => {
  it("lists what is on here first, with what each brings, and shows the first one's page; what comes with the CLI is last", async () => {
    await show();
    expect(all("[data-kit-group]").map((el) => el.dataset.kitGroup).filter((id) => !id!.startsWith("available"))).toEqual(["on", "off", "elsewhere", "builtIn"]);
    expect($('[data-plugin-row="stripe@tools"]')?.textContent).toContain("2 skills · 1 MCP server");
    expect($('[data-plugin-page="stripe@tools"]')).not.toBeNull();
    expect($('[data-brings="skills"]')?.textContent).toContain("refund");
    expect($('[data-kit-group="builtIn"] [data-plugin-row="verbs@builtin"]')).not.toBeNull();
  });

  it("shows what is installed, or what can be, alone; a plugin that is here is not offered again", async () => {
    await show();
    await click('[data-kit-scope="installed"]');
    expect(all("[data-found]")).toEqual([]);
    expect(all("[data-plugin-row]").length).toBeGreaterThan(0);
    await click('[data-kit-scope="available"]');
    expect(all("[data-plugin-row]")).toEqual([]);
    expect(all("[data-found]").map((el) => el.dataset.found)).toContain("review@tools");
    expect(all("[data-found]").map((el) => el.dataset.found)).not.toContain("stripe@tools");
  });

  it("turns a plugin off for this project alone, or for every project, never both", async () => {
    await show();
    await click(switchOf("here"));
    expect(runs.map((run) => run.action)).toEqual([{ do: "switch", id: "stripe@tools", on: false, place: "here" }]);
    expect(runs[0].projectId).toBe("p1");
    await click(switchOf("everywhere"));
    expect(runs[1].action).toEqual({ do: "switch", id: "stripe@tools", on: false, place: "everywhere" });
  });

  it("shows the switch where it was put while the CLI writes it, and takes no other change meanwhile", async () => {
    let end: (result: PluginResult) => void = () => {};
    answer = () => new Promise((resolve) => (end = resolve));
    await show();
    await click(switchOf("here"));
    expect(switchOf("here")?.getAttribute("aria-checked")).toBe("false");
    expect(switchOf("here")?.getAttribute("aria-busy")).toBe("true");
    expect($<HTMLButtonElement>("[data-plugin-update]")?.disabled).toBe(true);
    await click(switchOf("everywhere"));
    expect(runs).toHaveLength(1);
    await act(async () => end({ status: "failed", reason: "other", message: "no" }));
    await settle();
    // Refused: back to what the CLI says holds.
    expect(switchOf("here")?.getAttribute("aria-checked")).toBe("true");
  });

  it("says that a choice made for one project stays, and offers no way back", async () => {
    await show();
    expect($("[data-choice-stays]")?.textContent).toBe("Once set here, the choice stays for this project");
  });

  it("says who decides when it is the project's shared settings", async () => {
    list.plugins[0] = plugin("stripe@tools", { decidedBy: "shared" });
    await show();
    expect($('[data-switch="here"]')?.textContent).toContain("shared settings");
  });

  it("removes only once asked, saying what goes, and can keep the saved data", async () => {
    list.plugins[0] = plugin("stripe@tools", { installs: ["everywhere", "shared"], dataBytes: 2048, hasOptions: true });
    await show();
    await click("[data-plugin-remove]");
    expect(runs).toHaveLength(0);
    const dialog = $("[data-remove-plugin]")!;
    expect(dialog.textContent).toContain("every project");
    expect(dialog.textContent).toContain("shared settings");
    expect(dialog.textContent).toContain("2 KB");
    await click("[data-keep-data]");
    await click("[data-confirm-remove]");
    expect(runs.map((run) => run.action)).toEqual([{ do: "remove", id: "stripe@tools", places: ["everywhere", "shared"], keepData: true }]);
  });

  it("says why a change failed on the plugin's page, with the way to try again", async () => {
    answer = () => ({ status: "failed", reason: "offline", message: "Could not resolve host: github.com" });
    await show();
    await click("[data-plugin-update]");
    const problem = $('[data-problem="error"]')!;
    expect(problem.textContent).toContain("Could not update stripe");
    expect(problem.textContent).toContain("Could not resolve host");
    await click(problem.querySelector("button"));
    expect(runs.map((run) => run.action.do)).toEqual(["update", "update"]);
  });

  it("finds a plugin, names where it comes from, and installs it only from its own page", async () => {
    answer = (action) => {
      if (action.do === "install") list.plugins.push(plugin("review@tools", { installs: ["here"] }));
      return { status: "done", unsetOptions: 1 };
    };
    await show();
    await click("[data-add-plugin]");
    await type("[data-kit-search]", "review");
    expect(searches[searches.length - 1]).toEqual({ query: "review", marketplace: null });
    // A marketplace's text is text: its markup is shown, never drawn.
    expect($("[data-found]")?.textContent).toContain("<b>Reviews</b>");
    await click("[data-found]");
    expect(runs).toHaveLength(0);
    const page = $('[data-found-page="review@tools"]')!;
    expect(page.textContent).toContain("https://example.com/review");
    expect(page.textContent).toContain("tools");
    await click("[data-install]");
    expect(runs.map((run) => run.action)).toEqual([{ do: "install", id: "review@tools", place: "everywhere" }]);
    // Installed: its own page takes over.
    expect($('[data-plugin-page="review@tools"]')).not.toBeNull();
  });

  it("keeps the search and its results beside the one that is read", async () => {
    await show();
    await type("[data-kit-search]", "review");
    await click("[data-found]");
    expect($('[data-found-page="review@tools"]')).not.toBeNull();
    expect($<HTMLInputElement>("[data-kit-search]")?.value).toBe("review");
    expect($("[data-found]")?.getAttribute("aria-current")).toBe("true");
  });

  it("shows the command of a plugin that installs by one, and runs it only in a terminal", async () => {
    answer = () => ({ status: "needsTerminal", command: "curl example.com/install.sh" });
    await show();
    await click("[data-add-plugin]");
    await click("[data-found]");
    await click("[data-install]");
    expect($("[data-install-command]")?.textContent).toBe("curl example.com/install.sh");
    expect($("[data-install]")).toBeNull();
    expect(installPresetPlugin).not.toHaveBeenCalled();
    await click("[data-to-terminal]");
    expect(installPresetPlugin).toHaveBeenCalledWith("review@tools", "install");
  });

  it("offers one that only another project has to this one", async () => {
    await show();
    await click('[data-plugin-row="caveman@caveman"]');
    expect($('[data-plugin-state="elsewhere"]')?.textContent).toContain("Installed for api, not for this one");
    await click("[data-install]");
    expect(runs[0].action).toEqual({ do: "install", id: "caveman@caveman", place: "everywhere" });
  });

  it("adds a marketplace from what was typed, and keeps it there when refused", async () => {
    answer = () => ({ status: "failed", reason: "notFound", message: "Repository not found" });
    await show();
    await click("[data-marketplaces-row]");
    await type("[data-marketplace-source]", "  acme/nope ");
    await click("[data-marketplace-add]");
    expect(runs[0].action).toEqual({ do: "addMarketplace", source: "acme/nope" });
    expect($('[data-problem="error"]')?.textContent).toContain("Repository not found");
    expect($<HTMLInputElement>("[data-marketplace-source]")?.value).toContain("acme/nope");
  });

  it("names the plugins that go with a marketplace before removing it", async () => {
    await show();
    await click("[data-marketplaces-row]");
    await click('[data-marketplace="tools"] [data-marketplace-remove]');
    const dialog = $('[role="dialog"]')!;
    expect(dialog.textContent).toContain("2 plugins from it go too, in every project");
    expect(dialog.textContent).toContain("stripe, notion");
    expect(runs).toHaveLength(0);
    await act(async () => answerConfirm(true));
    await settle();
    expect(runs.map((run) => run.action)).toEqual([{ do: "removeMarketplace", name: "tools" }]);
  });

  it("says what a plugin is when there is none, and where they come from without a marketplace", async () => {
    list = { plugins: [], marketplaces: [] };
    await show();
    expect($("[data-plugins-empty]")).not.toBeNull();
    expect($("[data-no-marketplace]")?.textContent).toContain("add one to see what it offers");
    // Said once: no second "None yet" under it.
    expect($("[data-kit-nothing]")).toBeNull();
    expect(searches).toHaveLength(0);
  });

  it("tells a CLI too old from one that would not answer", async () => {
    listError = { kind: "toolsUnavailable", message: "unknown command 'plugin'" };
    await show();
    expect($('[data-problem="error"]')?.textContent).toContain("too old");
    listError = undefined;
    await click($('[data-problem="error"] button'));
    expect($('[data-plugin-page="stripe@tools"]')).not.toBeNull();
  });

  it("says so when no CLI here has plugins", async () => {
    agentsStore.setState({ agents: [{ id: "gemini", available: true }], loaded: true });
    await show();
    expect($("[data-plugins-no-cli]")).not.toBeNull();
  });

  describe("with two tools", () => {
    const TOOLS = { name: "tools", source: "acme/Tools/", own: true };
    beforeEach(() => {
      agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "codex", available: true }], loaded: true });
      codex = { plugins: [plugin("stripe@tools", { version: "0.10", can: CODEX_CAN })], marketplaces: [TOOLS] };
    });
    const did = () => runs.map((run) => [run.cli, run.action.do]);
    const openAdvanced = () => click("[data-per-tool] [data-kit-fold]");

    it("shows a plugin both have as one row, no list of a tool's own beside it", async () => {
      codex.plugins.push(plugin("browser@bundled", { can: CODEX_CAN }));
      await show();
      expect(all('[data-plugin-row="stripe@tools"]')).toHaveLength(1);
      // One only Codex has stands in the same groups; its state shows alone, as it cannot be switched.
      await click('[data-kit-group="on"] [data-plugin-row="browser@bundled"]');
      expect($('[data-plugin-page="browser@bundled"]')).not.toBeNull();
      expect($('[data-plugin-page="browser@bundled"] [role="switch"]')).toBeNull();
      expect($('[data-plugin-state="on"]')).not.toBeNull();
      expect($("[data-per-tool]")).toBeNull();
    });

    it("keeps apart two plugins that share a name and come from different places", async () => {
      codex.marketplaces = [{ ...TOOLS, source: "someone/else" }];
      await show();
      expect(all('[data-plugin-row="stripe@tools"]')).toHaveLength(2);
    });

    it("says each tool's version and state under Advanced, folded", async () => {
      await show();
      expect($("[data-tool]")).toBeNull();
      await openAdvanced();
      expect($('[data-tool="claude"]')?.textContent).toContain("On · 0.11");
      expect($('[data-tool="codex"]')?.textContent).toContain("On · 0.10");
    });

    it("switches where it can, and says in the list and on the page that the other did not follow", async () => {
      answer = (action) => {
        if (action.do === "switch") Object.assign(list.plugins[0], { on: false, onEverywhere: false });
        return { status: "done" };
      };
      await show();
      expect($("[data-tool-keeps]")).toBeNull();
      await click(switchOf("everywhere"));
      expect(did()).toEqual([["claude", "switch"]]);
      expect($('[data-kit-group="off"] [data-plugin-row="stripe@tools"]')?.textContent).toContain("On in Codex");
      expect($('[data-tool-keeps="codex"]')?.textContent).toBe("Still on in Codex, which has no command to switch it");
    });

    it("removes from both after one question that names both, and keeps the row with why when one fails", async () => {
      answer = (_action, cli) => {
        if (cli === "codex") return { status: "failed", reason: "other", message: "config.toml is locked" };
        list.plugins.shift();
        return { status: "done" };
      };
      await show();
      await click("[data-plugin-remove]");
      const dialog = $("[data-remove-plugin]")!;
      expect(dialog.textContent).toContain("Remove stripe from Claude, Codex?");
      expect(dialog.textContent).toContain("Codex: It goes from every project");
      expect(runs).toEqual([]);
      await click("[data-confirm-remove]");
      expect(did()).toEqual([["claude", "remove"], ["codex", "remove"]]);
      expect($('[data-plugin-page="stripe@tools"]')).not.toBeNull();
      expect($('[data-problem="error"]')?.textContent).toContain("Could not remove stripe");
      expect($('[data-problem="error"]')?.textContent).toContain("config.toml is locked");
    });

    it("names the tool a change failed in while several have it", async () => {
      answer = (_action, cli) => (cli === "codex" ? { status: "failed", reason: "other", message: "locked" } : { status: "failed", reason: "offline", message: "no route" });
      await show();
      await click("[data-plugin-remove]");
      await click("[data-confirm-remove]");
      expect(all('[data-problem="error"]').map((el) => el.textContent).join("\n")).toMatch(/Could not remove stripe in Claude[\s\S]*Could not remove stripe in Codex/);
    });

    it("removes from one alone under Advanced, asked about first", async () => {
      await show();
      await openAdvanced();
      await click('[data-tool-remove="codex"]');
      expect($("[data-remove-plugin]")?.textContent).toContain("Remove stripe from Codex?");
      await click("[data-confirm-remove]");
      expect(did()).toEqual([["codex", "remove"]]);
    });

    it("shows one on offer to both once, and one press installs it in both", async () => {
      codexOffers = [{ ...offered }];
      await show();
      expect(all('[data-found="review@tools"]')).toHaveLength(1);
      await click("[data-found]");
      expect($("[data-install-tools]")?.textContent).toBe("Installs in Claude, Codex");
      await click("[data-install]");
      expect(runs.map((run) => [run.cli, run.action])).toEqual([
        ["claude", { do: "install", id: "review@tools", place: "everywhere" }],
        ["codex", { do: "install", id: "review@tools", place: "everywhere" }],
      ]);
    });

    it("names each tool's source before the install when they differ", async () => {
      codexOffers = [{ ...offered, source: "https://example.com/other" }];
      await show();
      await click("[data-found]");
      expect($('[data-found-from="claude"]')?.textContent).toContain("https://example.com/review");
      expect($('[data-found-from="codex"]')?.textContent).toContain("https://example.com/other");
    });

    it("never widens This project only: Codex, which installs for every project, is left out and said to be", async () => {
      codexOffers = [{ ...offered }];
      await show();
      await click("[data-found]");
      const scrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = () => undefined;
      try {
        await act(async () => {
          $("[data-install-place]")!.focus();
          $("[data-install-place]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });
        const here = all('[role="option"]').find((option) => option.textContent === "This project only")!;
        await act(async () => {
          here.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
          here.click();
        });
      } finally {
        Element.prototype.scrollIntoView = scrollIntoView;
      }
      expect($("[data-install-tools]")?.textContent).toBe("Installs in Claude. Not in Codex, which only installs for every project");
      await click("[data-install]");
      expect(runs.map((run) => [run.cli, (run.action as { place: string }).place])).toEqual([["claude", "here"]]);
    });

    it("offers, under Advanced, the tool that has not got it, and no second row for it", async () => {
      codex.plugins = [];
      codexOffers = [{ ...offered, id: "stripe@tools", name: "stripe" }];
      await show();
      await settle();
      expect($('[data-found="stripe@tools"]')).toBeNull();
      await act(async () => new Promise((resolve) => setTimeout(resolve, 230)));
      await openAdvanced();
      expect($("[data-tool-offer]")?.textContent).toContain("https://example.com/review");
      await click('[data-tool-install="codex"]');
      expect(runs.map((run) => [run.cli, run.action])).toEqual([["codex", { do: "install", id: "stripe@tools", place: "everywhere" }]]);
    });
  });

  it("offers only what holds for every project when none is open", async () => {
    projectsStore.setState({ activeId: null, view: "home" });
    list.plugins = [plugin("stripe@tools", { can: { ...CAN, switchHere: false } })];
    await show();
    expect(switchOf("here")).toBeNull();
    await click(switchOf("everywhere"));
    expect(runs[0]).toMatchObject({ projectId: null, action: { place: "everywhere" } });
  });

  it("acts on the account new agents start with", async () => {
    accountsStore.setState({ profiles: [{ id: "w", name: "Work", configDir: "D:/claude-work" }], active: "w", loaded: true });
    await show();
    expect(document.body.textContent).toContain("Account: Work");
    await click(switchOf("here"));
    expect(runs[0].configDir).toBe("D:/claude-work");
  });
});

describe("asked for by another page", () => {
  it("opens on the installed plugin, and searches by name for one that is not", async () => {
    usePlugins.setState({ asked: { id: "notion@tools", name: "notion" } });
    await show();
    expect($('[data-plugin-page="notion@tools"]')).not.toBeNull();
    await act(async () => usePlugins.setState({ asked: { id: "review@tools", name: "review" } }));
    await settle();
    expect($<HTMLInputElement>("[data-kit-search]")?.value).toBe("review");
    expect(usePlugins.getState().asked).toBeNull();
  });

  it("says where an MCP server for one kind of agent is added", async () => {
    await show();
    expect($("[data-mcp-server-line]")?.textContent).toBe("An MCP server for one kind of agent goes in Presets; to share one, use Shared");
  });
});
