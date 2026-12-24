/** The cleanup's parts of Settings › Worktrees: the room taken, the rules, the drive running low, what was made elsewhere and what went. */
import { useState, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { useStore } from "zustand";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toastError } from "@/lib/errorToast";
import { GROUP_HEADING, GroupBlock, SettingRow, SettingsGroup, ToggleRow } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { worktreeBringBack, type CleanupPlan, type Gone, type SizedWorktree, type Space } from "../ipc";
import { diskSize } from "../page/messages";
import { ago, cleanupMessages as t, inTime, span } from "./messages";
import { BUILD_HOURS, changeCleanupRule, cleanupRulesStore, loadCleanupRules, WORKTREE_DAYS } from "./rules";

const nowSecs = () => Math.floor(Date.now() / 1000);

/** A group of rows with its heading, its count and a word beside it. */
export function CleanupGroup({ id, title, count, hint, aside, children }: { id: string; title: string; count: number; hint?: string; aside?: ReactNode; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section data-worktree-group={id} aria-labelledby={`worktrees-${id}`} className="mb-6">
      <div className="mb-2 flex min-h-7 items-center gap-2">
        <h4 id={`worktrees-${id}`} className={GROUP_HEADING}>
          {title} <span className="ml-1 font-mono text-xs font-normal text-dp-text-2 tabular-nums">{count}</span>
        </h4>
        {hint && <span className="text-xs text-dp-text-2">{hint}</span>}
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      <ul className="divide-y divide-dp-line overflow-hidden rounded-lg border border-dp-line">{children}</ul>
    </section>
  );
}

/** Whether the drive is under its low mark. */
export const lowDrive = (space: Space | null) => space !== null && space.free !== null && space.free < space.lowDrive;

/** What a run the person asks for could free now: the worktrees due whole by now, else their build output due by now. */
export function freeable(space: Space | null, plans: Readonly<Record<string, CleanupPlan>>, now = nowSecs()): number {
  if (!space) return 0;
  const of = (path: string) => plans[path.replace(/\\/g, "/").toLowerCase()];
  return space.worktrees.reduce((sum, one) => {
    const plan = of(one.path);
    if (!plan) return sum;
    if (plan.worktreeAt !== null && plan.worktreeAt <= now) return sum + one.size.bytes;
    if (plan.buildAt !== null && plan.buildAt <= now) return sum + one.size.build;
    return sum;
  }, 0);
}

/** The band over the list when the drive runs low, with its one way out. */
export function LowDriveBand({ space, free, cleaning, available, cleanNow }: { space: Space; free: number; cleaning: boolean; available: boolean; cleanNow: () => void }) {
  if (!available) return <InlineProblem place="band" tone="warning" role="status" title={t.low.title(diskSize(space.free ?? 0))} next={t.low.unavailable} />;
  return (
    <InlineProblem
      place="band"
      tone="warning"
      role="status"
      title={t.low.title(diskSize(space.free ?? 0))}
      next={free > 0 ? t.low.next(diskSize(space.lowDrive)) : t.low.nothing}
      action={free > 0 && !cleaning ? { label: t.low.free(diskSize(free)), onClick: cleanNow, primary: true } : undefined}
    />
  );
}

/** The room the worktrees take, and the drive as one bar. */
export function SpaceBlock({ space }: { space: Space }) {
  const low = lowDrive(space);
  const capacity = space.capacity ?? 0;
  const used = capacity > 0 && space.free !== null ? (capacity - space.free) / capacity : 0;
  const ours = capacity > 0 ? Math.min(used, space.total.bytes / capacity) : 0;
  const atLeast = space.total.atLeast ? "≥ " : "";
  return (
    <div data-space="" className="mb-6 flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <p className="text-(length:--text-ui) text-dp-text">
          <span className="text-lg font-semibold">
            <Figures text={`${atLeast}${diskSize(space.total.bytes)}`} />
          </span>{" "}
          <span className="text-dp-text-2">
            <Figures text={t.inWorktrees(space.worktrees.length)} />
          </span>
        </p>
        {space.total.build + (space.total.keptBuild ?? 0) > 0 && (
          <p className="text-(length:--text-ui) text-dp-text-2">
            <Figures text={t.buildShare(diskSize(space.total.build + (space.total.keptBuild ?? 0)))} />
          </p>
        )}
        {space.free !== null && (
          <p data-drive={low ? "low" : "ok"} className={low ? "ml-auto text-(length:--text-ui) font-medium text-dp-wait" : "ml-auto text-(length:--text-ui) text-dp-text-2"}>
            <Figures text={t.drive(diskSize(space.free), space.capacity ? diskSize(space.capacity) : null)} />
          </p>
        )}
      </div>
      {capacity > 0 && (
        <>
          <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-dp-line">
            <span className="bg-dp-accent" style={{ width: `${ours * 100}%` }} />
            <span className="bg-dp-text-3/45" style={{ width: `${Math.max(0, used - ours) * 100}%` }} />
          </div>
          <p className="flex gap-4 text-xs text-dp-text-2">
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-dp-accent" />
              {t.legendWorktrees}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-dp-text-3/45" />
              {t.legendRest}
            </span>
          </p>
        </>
      )}
    </div>
  );
}

/** The rules, and the last run with its button. */
export function RulesGroup({ space, cleaning, available, cleanNow }: { space: Space | null; cleaning: boolean; available: boolean; cleanNow: () => void }) {
  const rules = useStore(cleanupRulesStore, (s) => s.rules);
  if (available && !rules)
    return (
      <div className="mb-6">
        <SettingsGroup label={t.group}>
          <GroupBlock className="flex items-center gap-3 text-xs text-dp-text-2">
            <span data-rules-unread="" className="mr-auto">
              {t.rulesUnread}
            </span>
            <QuietButton size="sm" onClick={() => void loadCleanupRules()}>
              {t.readAgain}
            </QuietButton>
          </GroupBlock>
        </SettingsGroup>
      </div>
    );
  if (!available || !rules)
    return (
      <div className="mb-6">
        <SettingsGroup label={t.group}>
          <GroupBlock className="text-xs text-dp-text-2">
            <span data-cleanup-unavailable="">{t.unavailable}</span>
          </GroupBlock>
        </SettingsGroup>
      </div>
    );
  const now = nowSecs();
  const firstDayEnds = space?.firstSeen != null ? space.firstSeen + 86_400 : null;
  const line = !rules.on
    ? t.offRun
    : firstDayEnds !== null && now < firstDayEnds
      ? t.firstDay(inTime(firstDayEnds, now))
      : space?.lastRun != null
        ? t.lastRun(ago(space.lastRun, now), space.lastWords || "")
        : t.neverRun;
  return (
    <div className="mb-6">
      <SettingsGroup label={t.group}>
        <ToggleRow label={t.on} hint={t.onHint} checked={rules.on} onCheckedChange={(on) => void changeCleanupRule({ field: "on", value: on })} data-cleanup-on="" />
        <SettingRow
          label={t.after}
          hint={t.afterHint}
          control={({ id, describedBy }) => (
            <Select value={String(rules.worktreeDays)} disabled={!rules.on} onValueChange={(value) => void changeCleanupRule({ field: "worktreeDays", value: Number(value) })}>
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WORKTREE_DAYS.map((days) => (
                  <SelectItem key={days} value={String(days)}>
                    {t.days(days)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        <SettingRow
          label={t.buildAfter}
          hint={t.buildAfterHint}
          control={({ id, describedBy }) => (
            <Select value={String(rules.buildHours)} disabled={!rules.on} onValueChange={(value) => void changeCleanupRule({ field: "buildHours", value: value === "null" ? null : Number(value) })}>
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BUILD_HOURS.map((hours) => (
                  <SelectItem key={String(hours)} value={String(hours)}>
                    {t.hours(hours)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        <GroupBlock className="text-xs text-dp-text-2">
          <span data-links-note="">{t.linksNote}</span>
        </GroupBlock>
        <GroupBlock className="flex items-center gap-3 text-xs text-dp-text-2">
          <span data-last-run="" className="mr-auto">
            <Figures text={line} />
          </span>
          <QuietButton size="sm" disabled={cleaning} onClick={cleanNow}>
            {cleaning ? t.cleaning : t.now}
          </QuietButton>
        </GroupBlock>
      </SettingsGroup>
    </div>
  );
}

/** What the cleanup does next with a worktree, in a line; none when nothing is planned and nothing explains why. */
export function soonOf(plan: CleanupPlan | undefined, size: SizedWorktree | undefined): string | undefined {
  if (!plan) return undefined;
  const now = nowSecs();
  const unused = plan.lastUsed !== null ? span(Math.max(0, now - plan.lastUsed)) : null;
  for (const hold of plan.holds) {
    if (hold.kind === "notOurs") return t.soon.notOurs;
    if (hold.kind === "running") return t.soon.running;
    if (hold.kind === "noTime") return t.soon.noTime;
    if (hold.kind === "looseCommits") return t.soon.looseCommits(hold.count);
  }
  if (plan.worktreeAt !== null && unused) return t.soon.worktree(unused, inTime(plan.worktreeAt, now));
  if (plan.buildAt !== null && unused) return t.soon.build(unused, size && size.size.build > 0 ? diskSize(size.size.build) : "", inTime(plan.buildAt, now));
  if (plan.reasons.some((reason) => reason.kind === "inUse")) return t.soon.inUse;
  const keeps = plan.holds.find((hold) => hold.kind === "keepsFiles");
  if (keeps?.kind === "keepsFiles") return t.soon.keepsFiles(keeps.files, keeps.count);
  return undefined;
}

/** Worktrees git lists outside the folder of worktrees: their size, never a way to remove them. */
export function ElsewhereGroup({ elsewhere }: { elsewhere: SizedWorktree[] }) {
  return (
    <CleanupGroup id="elsewhere" title={t.groups.elsewhere} count={elsewhere.length} hint={t.groups.elsewhereHint}>
      {elsewhere.map((one) => (
        <li key={one.path} data-elsewhere={one.name} className="flex items-start gap-2 px-3 py-2 pl-9">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-(length:--text-ui) leading-5">
              <span className="font-medium text-dp-text">{one.name}</span>
              <span className="min-w-0 truncate font-mono text-xs text-dp-text-2">{one.branch ?? t.noBranch}</span>
            </span>
            <span className="font-mono text-xs leading-4 break-all text-dp-text-2 select-text">{one.path.replace(/\\/g, "/")}</span>
          </span>
          <span className="shrink-0 text-xs leading-5 text-dp-text">
            <Figures text={`${one.size.atLeast ? "≥ " : ""}${diskSize(one.size.bytes)}`} />
          </span>
        </li>
      ))}
    </CleanupGroup>
  );
}

/** The last 30 days' removals, a removed worktree with its way back. */
export function GoneGroup({ project, gone, present, back }: { project: string; gone: Gone[]; present: ReadonlySet<string>; back: () => void }) {
  const [bringing, setBringing] = useState<string | null>(null);
  const now = nowSecs();
  const bring = async (one: Gone) => {
    if (!one.branch) return;
    setBringing(one.path);
    try {
      await worktreeBringBack(project, one.name, one.branch);
      back();
    } catch (error) {
      toastError(t.gone.backFailed, { error });
    } finally {
      setBringing(null);
    }
  };
  return (
    <CleanupGroup id="gone" title={t.groups.gone} count={gone.length} hint={t.groups.goneHint}>
      {gone.map((one) => {
        const by = t.gone.by[one.trigger];
        const words =
          one.what === "build"
            ? t.gone.build(ago(one.at, now), by, diskSize(one.bytes))
            : one.committed === false
              ? t.gone.nothingCommitted(ago(one.at, now), by, diskSize(one.bytes))
              : t.gone.worktree(ago(one.at, now), by, diskSize(one.bytes));
        const canBack = one.what === "worktree" && one.branch !== null && !present.has(one.name);
        return (
          <li key={`${one.path}:${one.at}:${one.what}`} data-gone={one.name} className="flex items-center gap-2 px-3 py-2 pl-9">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-(length:--text-ui) leading-5">
                <span className="font-medium text-dp-text">{one.name}</span>
                <span className="min-w-0 truncate font-mono text-xs text-dp-text-2">{one.branch ?? t.noBranch}</span>
              </span>
              <span className="text-xs leading-4 text-dp-text-2">
                <Figures text={words} />
              </span>
            </span>
            {canBack && (
              <QuietButton size="sm" disabled={bringing !== null} onClick={() => void bring(one)}>
                <RotateCcw />
                {t.gone.back}
              </QuietButton>
            )}
          </li>
        );
      })}
    </CleanupGroup>
  );
}
