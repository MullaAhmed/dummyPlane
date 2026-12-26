/** The go-ahead of a Fleet's plan, and the answer to its question to land, from a browser: the mission panel's own buttons. */
import { planMark, type ActArgs } from "@/follower/actWire";
import { messages } from "@/i18n";
import { answerLand, type LandEnd } from "@/mission/land";
import { launchMission } from "@/mission/launch";
import { missionMessages } from "@/mission/messages";
import { missionOf } from "@/mission/store";
import { nodesStore } from "@/store/nodes";
import { agentAt } from "./agent";
import { actMessages as t } from "./messages";
import { Refused, type Asking } from "./run";
import { tellDone } from "./tell";

const missionNow = (nodeId: string) => missionOf(nodesStore.getState().nodes[nodeId]);

export async function goAhead({ nodeId, plan }: ActArgs["goAhead"], asking: Asking): Promise<void> {
  const { name, record } = await agentAt(nodeId, asking, { away: true });
  const mission = missionNow(nodeId);
  if (mission?.state === "lancement") throw new Refused(t.startsNow);
  if (mission?.state !== "plan") throw new Refused(t.noPlan);
  // The yes was to what the person read.
  if (planMark(mission) !== plan) throw new Refused(t.planChanged);
  await launchMission(nodeId);
  const after = missionNow(nodeId);
  // Back at its plan: what stopped it is written there.
  if (after?.state !== "en_cours" && after?.state !== "terminee") throw new Refused(after?.error ? t.notStarted(after.error) : t.failed);
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told.wentAhead });
}

/** Why a yes did not land it; null when the branch has the work, or the answer was no. */
function notLanded({ kind, request: { target }, files = "", error = "" }: LandEnd): string | null {
  const m = messages(missionMessages).land;
  switch (kind) {
    case "landed":
    case "notNow":
      return null;
    case "upToDate":
      return m.upToDate(target);
    case "dirty":
      return t.landDirty(target, files);
    case "merged":
      return t.landMoved(target);
    case "conflict":
      return `${m.conflict(target)}. ${m.conflictNext(files)}`;
    case "dropped":
      return t.removed;
    case "failed":
      return t.landFailed(error);
  }
}

/** Git on the person's branch, with the checks of the window's own Land: the same commit as they were shown, or nothing. */
export async function land({ nodeId, at, yes }: ActArgs["land"], asking: Asking): Promise<void> {
  const { name, record } = await agentAt(nodeId, asking, { away: true });
  const end = await answerLand(nodeId, at, yes, asking.from);
  if (!end) throw new Refused(t.landAnswered);
  const why = notLanded(end);
  if (why) throw new Refused(why);
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: yes ? t.told.landed(end.request.target) : t.told.notLanded });
}
