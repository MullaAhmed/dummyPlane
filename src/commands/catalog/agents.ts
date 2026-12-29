import { openAccounts } from "@/accounts/store";
import { agentsStore, isAvailable } from "@/agents/agentsStore";
import { paletteAgents } from "@/agents/capabilities";
import { pauseAll, resumeAll, workspaceTerminalIds } from "@/agents/broadcast";
import { AGENTS } from "@/agents/catalog";
import { AGENT_INSTALLS } from "@/agents/installCommands";
import { managerAgent } from "@/agents/manager";
import { agentsMessages } from "@/agents/messages";
import { launchAt, newConsole, newManager, newTerminalInFolder, placeFleet } from "@/agents/quickActions";
import { placeChat } from "@/engine/placeChat";
import { fleetBlockedReason } from "@/fleet/cliNames";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import type { FleetType } from "@/fleetTypes/types";
import { messages } from "@/i18n";
import { placeKanban } from "@/kanban/place";
import type { AgentId } from "@/ipc/pty";
import type { Command } from "../command";
import { openLinkText } from "@/links/openLink";
import { readClipboardText } from "@/radial/bridges";
import type { Point } from "@/agents/terminals";
import { requestUi } from "../uiRequests";
import { command, derived, sectionNamed } from "./define";
import { catalog } from "./messages";
import { windowPointOf } from "./menuPoint";
import { inProject } from "./navigation";

/** The agents of "Launch …", in a fixed order (the capability table's: Custom is launched with a command). */
const LAUNCHED: readonly AgentId[] = paletteAgents();

const section = sectionNamed((s) => s.agents);

/** Before the first look nothing is known to be missing (the Shell has no binary name yet). */
const missing = (agent: AgentId) => {
  const { agents, loaded } = agentsStore.getState();
  return loaded && !isAvailable(agents, agent);
};

/** Like the Agent menu: a missing agent is offered for install. */
const installable = (agent: AgentId) => missing(agent) && agent in AGENT_INSTALLS;

/** One that cannot be installed from here is listed greyed, with why. */
const notFound = (agent: AgentId) => () => (missing(agent) && !installable(agent) ? catalog().reasons.notFound(AGENTS[agent].binary) : null);

/**
 * "Fleet: <type>", one line per fleet type of the repo, listed right after the plain "Fleet", which stays Generic's
 * (`withFleetTypes`, src/commands/catalog/fleetTypes.ts). Added to the registry's commands when the palette lists them.
 */
export function fleetTypeCommands(types: readonly FleetType[]): Command[] {
  return types.map((type) =>
    derived(
      { id: `agent.fleet.${type.id}`, section, available: inProject, disabled: fleetBlockedReason, run: (ctx) => placeFleet(ctx.at, type.id) },
      () => messages(fleetTypesMessages).picker.fleet(type.name),
      () => [...catalog().commands["agent.fleet"].keywords, type.name],
    ),
  );
}

export const AGENT_COMMANDS: readonly Command[] = [
  ...LAUNCHED.map(
    (agent): Command =>
      derived(
        {
          id: `agent.launch.${agent}`,
          section,
          available: inProject,
          disabled: notFound(agent),
          run: (ctx) => {
            // The command is read in the menu before it runs.
            if (installable(agent)) requestUi({ kind: "agentMenu", view: { install: agent }, at: ctx.at });
            // Ollama starts on a model: its menu opens on them.
            else if (agent === "ollama") requestUi({ kind: "agentMenu", view: "ollama", at: ctx.at });
            else launchAt(agent, ctx.at);
          },
        },
        () => {
          if (installable(agent)) return catalog().install(AGENTS[agent].label);
          return agent === "ollama" ? catalog().commands["agent.ollama"].label : catalog().launch(AGENTS[agent].label);
        },
        () => [AGENTS[agent].label, AGENTS[agent].vendor, ...catalog().launchKeywords, ...(installable(agent) ? catalog().installKeywords : [])],
      ),
  ),
  command("agent.manager", {
    section,
    available: inProject,
    disabled: () => {
      const { agents, loaded } = agentsStore.getState();
      return loaded && !managerAgent(agents) ? messages(agentsMessages).agentMenu.managerNeeds : null;
    },
    run: (ctx) => newManager(ctx.at),
  }),
  command("agent.custom", {
    section,
    available: inProject,
    run: (ctx) => requestUi({ kind: "agentMenu", view: "options", at: ctx.at }),
  }),
  command("agent.other", {
    section,
    available: inProject,
    // The list of the agents found on this machine (src/agents/OtherAgentMenu.tsx), in the middle of the canvas (at `at` when one is given:
    // the agent starts there). The canvas ring's "Other agent" opens them as an arc of its own instead (src/radial/petals.ts).
    run: (ctx) => requestUi({ kind: "otherAgentMenu", at: windowPointOf(ctx), place: ctx.at }),
  }),
  // Claude's profile folders: offered where Claude is installed (the other CLIs' config homes come with their adapters).
  command("agent.accounts", { section, available: (ctx) => inProject(ctx) && !missing("claude"), run: () => openAccounts() }),
  command("agent.console", { section, available: inProject, run: (ctx) => newConsole(ctx.at) }),
  // The folder picker first, then the default agent there; one launch, the launch folder of the menu stays as it was.
  command("agent.inFolder", { section, available: inProject, run: (ctx) => newTerminalInFolder(ctx.at) }),
  command("agent.fleet", { section, available: inProject, disabled: fleetBlockedReason, run: (ctx) => placeFleet(ctx.at) }),
  command("studio.kanban", { section, available: inProject, run: (ctx) => placeKanban(ctx.at) }),
  command("studio.chat", { section, available: inProject, run: (ctx) => placeChat(ctx.at) }),
  // A chat or a terminal's saved conversation, with its history (src/engine/conversations.ts): picked in a list first.
  command("studio.openConversation", { section, available: inProject, run: (ctx) => requestUi({ kind: "openConversation", at: ctx.at }) }),
  // An upstream thread link (src/links): the one on the clipboard opens at once, else the same picker asks for it.
  command("studio.openLink", { section, available: inProject, run: (ctx) => openClipboardLink(ctx.at) }),
  command("agents.pauseAll", {
    section,
    available: inProject,
    run: async () => {
      await pauseAll(workspaceTerminalIds());
    },
  }),
  command("agents.resumeAll", {
    section,
    available: inProject,
    run: async () => {
      await resumeAll(workspaceTerminalIds());
    },
  }),
];

/** "Open a link": the upstream thread link on the clipboard opens at once; else the picker asks for one. */
async function openClipboardLink(at: Point | undefined) {
  const text = (await readClipboardText().catch(() => null))?.trim();
  if (text && openLinkText(text, "person")) return;
  requestUi({ kind: "openConversation", at, link: true });
}
