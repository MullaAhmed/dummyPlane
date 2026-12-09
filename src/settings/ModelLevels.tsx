import { useCallback, useId, useState } from "react";
import { Info, OctagonAlert } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { setCliLevel, useModelRouter } from "@/app/modelRouterSetting";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { LEVELS, MAPPED_CLIS, type Level, type MappedCli } from "@/mission/router";
import { shellMessages } from "@/shell/messages";
import { SETTING_HINT } from "./parts";

const LEVEL_KEYS = Object.keys(LEVELS) as Level[];

/**
 * "Models by level", in the Settings page's Agents section: the model each level of the router picks, a row per
 * level, a column per installed CLI that takes a model (agents not looked for yet, or none found, show every one). Claude's column
 * is dummyPlane's own table (`@/mission/router` LEVELS); each other CLI dummyPlane passes a model to has a field per
 * level, saved when it loses focus or on Enter. An empty field leaves that level unrouted on
 * that CLI; a model its command line would refuse is not kept, and says so as the Notes page's bad name does: its
 * field outlined in danger and marked with the error's octagon, never by its colour alone, and a line under the table
 * in danger, an alert a screen reader speaks. The table reads at the UI step, as the rows above it do.
 */
export function ModelLevels() {
  const t = useMessages(shellMessages).modelLevels;
  const on = useModelRouter((s) => s.on);
  const title = useId();
  const format = useId();
  // Only the CLIs found on this PC: a column for one that is not there would map a model to nothing.
  const found = useAgents((s) => (s.loaded && s.agents.length > 0 ? s.agents : null));
  const columns = MAPPED_CLIS.filter((cli) => found === null || isAvailable(found, cli));
  const claude = found === null || isAvailable(found, "claude");
  // The fields whose model was not kept ("cli:level"), in the table's order for their lines.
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
  return (
    <section data-model-levels aria-labelledby={title} className="flex flex-col gap-1 pt-2">
      <h5 id={title} className="text-(length:--text-ui) leading-5 text-dp-text">
        {t.title}
      </h5>
      <p className={SETTING_HINT}>{t.description}</p>
      {/* Off, the table still holds: a level picks under a node whose switch is on. Said apart, with the info mark. */}
      {!on && (
        <p data-router-off className={cn("flex items-start gap-1.5 pt-1", SETTING_HINT)}>
          <Info aria-hidden className="size-4 shrink-0 text-dp-accent-ink" />
          {t.off}
        </p>
      )}
      <table className="mt-1 w-full table-fixed border-separate border-spacing-y-1 text-(length:--text-ui)">
        <thead>
          <tr className="text-left text-xs text-dp-text-2">
            <th scope="col" className="w-20 font-normal">
              {t.level}
            </th>
            {/* Claude's names are short: its column keeps to them, and the fields take the rest, out to the controls' edge. */}
            {claude && (
              <th scope="col" className="w-28 font-normal">
                {AGENTS.claude.label}
              </th>
            )}
            {columns.map((cli) => (
              <th key={cli} scope="col" className="font-normal">
                {AGENTS[cli].label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LEVEL_KEYS.map((level) => (
            <tr key={level} data-level={level}>
              <th scope="row" className="text-left font-normal text-dp-text">
                {t.levels[level]}
              </th>
              {claude && <td className="text-dp-text-2">{LEVELS[level].modelLabel}</td>}
              {columns.map((cli) => (
                <td key={cli} className="pr-1">
                  <ModelField cli={cli} level={level} describedBy={refused.size > 0 ? format : undefined} onRefused={onRefused} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {LEVEL_KEYS.flatMap((level) =>
        columns.filter((cli) => refused.has(`${cli}:${level}`)).map((cli) => (
          <p key={`${cli}:${level}`} role="alert" data-not-kept className="flex items-start gap-1.5 text-(length:--text-ui) leading-5 text-pretty text-dp-danger">
            <OctagonAlert aria-hidden className="size-4 shrink-0" />
            {t.notKept(AGENTS[cli].label, t.levels[level].toLowerCase())}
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

/** One CLI's model for one level: what Settings holds, edited in place. */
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
    <span className="relative block">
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
