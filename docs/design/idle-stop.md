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
- Managers and other role agents.
- Agents with no conversation to resume.

The Decider does sleep: `ensureDecider` starts it again for the next wait.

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

A message to an agent the user stopped by hand, or closed, is still refused. That agent is the user's.
