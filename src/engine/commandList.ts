/**
 * The commands and skills a chat takes: what its message field offers after a `/`. The engine names them, read from the
 * chat's own kit and folder; a message that starts with one runs it (each tried through the engine, 0.1.16).
 */
import { profileNamed } from "@/accounts/store";
import { presetAsExtras } from "@/agentPresets/fingerprint";
import { launchPresetOf } from "@/agentPresets/launch";
import { messages } from "@/i18n";
import { claudeExtensions, isOn } from "@/ipc/claudeExtensions";
import { nodesStore, sessionOf } from "@/store/nodes";
import { APP_COMMANDS } from "./appCommandText";
import { instanceOf } from "./chatSession";
import type { EngineConnection } from "./connection";
import { DEFAULT_INSTANCE, ensureKit, loadsAlone } from "./engine";
import { engineLink } from "./link";
import { engineMessages } from "./messages";
import { skillsOf } from "./together/tools";

export interface ChatCommand {
  /** Without its slash. */
  name: string;
  description?: string;
  skill: boolean;
}

/**
 * Named by the engine and left out, by what became of each when it was sent (2026-12-25, Claude 2.1.357):
 * - it answers that it is not there in a chat, or was removed, or only points at the terminal;
 * - it is Claude's own plumbing, for no person to type;
 * - it changes what the card shows without the card hearing of it: its model and effort (the card has their pickers), its
 *   name, its output style, its account's settings; or it empties what the agent remembers under a conversation that
 *   still stands on the card.
 * Typed by hand they still go, as any message does.
 */
const LEFT_OUT = new Set([
  ...["fast", "focus", "agents", "mcp", "help"],
  ...["auto-mode-setup", "workflow-launch-exec", "__remote-workflow", "heapdump"],
  ...["model", "effort", "rename", "color", "output-style", "config", "clear"],
]);

/** The everyday ones, before any letter is typed. */
const FIRST = ["compact", "context", "resume", "usage"];

const named = (name: string) => name.trim().toLowerCase();

interface Refreshed {
  providers?: { instanceId: string; skills?: { name: string }[]; workspaceSnapshots?: { cwd: string; skills?: { name: string }[] }[] }[];
}

/** How long a kit just registered may take to be answered for, and how often it is asked. */
const KIT_LIMIT = 5000;
const KIT_LOOK = 100;

/** The engine's catalog for the folder. A kit it has the settings of and has not taken up yet answers with nothing. */
async function catalog(connection: EngineConnection, instanceId: string, cwd: string): Promise<Refreshed> {
  for (const limit = Date.now() + KIT_LIMIT; ; ) {
    const answer = await connection.call<Refreshed>("server.refreshProviders", { instanceId, cwd, workspaceSnapshotsOnDemand: true });
    if (answer.providers?.some((one) => one.instanceId === instanceId)) return answer;
    if (Date.now() >= limit) throw new Error("The engine did not name this chat's commands");
    await new Promise((resolve) => setTimeout(resolve, KIT_LOOK));
  }
}

/** Each skill the app knows in the chat's folder, by name: on for this chat, or switched off by its card or its preset. */
async function skillsByCard(nodeId: string): Promise<Map<string, { on: boolean; description?: string; project: boolean }>> {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!payload) return new Map();
  const [{ skills }, { preset }] = await Promise.all([claudeExtensions(payload.cwd, profileNamed(payload.accountId)?.configDir), launchPresetOf(nodeId, payload)]);
  const extras = payload.extras ?? (preset && presetAsExtras(preset));
  return new Map(skills.map((item) => [named(item.id), { on: isOn("skills", item, payload.extensions, extras), description: item.description, project: item.source === "project" || item.source === "local" }]));
}

/** Rejects when the engine cannot be asked: the menu says so. */
export async function chatCommands(nodeId: string): Promise<ChatCommand[]> {
  const { connection } = engineLink;
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!connection || !payload) throw new Error("The engine is out of reach");
  // Before its first message it has no kit yet: the plain one names the same but for the kit's own skills.
  const instance = instanceOf(nodeId) ?? DEFAULT_INSTANCE;
  await ensureKit(connection, instance);
  const [answer, cards] = await Promise.all([
    catalog(connection, instance, payload.cwd),
    skillsByCard(nodeId).catch((error: unknown) => {
      console.warn("the chat's switched off skills not read", error);
      return new Map<string, never>() as Awaited<ReturnType<typeof skillsByCard>>;
    }),
  ]);
  // Something of the project's setup waits for the person: its kit loads none of the project's skills and commands.
  const alone = loadsAlone(connection, instance);
  const { skills, commands } = skillsOf(answer, instance, alone ? null : payload.cwd);
  const off = (name: string) => {
    const card = cards.get(named(name));
    return LEFT_OUT.has(named(name)) || (card !== undefined && (!card.on || (alone && card.project)));
  };
  const provider = answer.providers?.find((one) => one.instanceId === instance);
  const known = new Set([...(provider?.skills ?? []), ...(provider?.workspaceSnapshots ?? []).flatMap((one) => one.skills ?? [])].map(({ name }) => named(name)));
  const own = instance === DEFAULT_INSTANCE ? [...cards].filter(([name, card]) => card.on && !known.has(name)).map(([name, card]) => ({ name, description: card.description })) : [];
  const ours = APP_COMMANDS.map((name) => ({ name, skill: false, description: messages(engineMessages).resume.commands[name] }));
  const listed = [...ours, ...commands.map((one) => ({ ...one, skill: cards.has(named(one.name)) })), ...[...skills, ...own].map((one) => ({ ...one, skill: true }))];
  const seen = new Set<string>();
  const kept = listed.flatMap(({ name, description, skill }, at): ChatCommand[] => {
    // The app's own stand whatever the engine leaves out under their name.
    if ((at >= ours.length && off(name)) || seen.has(named(name))) return [];
    seen.add(named(name));
    return [{ name, skill, ...(description ? { description } : {}) }];
  });
  const place = ({ name, skill }: ChatCommand) => (FIRST.includes(name) ? FIRST.indexOf(name) : FIRST.length + (skill ? 0 : 1));
  return kept.sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name));
}

/** Those `query` starts, the shortest first, then those that hold it. All of them, in their order, for no query. */
export function matching(query: string, commands: readonly ChatCommand[]): ChatCommand[] {
  const wanted = named(query);
  if (!wanted) return [...commands];
  const starts = commands.filter(({ name }) => named(name).startsWith(wanted)).sort((a, b) => a.name.length - b.name.length);
  return [...starts, ...commands.filter(({ name }) => !named(name).startsWith(wanted) && named(name).includes(wanted))];
}
