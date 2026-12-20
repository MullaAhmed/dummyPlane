import { presetsKey, type ProjectPresets } from "@/agentPresets/types";
import type { Project } from "@/ipc/db";
import type { NotificationEntry } from "@/notifications/store";
import type { Workspace } from "@/store/workspaces";
import { resetIpc, type IpcAnswers } from "../mocks/ipc";
import { agentAnswers, EXAMPLE_AGENTS, EXAMPLE_GROUPS, seedAgents, type AgentSeed, type GroupSeed } from "./agents";
import { exampleNotifications, seedNotifications } from "./notifications";
import { examplePresets, seedPresets } from "./presets";
import { EXAMPLE_WORKSPACES, exampleProjects, seedProjects } from "./projects";
import { PROJECT_ID } from "./names";

export * from "./agents";
export * from "./names";
export * from "./notifications";
export * from "./presets";
export * from "./projects";
export { answerIpc, fails, ipcError, settings, type IpcAnswer, type IpcAnswers } from "../mocks/ipc";

/**
 * What a story starts from, as `parameters.fixtures` (see `withFixtures`). Before each story every store of the app is
 * back to its first state and the backend to its defaults (preview.tsx); then each field given here is laid in.
 */
export interface Fixtures {
  /** Terminal agents on the canvas on screen, in this order (fixtures/agents.ts). */
  agents?: AgentSeed[];
  /** The groups (frames) they stand in: an agent's `group` names one. */
  groups?: GroupSeed[];
  /** The projects of the home screen and the switcher. */
  projects?: Project[];
  /** The project open: an id of `projects`, its first when left out; null shows the home screen. */
  open?: string | null;
  /** The open project's workspaces (tabs); one canvas when left out. */
  workspaces?: Workspace[];
  /** The bell's history, newest first. */
  notifications?: NotificationEntry[];
  /** The open project's agent presets (or PROJECT_ID's). */
  presets?: ProjectPresets;
  /** Settings Rust keeps (`get_setting`), by key: "ui.theme" is the toolbar's, never set it here. */
  settings?: Record<string, unknown>;
  /** Answers of Tauri commands, by command name, over the defaults (mocks/ipc.ts): a value, or a function of the args. */
  ipc?: IpcAnswers;
  /** Anything else, last: set a store the fields above do not cover (`someStore.setState(…)`). */
  apply?: () => void | Promise<void>;
}

/** A story's (or a whole file's) starting state, typed: `parameters: withFixtures({ agents: EXAMPLE_AGENTS })`. */
export function withFixtures(fixtures: Fixtures): { fixtures: Fixtures } {
  return { fixtures };
}

/** The example world: the eight agents in two groups, example-project open among three, its presets, the bell's history. */
export function exampleWorld(): Fixtures {
  return { agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, projects: exampleProjects(), presets: examplePresets(), notifications: exampleNotifications() };
}

/** Lays a story's fixtures in (preview.tsx, before each story, after the stores were reset). */
export async function applyFixtures(fixtures: Fixtures = {}) {
  const agents = fixtures.agents ?? [];
  const open = fixtures.projects ? (fixtures.open === undefined ? (fixtures.projects[0]?.id ?? null) : fixtures.open) : null;
  const answers: IpcAnswers = {
    ...(agents.length > 0 ? agentAnswers(agents) : {}),
    ...(fixtures.projects ? { list_projects: fixtures.projects, list_workspaces: fixtures.workspaces ?? EXAMPLE_WORKSPACES } : {}),
    ...fixtures.ipc,
  };
  const seeded: Record<string, unknown> = {
    ...(fixtures.presets ? { [presetsKey(open ?? PROJECT_ID)]: fixtures.presets } : {}),
    ...fixtures.settings,
  };
  resetIpc(answers, seeded);
  if (fixtures.projects) seedProjects(fixtures.projects, { open, workspaces: fixtures.workspaces });
  if (agents.length > 0 || fixtures.groups) seedAgents(agents, fixtures.groups);
  if (fixtures.notifications) seedNotifications(fixtures.notifications);
  if (fixtures.presets) seedPresets(fixtures.presets, open ?? PROJECT_ID);
  await fixtures.apply?.();
}
