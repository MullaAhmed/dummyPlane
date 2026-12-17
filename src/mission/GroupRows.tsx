import { useStore } from "zustand";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/useNow";
import { Hint } from "@/shell/buttons";
import { useActivities } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { groupState } from "./groupCommit";
import { useMissionLive } from "./liveSignal";
import { missionMessages } from "./messages";
import type { Mission } from "./mission";
import type { Group } from "./sharedGroups";
import { HINTED_WORD } from "./TaskFacts";

/**
 * A lane's shared worktrees (docs/fleet.md, "Shared worktrees"): one row per phase its role worked in, its agents (`who`), and
 * where its commit stands as `merge` reads it (`groupState`): what it waits for, committing, committed,
 * merged, its merge's conflict with the files, a failed commit or merge. Under it, the files its commit took in outside
 * the reports folder. Once the mission is over, a group never committed reads as the clean-up keeps it. Nothing on a
 * mission without shared worktrees.
 */
export function GroupRows({ nodeId, mission, groups, who }: { nodeId: string; mission: Mission; groups: readonly Group[]; who: boolean }) {
  // A commit under way, a failure, a seat held for a task to come: kept in memory, followed through the live signal.
  useMissionLive();
  useActivities();
  useStore(terminalStatusStore, (s) => s.statuses);
  useNow(15_000);
  if (groups.length === 0) return null;
  return (
    <ul data-groups className="flex flex-col gap-1">
      {groups.map((group) => (
        <GroupRow key={group.branch} nodeId={nodeId} mission={mission} group={group} who={who} />
      ))}
    </ul>
  );
}

/** Whether a group's work is in the mission's branch: nothing is left to say of it at a glance. */
export const groupIn = (group: Group) => group.record?.merged === true;

/** A group's state in words, its tone, and its hint (what comes next) when it has one. */
function stateOf(nodeId: string, mission: Mission, group: Group, t: typeof missionMessages): { word: string; tone?: string; hint?: string; files?: string } {
  const g = t.groups;
  const record = group.record;
  // Over: nothing commits or merges any more; a group never committed stays in its worktree, as the clean-up keeps it.
  if (mission.state !== "en_cours") {
    if (record?.merged) return { word: record.commit ? g.merged(record.commit) : g.mergedEmpty };
    if (record?.conflictAt !== undefined) return { word: g.conflict, tone: "text-dp-wait", files: record.conflicts?.join(", ") };
    if (record) return { word: record.commit ? g.notMerged(record.commit) : g.notMergedEmpty };
    return { word: t.sharedUncommitted(group.members.map((m) => m.name).join(", ")), tone: "text-dp-wait" };
  }
  const state = groupState(nodeId, mission, group);
  switch (state.kind) {
    case "merged":
      return { word: state.commit ? g.merged(state.commit) : g.mergedEmpty };
    case "conflict":
      return { word: g.conflict, tone: "text-dp-wait", hint: g.conflictHint, files: state.files.join(", ") };
    case "stuck":
      return { word: state.step === "commit" ? g.commitFailed : g.mergeFailed, tone: "text-dp-danger", hint: g.failedHint };
    case "committed":
      return { word: state.commit ? g.committed(state.commit) : g.committedEmpty };
    case "committing":
      return { word: g.committing };
    case "due":
      return { word: g.due };
    case "held": {
      const { atWork, undecided, coming } = state.hold;
      const parts = [atWork.length > 0 ? g.atWork(atWork.join(", ")) : "", undecided.length > 0 ? g.undecided(undecided.join(", ")) : "", coming.length > 0 ? g.coming(coming.length) : ""];
      return { word: g.waits(parts.filter(Boolean).join(" · ")), ...(coming.length > 0 ? { hint: coming.join(", ") } : {}) };
    }
  }
}

function GroupRow({ nodeId, mission, group, who }: { nodeId: string; mission: Mission; group: Group; who: boolean }) {
  const t = useMessages(missionMessages);
  const { word, tone, hint, files } = stateOf(nodeId, mission, group, t);
  const outside = group.record?.outside ?? [];
  const reports = mission.folders?.reports ?? "";
  const state = (
    <span data-group-state className={cn("min-w-0 truncate", tone ?? "text-dp-text-2", hint && HINTED_WORD)} tabIndex={hint ? 0 : undefined}>
      {word}
    </span>
  );
  return (
    <li data-group={group.branch} className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-dp-text-3">{t.groups.name(group.key.phase)}</span>
        {/* Who is in it: where the lane has another, its agents' rows do not say which. */}
        {who && <span className="min-w-0 truncate">{group.members.map((m) => m.name).join(", ")}</span>}
        <span className="ml-auto flex min-w-0 justify-end">
          {hint ? (
            <Hint label={hint} side="bottom">
              {state}
            </Hint>
          ) : (
            state
          )}
        </span>
      </div>
      {files && (
        <p className="truncate font-mono text-dp-text-3" title={files}>
          {t.groups.conflictFiles(files)}
        </p>
      )}
      {outside.length > 0 && reports && (
        <p className="truncate font-mono text-dp-text-3" title={outside.join(", ")}>
          {t.groups.outside(reports, outside.join(", "))}
        </p>
      )}
    </li>
  );
}
