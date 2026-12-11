import { useCallback, useId, useState } from "react";
import { Info, OctagonAlert } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { setCliLevel, useModelRouter } from "@/app/modelRouterSetting";
import { useAgentModels } from "@/canvas/useAgentModels";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import type { ModelChoice } from "@/ipc/agentModels";
import { cn } from "@/lib/utils";
import { LEVELS, MAPPED_CLIS, type Level, type MappedCli } from "@/mission/router";
import { shellMessages } from "@/shell/messages";
import { useActiveFolder } from "@/store/workspaceFolder";
import { SETTING_HINT } from "./parts";

const LEVEL_KEYS = Object.keys(LEVELS) as Level[];
type LadderCli = "claude" | MappedCli;
/** A choice's value for "the CLI's own default": a level left unrouted on that CLI. Never a model's name (it holds a space). */
const OWN = "its own";

/**
 * "Models by level", in the Settings page's Agents section: the model each level of the router picks, one agent at a
 * time, a row per level saying what work the level is. It was a table of typed model names, a column per CLI (the
 * Settings audit of 2026-12-11, and the user's word on it: a simple mapping, to be set in a more intuitive way): the
 * rows now say what "low" and "extreme" mean, and a CLI that lists its models (Codex) offers them in a list, with
 * "its own default" first. Claude's are dummyPlane's own (`@/mission/router` LEVELS), shown and not set. A CLI that
 * lists none (Gemini) keeps a field, saved when it loses focus or on Enter; a model its command line would refuse is
 * not kept, and says so as the Notes page's bad name does: its field outlined in danger and marked with the error's
 * octagon, never by its colour alone, and a line under the rows in danger, an alert a screen reader speaks.
 */
export function ModelLevels() {
  const t = useMessages(shellMessages).modelLevels;
  const on = useModelRouter((s) => s.on);
  const title = useId();
  const format = useId();
  // Only the CLIs found on this PC: a ladder for one that is not there would map a model to nothing. Not looked for
  // yet, or none found: every one.
  const found = useAgents((s) => (s.loaded && s.agents.length > 0 ? s.agents : null));
  const clis: LadderCli[] = (["claude", ...MAPPED_CLIS] as LadderCli[]).filter((cli) => found === null || isAvailable(found, cli));
  const [picked, setPicked] = useState<LadderCli>("claude");
  const cli = clis.includes(picked) ? picked : (clis[0] ?? "claude");
  // The lists are the CLI's own, read where its terminals would start; no project open, no list: a field takes a name.
  const cwd = useActiveFolder().folder;
  const read = useAgentModels(cli, cwd, cli !== "claude" && cwd !== "");
  const listed = cli !== "claude" && read.state === "ready" ? read.models : null;
  // The fields whose model was not kept ("cli:level"), in the rows' order for their lines.
  const [refused, setRefused] = useState<ReadonlySet<string>>(() => new Set());
  const onRefused = useCallback((key: string, no: boolean) => {
    setRefused((now) => {
      if (now.has(key) === no) return now;
      const next = new Set(now);
      if (no) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const mapped = clis.filter((id): id is MappedCli => id !== "claude");
  return (
    <section data-model-levels aria-labelledby={title} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h5 id={title} className="min-w-0 flex-1 text-(length:--text-ui) leading-5 text-dp-text">
          {t.title}
        </h5>
        {/* One agent's ladder at a time: with a single agent there is nothing to switch. */}
        {clis.length > 1 && (
          <ToggleGroup type="single" variant="choice" size="xs" aria-label={t.agent} value={cli} onValueChange={(next) => next && setPicked(next as LadderCli)}>
            {clis.map((id) => (
              <ToggleGroupItem key={id} value={id} data-ladder-cli={id}>
                {AGENTS[id].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>
      <p data-ladder-note className={SETTING_HINT}>
        {cli === "claude" ? (mapped.length > 0 ? t.fixed(AGENTS.claude.label) : t.fixedAlone(AGENTS.claude.label, MAPPED_CLIS.map((id) => AGENTS[id].label).join(t.and))) : t.description}
      </p>
      {/* Off, the ladder still holds: a level picks under a node whose switch is on. Said apart, with the info mark. */}
      {!on && (
        <p data-router-off className={cn("flex items-start gap-1.5", SETTING_HINT)}>
          <Info aria-hidden className="size-4 shrink-0 text-dp-accent-ink" />
          {t.off}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-dp-line">
        {LEVEL_KEYS.map((level) => (
          <li key={level} data-level={level} className="flex min-h-10 items-center gap-3 py-1.5">
            <span className="min-w-0 flex-1">
              <span className="block text-(length:--text-ui) leading-5 text-dp-text">{t.levels[level]}</span>
              <span className="block text-xs text-pretty text-dp-text-2">{t.levelHints[level]}</span>
            </span>
            {cli === "claude" ? (
              <span data-fixed-model className="shrink-0 text-(length:--text-ui) text-dp-text-2">
                {LEVELS[level].modelLabel}
              </span>
            ) : listed ? (
              <ModelPick cli={cli} level={level} models={listed} />
            ) : (
              <ModelField key={cli} cli={cli} level={level} describedBy={refused.size > 0 ? format : undefined} onRefused={onRefused} />
            )}
          </li>
        ))}
      </ul>
      {LEVEL_KEYS.flatMap((level) =>
        mapped.filter((id) => refused.has(`${id}:${level}`)).map((id) => (
          <p key={`${id}:${level}`} role="alert" data-not-kept className="flex items-start gap-1.5 text-(length:--text-ui) leading-5 text-pretty text-dp-danger">
            <OctagonAlert aria-hidden className="size-4 shrink-0" />
            {t.notKept(AGENTS[id].label, t.levels[level].toLowerCase())}
          </p>
        )),
      )}
      {/* The rule of a model name, said once a field has broken it: not before, a line nobody needed. */}
      {refused.size > 0 && (
        <p id={format} data-model-rule className="text-(length:--text-ui) leading-5 text-pretty text-dp-text-3">
          {t.format}
        </p>
      )}
    </section>
  );
}

/** One CLI's model for one level, picked from the CLI's own list: its own default first, then its models; one saved before and no longer listed stays, to be seen. */
function ModelPick({ cli, level, models }: { cli: MappedCli; level: Level; models: readonly ModelChoice[] }) {
  const t = useMessages(shellMessages).modelLevels;
  const stored = useModelRouter((s) => s.levels[cli]?.[level] ?? "");
  const unlisted = stored !== "" && !models.some((model) => model.id === stored);
  return (
    <Select value={stored === "" ? OWN : stored} onValueChange={(next) => void setCliLevel(cli, level, next === OWN ? "" : next)}>
      <SelectTrigger size="sm" data-cli={cli} aria-label={t.modelFor(AGENTS[cli].label, t.levels[level].toLowerCase())} className="w-48 shrink-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={OWN}>{t.ownDefault}</SelectItem>
        {models.map((model) => (
          <SelectItem key={model.id} value={model.id}>
            {model.label}
          </SelectItem>
        ))}
        {unlisted && <SelectItem value={stored}>{stored}</SelectItem>}
      </SelectContent>
    </Select>
  );
}

/** One CLI's model for one level, typed: for a CLI that lists none. What Settings holds, edited in place. */
function ModelField({ cli, level, describedBy, onRefused }: { cli: MappedCli; level: Level; describedBy: string | undefined; onRefused: (key: string, no: boolean) => void }) {
  const t = useMessages(shellMessages).modelLevels;
  const stored = useModelRouter((s) => s.levels[cli]?.[level] ?? "");
  const [draft, setDraft] = useState(stored);
  const [invalid, setInvalid] = useState(false);
  const save = () => {
    if (draft.trim() === stored) {
      setInvalid(false);
      onRefused(`${cli}:${level}`, false);
      return;
    }
    void setCliLevel(cli, level, draft).then((kept) => {
      setInvalid(!kept);
      onRefused(`${cli}:${level}`, !kept);
      if (kept) setDraft(draft.trim());
    });
  };
  return (
    <span className="relative block w-48 shrink-0">
      <Input
        value={draft}
        placeholder={t.empty}
        spellCheck={false}
        autoComplete="off"
        aria-label={t.modelFor(AGENTS[cli].label, t.levels[level].toLowerCase())}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        data-cli={cli}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") save();
        }}
        className={cn("h-7 font-mono text-xs", invalid && "pr-7")}
      />
      {/* Not kept: the error's octagon beside the danger outline, so the colour is never the only sign. Its "!", not an
          "X", which in a field's end reads as a button that clears it. */}
      {invalid && <OctagonAlert aria-hidden data-refused className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-dp-danger" />}
    </span>
  );
}
