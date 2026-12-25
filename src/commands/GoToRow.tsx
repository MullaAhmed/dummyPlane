import { Folder, Layers, LayoutGrid, Network } from "lucide-react";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { Figures } from "@/components/Figures";
import { RoleMark } from "@/components/marks";
import { useMessages } from "@/i18n";
import { closedWhen } from "@/shell/closedLine";
import { shellMessages } from "@/shell/messages";
import { FleetStatusPill } from "@/nodes/fleet/FleetStatusPill";
import { StatusPill } from "@/nodes/terminal/StatusPill";
import { useActivity } from "@/store/agentActivity";
import { sessionOf, terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import type { GoToItem } from "./goTo";
import { commandsMessages } from "./messages";

const Elsewhere = ({ item }: { item: GoToItem }) =>
  item.elsewhere ? <span className="shrink-0 text-dp-text-3">{item.elsewhere}</span> : null;

function TerminalLine({ item }: { item: GoToItem }) {
  const id = item.targetId ?? "";
  const status = useTerminalStatus(id);
  const activity = useActivity(id);
  const report = useNodes((s) => terminalOf(s.nodes[id])?.lastReport?.status);
  const meta = AGENTS[item.agent ?? "shell"];
  return (
    <>
      <span
        className="grid size-5 shrink-0 place-items-center rounded-md"
        style={{ backgroundColor: `color-mix(in srgb, ${meta.tint} 18%, transparent)` }}
      >
        <meta.Icon className="size-3.5" />
      </span>
      <span className="max-w-[40%] shrink-0 truncate font-medium text-dp-text">{item.label}</span>
      {/* What it works on says more than its CLI, which its mark says already. */}
      <span className="min-w-0 truncate text-dp-text-2">{item.work ?? meta.label}</span>
      {item.group && (
        <span className="flex shrink-0 items-center gap-1 text-dp-text-2">
          <RoleMark color={item.group.color} />
          {item.group.name}
        </span>
      )}
      <Elsewhere item={item} />
      <span className="ml-auto shrink-0">
        <StatusPill status={status} activity={activity} indigo={meta.tint === INDIGO} report={report} shell={meta === AGENTS.shell} />
      </span>
    </>
  );
}

/** The state a Fleet's row ends on: the word its header shows (`FleetStatusPill`). */
function FleetLine({ id }: { id: string }) {
  const status = useTerminalStatus(id);
  const activity = useActivity(id);
  const agent = useNodes((s) => sessionOf(s.nodes[id])?.agent ?? "claude");
  return <FleetStatusPill nodeId={id} status={status} activity={activity} indigo={AGENTS[agent].tint === INDIGO} />;
}

/** A line of "Go to". */
export function GoToRow({ item }: { item: GoToItem }) {
  const t = useMessages(commandsMessages).goTo;
  const shut = useMessages(shellMessages).closed;
  switch (item.kind) {
    case "terminal":
      return <TerminalLine item={item} />;
    case "group":
      return (
        <>
          {/* Not a square: in a red role it would read as an agent's error mark (StatusDot). */}
          <RoleMark color={item.group?.color ?? "var(--dp-text-3)"} />
          <span className="truncate font-medium text-dp-text">{item.label}</span>
          <span className="shrink-0 text-dp-text-2">{t.members(item.members ?? 0)}</span>
          <Elsewhere item={item} />
          <Layers className="ml-auto size-3.5 shrink-0 text-dp-text-3" />
        </>
      );
    case "fleet":
      return (
        <>
          <Network className="size-3.5 shrink-0 text-dp-accent-ink" />
          <span className="truncate font-medium text-dp-text">{item.label}</span>
          <span className="shrink-0 text-dp-text-2">{t.linked(item.links ?? 0)}</span>
          <Elsewhere item={item} />
          <span className="ml-auto shrink-0">
            <FleetLine id={item.targetId ?? ""} />
          </span>
        </>
      );
    case "workspace":
      return (
        <>
          <LayoutGrid className="size-3.5 shrink-0 text-dp-text-2" />
          <span className="truncate font-medium text-dp-text">{item.label}</span>
          <span className="shrink-0 text-xs text-dp-text-2">
            <Figures text={t.working(item.working ?? 0)} />
          </span>
          {item.current && <span className="ml-auto shrink-0 text-dp-text-3">{t.shown}</span>}
        </>
      );
    case "closed": {
      const { at, names } = item.closed ?? { at: 0, names: [] };
      return (
        <>
          <LayoutGrid className="size-3.5 shrink-0 text-dp-text-2" />
          <span className="max-w-[45%] shrink-0 truncate font-medium text-dp-text">{item.label}</span>
          <span className="min-w-0 truncate text-dp-text-2">{[shut.when(closedWhen(at)), shut.names(names)].filter(Boolean).join(" · ")}</span>
          <span className="ml-auto shrink-0 text-dp-text-3">{t.opensAgain}</span>
        </>
      );
    }
    case "project":
      return (
        <>
          <Folder className="size-3.5 shrink-0 text-dp-text-2" />
          <span className="truncate font-medium text-dp-text">{item.label}</span>
          <span className="ml-auto truncate font-mono text-xs text-dp-text-3">{item.path}</span>
        </>
      );
  }
}
