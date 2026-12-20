import { openUrl } from "@tauri-apps/plugin-opener";
import { SectionCard, SectionRows } from "@/components/SectionCard";
import { Figures } from "@/components/Figures";
import { ShareBar } from "@/components/ShareBar";
import { Button } from "@/components/ui/button";
import { messages, useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { openMemory } from "@/memory/memoryStore";
import { openSettings } from "@/settings/settingsStore";
import { projectsStore, recentProject, useProjects } from "@/store/projects";
import { homeMessages } from "./messages";
import { SetUpStep } from "./SetUpStep";
import { useSetUpAnswers } from "./useHome";

export const GIT_DOWNLOAD = "https://git-scm.com/download/win";

/** Instructions and presets are a project's pages: the last one used is opened, then the page on it. */
async function inRecentProject(then: () => void) {
  const project = recentProject(projectsStore.getState().projects);
  if (!project) return;
  try {
    await projectsStore.getState().open(project.id);
  } catch (error) {
    toastError(messages(homeMessages).card.openFailed, { error });
    return;
  }
  then();
}

export interface SetUp {
  steps: { id: "agent" | "git" | "project" | "instructions" | "preset"; done: boolean; act?: () => void }[];
  done: number;
}

/**
 * The steps left on a PC that has an agent and a project (before that, "Getting started" holds its place); null while
 * an answer is not in, and once every step is done. A step whose question could not be answered is left out.
 */
export function useSetUp(hasAgent: boolean | null): SetUp | null {
  const projects = useProjects((s) => s.projects);
  const asking = hasAgent === true && projects.some((p) => !p.missing);
  const answers = useSetUpAnswers(asking, projects.map((p) => p.id).join("\n"));
  if (!answers) return null;
  const all: (SetUp["steps"][number] | { done: null })[] = [
    { id: "agent", done: true },
    { id: "git", done: answers.git!, act: () => void openUrl(GIT_DOWNLOAD) },
    { id: "project", done: true },
    { id: "instructions", done: answers.instructions!, act: () => void inRecentProject(() => openMemory("instructions")) },
    { id: "preset", done: answers.preset!, act: () => void inRecentProject(() => void openSettings("agent-presets")) },
  ];
  const steps = all.filter((step): step is SetUp["steps"][number] => step.done !== null);
  const done = steps.filter((step) => step.done).length;
  return done === steps.length ? null : { steps, done };
}

export function SetUpCard({ setUp }: { setUp: SetUp }) {
  const t = useMessages(homeMessages).setUp;
  const { steps, done } = setUp;
  return (
    <SectionCard data-home-card="set-up" title={t.title} end={<Figures text={t.count(done, steps.length)} />}>
      <ShareBar
        className="mt-3"
        parts={[
          { key: "done", value: done, tone: 0 },
          { key: "left", value: steps.length - done, tone: 4 },
        ]}
      />
      <SectionRows>
        {steps.map((step) => {
          const words = t.steps[step.id];
          const todo = !step.done && "title" in words ? words : null;
          return (
            <SetUpStep key={step.id} id={step.id} done={step.done} title={todo?.title ?? words.done} hint={todo?.hint} doneWord={t.doneWord}>
              {todo && (
                <Button type="button" variant="ghost" size="sm" data-act={step.id} onClick={step.act} className="shrink-0 px-2 text-xs text-dp-text-2 hover:text-dp-text">
                  {todo.action}
                </Button>
              )}
            </SetUpStep>
          );
        })}
      </SectionRows>
    </SectionCard>
  );
}
