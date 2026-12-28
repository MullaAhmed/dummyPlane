import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink, RefreshCw } from "lucide-react";
import { openUrl } from "@/host";
import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";
import { Button } from "@/components/ui/button";
import { agentsStore } from "@/agents/agentsStore";
import { featuresOf } from "@/agents/capabilityLine";
import { AGENTS, launchOrder } from "@/agents/catalog";
import { AGENT_INSTALLS } from "@/agents/installCommands";
import { InstallPrompt } from "@/agents/InstallPrompt";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { recentProject, useProjects } from "@/store/projects";
import { installFromHome } from "./installFromHome";
import { homeMessages } from "./messages";

/** The CLIs dummyPlane can install, in the catalog's order: none leads, none is recommended. */
const INSTALLABLE = launchOrder([]).filter((id) => id in AGENT_INSTALLS);

/** A quiet text action: 28 px, its icons in the secondary text role. */
const linkClass = "gap-1.5 px-2 text-xs font-normal [&_svg]:text-dp-text-2";

/** "No code agent found": one card per CLI, all of the same weight, each saying what dummyPlane does with it. */
export function NoAgent() {
  const t = useMessages(homeMessages).noAgent;
  const [checking, setChecking] = useState(false);
  // A new object at each press: pressed again, its command is brought back into sight.
  const [ask, setAsk] = useState<{ agent: AgentId } | null>(null);
  const asked = ask?.agent ?? null;
  const root = useRef<HTMLDivElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const project = useProjects((s) => recentProject(s.projects));

  // It opens under every card, below the window in most sizes. The keyboard goes to it as a whole, not to its Run button:
  // Enter pressed twice on Install would run a command nobody read.
  useEffect(() => {
    if (!ask) return;
    prompt.current?.scrollIntoView({ block: "center" });
    prompt.current?.focus({ preventScroll: true });
  }, [ask]);
  const back = (agent: AgentId) => {
    setAsk(null);
    root.current?.querySelector<HTMLElement>(`[data-install="${agent}"]`)?.focus();
  };

  const copy = (id: AgentId) =>
    void navigator.clipboard.writeText(AGENT_INSTALLS[id]!.command).then(
      () => toast.success(t.copied),
      () => toastError(t.copyFailed, { next: t.copyFailedNext }),
    );
  const install = (agent: AgentId) => {
    setAsk(null);
    void installFromHome(agent);
  };
  const recheck = async () => {
    setChecking(true);
    try {
      await agentsStore.getState().recheck();
    } catch (error) {
      toastError(t.recheckFailed, { error });
    } finally {
      setChecking(false);
    }
  };
  /** "Runs Fleets, sub-agents and the usage meter", or what is left to say of a terminal on the canvas. */
  const lineOf = (id: AgentId) => {
    const features = featuresOf(id).map((feature) => t.features[feature]);
    return features.length > 0 ? t.runs(features) : t.terminalOnly;
  };

  return (
    <div ref={root} data-no-agent className="mt-6 border-t border-dp-line pt-6">
      <p className="font-medium text-dp-text">{t.title}</p>
      <p className="mb-4 text-sm text-dp-text-2">{t.hint}</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
        {INSTALLABLE.map((id) => {
          const agent = AGENTS[id];
          return (
            <li key={id} data-agent-card={id} className="flex flex-col gap-2 rounded-lg border border-dp-line bg-dp-card p-3">
              <div className="flex items-center gap-2">
                <agent.Icon className="size-4" />
                <span className="text-(length:--text-ui) font-medium text-dp-text">{agent.label}</span>
              </div>
              <p data-features className="text-(length:--text-ui) leading-5 text-dp-text-2">
                {lineOf(id)}
              </p>
              <div className="mt-auto flex flex-wrap items-center gap-1 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  data-install={id}
                  aria-label={t.installAgent(agent.label)}
                  onClick={() => setAsk({ agent: id })}
                  className={cn("px-3 text-xs font-normal", asked === id && "bg-dp-hover")}
                >
                  {t.install}
                </Button>
                <Button variant="ghost" size="sm" data-copy={id} aria-label={t.copyOf(agent.label)} onClick={() => copy(id)} className={linkClass}>
                  <Copy /> {t.copy}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  data-link={id}
                  aria-label={t.guideOf(agent.label)}
                  onClick={() => void openUrl(AGENT_INSTALLS[id]!.docs)}
                  className={cn(linkClass, "text-dp-accent-ink hover:text-dp-accent-ink")}
                >
                  {t.guide} <ExternalLink />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {asked && (
        <div ref={prompt} tabIndex={-1} className="mt-3 max-w-md rounded-lg border border-dp-line bg-dp-card p-2 outline-none">
          <InstallPrompt key={asked} agent={asked} onBack={() => back(asked)} onRun={() => install(asked)} />
        </div>
      )}
      <p className="mt-3 text-(length:--text-ui) leading-5 text-dp-text-2">{project ? t.opensIn(project.name) : t.asksFolder}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {/* What it does is its hint, not a line beside it: the button says "Check again", and that is all a person needs. */}
        <Hint label={t.recheckHint} side="bottom">
          <Button variant="outline" onClick={() => void recheck()} disabled={checking} className="px-4 text-(length:--text-ui) font-normal">
            <RefreshCw className={checking ? "motion-safe:animate-spin" : undefined} /> {t.recheck}
          </Button>
        </Hint>
      </div>
    </div>
  );
}
