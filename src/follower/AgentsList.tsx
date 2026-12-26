import { useMemo } from "react";
import { useStore } from "zustand";
import { asksForPerson } from "@/agents/sessionsView";
import { agentStateIn, withMission, type AgentState } from "@/agents/agentState";
import { canvasStore } from "@/canvas/canvasStore";
import { useActivities } from "@/store/agentActivity";
import { terminalOf, useNodes, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import type { Place } from "./doc";
import { followerMessages } from "./messages";
import { canvasesIn, go, routeStore } from "./route";
import { StateRow } from "./state";

interface Listed {
  id: string;
  canvasId: string;
  asks: boolean;
  works: boolean;
}

const atWork = (record: NodeRecord, state: AgentState | null) => state !== null && withMission(record, state) === "working";

/** The project's agents by canvas, with who needs the person and who works. */
export function useAgents(place: Place | undefined): Listed[] {
  const nodes = useNodes((s) => s.nodes);
  const activities = useActivities();
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  return useMemo(() => {
    const canvases = new Set(canvasesIn(place).map((tab) => tab.id));
    return Object.entries(nodes).flatMap(([id, record]) => {
      if (!canvases.has(record.workspaceId)) return [];
      if (record.kind !== "fleet" && (record.kind !== "terminal" || terminalOf(record)?.oneShot)) return [];
      return [{ id, canvasId: record.workspaceId, asks: asksForPerson(id, nodes, { statuses, activities }), works: atWork(record, agentStateIn(id, nodes, statuses, activities)) }];
    });
  }, [nodes, activities, statuses, place]);
}

/** Shows a node on its canvas, whole when there is room. Its canvas may be on its way: the camera waits for it. */
export function showNode(canvasId: string, nodeId: string) {
  go({ page: null, canvasId });
  const until = Date.now() + 8000;
  const look = () => {
    const { api, nodeIds } = canvasStore.getState();
    // The person went elsewhere meanwhile: the view is theirs.
    if (routeStore.getState().canvasId !== canvasId || routeStore.getState().page !== null || Date.now() > until) return;
    const element = nodeIds.includes(nodeId) ? api?.getSceneElements().find((one) => one.id === nodeId) : undefined;
    if (!api || !element) return void setTimeout(look, 100);
    api.scrollToContent(element, { fitToViewport: true, viewportZoomFactor: 0.6, maxZoom: 1, animate: !matchMedia("(prefers-reduced-motion: reduce)").matches, duration: 300 });
  };
  look();
}

export function AgentsList({ place, agents, onPick }: { place: Place; agents: readonly Listed[]; onPick: () => void }) {
  const asking = agents.filter((one) => one.asks);
  const row = ({ id, canvasId }: Listed) => (
    <StateRow
      key={id}
      nodeId={id}
      onOpen={() => {
        showNode(canvasId, id);
        onPick();
      }}
    />
  );
  if (agents.length === 0) return <p className="p-3 text-(length:--text-ui) text-dp-text-2">{followerMessages.noAgents}</p>;
  return (
    <div className="flex flex-col gap-3">
      {asking.length > 0 && (
        <section>
          <h3 className="px-2 pb-1 text-xs font-medium text-dp-wait">{followerMessages.asking(asking.length)}</h3>
          {asking.map(row)}
        </section>
      )}
      {canvasesIn(place).map((tab) => {
        const rest = agents.filter((one) => one.canvasId === tab.id && !one.asks);
        if (rest.length === 0) return null;
        return (
          <section key={tab.id}>
            <h3 className="truncate px-2 pb-1 text-xs font-medium text-dp-text-2">{tab.name}</h3>
            {[...rest].sort((a, b) => Number(b.works) - Number(a.works)).map(row)}
          </section>
        );
      })}
    </div>
  );
}
