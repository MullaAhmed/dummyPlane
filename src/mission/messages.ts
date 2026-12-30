import { inLine, stateWords } from "@/agents/messages";
import { defineMessages, plural } from "@/i18n";
import { clip } from "@/agents/taskSummary";

/** "a", "a and b", "a, b and c". */
const listed = (parts: readonly string[]) => (parts.length < 3 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

/** " (4)" after a heading, nothing when the count is said elsewhere. */
const counted = (count: number | undefined) => (count === undefined ? "" : ` (${count})`);

export const missionMessages = defineMessages({
    // The first words of the mission's status line, beside its dot.
    state: {
      redaction: "Ready for a goal",
      plan: "Plan proposed · waiting for the go-ahead",
      lancement: "Forming the team…",
      en_cours: "In progress",
      terminee: "Finished",
    },
    // Instead of the state, beside the red dot, when the go-ahead did not start the mission (`mission.error`): nothing
    // ran, it waits at its plan. The reason is the line's hint, and the problem in the foot says it with the next step.
    stateError: "Not started",
    launchFailed: {
      title: "The mission did not start",
      next: "The Fleet was told why: start again once it is fixed, or ask it for another plan",
      // The refusal is a folder or branch an earlier mission left: the fix is the Fleet's "Clean up leftovers".
      inTheWay: "A folder or branch from an earlier mission is in the way",
    },
    // A mission ended by a stop, the user's or the Fleet's (`stopMission`), where one that finished says Finished.
    stopped: "Stopped",
    report: { termine: inLine(stateWords.done), bloque: inLine(stateWords.blocked), echec: inLine(stateWords.failed) },
    // The rows' words, the state table's in a line; "stopped" is no table state: no process runs (stopped, starting, or its agent exited back to the shell).
    agent: { travaille: inLine(stateWords.working), attend: inLine(stateWords.waiting), inactif: inLine(stateWords.ready), arrêté: "stopped" },
    // What a plan row says of an agent the mission opens for the task (`NEW_AGENT` is the internal id, never shown).
    newAgent: "new agent",
    level: { faible: "low", moyen: "medium", eleve: "high", extreme: "extreme" },
    title: (name: string) => `Mission${name ? ` · ${name}` : ""}`,
    // A Fleet with no goal yet: the field at the head of the panel takes it (`GoalField`); the terminal still does.
    goal: {
      label: "Goal",
      placeholder: "What should the Fleet get done?",
      keys: "Enter starts · Shift+Enter adds a line",
      start: "Start",
      // The status line while the Fleet's own turn runs before any plan, the goal sent here or typed in its terminal: the header pill's word.
      working: stateWords.working,
    },
    // The plan's heading in the panel, and its size beside it.
    planHeading: "Plan",
    planSize: (tasks: number, lanes: number) => `${plural(tasks, "task", "tasks")}${lanes > 0 ? ` in ${plural(lanes, "lane", "lanes")}` : ""}`,
    // What each task asks of its agent, in full, under its title: shut at first, so the plan reads as its lanes.
    showBriefs: "Show briefs",
    hideBriefs: "Hide briefs",
    // A lane whose tasks go to an agent linked before the mission, which gave the lane its name.
    linkedAgent: "linked agent",
    // The mission's lanes, in the words of Library > Fleet types: each with its agents, what waits in it and what is in.
    lanes: {
      label: "Lanes",
      // The tasks with no lane, last: a new agent for each, which closes once its work is merged.
      solo: "One-off tasks",
      // A role with a cap: its agents at work against it, where Settings says "up to 2 at once".
      atWork: (held: number, width: number) => `${held} of ${width} at work`,
      atWorkHint: "Agents at work in this lane; at its cap, tasks wait",
      // Its tasks by where they stand, on the button that lists them. Queued: no agent has taken it yet.
      queued: (count: number) => `${count} queued`,
      notStarted: (count: number) => `${count} not started`,
      toMerge: (count: number) => `${count} to merge`,
      merged: (count: number) => `${count} merged`,
      failed: (count: number) => `${count} ${inLine(stateWords.failed)}`,
      blocked: (count: number) => `${count} ${inLine(stateWords.blocked)}`,
      reassigned: (count: number) => `${count} reassigned`,
      handedOn: (count: number) => `${count} handed on`,
      // After the button's words, for a screen reader: whose tasks they are.
      of: (lane: string) => ` in ${lane}`,
      // The lists the button opens, each under its word.
      lists: { queued: "Queued", notStarted: "Not started", earlier: "Earlier", handedOn: "Handed on" },
      // Before a waiting task in view: the first in line while nobody in the lane is at work, and why it has not started.
      next: "Next",
      starting: "an agent is starting on it",
      seat: "starts once a seat is free",
      show: (agent: string) => `Show ${agent}'s terminal`,
    },
    // A task handed on inside the team: who handed it, from which lane, to which, and why (hand_off's own words).
    handOff: {
      // An agent that handed its own task on and waits for its lane's next: where its report's word would stand.
      state: "handed on",
      in: (from: string, lane: string | undefined, why: string) => `from ${from}${lane && lane !== from ? ` (${lane})` : ""}: ${why}`,
      out: (to: string, why: string) => `to ${to}: ${why}`,
      // Handed on as many times as a task may be: dummyPlane refuses the next hand-off and tells the Manager.
      limit: (count: number) => `Handed on ${count} times: its next move is the Manager's`,
    },
    settings: "Settings",
    settingsSummary: (agents: number) => `up to ${plural(agents, "agent", "agents")} at once`,
    min: "min",
    maxAgents: "Max active agents",
    maxAgentsHint: "The most agents working at once",
    routerLabel: "Model router",
    // A team on a CLI whose models Settings has not mapped by level: nothing to route, the row says so and how to change it (opens Settings > Agents).
    routerUnmapped: (cli: string) => `Map ${cli} models in Settings`,
    // A team row's model when dummyPlane picked none: the CLI starts on its own default.
    modelDefault: (cli: string) => `${cli} default`,
    routerTitle: "Model router: each agent's model follows its task's level",
    // The switch beside a header's chips: its name stays, its state is aria-pressed's.
    routerSwitch: "Model router",
    // Its hint: it stands beside the chat's own model, which it does not pick.
    routerHint: "Model router: picks the model of its sub-agents",
    // The switch's word in a terminal's foot, beside Link: its name stays routerSwitch, which holds it.
    routerShort: "Router",
    // Under the Edit panel's row: what its switch does.
    routerPicks: "Picks the model of its sub-agents",
    // Beside a switch the user set, on or off: unsets it, so it follows Settings again, or the Fleet's or spawner's switch above it.
    routerFollow: { settings: "Follow Settings", above: "Follow the switch above" },
    // The same way back in a menu, where the row stands alone and must name its switch.
    routerFollowRow: { settings: "Model router: follow Settings", above: "Model router: follow the switch above" },
    // A switch with nothing to route (`routerInert`), greyed out on every terminal that has none: why, in its hint, its menu entry's title and its Edit panel's line.
    routerInert: {
      agent: (who: string) => `${who} can't open sub-agents, so the router has nothing to route here`,
      manager: "A Manager opens no sub-agents; its Fleet's switch routes the mission",
    },
    // Who "can't open sub-agents": a CLI goes by its name (`AGENTS`), a shell and a custom command by what they are.
    routerInertWho: { shell: "A shell", custom: "A custom command" },
    linked: (count: number) => plural(count, "agent linked", "agents linked"),
    done: "Done",
    link: "Link",
    total: (total: number, away: number | undefined) => `${total} agent minutes${away ? ` · ${away} min away` : ""}`,
    // The tasks no agent has taken yet: queued, not waiting (Waiting is what an agent asks of the person).
    queued: (count: number) => `Queued (${count})`,
    // The same tasks once the mission ended: no agent will take them.
    notStarted: (count: number) => `Not started (${count})`,
    // A waiting task that waits for others (`waitsFor`): no agent takes it before each is done and merged.
    waitsFor: (titles: string) => `waits for ${titles}`,
    // The Fleet's proposed change to the waiting tasks while the mission runs: nothing changes before the user applies it.
    amendment: {
      // The mission's status line while they wait: beside the "waiting" dot.
      state: "Changes proposed · waiting for the go-ahead",
      title: "The Fleet proposes changing the waiting tasks",
      added: (count: number) => `Added (${count})`,
      edited: (count: number) => `Edited (${count})`,
      dropped: (count: number) => `Dropped (${count})`,
      apply: "Apply the changes",
      decline: "Decline",
      applyTitle: "Change the waiting tasks as proposed. The tasks at work stay as they are.",
      declineTitle: "Keep the waiting tasks as they are; the Fleet is told",
      // An amendment that opens the next phase at its gate (plan approval by phase): approving it is the gate's answer.
      opens: (phase: string) => `Approving opens the ${phase} phase`,
      applyOpens: (phase: string) => `Apply and open ${phase}`,
      declineOpens: (phase: string) => `Keep ${phase} closed and the waiting tasks as they are; the Fleet is told`,
    },
    // Toast title when the user applies changes a task started meanwhile has made out of date: nothing was changed.
    amendmentVoid: "The changes no longer apply",
    amendmentVoidNext: "The Fleet was told why",
    // A team member that reported blocked asks the person: its question stands in the foot (`BlockedPrompt`), and on its row.
    blocked: {
      title: (name: string) => `${name} is blocked`,
      show: (name: string) => `Show ${name}`,
      showTitle: (name: string) => `Show ${name}'s terminal, where you answer`,
      more: (count: number) => `+ ${plural(count, "more agent blocked", "more agents blocked")}`,
    },
    // What a Fleet waits on, under the waiting notice's first line (`./decisions`): a plan, by its mission's name and size.
    decision: {
      plan: (name: string, count: number) => [name, plural(count, "sub-task", "sub-tasks")].filter(Boolean).join(" · "),
    },
    nightBadge: "overnight",
    nightLeft: (minutes: number) => `overnight · ${minutes} min left`,
    morning: {
      title: "Morning report",
      // The night's outcome in one line, each figure with its word (a figure that is 0 is left out).
      figure: { done: inLine(stateWords.done), failed: inLine(stateWords.failed), blocked: inLine(stateWords.blocked), unfinished: "not finished", left: "dropped", waiting: "in the queue" },
      nothing: "Nothing ran",
      // The one next step, pointing at what the foot below offers.
      next: {
        stop: (running: number) => (running > 0 ? `Stop the mission below, or let ${running === 1 ? "its agent" : `its ${running} agents`} at work finish` : "Stop the mission below: nothing runs any more"),
        land: (target: string) => `Land the night's work on ${target} below`,
        clean: "Clean up the mission below once you have read this",
      },
      time: (elapsed: number, away: number | undefined) => `${elapsed}${away ? ` / ${away}` : ""} min`,
      count: (title: string, count: number) => `${title} (${count})`,
      check: "To check by hand",
      done: stateWords.done,
      failed: "Failed or blocked",
      unfinished: "Not finished",
      left: "Dropped by the Manager",
      waiting: (tasks: string) => `Left in the queue: ${tasks}`,
    },
    nightButton: "Overnight run",
    overnight: {
      title: "Overnight run",
      titleChange: "Change the night",
      description: "Works through the tickets that fit your time away",
      time: "Time and team",
      away: "Away for",
      awayLabel: "Time away (hours)",
      hours: "hours",
      agents: "Agents at once",
      agentsLabel: "Number of agents working at once",
      awayInvalid: (max: number) => `More than 0 and up to ${max} hours`,
      agentsInvalid: (max: number) => `A whole number from 1 to ${max}`,
      ends: (clock: string, windDown: number) => `Ends around ${clock} · the last ${windDown} min are kept to merge and wrap up`,
      source: "Tickets",
      sources: { github: "GitHub issues", backlog: "BACKLOG.md", linear: "Linear" },
      sourceHelp: {
        github: "Open issues with a label: anyone can open an issue, only people with rights can label one",
        backlog: "The unticked top-level items of the project's BACKLOG.md",
        linear: "Read by the Fleet through Linear's read-only server, in one team, with a label",
      },
      label: "Label",
      labelLabel: "Issue label",
      team: "Team",
      teamLabel: "Linear team key or name",
      teamPlaceholder: "ENG",
      permission: "What agents may do unasked",
      permissions: { ask: "Ask first", edits: "Edit files", work: "Edit and run" },
      // Each one reads on its own line, under its option's name.
      permissionHelp: {
        ask: "An agent stops at its first question until you are back",
        edits: "Edits and mkdir, mv, cp run unasked; other commands stop the agent",
        // The widest option wears a warning mark (`OvernightDialog`): its line says what is open, plainly.
        work: "Every command runs unasked; the network and your signed-in accounts are open",
      },
      // A Codex team (checked on Codex 0.167): its sandbox keeps .git read-only, so a commit needs it off or a yes.
      permissionHelpCodex: {
        ask: "Your own Codex settings apply: an agent waits for you only where they make it ask",
        edits: "Edits and sandboxed commands in its folder run unasked. Codex's sandbox keeps .git read-only: to commit, an agent asks you, or fails",
        work: "No sandbox: every command runs unasked. Network, your accounts and deletes outside the worktree are open",
      },
      fleetNight: "The Fleet only plans: it never edits files or runs commands",
      fleetNightCodex: "The Fleet itself runs in Codex's read-only sandbox and never waits for a yes: it reads the repository and cannot write to it",
      noPush: "Pushes and pull requests are blocked tonight: a guard, not a lock",
      noPushCodex: "Pushes are blocked tonight: a guard, not a lock. With every command allowed, an agent could still open a pull request.",
      // Behind the guard's line, on hover and on the keyboard: how it was passed, for whoever weighs it.
      noPushWhy: "Why only a guard?",
      noPushHint: "A review got past it with -c remote.origin.pushurl and GIT_CONFIG_COUNT=0. Your own settings are not changed.",
      start: "Start",
      starts: { wait: "When I approve the plan", auto: "As soon as the plan is ready" },
      startHelp: {
        wait: "You check the plan in the Fleet's panel, then start it",
        auto: "Leave now: nobody needs to answer",
      },
      checks: "Before you go",
      checking: "Checking the project…",
      checkFailed: "The project could not be checked",
      checkNext: "Check that git and gh run in a terminal, then try again",
      checkAgain: "Try again",
      check: {
        git: "The folder is a git repository",
        gh: "GitHub CLI answers",
        linear: "Linear is connected to the Fleet",
        awake: "Keeps the PC awake (closing the lid still sleeps it)",
      },
      blocked: {
        git: "The canvas's folder is not a git repository",
        gh: "gh does not answer: install GitHub CLI and sign in, or choose another source",
        linear: "Linear is not connected to the Fleet yet",
      },
      connectLinear: "Connect Linear",
      linearAgain: "Sign in to Linear again",
      linearSteps: "Sign in to Linear in the terminal",
      linearStepsNext: "Type /mcp, pick linear, Authenticate, reopen Overnight run",
      linearStepsCodex: "Approve Codex's Linear sign-in in your browser",
      linearStepsCodexNext: "Then open Overnight run again",
      linearSigned: "Linear is signed in",
      linearFailed: "Linear's sign-in did not finish",
      usage: (percent: number) => `Plan usage at ${percent} %: the night could stop on the limit`,
      cancel: "Cancel",
      prepare: "Prepare the night",
      update: "Update the night",
    },
    night: {
      title: "Overnight run",
      edit: "Change the night",
      cancel: "Cancel the night",
      away: "Away",
      awayValue: (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`),
      left: (minutes: number) => `${minutes} min left`,
      agents: "Agents",
      agentsValue: (count: number) => `${count} at once`,
      tickets: "Tickets",
      github: (label: string) => `GitHub issues · label ${label}`,
      backlog: "BACKLOG.md",
      linear: (team: string, label: string) => `Linear · team ${team} · label ${label}`,
      permission: "Unasked",
      start: "Start",
    },
    launching: "Starting…",
    // A mission its Manager runs: who runs the team, and where its cards are.
    runBy: (manager: string) => `Run by ${manager}`,
    showManager: "Manager",
    showManagerTitle: (manager: string) => `Show ${manager}, who runs the team`,
    // The go-ahead's choice of board: the one wired to the Fleet by default, or a board of its own.
    runOnBoard: "Run on board",
    newBoard: "New board",
    showBoard: "Board",
    showBoardTitle: "Show the mission's board",
    launch: "Start the mission",
    // Beside it, before the go-ahead: how to change the plan, and the way to drop it.
    changePlan: "To change the plan, tell the Fleet what you want",
    discard: "Discard",
    discarded: "Plan discarded",
    undoDiscard: "Undo",
    reviewTitle: (name: string) => `Review ${name}'s work`,
    reviewLabel: (name: string) => `Review of ${name}`,
    diff: "diff",
    merged: " · merged",
    finishedBefore: (tasks: string) => `Already finished: ${tasks}`,
    spent: (spent: number, budget: number) => `${spent} / ${budget} min`,
    // Past its budget: the word says it as the danger colour and the mark do (never the colour alone).
    spentOver: (spent: number, budget: number) => `${spent} / ${budget} min over`,
    // The steps an agent went through, counted and named, spaced as the time is: never two bare fractions side by side.
    steps: (done: number, total: number) => `${done} / ${total} steps`,
    // A budget that is only a target (a fleet type's "targets"): passing it is no overrun, so it never turns red.
    spentTarget: (spent: number, budget: number) => `${spent} / ${budget} min target`,
    // Max active agents, once the fleet type set it at the plan (the user may still change it).
    setByType: "set by the type",
    // A typed mission's parts (docs/design/fleets.md, docs/fleet.md "Fleet types"). A Generic mission shows none of them
    // but a task's preset.
    typed: {
      // A task's facts on a quiet line under its title, in this order: what holds it, its role, its phase (only when it is not
      // the strip's current one), the preset its agent starts from (only when it is not the role's own name): each said once.
      phase: (title: string) => `${title} phase`,
      // Away from its lane's row (the changes proposed to the waiting tasks), a Generic task's lane; a role says its name.
      lane: (name: string) => `${name} lane`,
      preset: (name: string) => `${name} preset`,
      // Deleted since the plan: its agent starts without one.
      presetDeleted: (name: string) => `${name} preset, deleted`,
      // A role's preset on a team of another CLI: presets apply to Claude agents only.
      noPreset: (cli: string) => `no preset (${cli})`,
    },
    // What holds a waiting task. Its phase not open yet is a heading over the tasks it holds (`heading`, each with its
    // count: the rows say nothing of it), or the reason beside a lane's next task (`next`); a shared worktree to merge
    // first is said on its row.
    hold: {
      heading: {
        // No count inside a lane: its button says how many wait, and its next one stands above the heading.
        phaseBefore: (phase: string, after: string, count?: number) => `${phase} opens once ${after} settles${counted(count)}`,
        phaseGate: (phase: string, count?: number) => `After the ${phase} gate${counted(count)}`,
        phaseLater: (phase: string, count?: number) => `${phase} is not open yet${counted(count)}`,
      },
      next: {
        before: (after: string) => `starts once ${after} settles`,
        gate: (phase: string) => `starts after the ${phase} gate`,
        later: (phase: string) => `starts once ${phase} opens`,
      },
      group: (title: string) => `waits for ${title}'s shared worktree to merge`,
    },
    // The mission's phases, as the mission tool gives them: where each stands, the current one clear.
    phases: {
      label: "Phases",
      state: { settled: "settled", open: "open", toPlan: "open, waiting for its tasks", gate: "waiting at its gate", later: "waiting" },
      // Before the go-ahead: the first phase opens with it, and its gate is the go-ahead's own question.
      opensAtGoAhead: "opens at the go-ahead",
      goAheadAnswers: (gate: string) => `Your go-ahead answers its gate: ${gate}`,
      // Under approval by phase, at the next phase's gate: the Fleet asks it, and the approval of its tasks opens it.
      gateByFleet: "The Fleet asks you, then proposes its tasks: approving them opens it",
      gate: (gate: string) => `Gate: ${gate}`,
    },
    // A whole plan's phase at its gate: the user opens it here (the Manager's need_user points the Fleet here too).
    gate: {
      state: (phase: string) => `${phase} at its gate · waiting for your answer`,
      title: (phase: string) => `Open the ${phase} phase?`,
      answer: "Your answer",
      answerPlaceholder: "Optional: the Fleet and the Manager read it",
      open: (phase: string) => `Open ${phase}`,
      openHint: "Tasks start as seats free; the Fleet and Manager hear your answer",
      failed: "Could not open the phase",
    },
    // A typed mission's shared worktrees (one per role and phase): who is in each and where its commit stands.
    groups: {
      // In its role's lane: the phase alone sets one apart from another.
      name: (phase: string) => (phase ? `${phase} shared worktree` : "Shared worktree"),
      atWork: (names: string) => `${names} at work`,
      undecided: (names: string) => `${names} to be decided`,
      coming: (count: number) => `${plural(count, "task", "tasks")} to start`,
      waits: (parts: string) => `waits: ${parts}`,
      due: "ready to commit",
      committing: "committing",
      committed: (sha: string) => `committed ${sha}, merging`,
      committedEmpty: "nothing to commit, merging",
      merged: (sha: string) => `committed ${sha} · merged`,
      mergedEmpty: "nothing to commit · merged",
      // A finished mission's group: its merge never came.
      notMerged: (sha: string) => `committed ${sha}, not merged`,
      notMergedEmpty: "nothing to commit, not merged",
      conflict: "merge conflicts",
      conflictFiles: (files: string) => `merge conflicts: ${files}`,
      conflictHint: "An agent resolves it in the shared worktree; the merge retries",
      commitFailed: "commit failed",
      mergeFailed: "merge failed",
      failedHint: "The Manager's next merge tries it again",
      outside: (folder: string, files: string) => `written outside ${folder}: ${files}`,
    },
    // The scratch folder dummyPlane made at the go-ahead, outside the repo: what a type's roles build and nobody keeps.
    scratch: {
      label: "Scratch folder",
      show: "Show",
      showHint: "Show it in your file manager",
      // Who may use it: every Claude session of the mission is started with --add-dir on it, no other CLI's.
      grant: "Every Claude agent of the mission may read and write it",
      grantOther: (cli: string) => `${cli} agents are not granted it: their sandbox may refuse it`,
      showFailed: "Could not show the scratch folder",
      showNext: "It may have been moved or deleted",
    },
    cleanFailed: "Could not clean up the mission",
    // What a cleanup did, for the user, from the panel's button or the Fleet's clean_up_mission alike (`./cleanup.ts`):
    // the title, then counts (what went, what was saved first, what stays and why), never the names: they are the Fleet's to read.
    cleanedTitle: (name: string) => (name ? `Mission ${clip(name, 30)} cleaned up` : "Mission cleaned up"),
    cleanedRemoved: (worktrees: number, branches: number) =>
      worktrees + branches === 0 ? "Nothing removed" : `${[worktrees > 0 ? plural(worktrees, "worktree", "worktrees") : "", branches > 0 ? plural(branches, "branch", "branches") : ""].filter(Boolean).join(" and ")} removed`,
    cleanedSaved: (count: number) => `${plural(count, "WIP commit", "WIP commits")} saved`,
    cleanedMoved: (folders: readonly string[]) => `Files kept in ${folders.join(", ")}`,
    // `reasons`: why they stay, as the backend said each, the same ones said once.
    cleanedKept: (count: number, reasons: string) => `${count} kept${reasons ? ` (${reasons})` : ""}`,
    cleanedOpen: (count: number, reasons: string) => `${plural(count, "agent", "agents")} left open${reasons ? ` (${reasons})` : ""}`,
    cleanUnderWay: "This clean-up is already under way",
    cleanUnderWayNext: "Its result shows here when it ends",
    // "Clean up leftovers", the worktrees and branches past missions left in the project, and the question it asks
    // first, with what becomes of each: only the user's Clean up acts (`./leftovers.ts`).
    leftovers: {
      button: "Clean up leftovers",
      // The Fleet's ⋯ menu row that asks it: the question then stands in the panel's foot.
      menu: "Clean up leftovers",
      // The mission's status line while the question stands, beside the "waiting" dot.
      state: "Leftovers to clean up · waiting for your answer",
      hint: "Worktrees and branches that past missions left in this project",
      title: "Clean up the leftovers of past missions?",
      // What they are, then what the click does and what it leaves, in the future, as counts: the names and paths are behind "Show details".
      body: (worktrees: number, branches: number) => `${plural(worktrees, "worktree", "worktrees")}, ${plural(branches, "branch", "branches")}. Nothing is pushed; the running mission is untouched.`,
      /** The question's toast, while its panel is out of sight: one line. `closing`: the finished terminals that close first. */
      asks: (worktrees: number, branches: number, closing: number) =>
        `${plural(worktrees, "worktree", "worktrees")}, ${plural(branches, "branch", "branches")}${closing > 0 ? `; closes ${plural(closing, "finished agent", "finished agents")}` : ""}`,
      // `wip`: how many of the worktrees that go hold uncommitted work, committed on their branch first; `target`: the branch their work is on.
      removes: (plan: { worktrees: number; wip: number; branches: number; folders: number; target: string }) => {
        const parts = [
          plan.worktrees > 0
            ? `${plural(plan.worktrees, "worktree", "worktrees")}${plan.wip > 0 ? (plan.worktrees === 1 ? " (its changes saved as a WIP commit)" : ` (${plan.wip} with changes saved as WIP commits)`) : ""}`
            : "",
          plan.branches > 0 ? `${plural(plan.branches, "branch", "branches")} already on ${plan.target}` : "",
          plan.folders > 0 ? `${plural(plan.folders, "half-deleted folder", "half-deleted folders")}` : "",
        ].filter(Boolean);
        return parts.length > 0 ? `Removes ${listed(parts)}.` : "";
      },
      // `reasons`: why each kind stays, as the backend said each, the same ones said once.
      keeps: (plan: { worktrees: number; worktreeReasons: string; branches: number; branchReasons: string }) => {
        const parts = [
          plan.worktrees > 0 ? `${plural(plan.worktrees, "worktree", "worktrees")}${plan.worktreeReasons ? ` (${plan.worktreeReasons})` : ""}` : "",
          plan.branches > 0 ? `${plural(plan.branches, "branch", "branches")}${plan.branchReasons ? ` (${plan.branchReasons})` : ""}` : "",
        ].filter(Boolean);
        return parts.length > 0 ? `Keeps ${listed(parts)}.` : "";
      },
      aside: "Files nothing makes again, and .env files, are put aside before their worktree goes.",
      showDetails: "Show details",
      hideDetails: "Hide details",
      // The answer's own count: Clean up, then what it takes away.
      cleanCount: (worktrees: number, branches: number, folders: number) =>
        ["Clean up", [worktrees > 0 ? plural(worktrees, "worktree", "worktrees") : "", branches > 0 ? plural(branches, "branch", "branches") : "", folders > 0 ? plural(folders, "folder", "folders") : ""].filter(Boolean).join(", ")]
          .filter(Boolean)
          .join(" "),
      worktreeGoes: "will be removed",
      // The finished terminals (an agent that reported or stopped) still in the worktrees that go: the click closes them first.
      closing: (names: readonly string[]) => `Finished agents still in them close first: ${names.join(", ")}`,
      wip: (branch: string) => `its uncommitted work is committed on ${branch} first ("WIP saved at clean-up")`,
      moves: (files: readonly string[], count: number, folder: string) =>
        `${files.join(", ")}${count > files.length ? `, +${count - files.length} more` : ""} go to ${folder} first`,
      gone: "its folder is gone: only git's record of it goes",
      kept: (why: string) => `kept: ${why}`,
      deleted: (target: string) => `will be deleted: its work is on ${target}`,
      trash: (count: number) => `${plural(count, "folder", "folders")} a clean-up left half-deleted: will be deleted, their work saved already`,
      strays: (names: string) => `Not git worktrees, left as they are: ${names}`,
      clean: "Clean up",
      notNow: "Not now",
      nothing: "No leftovers from past missions",
      allKept: "Nothing to clean up",
      allKeptWhy: (kept: readonly string[]) => `Kept: ${kept.join("; ")}`,
      done: "Leftovers cleaned up",
      failed: "Could not clean up the leftovers",
      launching: "A mission is starting in this project: clean up leftovers once it runs",
      underWay: "Clean-up already under way",
      // Under a failed clean-up's title, what to do: the lines above are the agent's words.
      launchingNext: "A mission is starting: try once it runs",
      noProject: "This Fleet's canvas has no project folder",
    },
    // Why a team terminal stays open (`./keptOpen.ts`): at the cleanup, and to its Manager's close_agent.
    /** Why the clean-up keeps a shared worktree dummyPlane never committed (`@/mission/sharedGroups`): its agents, by name. */
    sharedUncommitted: (names: string) => `shared worktree of ${names}, never committed`,
    openWhy: {
      launching: "still starting",
      restarting: "starting again",
      dialog: "waiting on a dialog only the user answers",
      atWork: "at work",
      waiting: "waiting for an answer",
      moving: "being handed work",
      subAgents: "its own sub-agents are at work",
      user: "the user is at its terminal",
    },
    clean: "Clean up the mission",
    // "Stop the mission" while it runs, and the question it asks first: what stopping does (`stopMission`, ./stop.ts).
    stop: "Stop the mission",
    stopTitle: (name: string) => (name ? `Stop the mission “${name}”?` : "Stop the mission?"),
    // `manager`: a Manager runs it (a mission run the old way has none).
    stopDescription: (manager: boolean) =>
      `Its agents close; ${manager ? "the Manager, " : ""}branches and worktrees stay. Clean up later to remove merged worktrees.`,
    stopCancel: "Cancel",
    // A stall only the user can end (`./stalls.ts`): the popup, and the notification panel's entry.
    // It stays until the agent no longer waits, so it says since when: a count of minutes would be wrong a minute later.
    stuckTitle: (name: string, since: string) => `${name} · Waiting since ${since}`,
    /** `asks`: the agent's own words, as the waiting notice shows them. */
    stuckQuestion: (asks: string | undefined) => asks ?? "A dialog is open in its terminal",
    stuckLogin: "Its login expired: run /login in its terminal",
    show: "Show",
    // The usage limit (`./stalls.ts`): one popup and panel entry for the account, not one for each agent that hit it.
    limitTitle: (resets: string | null) => (resets ? `Usage limit reached · resets ${resets}` : "Usage limit reached"),
    limitBody: (names: readonly string[], holds: boolean) =>
      `${names.length > 2 ? plural(names.length, "agent", "agents") : names.join(" and ")} stopped. ${holds ? "Missions resume then" : "No reset time is given: only you can lift it"}`,
    overBudgetTwice: (name: string) => `${clip(name, 30)} is twice over budget`,
    overBudgetTwiceNext: (budget: number) => `${budget} min budget, no report yet`,
    // The toast when the user starts a mission's agent again while the team is full (`./restartWatch.ts`).
    pastMaxAgents: (active: number, max: number) => `${active} agents at work, the limit is ${max}`,
    pastMaxAgentsNext: "No new one starts until fewer are",
    // The question `land` asks, in the Fleet's panel and a toast: only the user's click lands (`./land.ts`).
    land: {
      // The mission's status line while the question stands, beside the "waiting" dot.
      state: (target: string) => `Ready to land on ${target} · waiting for your answer`,
      title: (target: string) => `Land the mission on ${target}?`,
      body: (target: string, count: number, branch: string) => `${target} gets ${plural(count, "commit", "commits")} of ${branch}, by fast-forward. Nothing is pushed.`,
      /** The question's toast, while its panel is out of sight: one line of what the click does. The panel says the whole. */
      asks: (count: number) => `Adds ${plural(count, "commit", "commits")}, pushes nothing`,
      asksMoved: (target: string) => `${target} moved: it is merged in first, then you are asked again`,
      moved: (target: string, branch: string) =>
        `${target} moved since the mission started: Land first merges it into ${branch}, in the mission's worktree, never in your checkout. Its checks run again, then you're asked again.`,
      more: (count: number) => `+${count} more`,
      land: "Land",
      notNow: "Not now",
      landed: (target: string, count: number) => `${plural(count, "commit", "commits")} landed on ${clip(target, 30)}`,
      upToDate: (target: string) => `${target} already has the mission's commits`,
      // What stays in the panel after a refused Land, its status line first.
      notLanded: "Not landed",
      again: "Land again",
      dirty: (target: string) => `Not landed: ${target} has uncommitted changes`,
      dirtyNext: (files: string) => `Nothing was touched. Commit or set aside ${files}, then land again.`,
      merged: (target: string) => `${clip(target, 20)} moved, merged into the mission`,
      mergedNext: "Your checkout is untouched; you are asked again",
      // A Land refused, as a toast says it (the panel's words are dirty, conflict and their next lines above).
      refused: (target: string) => `Not landed on ${clip(target, 30)}`,
      refusedDirtyNext: (files: string) => `Commit or set aside ${files} first`,
      refusedConflictNext: (files: string) => `Conflicts in ${files}: an agent resolves them`,
      conflict: (target: string) => `Not landed: ${target} moved and conflicts`,
      conflictNext: (files: string) => `The merge was undone (${files}). An agent resolves it, then you're asked again.`,
      failed: "Could not land the mission",
    },
  });
