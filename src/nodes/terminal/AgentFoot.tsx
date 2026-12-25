import { useMemo, useRef, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { useCanvas } from "@/canvas/canvasStore";
import { Button } from "@/components/ui/button";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { takesCommands } from "@/agents/slashCommands";
import { fleetsOf } from "@/agents/wires";
import { autonomyMessages } from "@/autonomy/messages";
import { isAutonomousRecord } from "@/autonomy/roles";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { formatDuration } from "@/lib/format";
import { FootRouterToggle, routerInertText } from "@/mission/RouterToggle";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { useNow } from "@/lib/useNow";
import { Hint } from "@/shell/buttons";
import { isAsleep, type TerminalPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import { nodeNameOf, useNodes } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import { uiStore, useUi } from "@/store/ui";
import { useNodeCwd } from "@/usage/usageStore";
import { StatusLine } from "../foot/StatusLine";
import { nodesMessages } from "../messages";
import { pillActivity, pillOf, type PillTone } from "./pill";
import { DOT_OF_TONE } from "./StatusDot";
import { agentFolder, useWorktree, workplaceOf } from "./worktree";
import { WorktreeFact } from "./WorktreeFact";

/** The terminals that get a foot: the AI agents, the ones that take instructions (not a plain shell, not a custom command). */
export function hasAgentFoot(agent: AgentId): boolean {
  return takesCommands(agent);
}

/**
 * Under an agent's terminal, one status line: its dot, where it stands and for
 * how long, the Fleets that command it, the worktree it works in, then its model router and Link. The status lives here rather
 * than in the header: one dot per agent, beside the question it may be asking
 * at the bottom of its terminal. An agent is messaged from the command bar at
 * the bottom of the canvas (shell/CommandBar.tsx), where selecting it puts its
 * `@` chip, not from a field of its own.
 */
export function AgentFoot(props: { nodeId: string; payload: TerminalPayload; status: TerminalStatus; activity?: AgentActivity; word?: FootWord; permissions?: ReactNode; action?: ReactNode }) {
  const { nodeId, payload, status, activity, word, permissions, action } = props;
  const foot = useRef<HTMLElement>(null);
  // No key typed in the foot reaches the canvas: Backspace on Link would delete the node.
  useNativeKeyDown(foot, () => undefined);
  return (
    // Under a chat its own ground sets it apart, with no line. Its Link and its switch take a press whether or not the node is the active one (canvas/liveControls.ts).
    <footer ref={foot} data-agent-foot={nodeId} data-node-chrome="" className="shrink-0 border-t border-dp-line bg-dp-terminal-head in-data-[chat]:border-transparent">
      {payload.decider ? (
        <DeciderStatus nodeId={nodeId} payload={payload} status={status} activity={activity} />
      ) : (
        <AgentStatus nodeId={nodeId} payload={payload} status={status} activity={activity} word={word} permissions={permissions} action={action} />
      )}
    </footer>
  );
}

/**
 * The Decider's line (`@/autonomy/decider`): its dot, where it stands and for how long, then whom it answers for. None
 * of a worker's facts and controls: it works in no worktree, runs on a fixed model the router never picks, and is never
 * linked (`@/agents/agentLinks` `linkableAgent`).
 */
function DeciderStatus(props: { nodeId: string; payload: TerminalPayload; status: TerminalStatus; activity?: AgentActivity }) {
  const { nodeId, payload, status, activity } = props;
  const t = useMessages(autonomyMessages).foot;
  const now = useNow(15_000);
  // A string, so the line renders again only when a name changes: the autonomous agents of its canvas, not closed.
  const names = useNodes((s) => {
    const workspaceId = s.nodes[nodeId]?.workspaceId;
    return Object.entries(s.nodes)
      .filter(([id, record]) => record.workspaceId === workspaceId && isAutonomousRecord(record) && !s.isClosed(id))
      .map(([, record]) => nodeNameOf(record))
      .filter(Boolean)
      .join("\n");
  });
  const running = status.state === "running";
  const pill = pillOf(status, pillActivity(status, activity), false, payload.lastReport?.status, isAsleep(payload));
  const since = running && activity ? formatDuration(now - activity.since) : null;
  return (
    <StatusLine
      dot={DOT_OF_TONE[pill.tone]}
      label={pill.label}
      title={status.state === "error" ? status.message : undefined}
      facts={[
        since,
        <Hint key="for" label={t.answersForHint}>
          <span data-decider-for>{t.answersFor(names ? names.split("\n") : [])}</span>
        </Hint>,
      ]}
    />
  );
}

/**
 * Where an agent stands in its own words, when its process status says less: a chat's (`@/chat/chatWord`), which also
 * knows Starting, Reconnecting and a chat deleted or whose engine was removed.
 */
export interface FootWord {
  label: string;
  tone: PillTone;
}

/** "● Working · 4 min · from Atlas", in the words of its header pill and minimized card (pillOf). */
function AgentStatus(props: { nodeId: string; payload: TerminalPayload; status: TerminalStatus; activity?: AgentActivity; word?: FootWord; permissions?: ReactNode; action?: ReactNode }) {
  const { nodeId, payload, status, activity, word, permissions, action } = props;
  const t = useMessages(nodesMessages).foot;
  const now = useNow(15_000);
  const links = useCanvas((s) => s.links);
  const frames = useCanvas((s) => s.frames);
  const commanders = useMemo(() => fleetsOf(nodeId, links, frames), [nodeId, links, frames]);
  // A string, so the line renders again only when a name changes, not on every node's change.
  const from = useNodes((s) =>
    commanders
      .map((id) => {
        const record = s.nodes[id];
        return record?.kind === "fleet" ? record.payload.name : "";
      })
      .filter(Boolean)
      .join(", "),
  );
  const running = status.state === "running";
  // The worktree it works in now: where its calls say it works, else where its Claude says it is, else its process's folder.
  const worktree = useWorktree(agentFolder(payload, useNodeCwd(nodeId), running), workplaceOf(payload));
  const pill = word ?? pillOf(status, pillActivity(status, activity, payload.agent === "shell"), AGENTS[payload.agent].tint === INDIGO, payload.lastReport?.status, isAsleep(payload));
  // How long only when the activity store dates it: a process's start or stop is not dated.
  const since = running && activity ? formatDuration(now - activity.since) : null;
  return (
    <StatusLine
      dot={DOT_OF_TONE[pill.tone]}
      label={pill.label}
      title={status.state === "error" ? status.message : undefined}
      action={action}
      facts={[since, from && t.from(from), worktree && <WorktreeFact worktree={worktree} />]}
      end={
        <>
          {/* A chat's alone: a terminal's CLI says its own. */}
          {permissions}
          {/* Greyed out, with why, where it has nothing to route (a Manager, a CLI without dummyPlane's tools). */}
          <FootRouterToggle nodeId={nodeId} inert={routerInertText(payload)} />
          <AgentLink nodeId={nodeId} />
        </>
      }
    />
  );
}

/**
 * Link from the agent's end: the link mode, waiting for a click on another
 * agent or a fleet (agents/LinkMode.tsx). Always there: two agents
 * link without any fleet on the canvas.
 */
function AgentLink({ nodeId }: { nodeId: string }) {
  const t = useMessages(nodesMessages).foot;
  const linking = useUi((s) => s.linking === nodeId);
  return (
    // The app's hint, not a native title: it says what Link does, and stays shut while linking ("Done" says it all).
    // The same button either way, so the keyboard stays on it.
    <Hint label={t.linkTitle} expanded={linking}>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        // Whose Link it is: the link layer passes a click on to the linker's own "Done" only (agents/LinkMode.tsx).
        data-link-toggle={nodeId}
        aria-pressed={linking}
        onClick={() => uiStore.getState().setLinking(linking ? null : nodeId)}
        // Its words end where the line's chevron does, 12px from the edge: the button's own padding sits in the line's.
        className="-mr-2 text-[length:inherit] font-normal text-dp-text-2 hover:text-dp-text"
      >
        {!linking && <Plus aria-hidden />}
        {linking ? t.done : t.link}
      </Button>
    </Hint>
  );
}
