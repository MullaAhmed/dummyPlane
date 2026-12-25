# Idle agents sleep, agents wake them (2026-12-16)

The user asked: "if an agent is idle for more than 10 minutes with no shell or subagents running then it should stop", and "agents can wake up sleeping agents".

## What sleeps

A Claude agent stops its process (`src/agents/idleStop.ts`) once all of these hold:

- It has been idle at its prompt for 10 minutes. The clock starts at its last turn's end: the later of its activity's `since` and its last `Stop` hook. A turn run when a background task ends may leave the activity idle the whole time.
- Its last turn left nothing running behind it. Claude's `Stop` hook lists `background_tasks` (with a `status`) and `session_crons`. This was checked on Claude 2.1.348 with a probe that ran `sleep 25` in the background. Rust counts the tasks that have not ended plus the crons (`claude_background`), keeps the count per session and sends `agent-background`. An agent with no count, or one whose `Stop` body was cut short, never sleeps: unknown is never "none".
  - A new turn clears the count (`background_change`): a turn that ends with no `Stop` (an Esc, an API error, a lost hook) leaves the count unknown rather than the previous turn's. A shell started since would belie that count.
  - An interval `/loop` shows in `session_crons` (probed: `/loop 5m …` listed its `*/5` cron), so it keeps its agent awake. A self-paced `/loop` (`ScheduleWakeup`) could not be triggered in print mode: whether its pending wakeup is listed is unverified.
- No subagent is running: neither Claude's own (`subagentsStore`) nor one it opened with spawn_agent that is still at work (`hasSpawnedAtWork`, which counts a child that is alive and has not reported, even when that child is idle).
- Nobody is at it:
  - its keyboard does not have focus;
  - it has had no touch and no keystroke for 10 minutes;
  - it has no unsent draft;
  - no dummyPlane line is queued for it;
  - it is not starting, restarting or waking.
- Its work is not counted on elsewhere: it is not a member of a mission under way, nor the target of a running loop.
- *Stop idle agents* is on in Settings (the default).

These never sleep:

- Codex and Gemini agents, because their background shells are unknown.
- Shells, and a Claude started by hand in a shell.
- One-shot commands.
- Remote Control sessions.
- Managers and other role agents. A Manager is also an agent opened with `spawn_agent`'s role `manager`, or one the user added with *Manager* in the ＋ menu, switched to *Manager* in its Edit tab, or told in words that it is the manager (`src/agents/manager.ts`).
- The Decider (since 2026-12-20: it manages).
- Agents with no conversation to resume.


A sweep every 30 seconds does the stopping, so an agent stops between 10 and 10½ minutes after its rest starts.

## Asleep

An agent stopped this way is marked `stoppedIdle`. That mark and `stoppedFinished` are read together as asleep (`isAsleep`):

- **Its pill** reads *Asleep*, or its report if it has one. The tooltip says it was stopped to free memory and that a message or a click resumes it.
- **After a restart,** *Resume all* leaves it stopped.
- **An expand, or a click on its stopped card,** starts it again on its own conversation.
- **When its process runs again,** the mark is cleared.

Stopped is not closed: its notes, wires and group stay.

## Waking

`wakeable` accepts any asleep agent, so a message from any agent wired to it wakes it:

- `message_agent`;
- a Fleet's write.

Before this, only the agent's parent could do so, or a peer of an agent stopped once it had finished. `linked_agents` and `list_nodes` list the agent as `asleep` (an agent with a report still reads that report).

A sub-agent's report, and its "waiting for the user" notice, wake a parent that slept (`onceAwake`). The line is typed once the parent's prompt is up, never into its shell. The parent can sleep once its sub-agents reported, and the user may then give a sub-agent more work.

No listener reads a sleep as a crash: the mission's "stopped" news skips an asleep agent, and mission members never sleep anyway.

## A chat that reported (2026-12-25)

A chat of the engine has no process of dummyPlane's: the engine ends its Claude some three minutes after its last turn. A sub-agent that reported done is not waited on that long (`src/agents/reportedEnd.ts`): its Claude is ended 5 to 10 seconds after its reporting turn, which frees about 73 MB of memory each (239 MB committed), measured with five on a scratch engine. A message then waits about a second for its start, against half a second.

- **How:** the engine's own `provider-session.detach` (`src/engine/endAgent.ts`), never a kill. The chat counts as ending until its Claude's session record clears, 10 seconds at most: Claude writes its transcript while it ends.
- **Never:** a report of *blocked* or *failed*; a Manager, the Decider, a mission's agent, a loop's target; one with a sub-agent at work, a queued message, words or files written and not sent, or a question open; one the person is at (its card has the keyboard, or the Chat view or a browser page shows it); one the engine counts background work for, asked just before.
- **Crons:** a chat has no `Stop` hook to say what is due. One that ever used `CronCreate`, `ScheduleWakeup` or `Monitor` is left alone.
- **When unsure, it runs on:** the engine ends it later, as before.
- **Settings:** both *Stop finished agents* and *Stop idle agents* have to be on.
- **Its card** does not change: it says its report, and is not marked asleep or stopped.
- **A message** starts it again on its own conversation, as after the engine's own end. One sent while it ends waits until it has ended, then goes: every message passes `readyForTurn` (`src/engine/chatSession.ts`), the Chat view's and a browser page's too, at the gate. A message made ready in the last 10 seconds holds the end off.

## Starting again (2026-12-17)

The user reported that a woken agent stayed unresponsive for a few seconds. Only that terminal was affected; the window kept working. Two causes were found:

- A resumed Claude takes seconds before its prompt is up. Its shell starts, then Node, then the conversation is read back. On 2026-12-17 the user's own `SessionStart:resume` hook (the dummyindex plugin) took 7.8 s on top of that, and a new session's hooks took 9 to 24 s. Claude's prompt takes input while those hooks run. Probed on Claude 2.1.351 in ConPTY: the prompt was drawn at 1.2 s, text typed at 3.05 s showed at 3.06 s, and an 8 s SessionStart hook ran until 9.7 s. Its strings say the first model request waits for the hooks; that part was not probed, as it needs a model call.
- Keys typed meanwhile were lost:
  - Keys typed before the process was spawned were refused.
  - A ConPTY probe showed that keys written while PowerShell and Node start never reach the program.
  - The pill read Ready, because Rust's tracker starts every process at Idle.

Every start now boots (`src/nodes/terminal/boot.ts`): a new agent, a restart, a wake, or a key typed into a stopped terminal. The boot lasts from the moment the start is asked until the CLI's prompt shows on screen (`promptUp`, seen twice in a row). Meanwhile:

- **The pill** reads *Starting*, on the ring of a process whose activity is not known yet. A running status carries `booting`.
- **A quiet card** at the bottom of the terminal says *Starting Claude* and shows what the user has typed. It appears after the 150 ms grace, and clicks go through it.
- **The user's keys** are held. Once the prompt shows they are sent as typed: the text in one write, each Enter apart. An Enter alone, the one that woke the agent, sends nothing.
- **xterm's answers** to the queries of its program or of ConPTY go at once. ConPTY shows nothing until its cursor query is answered: with no answer, the probe saw no output at all after 15 s.

Nothing held is sent in these cases:

- the CLI asks a question first (trust, new MCP servers, a login), which is the user's to answer;
- the process ends;
- the start fails.

After 60 s with no prompt read, or when its screen cannot be read, the text that was held is sent without its Enters: an Enter could answer a question not read, or run the line in a shell.

A line typed for the user from the foot's field, the command bar, a review or a card dropped on the terminal (`sendToAgents`) waits for the boot the same way (`afterBoot`). It is typed once the prompt is up, after what was held. If a question comes first, it is reported as waiting; if the process ends or no prompt is read, it is reported as not sent.

The app's counts, filters and group labels read a booting agent as active, as its pill does (`agentStateOf`). Some agent tools read the activity directly (`teamState`, `subAgentTools`), and may still say idle during the boot.

A message to an agent the user stopped by hand, or closed, is still refused. That agent is the user's.
