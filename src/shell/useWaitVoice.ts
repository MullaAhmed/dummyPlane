import { useEditPanelOverNotice } from "@/canvas/editPanel";
import { useWaitingAgents, type WaitingAgent } from "@/agents/waitingAgents";
import { awayVoice, type OnScreen, type WaitVoice } from "@/agents/waitVoice";
import { useChatOnScreen } from "@/chat/chatViewStore";
import { useFleetsInSight } from "@/mission/missionToasts";
import { memberOf } from "@/mission/store";
import { isCanvas, isCode, isLibrary, isNotes, isSettings, isUsage, useWorkspaces } from "@/store/workspaces";
import { useAsksInSight, useFeetCovered, useNoticeLiesOver } from "./askInSight";
import { useCornerCovered } from "./lane";

/** What the window shows now, as the table of `@/agents/waitVoice` reads it. */
function useOnScreen(): OnScreen {
  const tab = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId));
  const chat = useChatOnScreen().open;
  const underWindow = useCornerCovered();
  const underPanel = useEditPanelOverNotice();
  const cornerCovered = underWindow || underPanel;
  const page = chat ? "chat" : isSettings(tab) || isLibrary(tab) || isUsage(tab) ? "settings" : isNotes(tab) ? "memory" : isCode(tab) ? "code" : tab === undefined || isCanvas(tab) ? "canvas" : "other";
  return { page, cornerCovered };
}

/** Who asks a Fleet's decision: the Fleet's panel, a blocked member's too. */
const askedBy = (agent: WaitingAgent) => (agent.decision === "blocked" ? (memberOf(agent.id, { evenClosed: true })?.fleetId ?? agent.id) : agent.id);

const NONE: readonly WaitingAgent[] = [];

/**
 * The waits of the open project that `voice` has to say now, the longest first: all but those the canvas shows, whole,
 * with their answers. Empty while another place says them. The notice and the bell read the one rule here: where the notice
 * would lie over the card of an agent it names, or over any answers, it gives way and the bell says them all.
 */
export function useWaitsToSay(voice: Extract<WaitVoice, "notice" | "bell">): readonly WaitingAgent[] {
  const waiting = useWaitingAgents();
  const away = awayVoice(useOnScreen());
  const agents = away === voice || away === "notice" ? waiting : NONE;
  const fleets = useFleetsInSight(agents.filter((a) => a.decision).map(askedBy));
  const covered = useFeetCovered(fleets);
  const asks = useAsksInSight(agents.filter((a) => !a.decision).map((a) => a.id));
  const said = agents.filter((a) => (a.decision ? !fleets.includes(askedBy(a)) || covered.includes(askedBy(a)) : !asks.includes(a.id)));
  const over = useNoticeLiesOver(away === "notice" ? said.map((a) => (a.decision ? askedBy(a) : a.id)) : [], agents.map((a) => a.id));
  return (over ? "bell" : away) === voice ? said : NONE;
}
