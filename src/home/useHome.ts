import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { readProjectPresets, presetsKey } from "@/agentPresets/types";
import { lookUpProjects } from "@/agents/waitingElsewhere";
import { loadDiagnostics } from "@/app/diagnostics";
import { getSetting } from "@/ipc/db";
import { globalInstructions } from "@/memory/ipc";
import { useActivities } from "@/store/agentActivity";
import { nodesStore, useNodes } from "@/store/nodes";
import { useProjects } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { readHome, type HomeView } from "./homeView";

/** `readHome` over the stores; asks Rust for the project of an agent no one has placed, or its row could open nothing. */
export function useHomeView(): HomeView {
  const projects = useProjects((s) => s.projects);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const projectOf = useStore(workspaceProjectsStore, (s) => s.projectOf);
  const view = useMemo(
    () => readHome({ projects, nodes, isClosed: nodesStore.getState().isClosed, statuses, activities, projectOf }),
    [projects, nodes, statuses, activities, projectOf],
  );
  useEffect(() => {
    lookUpProjects([...view.live, ...view.needsYou].map((a) => ({ id: a.id, workspaceId: a.workspaceId, projectId: a.projectId })));
  }, [view]);
  return view;
}

/** What "Set up" asks of the PC and the saved settings; null where the question could not be answered. */
export interface SetUpAnswers {
  git: boolean | null;
  instructions: boolean | null;
  preset: boolean | null;
}

/** Whether any project has a preset. Read as saved: no project is opened, and nothing is written. */
async function anyPreset(projectIds: readonly string[]): Promise<boolean> {
  for (const id of projectIds) {
    if (readProjectPresets(await getSetting<unknown>(presetsKey(id))).value.presets.length > 0) return true;
  }
  return false;
}

const unknown = () => null;

/** The answers, once all are in; null before, so the card never shows a step it is about to tick. */
export function useSetUpAnswers(asking: boolean, projectIds: string): SetUpAnswers | null {
  const [answers, setAnswers] = useState<SetUpAnswers | null>(null);
  useEffect(() => {
    if (!asking) return;
    let alive = true;
    void Promise.all([
      loadDiagnostics().then((d) => (d?.git === undefined ? null : d.git !== null), unknown),
      globalInstructions().then((text) => text.trim() !== "", unknown),
      anyPreset(projectIds.split("\n")).catch(unknown),
    ]).then(([git, instructions, preset]) => {
      if (alive) setAnswers({ git, instructions, preset });
    });
    return () => {
      alive = false;
    };
  }, [asking, projectIds]);
  return asking ? answers : null;
}
