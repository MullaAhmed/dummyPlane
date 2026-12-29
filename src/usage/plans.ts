import { useMemo } from "react";
import { accountsMessages } from "@/accounts/messages";
import { useAccounts } from "@/accounts/store";
import { folderKey } from "@/engine/engine";
import { useUsageRead } from "@/engine/usageRead";
import { useMessages } from "@/i18n";
import type { Profile } from "@/ipc/accounts";
import { sessionOf, useNodes, type NodeRecord } from "@/store/nodes";
import { asLimit, useCodexUsage } from "./codexUsage";
import { useEngineUsage, type EngineReading } from "./engineUsage";
import { lastAccount, type Limit, type Limits, type NodeAccount } from "./usage";
import { useUsage } from "./usageStore";
import type { CodexWindow } from "@/ipc/usage";

/*
 * The one source of the plans' figures, for the title bar's meter, the Usage page and what warns of a limit: the engine's
 * readings (chats) and the terminals' status lines, joined into one figure for each window of each account. The newest
 * reading wins, whoever gave it, and every figure is what is used.
 */

export interface PlanWindow {
  /** Claude Code's name of the window, or a Codex window's length: the same whoever read it. */
  key: string;
  kind: "session" | "week" | "model" | "spend" | "length";
  /** The model of a window of its own ("Fable"). */
  model?: string;
  minutes?: number;
  limit: Limit;
}

/** One account's plan. */
export interface Plan {
  id: string;
  cli: "claude" | "codex";
  /** The account's name, where there are several of its CLI's. */
  name: string | null;
  /** The account new Claude agents start with. */
  active: boolean;
  /** The short window first. */
  windows: PlanWindow[];
  /** The newest reading of any window; 0 when nobody knows when. */
  at: number;
  /** No window: a sign-in with no plan (an API key), or a read that failed. */
  trouble: EngineReading["trouble"];
}

/** What the terminals of one Claude folder say: the limits of the account it is signed in to, and since when it is that one. */
export interface FolderReading {
  /** The app's account of the folder: a profile's id, "" for the PC's own. */
  account: string;
  /** Who it is signed in as, an opaque id ("" when unknown). */
  login: string;
  limits: Limits | null;
  since: number;
}

const ORDER: readonly PlanWindow["kind"][] = ["session", "week", "model", "spend", "length"];
const inOrder = (a: PlanWindow, b: PlanWindow) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.minutes ?? 0) - (b.minutes ?? 0) || a.key.localeCompare(b.key);

const MODEL_WINDOW = /^seven_day_(.+)$/;
const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A window by Claude Code's own name of it; null for one this does not know how to call. */
function named(key: string): Omit<PlanWindow, "limit"> | null {
  if (key === "five_hour") return { key, kind: "session" };
  if (key === "seven_day") return { key, kind: "week" };
  if (key === "monthly_spend") return { key, kind: "spend" };
  const model = MODEL_WINDOW.exec(key)?.[1];
  return model ? { key, kind: "model", model: model.split("_").map(capitalized).join(" ") } : null;
}

const windowsOf = (limits: Limits | null): PlanWindow[] => {
  const all: [string, Limit | undefined][] = limits ? [["five_hour", limits.fiveHour], ["seven_day", limits.sevenDay], ...limits.models.map((m): [string, Limit] => [m.key, m.limit])] : [];
  return all.flatMap(([key, limit]) => {
    const name = named(key);
    return name && limit ? [{ ...name, limit }] : [];
  });
};

/** One figure for each window: the newest reading. */
function newest(windows: readonly PlanWindow[]): PlanWindow[] {
  const kept = new Map<string, PlanWindow>();
  for (const window of windows) {
    const known = kept.get(window.key);
    if (!known || (window.limit.at ?? 0) > (known.limit.at ?? 0)) kept.set(window.key, window);
  }
  return [...kept.values()].sort(inOrder);
}

const latest = (windows: readonly PlanWindow[]) => Math.max(0, ...windows.map((w) => w.limit.at ?? 0));

interface Folder {
  account: string;
  engine: EngineReading[];
  terminals: FolderReading | null;
}

/** Two folders signed in to one account share its plan. */
function sameLogin(a: Folder, b: Folder): boolean {
  if (a.terminals?.login && a.terminals.login === b.terminals?.login) return true;
  const logins = new Set(a.engine.flatMap((r) => r.login ?? []));
  return b.engine.some((r) => r.login !== null && logins.has(r.login));
}

/**
 * The Claude accounts' plans. `accountOf`: the app's account of a Claude folder, by its path. A folder's terminals say
 * when it was signed in to another account: what the engine read before that is the old account's, and is left out.
 */
export function claudePlans(engine: readonly EngineReading[], terminals: readonly FolderReading[], accountOf: (home: string) => string): Omit<Plan, "name" | "active">[] {
  const folders = new Map<string, Folder>();
  const folder = (account: string) => {
    const known = folders.get(account) ?? { account, engine: [], terminals: null };
    folders.set(account, known);
    return known;
  };
  for (const reading of terminals) folder(reading.account).terminals = reading;
  for (const reading of engine) {
    const of = folder(accountOf(reading.home));
    if (reading.checkedAt >= (of.terminals?.since ?? 0)) of.engine.push(reading);
  }
  const groups: Folder[][] = [];
  for (const one of folders.values()) {
    const group = groups.find((members) => members.some((other) => sameLogin(one, other)));
    if (group) group.push(one);
    else groups.push([one]);
  }
  return groups.flatMap((members) => {
    const windows = newest(
      members.flatMap(({ engine: readings, terminals: said }) => [
        ...windowsOf(said?.limits ?? null),
        ...readings.flatMap((r) =>
          r.windows.flatMap((w) => {
            const name = named(w.id);
            return name ? [{ ...name, limit: { usedPercent: w.usedPercent, resetsAt: w.resetsAt, at: r.checkedAt } }] : [];
          }),
        ),
      ]),
    );
    const last = members.flatMap((m) => m.engine).sort((a, b) => b.checkedAt - a.checkedAt)[0];
    const trouble = windows.length > 0 ? null : (last?.trouble ?? null);
    return windows.length > 0 || trouble ? [{ id: `claude:${members[0].account}`, cli: "claude" as const, windows, at: latest(windows), trouble }] : [];
  });
}

/** Codex's plan, as its own terminals read it at the end of each turn. */
function codexPlan(plan: { windows: readonly CodexWindow[]; at: number }): Plan {
  const windows = plan.windows.map((w): PlanWindow => ({ key: String(w.windowMinutes), kind: "length", minutes: w.windowMinutes, limit: { ...asLimit(w), at: plan.at } })).sort(inOrder);
  return { id: "codex", cli: "codex", name: null, active: true, windows, at: plan.at, trouble: null };
}

/** The app's account of a Claude folder: the profile whose folder it is, "" for the PC's own, else the folder itself (its profile was removed). */
export function accountOfHome(home: string, profiles: readonly Pick<Profile, "id" | "configDir">[]): string {
  if (home === "") return "";
  return profiles.find((p) => folderKey(p.configDir) === folderKey(home))?.id ?? `folder:${home}`;
}

const lastPart = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

/** The account a terminal's Claude runs with: the one it was launched with while it runs, "" for the PC's own. */
function profileOf(record: NodeRecord | undefined): string {
  const session = sessionOf(record);
  return session?.launched?.accountId ?? session?.accountId ?? "";
}

const NO_READINGS: EngineReading[] = [];

/** The plans whose figures are known, Claude's accounts first, the one new agents start with before the others. */
export function usePlans(): Plan[] {
  const defaultName = useMessages(accountsMessages).defaultName;
  const active = useAccounts((s) => s.active ?? "");
  const profiles = useAccounts((s) => s.profiles);
  // Nothing of the engine's shows before the person said it may read what was used.
  const allowed = useUsageRead() === "allowed";
  const engine = useEngineUsage((s) => (allowed ? s.readings : null)) ?? NO_READINGS;
  const nodeAccounts = useUsage((s) => s.nodeAccounts);
  const accountLimits = useUsage((s) => s.accountLimits);
  // A text: the canvas's records change at every move of a node, whose account does not.
  const owners = useNodes((s) => JSON.stringify(Object.keys(nodeAccounts).map((id) => [id, profileOf(s.nodes[id])])));
  const codex = useCodexUsage((s) => s.plan);
  return useMemo(() => {
    const byAccount = new Map<string, NodeAccount[]>();
    for (const [nodeId, account] of JSON.parse(owners) as [string, string][]) {
      const node = nodeAccounts[nodeId];
      if (node) byAccount.set(account, [...(byAccount.get(account) ?? []), node]);
    }
    const terminals = [...byAccount].map(([account, nodes]): FolderReading => {
      const last = lastAccount(nodes)!;
      const since = Math.max(0, ...nodes.filter((n) => n.account === last.account).map((n) => n.since ?? 0));
      return { account, login: last.account, limits: accountLimits[last.account] ?? null, since };
    });
    const claude = claudePlans(engine, terminals, (home) => accountOfHome(home, profiles));
    const nameOf = (id: string) => (id === "" ? defaultName : id.startsWith("folder:") ? lastPart(id) : (profiles.find((p) => p.id === id)?.name ?? id));
    const plans = claude.map((plan): Plan => {
      const account = plan.id.slice("claude:".length);
      return { ...plan, name: claude.length > 1 ? nameOf(account) : null, active: account === active };
    });
    return [...plans.sort((a, b) => Number(b.active) - Number(a.active)), ...(codex ? [codexPlan(codex)] : [])];
  }, [owners, nodeAccounts, accountLimits, engine, profiles, active, defaultName, codex]);
}

/**
 * The plans the title bar has room for: one Claude account, the one new agents start with, or the one read last when that
 * one has said nothing, and Codex. The Usage page lists them all.
 */
export function barPlans(plans: readonly Plan[]): Plan[] {
  const known = plans.filter((plan) => plan.windows.length > 0);
  const claude = known.filter((plan) => plan.cli === "claude");
  const one = claude.find((plan) => plan.active) ?? [...claude].sort((a, b) => b.at - a.at)[0];
  return [...(one ? [one] : []), ...known.filter((plan) => plan.cli !== "claude")];
}
