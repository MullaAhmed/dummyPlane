import { offerCard } from "@/engine/offerCard";
import { toast } from "sonner";
import { showNode } from "@/canvas/arrive";
import { focusGroup } from "@/canvas/canvasFocus";
import { canvasStore } from "@/canvas/canvasStore";
import { groupOf, isGroup, type SceneGroup } from "@/canvas/groups";
import { canPause, canResume, pauseAgents, pauseAll, pausedStore, resumeAgent, resumeAll, type AgentFacts } from "@/agents/broadcast";
import { AGENTS } from "@/agents/catalog";
import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { groupHolding } from "@/agents/groupHolding";
import { groupMembers, leaveGroup, requestCloseGroup, setGroupFolded, ungroup } from "@/agents/groups";
import { allWantRemote, setRemoteControlAll } from "@/agents/remoteControl";
import { openGroupNotes } from "@/notes/notesStore";
import { fleetBlockedReason } from "@/fleet/cliNames";
import { addFleetToGroup } from "@/fleet/fleets";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import type { FleetType } from "@/fleetTypes/types";
import { messages } from "@/i18n";
import { duplicateTerminal, requestClose } from "@/agents/terminals";
import type { TerminalPayload } from "@/nodes/types";
import { expandTerminal, minimizeTerminal } from "@/nodes/terminal/minimize";
import { newConversation, relaunchMode } from "@/nodes/terminal/launch";
import { continuesLatest, resumes } from "@/nodes/terminal/resumes";
import { pasteImageIntoTerminal, pasteIntoTerminal, relaunchTerminal, stopTerminal, terminalSelection } from "@/nodes/terminal/registry";
import { restartByHand } from "@/nodes/terminal/restartByHand";
import { restartable, restartChat, sendChat, stopChat } from "@/engine/chatSession";
import { chatOf } from "@/engine/chatStore";
import { activeRun } from "@/engine/reducer";
import { askFind } from "@/chat/find/request";
import { redrawByHand } from "@/chat/nearCheck";
import { clipboardTextOf, readClipboard } from "@/radial/bridges";
import { quickNote } from "@/nodes/note/quickNote";
import { copyNodeLink } from "@/nodes/copyLink";
import { copyChatLink } from "@/links/copyChatLink";
import { openReview } from "@/review/reviewStore";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isRestarting, isRunning } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { inputOf, type Command, type CommandContext } from "../command";
import { requestUi } from "../uiRequests";
import { askArrangeLayout } from "./arrangeMenu";
import { command, derived } from "./define";
import { windowPointOf } from "./menuPoint";
import { toastError } from "@/lib/errorToast";
import { catalog } from "./messages";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { continueAsTerminal, whyNotTerminal } from "@/engine/continueAsTerminal";
import { engineMessages } from "@/engine/messages";

/** The terminal of the moment: the one that had the keyboard when the palette opened. */
function payloadOf(ctx: CommandContext): TerminalPayload | undefined {
  return ctx.project && ctx.terminalId ? terminalOf(nodesStore.getState().nodes[ctx.terminalId]) : undefined;
}

/** The group the radial menu points at, else the group of the terminal of the moment. */
function groupOfCurrent(ctx: CommandContext): SceneGroup | null {
  const frames = canvasStore.getState().frames;
  if (ctx.project && ctx.groupId) {
    const group = frames.find((f) => f.id === ctx.groupId);
    return group && isGroup(group) ? group : null;
  }
  return payloadOf(ctx) && ctx.terminalId ? groupOf(frames, ctx.terminalId) : null;
}

function factsOf(ctx: CommandContext): AgentFacts | null {
  const payload = payloadOf(ctx);
  if (!payload || !ctx.terminalId) return null;
  return {
    agent: payload.agent,
    running: isRunning(ctx.terminalId),
    activity: agentActivityStore.getState().activities[ctx.terminalId]?.activity,
    ...(payload.engine ? { chat: true, paused: pausedStore.getState().pausedAt[ctx.terminalId] !== undefined } : {}),
  };
}

const hasTerminal = (ctx: CommandContext) => payloadOf(ctx) !== undefined;
/** A terminal with a process and a screen of its own: a chat run by the engine has neither to restart, shrink or copy from. */
const hasProcess = (ctx: CommandContext) => hasTerminal(ctx) && payloadOf(ctx)?.engine === undefined;
/**
 * The terminal's CLI takes its conversation up again by choice (./nodes/terminal/resumes.ts, from the capability table).
 * Not a chat's: its conversation is the engine's thread, and its Restart is its own (`chat.restart`).
 */
const resumable = (ctx: CommandContext) => {
  const payload = payloadOf(ctx);
  return payload !== undefined && hasProcess(ctx) && resumes(payload);
};
/** And takes up the latest conversation of its folder, where its own "continue" is built. */
const continuable = (ctx: CommandContext) => {
  const payload = payloadOf(ctx);
  return payload !== undefined && hasProcess(ctx) && continuesLatest(payload);
};
/** A chat run by the engine whose thread the engine has: what a terminal's process is asked, its agent is. */
const launchedChat = (ctx: CommandContext) => {
  const payload = payloadOf(ctx);
  return payload?.engine !== undefined && (payload.engine.launched === true || chatOf(terminalId(ctx)).launched);
};
/** A chat's agent at work: it takes neither a restart nor a /compact until it rests, or is stopped. */
const chatWorks = (ctx: CommandContext) => (ctx.terminalId && activeRun(chatOf(ctx.terminalId)) !== undefined ? catalog().reasons.chatWorks : null);
/** Not a second restart while one is under way: it would kill the session the first is opening. */
const whileRestarting = (ctx: CommandContext) => (ctx.terminalId && isRestarting(ctx.terminalId) ? catalog().reasons.restarting : null);
/** An old Claude terminal, which "Continue as chat" carries into a chat (`@/engine/continueAsChat`). */
const carriable = (ctx: CommandContext) => {
  const payload = payloadOf(ctx);
  return payload !== undefined && payload.agent === "claude" && !payload.engine && !payload.oneShot && Boolean(payload.sessionId);
};
/** A Claude chat, which has a terminal view (`@/engine/continueAsTerminal`). */
const hasTerminalView = (ctx: CommandContext) => {
  const payload = payloadOf(ctx);
  return payload?.engine !== undefined && payload.agent === "claude";
};

/** Terminal view: the chat goes on in its CLI, in the same place, on the same conversation; with Remote Control if asked. */
async function toTerminal(ctx: CommandContext, remote: boolean) {
  const id = ctx.terminalId;
  if (!id) return;
  const name = payloadOf(ctx)?.name || payloadOf(ctx)?.title || "";
  const switched = await continueAsTerminal(id, { remote });
  if (!switched.ok) toastError(messages(engineMessages).terminal.failed(name), { error: switched.why });
}

/** "Continue as chat": the same conversation goes on as a chat, in the same place; its terminal closes. */
async function carryOver(ctx: CommandContext) {
  const id = ctx.terminalId;
  if (!id) return;
  const name = payloadOf(ctx)?.name || payloadOf(ctx)?.title || "";
  const t = messages(engineMessages).carry;
  const carried = await continueAsChat(id);
  if (carried.ok) toast.success(t.done(name), { description: t.doneNote });
  else toastError(t.failed(name), { error: carried.why, next: t.failedNext, ...offerCard(carried.card) });
}

/** Chat view of a chat in terminal view: back to its own thread, quietly when it goes. */
async function backToChat(ctx: CommandContext) {
  const id = ctx.terminalId;
  if (!id) return;
  const name = payloadOf(ctx)?.name || payloadOf(ctx)?.title || "";
  const back = await continueAsChat(id);
  if (!back.ok) toastError(messages(engineMessages).terminal.failedBack(name), { error: back.why, ...offerCard(back.card) });
}

/** A restart of the terminal in the given way, by hand. */
async function restartBy(ctx: CommandContext, mode: "resume" | "continue") {
  const id = ctx.terminalId;
  if (id) await restartByHand(id, (payload) => relaunchTerminal(id, payload, mode));
}
const hasGroup = (ctx: CommandContext) => groupOfCurrent(ctx) !== null;
/**
 * A group of agents, not a nest (a group of groups, src/agents/nests.ts): what adds to it, links it or folds it. A
 * nest's own are its name, its Arrange, its Ungroup, and Pause, Resume and Close, which act on its groups' agents.
 */
const hasAgentGroup = (ctx: CommandContext) => {
  const group = groupOfCurrent(ctx);
  return group !== null && !group.nest;
};
// `available` guarantees both before `run`.
const terminalId = (ctx: CommandContext) => ctx.terminalId as string;
/** `run` of a group command: nothing happens if the group went between the palette and Enter. */
function forGroup(run: (id: string, ctx: CommandContext) => void | Promise<void>): Command["run"] {
  return (ctx) => {
    const group = groupOfCurrent(ctx);
    if (group) return run(group.id, ctx);
  };
}

function terminalSection(ctx: CommandContext): string {
  const payload = payloadOf(ctx);
  return catalog().sections.terminal(payload ? payload.name || AGENTS[payload.agent].label : "");
}

const groupSection = (ctx: CommandContext) => catalog().sections.group(groupOfCurrent(ctx)?.name ?? "");

/**
 * "Link a Fleet: <type>", one line per fleet type of the repo, listed right after the plain "Link a Fleet", which stays
 * Generic's (`withFleetTypes`, src/commands/catalog/fleetTypes.ts). Added to the registry's commands when the palette lists them.
 */
export function linkFleetCommands(types: readonly FleetType[]): Command[] {
  return types.map((type) =>
    derived(
      {
        id: `group.linkFleet.${type.id}`,
        section: groupSection,
        available: hasGroup,
        disabled: fleetBlockedReason,
        run: forGroup(async (id) => {
          await addFleetToGroup(id, type.id);
        }),
      },
      () => messages(fleetTypesMessages).picker.linkFleet(type.name),
      () => [...catalog().commands["group.linkFleet"].keywords, type.name],
    ),
  );
}

export const CURRENT: readonly Command[] = [
  command("terminal.rename", {
    section: terminalSection,
    icon: "rename",
    available: hasTerminal,
    // The view moves if needed, without the keyboard: the name editor takes it.
    run: (ctx) => {
      showNode(terminalId(ctx));
      requestUi({ kind: "renameTerminal", id: terminalId(ctx) });
    },
  }),
  command("terminal.duplicate", {
    section: terminalSection,
    icon: "duplicate",
    available: hasTerminal,
    run: async (ctx) => {
      if (ctx.workspaceId) await duplicateTerminal(ctx.workspaceId, terminalId(ctx));
    },
  }),
  command("terminal.continueAsChat", {
    section: terminalSection,
    icon: "write",
    available: carriable,
    // Why not now, greyed with its reason: at work, waiting, a mission's, another account's.
    disabled: (ctx) => (ctx.terminalId ? whyNotConvertible(ctx.terminalId) : null),
    // A chat in terminal view goes back to its own chat; an old terminal is carried into a new one.
    run: (ctx) => (payloadOf(ctx)?.chatAside ? backToChat(ctx) : carryOver(ctx)),
  }),
  command("terminal.terminalView", {
    section: terminalSection,
    icon: "console",
    available: hasTerminalView,
    // At rest only: greyed with why (it works, it waits for an answer, a mission's, the Decider).
    disabled: (ctx) => (ctx.terminalId ? whyNotTerminal(ctx.terminalId) : null),
    run: (ctx) => toTerminal(ctx, false),
  }),
  command("terminal.terminalViewRemote", {
    section: terminalSection,
    icon: "remote",
    available: hasTerminalView,
    disabled: (ctx) => (ctx.terminalId ? whyNotTerminal(ctx.terminalId) : null),
    run: (ctx) => toTerminal(ctx, true),
  }),
  command("terminal.review", {
    section: terminalSection,
    icon: "review",
    available: hasTerminal,
    run: (ctx) => openReview(terminalId(ctx)),
  }),
  command("terminal.relaunch", {
    section: terminalSection,
    icon: "restart",
    available: hasProcess,
    disabled: whileRestarting,
    // A CLI that holds a conversation it can resume takes it up again, the others start anew. Not a second time while one is under way.
    run: async (ctx) => {
      await restartByHand(terminalId(ctx), (payload) => relaunchTerminal(terminalId(ctx), payload, relaunchMode(payload)));
    },
  }),
  // A session whose CLI resumes takes its conversation up again by choice: the ⋯ menu's three ways, each a command of its own.
  command("terminal.resumeSession", {
    section: terminalSection,
    icon: "resumeSession",
    available: resumable,
    disabled: whileRestarting,
    run: (ctx) => restartBy(ctx, "resume"),
  }),
  command("terminal.newSession", {
    section: terminalSection,
    icon: "newSession",
    // A chat in terminal view: its session is its chat's, never another.
    available: (ctx) => resumable(ctx) && !payloadOf(ctx)?.chatAside,
    disabled: whileRestarting,
    run: async (ctx) => {
      await restartByHand(terminalId(ctx), (payload) => {
        const fresh = newConversation(payload.agent);
        nodesStore.getState().update(terminalId(ctx), fresh);
        return relaunchTerminal(terminalId(ctx), { ...payload, ...fresh }, "new");
      });
    },
  }),
  command("terminal.continueLatest", {
    section: terminalSection,
    icon: "continueLatest",
    available: (ctx) => continuable(ctx) && !payloadOf(ctx)?.chatAside,
    disabled: whileRestarting,
    run: (ctx) => restartBy(ctx, "continue"),
  }),
  // A chat's own (`@/engine`): its agent's session ended, the next message starts one anew on the same conversation.
  command("chat.restart", {
    section: terminalSection,
    icon: "restart",
    available: launchedChat,
    disabled: chatWorks,
    run: async (ctx) => {
      const id = terminalId(ctx);
      // Said either way: nothing on the card shows it, until its next message.
      if (restartable(id) && (await restartChat(id))) toast.success(catalog().chatRestarted);
      else toastError(catalog().chatNotRestarted);
    },
  }),
  // Its conversation summed up to free its agent's context: /compact, which its Claude takes as a message (as run_command sends it).
  command("chat.compact", {
    section: terminalSection,
    icon: "compact",
    available: launchedChat,
    disabled: chatWorks,
    run: async (ctx) => {
      await sendChat(terminalId(ctx), "/compact");
    },
  }),
  // Words looked for in its conversation, in a strip on its card (`@/chat/find`); Ctrl+F there, while the card has the keyboard.
  command("chat.find", {
    section: terminalSection,
    icon: "find",
    keys: "Ctrl+F",
    available: (ctx) => payloadOf(ctx)?.engine !== undefined && payloadOf(ctx)?.minimized !== true,
    run: (ctx) => askFind(terminalId(ctx)),
  }),
  // Its conversation drawn anew, for a card that shows none though its chat holds some (`@/chat/nearCheck`): what the page
  // said of it goes to the app's log.
  command("chat.redraw", {
    section: terminalSection,
    icon: "redraw",
    available: (ctx) => payloadOf(ctx)?.engine !== undefined && payloadOf(ctx)?.minimized !== true,
    run: (ctx) => redrawByHand(terminalId(ctx)),
  }),
  // The work under way stopped, as the field's Stop does: what waits its turn is held.
  command("chat.stop", {
    section: terminalSection,
    icon: "stop",
    tone: "danger",
    available: (ctx) => payloadOf(ctx)?.engine !== undefined && chatWorks(ctx) !== null,
    unavailable: () => catalog().reasons.notRunning,
    run: (ctx) => stopChat(terminalId(ctx), "person"),
  }),
  // The router's pick, or the person's, cleared: the next start uses the default model.
  command("terminal.modelDefault", {
    section: terminalSection,
    icon: "toDefault",
    // A chat's model is its engine's, chosen under its field.
    available: (ctx) => hasProcess(ctx) && payloadOf(ctx)?.model !== undefined,
    run: (ctx) => nodesStore.getState().update(terminalId(ctx), { model: undefined }),
  }),
  command("terminal.stop", {
    section: terminalSection,
    icon: "stop",
    tone: "danger",
    available: (ctx) => hasProcess(ctx) && isRunning(terminalId(ctx)),
    unavailable: () => catalog().reasons.notRunning,
    run: (ctx) => stopTerminal(terminalId(ctx)),
  }),
  command("terminal.pause", {
    section: terminalSection,
    available: (ctx) => {
      const facts = factsOf(ctx);
      return facts !== null && canPause(facts);
    },
    // A stopped terminal has nothing to pause (a paused one shows Resume in its place).
    unavailable: () => catalog().reasons.notRunning,
    run: async (ctx) => {
      await pauseAgents([terminalId(ctx)], "person");
    },
  }),
  command("terminal.resume", {
    section: terminalSection,
    available: (ctx) => {
      const facts = factsOf(ctx);
      return facts !== null && canResume(facts);
    },
    run: async (ctx) => {
      await resumeAgent(terminalId(ctx));
    },
  }),
  command("terminal.minimize", {
    section: terminalSection,
    icon: "minimize",
    available: (ctx) => payloadOf(ctx)?.minimized !== true && hasProcess(ctx),
    run: (ctx) => {
      minimizeTerminal(terminalId(ctx));
    },
  }),
  command("terminal.expand", {
    section: terminalSection,
    available: (ctx) => payloadOf(ctx)?.minimized === true,
    // Expanded where it is; the view follows if it no longer shows whole.
    run: (ctx) => {
      if (expandTerminal(terminalId(ctx))) showNode(terminalId(ctx));
    },
  }),
  command("terminal.note", {
    section: terminalSection,
    icon: "note",
    available: hasTerminal,
    // A quick note beside it, its text taking the keyboard (src/nodes/note).
    run: async (ctx) => {
      await quickNote(terminalId(ctx));
    },
  }),
  command("terminal.close", {
    section: terminalSection,
    icon: "close",
    tone: "danger",
    available: hasTerminal,
    run: (ctx) => requestClose(terminalId(ctx)),
  }),
  // The foot's + Link, from the menu: the link mode, waiting for a click on another agent, a Fleet or a board.
  command("terminal.link", {
    section: terminalSection,
    icon: "link",
    available: (ctx) => hasTerminal(ctx) && payloadOf(ctx)?.agent !== "shell",
    run: (ctx) => {
      showNode(terminalId(ctx));
      uiStore.getState().setLinking(terminalId(ctx));
    },
  }),
  // It leaves its group's frame where it stands; the frame fits the others, or goes with the last one.
  command("terminal.leaveGroup", {
    section: terminalSection,
    icon: "leaveGroup",
    available: (ctx) => hasTerminal(ctx) && groupHolding(terminalId(ctx)) !== null,
    unavailable: () => catalog().reasons.notInGroup,
    run: (ctx) => leaveGroup(terminalId(ctx)),
  }),
  command("terminal.copy", {
    section: terminalSection,
    available: hasProcess,
    disabled: (ctx) => (terminalSelection(terminalId(ctx)) ? null : catalog().reasons.noSelection),
    run: async (ctx) => {
      await navigator.clipboard.writeText(terminalSelection(terminalId(ctx)));
    },
  }),
  // Into the message being written in the chat picked, as a file: nothing is sent.
  command("terminal.addToChat", {
    section: terminalSection,
    available: hasProcess,
    disabled: (ctx) => (terminalSelection(terminalId(ctx)) ? null : catalog().reasons.noSelection),
    run: (ctx) => requestUi({ kind: "addToChat", text: terminalSelection(terminalId(ctx)), at: windowPointOf(ctx) }),
  }),
  command("terminal.paste", {
    section: terminalSection,
    available: hasProcess,
    run: async (ctx) => {
      const data = await readClipboard();
      // An image (and no text) goes in as Ctrl+V sends it: saved, its path pasted (imagePaste.ts).
      if (!data || pasteImageIntoTerminal(terminalId(ctx), data)) return;
      const text = clipboardTextOf(data);
      if (text !== null) pasteIntoTerminal(terminalId(ctx), text);
    },
  }),
  // Its dummyplane:// address, which an agent reads with read_node (the header's ⋯ has the same). A chat's is the
  // link to its thread (src/links): it opens it in dummyPlane, and read_node takes it as well.
  command("terminal.copyLink", {
    icon: "copyLink",
    section: terminalSection,
    available: hasTerminal,
    run: (ctx) => (payloadOf(ctx)?.engine ? copyChatLink(terminalId(ctx)) : copyNodeLink("terminal", terminalId(ctx))),
  }),
  // A chat's dummyplane:// address too, as every other node's.
  command("terminal.copyDummyPlaneLink", {
    icon: "copyAddress",
    section: terminalSection,
    available: (ctx) => payloadOf(ctx)?.engine !== undefined,
    run: (ctx) => copyNodeLink("terminal", terminalId(ctx)),
  }),
  command("group.rename", {
    section: groupSection,
    icon: "rename",
    available: hasGroup,
    // Its label edits the name: the group comes into view first.
    run: forGroup((id, ctx) => {
      focusGroup(id, inputOf(ctx));
      requestAnimationFrame(() => uiStore.getState().setRenamingGroup(id));
    }),
  }),
  command("group.notes", {
    section: groupSection,
    icon: "groupNotes",
    available: hasAgentGroup,
    run: forGroup((id) => openGroupNotes(id)),
  }),
  // Claude Code's, for every Claude session of the group at once: checked while all have it, turned on for all otherwise.
  command("group.remoteControl", {
    section: groupSection,
    icon: "remote",
    available: hasAgentGroup,
    checked: (ctx) => {
      const group = groupOfCurrent(ctx);
      return group !== null && allWantRemote(groupMembers(group.id));
    },
    run: forGroup(async (id) => {
      const members = groupMembers(id);
      await setRemoteControlAll(members, !allWantRemote(members));
    }),
  }),
  command("group.addAgent", {
    section: groupSection,
    available: hasAgentGroup,
    // The list of the agents found on this machine (src/agents/GroupAgentMenu.tsx), at the ring's press, else the middle of the canvas; the one picked starts in the group.
    run: (ctx) => {
      const group = groupOfCurrent(ctx);
      if (group) requestUi({ kind: "groupAgentMenu", id: group.id, at: windowPointOf(ctx), place: ctx.at });
    },
  }),
  command("group.linkFleet", {
    section: groupSection,
    available: hasAgentGroup,
    disabled: fleetBlockedReason,
    run: forGroup(async (id) => {
      await addFleetToGroup(id);
    }),
  }),
  // Its members laid out again inside its frame, which stays where it is (scene.arrange of the group alone); what the frame grows over moves out of its way. One undo.
  command("group.arrange", {
    section: groupSection,
    available: hasGroup,
    run: (ctx) => {
      const group = groupOfCurrent(ctx);
      if (group && ctx.workspaceId) arrangeWorkspace(ctx.workspaceId, { only: [group.id], undoable: true });
    },
  }),
  // The same, in a layout picked from a list at the ring's point (the canvas's middle from the palette); once, the setting stays as it is.
  command("group.arrangeAs", {
    section: groupSection,
    available: hasGroup,
    run: (ctx) => {
      const group = groupOfCurrent(ctx);
      if (group) askArrangeLayout(ctx, { kind: "group", id: group.id });
    },
  }),
  // The same, its members as a tree whatever the "Arrange layout" setting: who opened whom, downward (src/agents/arrangeTree.ts). One undo.
  command("group.arrangeTree", {
    section: groupSection,
    available: hasGroup,
    run: (ctx) => {
      const group = groupOfCurrent(ctx);
      if (group && ctx.workspaceId) arrangeWorkspace(ctx.workspaceId, { only: [group.id], layout: "tree", undoable: true });
    },
  }),
  command("group.fold", {
    icon: "fold",
    iconOf: (ctx) => (groupOfCurrent(ctx)?.group.folded ? "unfold" : "fold"),
    label: (ctx) => (groupOfCurrent(ctx)?.group.folded ? catalog().unfoldGroup : catalog().foldGroup),
    section: groupSection,
    available: hasAgentGroup,
    // Folds an unfolded group onto its label, unfolds a folded one.
    run: forGroup((id) => setGroupFolded(id, !canvasStore.getState().frames.find((f) => f.id === id)?.group?.folded)),
  }),
  command("group.ungroup", { section: groupSection, icon: "ungroup", available: hasGroup, run: forGroup((id) => ungroup(id)) }),
  command("group.close", { section: groupSection, icon: "close", tone: "danger", available: hasGroup, run: forGroup((id) => requestCloseGroup(id)) }),
  command("group.pause", {
    section: groupSection,
    icon: "pause",
    available: hasGroup,
    run: forGroup(async (id) => {
      await pauseAll(groupMembers(id));
    }),
  }),
  command("group.resume", {
    section: groupSection,
    icon: "resume",
    available: hasGroup,
    run: forGroup(async (id) => {
      await resumeAll(groupMembers(id));
    }),
  }),
  command("group.frame", {
    section: groupSection,
    available: hasGroup,
    run: forGroup((id, ctx) => {
      focusGroup(id, inputOf(ctx));
    }),
  }),
];
