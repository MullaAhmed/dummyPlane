import { useState, type ReactNode, type SyntheticEvent } from "react";
import { Crosshair, FileDiff, Pause, Play, Smartphone, X } from "lucide-react";
import { focusNode } from "@/canvas/focusNode";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useFleetWord } from "@/nodes/fleet/FleetStatusPill";
import { HeaderButton, ManagerBadge } from "@/nodes/terminal/TerminalHeader";
import { pillActivity, pillOf, type Pill } from "@/nodes/terminal/pill";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { openReview } from "@/review/reviewStore";
import { StatusPill } from "@/nodes/terminal/StatusPill";
import { isAsleep } from "@/nodes/types";
import { Hint } from "@/shell/buttons";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { canPause, canResume, pauseAgents, pausedStore, resumeAgent } from "./broadcast";
import { useStore } from "zustand";
import { AGENTS, INDIGO } from "./catalog";
import { agentsMessages } from "./messages";
import { useRemoteLink } from "./remoteControl";
import { requestClose } from "./terminals";
import { workLine } from "./workLine";
import { cn } from "@/lib/utils";

/**
 * Where node `id` stands, as its pill reads it (`StatusPill`, a Fleet's `FleetStatusPill`): the Agents dropdown's rows
 * lead with its dot and say its word at their end. Null for a node that is neither a terminal nor a Fleet.
 */
export function useRowPill(id: string): Pill | null {
  const record = useNodes((s) => s.nodes[id]);
  const status = useTerminalStatus(id);
  const activity = useActivity(id);
  const fleetWord = useFleetWord(id, status, activity);
  if (record?.kind === "fleet") return fleetWord ?? pillOf(status, pillActivity(status, activity), AGENTS.claude.tint === INDIGO);
  const payload = terminalOf(record);
  if (!payload) return null;
  const shell = payload.agent === "shell";
  return pillOf(status, pillActivity(status, activity, shell), AGENTS[payload.agent].tint === INDIGO, payload.lastReport?.status, isAsleep(payload));
}

/**
 * One agent of the Agents dropdown's canvas on screen: its status dot, its CLI's mark, its name, then its state's word;
 * on hover, Center, Review, Pause, Resume and Close in the word's place. The CLI's name follows the agent's only in a
 * mixed group (`showAgent`): where every row would repeat it, it only takes the name's room. Its hint always says it.
 */
export function AgentRow(props: { id: string; onOpen?: () => void; trailing?: ReactNode; showCenter?: boolean; showAgent?: boolean }) {
  const { id, onOpen, trailing, showCenter = true, showAgent = false } = props;
  const t = useMessages(agentsMessages).agentRow;
  const payload = useNodes((s) => terminalOf(s.nodes[id]));
  const status = useTerminalStatus(id);
  const activity = useActivity(id);
  const remote = useRemoteLink(id);
  const pill = useRowPill(id);
  // A chat offers Resume only when Pause stopped it.
  const paused = useStore(pausedStore, (s) => s.pausedAt[id] !== undefined);
  // The hint says what the row cuts, so it opens only for a row that cuts its name or its task: read as the pointer or
  // the keyboard arrives, on the width the row has then.
  const [cut, setCut] = useState(false);
  const readCut = (event: SyntheticEvent<HTMLElement>) =>
    setCut([...event.currentTarget.querySelectorAll<HTMLElement>(".truncate")].some((part) => part.scrollWidth > part.clientWidth));
  if (!payload || !pill) return null;
  const meta = AGENTS[payload.agent];
  const name = payload.name || meta.label;
  const work = workLine(payload);
  const facts = { paused, agent: payload.agent, running: status.state === "running", activity: activity?.activity, chat: payload.engine !== undefined };
  return (
    <div data-agent-row className="group flex h-8 items-center gap-2 rounded-md pr-1 pl-2 transition-[background-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover motion-reduce:transition-none">
      {/* The row is the surface (its hover is the row's): the button only carries the click and the focus ring. */}
      {/* On the panel's open side: over the row it hid the rows above. */}
      <Hint label={work ? `${t.named(name, meta.label)} · ${work}` : t.named(name, meta.label)} side="left" expanded={!cut}>
        <Button
          type="button"
          variant="ghost"
          onClick={onOpen}
          onPointerEnter={readCut}
          onFocus={readCut}
          className="h-auto min-w-0 flex-1 justify-start gap-2 px-0 text-left text-(length:--text-ui) font-normal hover:bg-transparent active:scale-100"
        >
          {/* Where it stands first, as the sessions list reads: the word says it again at the row's end. */}
          <StatusDot state={DOT_OF_TONE[pill.tone]} />
          {/* Its CLI's mark beside the dot, before the name: one column down the list, whatever the names' lengths. */}
          <meta.Icon aria-hidden className="size-3.5 shrink-0" />
          <span className={cn("truncate text-dp-text", work ? "max-w-[60%] shrink-0" : "min-w-0")}>{name}</span>
          {showAgent && (
            <span data-agent-word className="min-w-0 truncate text-dp-text-2">
              {meta.label}
            </span>
          )}
          {/* What it works on: a name alone tells no agent from another. In a full row it gives way before the CLI's word. */}
          {work && (
            <span data-agent-work className="min-w-0 shrink-9999 truncate text-dp-text-2">
              {work}
            </span>
          )}
        </Button>
      </Hint>
      {/* Outside the button: its hint is a trigger of its own. */}
      {payload.coordinator && <ManagerBadge />}
      {remote?.state === "on" && (
        // The same hint as the buttons of the row, not a native title: the row mixes both.
        <Hint label={t.remoteOn}>
          <span role="img" aria-label={t.remoteOn} className="text-dp-accent-ink">
            <Smartphone className="size-3.5" />
          </span>
        </Hint>
      )}
      {/* The status and the actions share one cell, as wide as the wider of the two: the pointer swaps them
          with a fade, the keyboard at once, and the name beside them never moves. The hidden layer lets the
          pointer through: faded out, the status paints above the actions (an opacity below 1 stacks it), and
          took their clicks. */}
      <span className="grid shrink-0 items-center justify-items-end">
        <span className="flex items-center gap-2 transition-[opacity] duration-(--dp-dur-fast) ease-(--dp-ease-out) [grid-area:1/1] group-hover:pointer-events-none group-hover:opacity-0 group-focus-within:pointer-events-none group-focus-within:opacity-0 group-focus-within:transition-none">
          <StatusPill dot={false} status={status} activity={activity} indigo={meta.tint === INDIGO} report={payload.lastReport?.status} asleep={isAsleep(payload)} shell={payload.agent === "shell"} />
          {trailing}
        </span>
        <span
          data-row-actions
          className="pointer-events-none flex items-center gap-0.5 opacity-0 transition-[opacity] duration-(--dp-dur-fast) ease-(--dp-ease-out) [grid-area:1/1] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-focus-within:transition-none"
        >
          {showCenter && (
            <HeaderButton label={t.center(name)} onClick={() => focusNode(id)}>
              <Crosshair />
            </HeaderButton>
          )}
          <HeaderButton label={t.review(name)} onClick={() => openReview(id)}>
            <FileDiff />
          </HeaderButton>
          {canPause(facts) && (
            <HeaderButton label={t.pause(name)} onClick={() => void pauseAgents([id], "person")}>
              <Pause />
            </HeaderButton>
          )}
          {canResume(facts) && (
            <HeaderButton label={t.resume(name)} onClick={() => void resumeAgent(id)}>
              <Play />
            </HeaderButton>
          )}
          <HeaderButton label={t.close(name)} onClick={() => requestClose(id)}>
            <X />
          </HeaderButton>
        </span>
      </span>
    </div>
  );
}
