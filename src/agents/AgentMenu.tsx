import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { Check, ChevronRight, Download, FileText, History, Kanban, Network, UsersRound } from "lucide-react";
import { toastError } from "@/lib/errorToast";
import { useMenuEntries } from "@/menus/useMenuEntries";
import { requestUi, useUiRequest } from "@/commands/uiRequests";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useFleetTypeChoices } from "@/fleetTypes/choice";
import { GreyedHint } from "@/shell/GreyedHint";
import { placeKanban } from "@/kanban/place";
import { engineMessages } from "@/engine/messages";
import { placeMarkdown } from "@/studio/placeMarkdown";
import { messages, useMessages } from "@/i18n";
import type { AgentId, ShellKind } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { SHELL_LABELS, shellsFor } from "@/nodes/terminal/launch";
import { uiStore } from "@/store/ui";
import { fleetNeeds, noFleetCli } from "@/fleet/cliNames";
import { agentsStore, isAvailable, useAgents } from "./agentsStore";
import { arriveLaunched } from "./arrivals";
import { AGENTS, defaultAgent, DELETES_NOT_BLOCKED, launchOrder } from "./catalog";
import { installAgent, pullOllamaModel } from "./installAgent";
import { AGENT_INSTALLS } from "./installCommands";
import { FleetTypePicker } from "./FleetTypePicker";
import { InstallAgentList } from "./InstallAgentList";
import { InstallPrompt } from "./InstallPrompt";
import { defaultLaunchOptions, launchAgent, type LaunchOptions } from "./launchAgent";
import { folderSaveFailed, launchFolderStore, sameFolder, useLaunchFolder } from "./launchFolder";
import { LaunchFolderBar } from "./LaunchFolderBar";
import { askFresh } from "@/worktrees/fresh/freshStore";
import { agentsMessages } from "./messages";
import { LaunchOptionsForm } from "./LaunchOptionsForm";
import { managerAgent } from "./manager";
import { brandTile, FOOT, NAME, NEUTRAL_TILE, NOTE, ROW, SUB, TILE } from "./menuRows";
import { OllamaPicker } from "./OllamaPicker";
import { PresetsMenuRow, useMenuPresets } from "./PresetsMenuRow";
import { placeFleet } from "./quickActions";
import { ShellIcon, ShellPicker } from "./ShellPicker";
import type { Point } from "./terminals";

/**
 * "options" is the Custom agent's form: its command, where and how it runs. The
 * palette's "Launch a custom agent…" asks for it by that name. "launch" is the
 * folder, shell and title of the next agents, the footer's "Options". "shell" is the shells a Shell terminal opens.
 * "fleet" is the fleet types a Fleet can be made from, offered only when the repo has one.
 * "installs" is the agents not on this PC, behind the one row "Install another agent"; an Install there opens its prompt.
 */
type View = "agents" | "options" | "launch" | "ollama" | "shell" | "fleet" | "installs" | { install: AgentId };

/** What takes the keyboard in a view that has none yet: its first control, Back in every sub-view. */
const FIRST_CONTROL = "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])";

/** The right end of a row: the Default agent's check or a chevron, in one 14 px column so what sits left of it lines up. */
const END = "grid size-3.5 shrink-0 place-items-center text-dp-text-2";

/** One section of the ＋ menu: a small heading and its rows, a group a screen reader names by it. Spacing parts the sections, not a line. */
function Section({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  const heading = useId();
  return (
    <div role="group" aria-labelledby={heading} className="flex flex-col pt-3 first:pt-0">
      <p id={heading} data-section={name} className="dp-label px-2 pb-1">
        {title}
      </p>
      {children}
    </div>
  );
}

/** "Add to canvas", opened from the tool rail's ＋ or the agents panel. */
export function AgentMenu({
  trigger,
  side = "right",
  answersRequests = false,
}: {
  trigger: (open: boolean) => ReactElement;
  side?: "right" | "left" | "bottom";
  /** The tool rail's menu answers the palette's "Launch a custom agent…" and "Launch Ollama…". */
  answersRequests?: boolean;
}) {
  const t = useMessages(agentsMessages);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("agents");
  const [options, setOptions] = useState<LaunchOptions | null>(null);
  const agents = useAgents((s) => s.agents);
  // No installed CLI runs a Fleet: its row is greyed and says what it needs, in words (not only in a hint).
  const noFleet = useAgents((s) => noFleetCli(s.agents, s.loaded));
  const loaded = useAgents((s) => s.loaded);
  const shells = useAgents((s) => s.shells);
  const launchFolder = useLaunchFolder();
  // The repo's fleet types: with none, "Fleet" places a Generic fleet at once, as it always did.
  const fleetTypes = useFleetTypeChoices();
  // The folder is the workspace's choice, read from the store: the form only types over it until the user leaves it.
  const [typedFolder, setTypedFolder] = useState<string | null>(null);
  const current: LaunchOptions = { ...(options ?? defaultLaunchOptions()), cwd: typedFolder ?? launchFolder.folder };
  const fallback = defaultAgent(agents);
  // A Shell terminal can open any of them, WSL included; the next agents' shell (Options) is not changed by it.
  const shellChoices = shellsFor("shell", shells);
  const [lastShell, setLastShell] = useState<ShellKind | null>(null);
  const chosenShell = [lastShell, current.shell].find((shell): shell is ShellKind => !!shell && shellChoices.includes(shell)) ?? shellChoices[0];
  // An agent's: WSL, which only a Shell or a Custom command opens (a Custom form may have chosen it), gives way to the first other.
  const agentShells = shellsFor("claude", shells);
  const agentShell = (shell: ShellKind) => (shell === "wsl" ? (agentShells[0] ?? "default") : shell);
  const available = (id: AgentId) => isAvailable(agents, id);
  // Before the first detection nothing is known to be missing.
  const missing = (id: AgentId) => agents.some((a) => a.id === id && !a.available) && id in AGENT_INSTALLS;

  const requestedView = useRef<View | null>(null);
  // Where an install prompt goes back to: the list of agents to install when it came from there, else the agents.
  const installBack = useRef<View>("agents");
  const agentRows = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  // The control that opened a sub-view (a row, an Install, Options): its Back gives the keyboard back to it.
  const opener = useRef<string | null>(null);
  // The menu closed on a launch: the new terminal takes the keyboard, the trigger must not take it back once the menu is gone.
  const launched = useRef(false);
  const [placeAt, setPlaceAt] = useState<Point | null>(null);
  // Opened by a request (the palette, a shortcut, the radial menu), not by its trigger: it shows at once.
  const [instant, setInstant] = useState(false);

  // Another folder chosen at the top of the menu, or the menu opened again: what was typed no longer holds.
  useEffect(() => {
    setTypedFolder(null);
  }, [launchFolder.folder, open]);

  // Before paint: a view asked for by the palette shows at once, without the agents list for a frame.
  useLayoutEffect(() => {
    if (!open) {
      setPlaceAt(null);
      opener.current = null;
      return;
    }
    setView(requestedView.current ?? "agents");
    requestedView.current = null;
    installBack.current = "agents";
    void agentsStore.getState().load();
  }, [open]);

  // The keyboard follows the view (WCAG 2.4.3): the control that swapped it is gone, and focus would fall to the page.
  // A sub-view takes it on its first control, unless one of its own took it (Custom's command); back on the agents,
  // the control that opened the sub-view has it again.
  useLayoutEffect(() => {
    const root = content.current;
    if (!root) return;
    if (view === "agents" || view === "installs") {
      const from = opener.current;
      opener.current = null;
      const back = from ? root.querySelector<HTMLElement>(from) : null;
      if (back) back.focus();
      else if (!root.contains(document.activeElement)) {
        (view === "agents" ? agentRows.current : root)?.querySelector<HTMLElement>(view === "agents" ? "button:not(:disabled)" : FIRST_CONTROL)?.focus();
      }
      return;
    }
    if (!root.contains(document.activeElement)) root.querySelector<HTMLElement>(FIRST_CONTROL)?.focus();
  }, [view]);

  /** A sub-view, opened from the control `from` names: Back gives it the keyboard again. */
  const showView = (next: View, from: string) => {
    opener.current = from;
    setView(next);
  };

  useUiRequest(
    "agentMenu",
    (request) => {
      // Already open, the effect above will not run again.
      if (open) setView(request.view);
      else requestedView.current = request.view;
      setPlaceAt(request.at ?? null);
      setInstant(true);
      setOpen(true);
      return true;
    },
    answersRequests,
  );

  /** A folder typed or browsed in a form becomes the workspace's folder when the form is left or launches: the choice holds. */
  const settleFolder = (cwd: string) => {
    setTypedFolder(null);
    if (cwd.trim() && !sameFolder(cwd, launchFolder.folder)) void launchFolderStore.getState().choose(cwd).catch(folderSaveFailed);
  };

  const leaveForm = () => {
    settleFolder(current.cwd);
    setView("agents");
  };

  const place = (agent: AgentId, launch: LaunchOptions) => {
    setOpen(false);
    settleFolder(launch.cwd);
    // Remote Control is asked for one launch: the next Claude is a chat again.
    if (options?.remoteControl) setOptions((was) => (was ? { ...was, remoteControl: undefined } : was));
    // Only a Custom terminal runs its command: another agent would just carry it.
    const kept = agent === "custom" ? launch : { ...launch, command: "", shell: agent === "shell" ? launch.shell : agentShell(launch.shell) };
    // Opened by the radial menu's press (a launch, an install): launched where the right click was, and it takes the keyboard.
    if (placeAt) {
      launched.current = true;
      void launchAgent(agent, kept, placeAt)
        .then(arriveLaunched)
        .catch((error: unknown) => toastError(messages(agentsMessages).launchFailed, { error, next: messages(agentsMessages).launchNext }));
    } else uiStore.getState().setPlacing({ agent, options: kept });
  };

  const pickShell = (shell: ShellKind) => {
    setLastShell(shell);
    place("shell", { ...current, shell });
  };

  const pick = (agent: AgentId) => {
    if (agent === "ollama") showView("ollama", `[data-agent-pick="ollama"]`);
    // Several shells: which one is asked. One, or none known yet: it opens at once.
    else if (agent === "shell") {
      if (shellChoices.length > 1) showView("shell", `[data-agent-pick="shell"]`);
      else place("shell", { ...current, shell: shellChoices[0] ?? current.shell });
    }
    // The command is what a Custom terminal is: it is shown, the last one filled in, before anything runs.
    else if (agent === "custom") showView("options", `[data-agent-pick="custom"]`);
    else place(agent, current);
  };

  const launchCustom = (event: FormEvent) => {
    event.preventDefault();
    if (current.command.trim()) place("custom", current);
  };

  const changeOptions = (value: LaunchOptions) => {
    setOptions(value);
    setTypedFolder(sameFolder(value.cwd, launchFolder.folder) ? null : value.cwd);
  };

  /** A Fleet, placed as an agent is: where the radial menu was pressed, else by a click on the canvas. `fleetTypeId`: none for Generic. */
  const placeFleetOf = (fleetTypeId?: string) => {
    setOpen(false);
    if (placeAt) {
      if (fleetTypeId) placeFleet(placeAt, fleetTypeId);
      else placeFleet(placeAt);
    } else uiStore.getState().setPlacing(fleetTypeId ? { fleet: true, fleetTypeId } : { fleet: true });
  };

  const inTerminal = (run: (at?: Point) => void) => {
    setOpen(false);
    run(placeAt ?? undefined);
  };

  /** An agent's row: its pick, greyed with the reason when its binary is missing (before the agents are known, no one is known missing). */
  const agentRow = (id: AgentId) => {
    const meta = AGENTS[id];
    const usable = available(id);
    // An agent whose commands dummyPlane does not read says so in the app's hint on its row, not in a line of its own.
    const risk = usable && DELETES_NOT_BLOCKED.has(id) ? t.agentMenu.deletesNotBlocked : null;
    return (
      <div key={id} className="relative">
        {/* The app's hint says why it is greyed, on a wrapper: the disabled row takes no pointer, the wrapper does (and its cursor). Greyed by its ink (text-3, 4.5:1), only the brand tile fades: opacity-50 on the words read 2.4:1. */}
        <GreyedHint label={usable ? risk : t.agentMenu.notFound(meta.binary)} side="right" className={usable ? undefined : "cursor-not-allowed"}>
          <Button
            type="button"
            variant="ghost"
            disabled={!usable}
            data-agent-pick={id}
            data-deletes-not-blocked={risk ? id : undefined}
            aria-description={risk ?? undefined}
            onClick={() => pick(id)}
            className={cn(ROW, "disabled:opacity-100")}
          >
            <span className={cn(TILE, "group-disabled/button:opacity-50")} style={brandTile(meta.tint)}>
              <meta.Icon />
            </span>
            {/* One line: the name, its maker quiet at the right, then the Default agent's check in its own column. */}
            <span className="min-w-0 flex-1 truncate text-(length:--text-ui) leading-4 font-medium text-dp-text group-disabled/button:text-dp-text-3">{meta.label}</span>
            <span className="shrink-0 text-xs leading-4 text-dp-text-2 group-disabled/button:text-dp-text-3">{meta.vendor}</span>
            <span className={END}>{id === fallback && <Check className="size-3.5 text-dp-accent-ink" />}</span>
          </Button>
        </GreyedHint>
      </div>
    );
  };

  /** "Manager": the Default agent, opened with its Manager switch on; greyed with why when that one can run no sub-agent. */
  const managerRow = () => {
    const agent = managerAgent(agents);
    const blocked = !agent && loaded ? t.agentMenu.managerNeeds : null;
    return (
      <GreyedHint label={blocked ?? (agent && DELETES_NOT_BLOCKED.has(agent) ? t.agentMenu.deletesNotBlocked : null)} side="right" className={blocked ? "cursor-not-allowed" : undefined}>
        <Button type="button" variant="ghost" data-manager-pick disabled={!agent} onClick={() => agent && place(agent, { ...current, manager: true })} className={cn(ROW, "disabled:opacity-100")}>
          <span className={cn(NEUTRAL_TILE, "group-disabled/button:opacity-50")}>
            <UsersRound />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-(length:--text-ui) leading-4 font-medium text-dp-text group-disabled/button:text-dp-text-3">{t.agentMenu.manager}</span>
            {/* What it needs wraps rather than lose its words; the hint is one line. */}
            <span className={cn("block text-xs leading-4 text-dp-text-2 group-disabled/button:text-dp-text-3", !blocked && "truncate")}>{agent ? t.agentMenu.managerHint(AGENTS[agent].label) : blocked}</span>
          </span>
        </Button>
      </GreyedHint>
    );
  };

  /** The agents known not to be on this PC: behind "Install another agent", never in the list of what launches. */
  const toInstall = launchOrder(agents).filter((id) => id !== "shell" && missing(id));

  const entries = useMenuEntries("menu.add");
  const presets = useMenuPresets();
  const sectionTitle = (id: string) => (t.agentMenu.sections as Record<string, string>)[id] ?? id;
  const agentOf = (key: string): AgentId | null => (key === "agent.custom" ? "custom" : key.startsWith("agent.launch.") ? (key.slice("agent.launch.".length) as AgentId) : null);
  /** Whether a key of the menu shows now: an agent known not to be installed is behind "Install another agent", not here. */
  const shows = (key: string) => {
    if (key === "agent.install") return toInstall.length > 0;
    if (key === "agent.presets") return presets.length > 0;
    const id = agentOf(key);
    return id === null ? true : !missing(id);
  };
  const installRow = () => (
          <Button type="button" variant="ghost" data-install-list onClick={() => showView("installs", "[data-install-list]")} className={ROW}>
            <span className={NEUTRAL_TILE}>
              <Download />
            </span>
            <span className="min-w-0 flex-1">
              <span className={NAME}>{t.agentMenu.installAnother}</span>
              <span className={SUB}>{t.agentMenu.installAnotherHint(toInstall.map((id) => AGENTS[id].label))}</span>
            </span>
            <ChevronRight className={END} />
          </Button>
  );
  const shellRow = () => (
    <>
        {/* One row: the shell is chosen in the view it opens, among the ones this machine has. */}
        <Button type="button" variant="ghost" data-agent-pick="shell" onClick={() => pick("shell")} className={ROW}>
          <ShellIcon shell="default" />
          <span className="min-w-0 flex-1">
            <span className={NAME}>{t.agentMenu.terminal}</span>
            <span className={SUB}>{shellChoices.length ? t.agentMenu.shellChoices(shellChoices.map((shell) => SHELL_LABELS[shell])) : t.agentMenu.plainShell}</span>
          </span>
          {shellChoices.length > 1 && <ChevronRight className={END} />}
        </Button>
    </>
  );
  const fleetRow = () => (
    <>
        {/* Placed the same way as an agent. */}
        <Button
          type="button"
          variant="ghost"
          data-fleet-pick
          disabled={noFleet}
          // Fleet types to choose from: their view, as the Shell's shells. None: the fleet is placed at once.
          onClick={() => (fleetTypes.length > 0 ? showView("fleet", "[data-fleet-pick]") : placeFleetOf())}
          className={cn(ROW, "disabled:opacity-100")}
        >
          <span className={cn(NEUTRAL_TILE, "group-disabled/button:opacity-50")}>
            <Network />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-(length:--text-ui) leading-4 font-medium text-dp-text group-disabled/button:text-dp-text-3">{t.agentMenu.fleet}</span>
            {/* What it needs wraps rather than lose its words; the hint is one line. */}
            <span data-fleet-needs={noFleet || undefined} className={cn("block text-xs leading-4 text-dp-text-2 group-disabled/button:text-dp-text-3", !noFleet && "truncate")}>
              {noFleet ? fleetNeeds() : t.agentMenu.fleetHint}
            </span>
          </span>
          {fleetTypes.length > 0 && !noFleet && <ChevronRight className={END} />}
        </Button>
    </>
  );
  const kanbanRow = () => (
    <>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            placeKanban(placeAt ?? undefined);
          }}
          className={ROW}
        >
          <span className={NEUTRAL_TILE}>
            <Kanban />
          </span>
          <span className="min-w-0 flex-1">
            <span className={NAME}>{t.agentMenu.kanban}</span>
            <span className={SUB}>{t.agentMenu.kanbanHint}</span>
          </span>
        </Button>
    </>
  );
  // A conversation that exists: a chat of the engine or a terminal's saved one, picked in a list (./ConversationPicker.tsx).
  const openConversationRow = () => (
    <>
        <Button
          type="button"
          variant="ghost"
          data-open-conversation
          onClick={() => {
            setOpen(false);
            requestUi({ kind: "openConversation", at: placeAt ?? undefined });
          }}
          className={ROW}
        >
          <span className={NEUTRAL_TILE}>
            <History />
          </span>
          <span className="min-w-0 flex-1">
            <span className={NAME}>{messages(engineMessages).menu.openConversation}</span>
            <span className={SUB}>{messages(engineMessages).menu.openConversationHint}</span>
          </span>
        </Button>
    </>
  );
  const markdownRow = () => (
    <>
        {/* The system's file dialog asks which, from the project's folder; the file node shows it rendered. */}
        <Button
          type="button"
          variant="ghost"
          data-markdown-pick
          onClick={() => {
            setOpen(false);
            void placeMarkdown(placeAt ?? undefined);
          }}
          className={ROW}
        >
          <span className={NEUTRAL_TILE}>
            <FileText />
          </span>
          <span className="min-w-0 flex-1">
            <span className={NAME}>{t.agentMenu.markdown}</span>
            <span className={SUB}>{t.agentMenu.markdownHint}</span>
          </span>
        </Button>
    </>
  );
  /** One key of the menu: an agent's row, or the Manager, the presets, the Install row, the Shell, the Fleet, the board, a saved conversation or the Markdown file. */
  const row = (key: string): ReactNode => {
    if (key === "agent.install") return installRow();
    if (key === "agent.manager") return managerRow();
    if (key === "agent.presets")
      return (
        <PresetsMenuRow
          presets={presets}
          side={side === "left" ? "left" : "right"}
          at={placeAt ?? undefined}
          onStart={() => {
            // The new agent takes the keyboard, as on any launch from here.
            launched.current = true;
            setOpen(false);
          }}
        />
      );
    if (key === "agent.launch.shell") return shellRow();
    if (key === "agent.fleet") return fleetRow();
    if (key === "studio.kanban") return kanbanRow();
    if (key === "studio.openConversation") return openConversationRow();
    if (key === "studio.markdown") return markdownRow();
    const id = agentOf(key);
    return id === null ? null : agentRow(id);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Its trigger opened it: it grows from it, as a popover does.
        if (next) setInstant(false);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>{trigger(open)}</PopoverTrigger>
      <PopoverContent
        ref={content}
        side={side}
        align="start"
        data-instant={instant ? "" : undefined}
        // A column: capped at the room under the title bar, its rows scroll and the folder bar and the Options footer stay.
        className="flex w-72 flex-col p-1"
        onOpenAutoFocus={(event) => {
          // The launch folder's Change folder comes first, but the first thing to reach is an agent: Enter launches it, not the picker.
          const first = agentRows.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!launched.current) return;
          launched.current = false;
          event.preventDefault();
        }}
      >
        {view === "agents" && (
          <>
            <LaunchFolderBar
              onNewWorktree={() => {
                // Its window takes the keyboard: the + button must not take it back.
                launched.current = true;
                setOpen(false);
                askFresh();
              }}
            />
            {/* 2 px of room for the rows' focus ring, which the scroll would clip; 12 px under the folder's line to the first heading. */}
            <div ref={agentRows} data-agent-rows className="-mx-0.5 -mb-0.5 flex min-h-0 flex-col overflow-y-auto px-0.5 pt-3 pb-0.5">
              {entries.pinned.some(shows) && (
                <Section name="pinned" title={t.agentMenu.sections.pinned}>
                  {entries.pinned.filter(shows).map((key) => <Fragment key={key}>{row(key)}</Fragment>)}
                </Section>
              )}
              {entries.sections
                .filter((section) => section.keys.some(shows))
                .map((section) => (
                  <Section key={section.id} name={section.id} title={sectionTitle(section.id)}>
                    {section.keys.filter(shows).map((key) => <Fragment key={key}>{row(key)}</Fragment>)}
                  </Section>
                ))}
            </div>
            <div className={FOOT}>
              <span className="min-w-0 truncate">{placeAt ? t.agentMenu.placedWhereClicked : t.agentMenu.thenClickCanvas}</span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-launch-options
                className="-mr-2 shrink-0 px-2 text-(length:--text-ui) font-normal text-dp-text-2 hover:text-dp-text"
                onClick={() => showView("launch", "[data-launch-options]")}
              >
                {t.agentMenu.options}
              </Button>
            </div>
          </>
        )}
        {view === "options" && (
          // A form, so Enter in the command launches it.
          <form onSubmit={launchCustom}>
            <LaunchOptionsForm
              value={current}
              shells={shellChoices}
              onChange={changeOptions}
              showCommand
              title={t.options.customTitle}
              onBack={leaveForm}
              footer={
                <Button type="submit" disabled={!current.command.trim()} className="w-full">
                  {t.agentMenu.launchCustom}
                </Button>
              }
            />
          </form>
        )}
        {view === "launch" && (
          <LaunchOptionsForm
            value={{ ...current, shell: agentShell(current.shell) }}
            shells={agentShells}
            onChange={changeOptions}
            showCommand={false}
            showRemote
            onBack={leaveForm}
            footer={<p className={NOTE}>{t.agentMenu.optionsHint}</p>}
          />
        )}
        {view === "shell" && (
          <ShellPicker
            shells={shellChoices}
            chosen={chosenShell ?? shellChoices[0]}
            hint={placeAt ? t.agentMenu.placedWhereClicked : t.agentMenu.thenClickCanvas}
            onBack={() => setView("agents")}
            onPick={pickShell}
          />
        )}
        {view === "fleet" && (
          <FleetTypePicker
            types={fleetTypes}
            hint={placeAt ? t.agentMenu.placedWhereClicked : t.agentMenu.thenClickCanvas}
            onBack={() => setView("agents")}
            onPick={placeFleetOf}
          />
        )}
        {view === "ollama" && (
          <OllamaPicker
            aiderAvailable={available("aider")}
            onBack={() => setView("agents")}
            onPick={(ollama) => place("ollama", { ...current, ollama })}
            onPull={(model) => inTerminal((at) => void pullOllamaModel(model, at))}
          />
        )}
        {view === "installs" && (
          <InstallAgentList
            ids={toInstall}
            onBack={() => {
              // Back gives the keyboard to the row that opened this list.
              opener.current = "[data-install-list]";
              setView("agents");
            }}
            onInstall={(id) => {
              installBack.current = "installs";
              showView({ install: id }, `[data-install="${id}"]`);
            }}
          />
        )}
        {typeof view === "object" && (
          <InstallPrompt key={view.install} agent={view.install} onBack={() => setView(installBack.current)} onRun={() => inTerminal((at) => void installAgent(view.install, at))} />
        )}
      </PopoverContent>
    </Popover>
  );
}
