import { Fragment, useState, type CSSProperties } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { agentStateIn, type AgentState } from "@/agents/agentState";
import { membersIn, summaryParts, summarySeparator } from "@/agents/groupSummary";
import { screenRectOf } from "@/agents/placement";
import { ROLES } from "@/agents/roles";
import { asksForPerson } from "@/agents/sessionsView";
import { useCanvas } from "@/canvas/canvasStore";
import { groupMemberIds, isGroup } from "@/canvas/groups";
import { scrollLayerPlace, SceneLayer, ScrollLayer } from "@/canvas/overlay/layers";
import { STRIP_HEAD, type Strip } from "@/canvas/strips";
import { Figures } from "@/components/Figures";
import { RoleMark } from "@/components/marks";
import { useMessages } from "@/i18n";
import { canvasMessages } from "@/canvas/messages";
import { chromeZoom } from "@/nodes/chromeZoom";
import { useActivities } from "@/store/agentActivity";
import { nodeNameOf, useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { useStore } from "zustand";
import { followerMessages } from "./messages";
import { StateRow } from "./state";

const LABEL_HEIGHT = 24;

/** The groups' names and how their agents stand: the window's labels (`@/canvas/overlay/GroupLabels`), without what changes a group. */
export function FollowerLabels() {
  const frames = useCanvas((s) => s.frames);
  const zoom = useCanvas((s) => s.view.zoom);
  const activities = useActivities();
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const nodes = useNodes((s) => s.nodes);
  const groups = frames.filter(isGroup);
  const stateOf = (id: string) => (asksForPerson(id, nodes, { statuses, activities }) ? "waiting" : agentStateIn(id, nodes, statuses, activities));
  const place = scrollLayerPlace(zoom);
  return (
    <div className="pointer-events-none absolute inset-0 z-[3] overflow-hidden">
      <style>{groups.map((g) => `.excalidraw [id$="-frame-name-${CSS.escape(g.id)}"]{color:transparent!important}`).join("\n")}</style>
      <ScrollLayer>
        {groups.map((group) => {
          const rect = screenRectOf(group, place);
          const parent = group.nestOf ? groups.find((one) => one.id === group.nestOf) : undefined;
          const members = groupMemberIds(group, frames);
          const count = (state: AgentState | readonly AgentState[]) => membersIn(members, state, stateOf);
          return (
            <div
              key={group.id}
              data-group-label=""
              className="absolute flex items-center gap-1.5 rounded-t-md border border-b-0 bg-dp-surface px-2 text-xs whitespace-nowrap"
              style={{ left: rect.x + 15, top: Math.max(rect.y - LABEL_HEIGHT, parent ? screenRectOf(parent, place).y + 4 : -Infinity), height: LABEL_HEIGHT, borderColor: `color-mix(in srgb, ${ROLES[group.group.role].color} 60%, transparent)` }}
            >
              <RoleMark color={ROLES[group.group.role].color} className="w-1.5" />
              <span className="font-medium text-dp-text">{group.name}</span>
              <span className="text-dp-text-2">
                {summaryParts({ members: members.length, waiting: count("waiting"), working: count("working"), ready: count(["ready", "done"]) }).map((part, i) => (
                  <Fragment key={part.text}>
                    {i > 0 && summarySeparator({})}
                    <span className={part.waiting ? "text-dp-wait" : undefined}>
                      <Figures text={part.text} />
                    </span>
                  </Fragment>
                ))}
              </span>
            </div>
          );
        })}
      </ScrollLayer>
    </div>
  );
}

/** The finished sub-agents of a family, folded in their strip. Opened here, it lists them in this browser alone: the canvas keeps its shape. */
export function FollowerStrips() {
  const frames = useCanvas((s) => s.frames);
  const zoom = useCanvas((s) => chromeZoom(s.view.zoom));
  const strips = frames.flatMap((frame) => (frame.group?.folded ? [] : (frame.strips ?? [])));
  if (strips.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[3] overflow-hidden" style={{ "--dp-zoom": zoom } as CSSProperties}>
      <SceneLayer>
        {strips.map((strip) => (
          <FollowerStrip key={strip.rootId} strip={strip} />
        ))}
      </SceneLayer>
    </div>
  );
}

function FollowerStrip({ strip }: { strip: Strip }) {
  const { ids, x, y, width, height } = strip;
  const t = followerMessages.strip;
  const words = useMessages(canvasMessages).strip;
  const [open, setOpen] = useState(false);
  const names = useNodes((s) => ids.map((id) => nodeNameOf(s.nodes[id])).join(", "));
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section
      aria-label={words.label(ids.length)}
      data-strip={strip.rootId}
      className="absolute flex flex-col overflow-hidden rounded-xl border border-dp-line bg-dp-terminal-head text-dp-text"
      style={{ left: x, top: y, width, ...(open ? { minHeight: height } : { height: strip.open ? STRIP_HEAD : height }) }}
    >
      <button
        type="button"
        aria-expanded={open}
        title={open ? t.fold : t.open}
        onClick={() => setOpen(!open)}
        className="pointer-events-auto flex w-full shrink-0 items-center gap-2.5 px-4 text-left outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
        style={{ height: open ? STRIP_HEAD : "100%" }}
      >
        <Check aria-hidden className="size-4 shrink-0 text-dp-ok" />
        <span className="shrink-0 dp-chrome-name font-medium">{words.finished(ids.length)}</span>
        {!open && <span className="line-clamp-2 min-w-0 dp-chrome-text text-dp-text-2">{names}</span>}
        <Chevron aria-hidden className="ml-auto size-4 shrink-0 text-dp-text-2" />
      </button>
      {open && (
        <ul className="pointer-events-auto grid gap-1 px-3 pb-3">
          {ids.map((id) => (
            <li key={id}>
              <StateRow nodeId={id} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
