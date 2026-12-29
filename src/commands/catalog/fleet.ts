import { pauseAll, pausableAmong, resumableAmong, resumeAll } from "@/agents/broadcast";
import { groupHolding } from "@/agents/groupHolding";
import { leaveGroup } from "@/agents/groups";
import { allWantRemote, setRemoteControlAll } from "@/agents/remoteControl";
import { linkedAgents, NO_LINKS } from "@/agents/wires";
import { arrive, showNode } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { requestCloseFleet } from "@/fleet/fleets";
import { toastError } from "@/lib/errorToast";
import { messages } from "@/i18n";
import { askLeftovers } from "@/mission/leftovers";
import { missionMessages } from "@/mission/messages";
import { missionOf } from "@/mission/store";
import { copyNodeLink } from "@/nodes/copyLink";
import { stopMissionAsked } from "@/nodes/fleet/stopAsked";
import { quickNote } from "@/nodes/note/quickNote";
import { pasteIntoTerminal } from "@/nodes/terminal/registry";
import { readClipboardText } from "@/radial/bridges";
import { nodesStore, sessionOf } from "@/store/nodes";
import { statusOf } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import type { Command, CommandContext } from "../command";
import { requestUi } from "../uiRequests";
import { command } from "./define";
import { catalog } from "./messages";

/** The fleet the radial menu points at; the palette never sets one. */
function fleetOf(ctx: CommandContext): string | null {
  const id = ctx.project ? ctx.fleetId : null;
  return id && nodesStore.getState().nodes[id]?.kind === "fleet" ? id : null;
}

const hasFleet = (ctx: CommandContext) => fleetOf(ctx) !== null;
// `available` guarantees it before `run`.
const id = (ctx: CommandContext) => ctx.fleetId as string;

function section(ctx: CommandContext): string {
  const record = nodesStore.getState().nodes[ctx.fleetId ?? ""];
  const name = record?.kind === "fleet" ? (record.payload as { name?: string }).name : undefined;
  return catalog().sections.fleet(name ?? "");
}

const missionOfFleet = (ctx: CommandContext) => missionOf(nodesStore.getState().nodes[id(ctx)]);
/** The agents wired to the Fleet, directly or through their group. */
const teamOf = (ctx: CommandContext): string[] => {
  const { links, frames } = canvasStore.getState();
  return linkedAgents(links[id(ctx)] ?? NO_LINKS, frames).agentIds;
};
const noTeam = (ctx: CommandContext) => (teamOf(ctx).length === 0 ? catalog().reasons.noAgentLinked : null);
// Greyed whenever the press would act on no one (audit 3 R-5): no agent linked, or none at work to pause, none paused to resume.
const nothingToPause = (ctx: CommandContext) => noTeam(ctx) ?? (pausableAmong(teamOf(ctx)).length === 0 ? catalog().reasons.noneWorking : null);
const nothingToResume = (ctx: CommandContext) => noTeam(ctx) ?? (resumableAmong(teamOf(ctx)).length === 0 ? catalog().reasons.nonePaused : null);
const nodeHere = (nodeId: string | undefined) => nodeId !== undefined && nodesStore.getState().nodes[nodeId] !== undefined;

export const FLEET: readonly Command[] = [
  // The mission's own actions, above the chores (D-15): the foot says each of them too, in its place.
  // Before the go-ahead, the other way to start it; not while the Fleet's tools are unavailable and nothing can start.
  command("fleet.overnight", {
    section,
    icon: "overnight",
    available: (ctx) => {
      const mission = hasFleet(ctx) ? missionOfFleet(ctx) : undefined;
      if (mission?.state !== "redaction" && mission?.state !== "plan") return false;
      return !mission.overnight && !(mission.state === "redaction" && statusOf(id(ctx)).state === "error");
    },
    run: (ctx) => requestUi({ kind: "overnightRun", id: id(ctx) }),
  }),
  command("fleet.board", {
    section,
    icon: "kanban",
    available: (ctx) => hasFleet(ctx) && nodeHere(missionOfFleet(ctx)?.board),
    run: (ctx) => {
      const board = missionOfFleet(ctx)?.board;
      if (board) focusNode(board);
    },
  }),
  command("fleet.manager", {
    section,
    icon: "manager",
    available: (ctx) => hasFleet(ctx) && nodeHere(missionOfFleet(ctx)?.manager),
    run: (ctx) => {
      const manager = missionOfFleet(ctx)?.manager;
      if (manager) focusNode(manager);
    },
  }),
  command("fleet.stop", {
    section,
    icon: "stopMission",
    tone: "danger",
    available: (ctx) => hasFleet(ctx) && missionOfFleet(ctx)?.state === "en_cours",
    run: (ctx) => stopMissionAsked(id(ctx)),
  }),
  command("fleet.loops", { section, icon: "loops", available: hasFleet, run: () => requestUi({ kind: "loops", instant: true }) }),
  command("fleet.write", { section, available: hasFleet, run: (ctx) => void arrive(id(ctx)) }),
  command("fleet.rename", {
    section,
    icon: "rename",
    available: hasFleet,
    run: (ctx) => {
      showNode(id(ctx));
      requestUi({ kind: "renameFleet", id: id(ctx) });
    },
  }),
  command("fleet.link", { section, available: hasFleet, run: (ctx) => uiStore.getState().setLinking(id(ctx)) }),
  command("fleet.paste", {
    section,
    available: hasFleet,
    run: async (ctx) => {
      const text = await readClipboardText();
      if (text === null) return;
      // Like a terminal's "Paste": its session's terminal takes the keyboard, then the text.
      arrive(id(ctx));
      pasteIntoTerminal(id(ctx), text);
    },
  }),
  command("fleet.remove", { section, icon: "close", tone: "danger", available: hasFleet, run: (ctx) => requestCloseFleet(id(ctx)) }),
  command("fleet.note", { section, icon: "note", available: hasFleet, run: async (ctx) => void (await quickNote(id(ctx))) }),
  // Its dummyplane:// address, which an agent reads with read_node.
  command("fleet.copyLink", { section, icon: "copyLink", available: hasFleet, run: (ctx) => copyNodeLink("fleet", id(ctx)) }),
  // The agents wired to the Fleet. With none there is nothing to pause: greyed, with the reason.
  command("fleet.pauseAll", {
    section,
    icon: "pause",
    available: hasFleet,
    disabled: nothingToPause,
    run: async (ctx) => {
      await pauseAll(teamOf(ctx));
    },
  }),
  command("fleet.resumeAll", {
    section,
    icon: "resume",
    available: hasFleet,
    disabled: nothingToResume,
    run: async (ctx) => {
      await resumeAll(teamOf(ctx));
    },
  }),
  // Claude Code's: a Codex Fleet has none. Checked while the Fleet and its team all have it.
  command("fleet.remoteControl", {
    section,
    icon: "remote",
    available: (ctx) => hasFleet(ctx) && sessionOf(nodesStore.getState().nodes[id(ctx)])?.agent === "claude",
    checked: (ctx) => allWantRemote([id(ctx), ...teamOf(ctx)]),
    run: async (ctx) => {
      const ids = [id(ctx), ...teamOf(ctx)];
      await setRemoteControlAll(ids, !allWantRemote(ids));
    },
  }),
  // What past missions left in the project; the question stands in the mission panel's foot. Not while the team forms.
  command("fleet.cleanUp", {
    section,
    icon: "cleanUp",
    available: (ctx) => {
      const state = hasFleet(ctx) ? missionOfFleet(ctx)?.state : undefined;
      return state !== undefined && state !== "lancement";
    },
    run: async (ctx) => {
      const asked = await askLeftovers(id(ctx));
      if (asked.refused) toastError(messages(missionMessages).leftovers.failed, asked.why);
    },
  }),
  // A Fleet dragged into a group's frame leaves it as a terminal does (terminal.leaveGroup).
  command("fleet.leaveGroup", {
    section,
    icon: "leaveGroup",
    available: (ctx) => hasFleet(ctx) && groupHolding(id(ctx)) !== null,
    unavailable: () => catalog().reasons.notInGroup,
    run: (ctx) => leaveGroup(id(ctx)),
  }),
];
