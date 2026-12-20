import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { SectionCard, SectionRows } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { useAgents } from "@/agents/agentsStore";
import { loadDiagnostics } from "@/app/diagnostics";
import { FUNCTIONS_SHORTCUT } from "@/commands/shortcuts";
import { useMessages } from "@/i18n";
import { keyLabel } from "@/i18n/format";
import { homeMessages } from "./messages";
import { NoAgent } from "./NoAgent";
import { GIT_DOWNLOAD } from "./SetUpCard";
import { SetUpStep } from "./SetUpStep";

/** Whether a coding agent is installed, once the agents are known; null before. */
export function useHasAgent(): boolean | null {
  const loaded = useAgents((s) => s.loaded);
  const hasAgent = useAgents((s) => s.agents.some((a) => a.available && a.id !== "shell" && a.id !== "custom"));
  return loaded ? hasAgent : null;
}

/** Whether "Getting started" shows: the agents known (it would flash on every start), and one of its steps left. */
export const gettingStartedShown = (hasAgent: boolean | null, hasProject: boolean) => hasAgent !== null && !(hasAgent && hasProject);

/** Whether Git is missing, asked once while the project step waits: only then does "No Git? Install it" show. */
function useGitMissing(asking: boolean): boolean {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!asking) return;
    let alive = true;
    loadDiagnostics().then(
      (d) => {
        if (alive) setMissing(d?.git === null);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [asking]);
  return missing;
}

/**
 * "Getting started": while no project exists or
 * no coding agent is installed, three steps and their state.
 */
export function GettingStarted({ hasProject }: { hasProject: boolean }) {
  const t = useMessages(homeMessages).start;
  const hasAgent = useHasAgent();
  const gitMissing = useGitMissing(!hasProject);
  if (!gettingStartedShown(hasAgent, hasProject)) return null;
  const steps = [
    // The project first: installing an agent opens its terminal on a project's canvas.
    { id: "project", title: t.addProject, hint: t.addProjectHint, done: hasProject },
    { id: "agent", title: t.installAgent, hint: t.installAgentHint, done: hasAgent === true },
    { id: "launch", title: t.launch, hint: t.launchHint(keyLabel(FUNCTIONS_SHORTCUT)), done: false },
  ];
  return (
    <SectionCard data-getting-started title={t.title} className="mb-6">
      <SectionRows>
        {steps.map((step, i) => (
          <SetUpStep key={step.id} id={step.id} done={step.done} number={i + 1} title={step.title} hint={step.hint} doneWord={t.done}>
            {step.id === "project" && gitMissing && (
              <Button variant="ghost" size="sm" data-link onClick={() => void openUrl(GIT_DOWNLOAD)} className="shrink-0 px-2 text-xs font-normal text-dp-text-2 hover:text-dp-text">
                {t.installGit} <ExternalLink />
              </Button>
            )}
          </SetUpStep>
        ))}
      </SectionRows>
      {!hasAgent && <NoAgent />}
    </SectionCard>
  );
}
