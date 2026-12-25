import { useCallback, useEffect, useId, useState } from "react";
import { Info, OctagonAlert } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { listsModels, noteModels } from "@/agents/modelEfforts";
import { setRung, useModelRouter } from "@/app/modelRouterSetting";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { agentModels, type ModelChoice } from "@/ipc/agentModels";
import { cn } from "@/lib/utils";
import { ladderDefault, LADDER_CLIS, LEVEL_KEYS, MODEL_CHOICES, modelLabel, type LadderCli, type Level } from "@/mission/router";
import { shellMessages } from "@/shell/messages";
import { useActiveFolder } from "@/store/workspaceFolder";
import { SETTING_HINT } from "./parts";

/** Between an agent and its model in a choice's value. Never in a model's name (`@/mission/router` MODEL_ID). */
const SEP = "|";
const valueOf = (agent: LadderCli, model: string | undefined) => `${agent}${SEP}${model ?? ""}`;
function readValue(value: string): { agent: LadderCli; model?: string } | undefined {
  const at = value.indexOf(SEP);
  const agent = LADDER_CLIS.find((cli) => cli === value.slice(0, at));
  const model = value.slice(at + 1);
  return agent && { agent, ...(model ? { model } : {}) };
}

type Lists = Partial<Record<LadderCli, readonly ModelChoice[]>>;

/**
 * The models of each agent in `agents` that lists its own (Codex's catalog), read where its terminals would start
 * (`cwd`), once per folder; an agent whose list is not read (none open, refused, empty) is left out: its model is typed.
 * Each read is kept for the launch and the router (`@/agents/modelEfforts` noteModels).
 */
function useModelLists(agents: readonly LadderCli[], cwd: string): Lists {
  const key = `${agents.join(",")}\n${cwd}`;
  const [read, setRead] = useState<{ key: string; lists: Lists }>({ key: "", lists: {} });
  useEffect(() => {
    const [names, folder] = key.split("\n");
    if (!folder || !names) return;
    let live = true;
    for (const agent of names.split(",") as LadderCli[]) {
      agentModels(agent, folder).then(
        (models) => {
          const ready = Array.isArray(models) && models.length > 0;
          noteModels(agent, folder, ready ? { state: "ready", models } : { state: "none" });
          if (live && ready) setRead((now) => ({ key, lists: { ...(now.key === key ? now.lists : {}), [agent]: models } }));
        },
        (error: unknown) => noteModels(agent, folder, { state: "error", message: String((error as { message?: unknown })?.message ?? error) }),
      );
    }
    return () => {
      live = false;
    };
  }, [key]);
  return read.key === key ? read.lists : {};
}

/**
 * "Models by level", in the Settings page's Agents section: what each level of the router opens, one agent's ladder at
 * a time, a row per level saying what work the level is. The ladder is the CLI the work would run on (a sub-agent's
 * spawner's, a mission's team's), so each CLI keeps its own: a mission's team and a linked agent never change CLI. At
 * each row's right, one list of every installed agent's models, by agent: Claude's four, a CLI's own where it lists them
 * (its own default first), and a CLI that lists none by its name, its model typed in a field under the list. A level may
 * so open another agent than the ladder's (hard work to Codex, say): the list then says "Codex · GPT-6-Sol". The
 * defaults stay: Claude's ladder starts at LEVELS' four, another CLI's at its own model; picking a default stores
 * nothing. A choice whose agent is no longer installed, or whose model its CLI no longer lists, stays in the list,
 * marked, while the router falls back (`@/mission/router` routeLevel). A typed model its command line would refuse is
 * not kept, and says so as the Notes page's bad name does: its field outlined in danger and marked with the error's
 * octagon, never by its colour alone, and a line under the rows in danger, an alert a screen reader speaks.
 */
export function ModelLevels() {
  const t = useMessages(shellMessages).modelLevels;
  const on = useModelRouter((s) => s.on);
  const ladders = useModelRouter((s) => s.levels);
  const title = useId();
  const format = useId();
  // Only the CLIs found on this PC: a ladder for one that is not there would route nothing. Not looked for yet, or
  // none found: every one.
  const found = useAgents((s) => (s.loaded && s.agents.length > 0 ? s.agents : null));
  const installed = (cli: LadderCli) => found === null || isAvailable(found, cli);
  const clis = LADDER_CLIS.filter(installed);
  const [picked, setPicked] = useState<LadderCli>("claude");
  const cli = clis.includes(picked) ? picked : (clis[0] ?? "claude");
  // The agents a level of this ladder can open: the installed ones, and one a level still names though it is gone.
  const named = LEVEL_KEYS.map((level) => ladders[cli]?.[level]?.agent).filter((agent): agent is LadderCli => agent !== undefined);
  const offered = LADDER_CLIS.filter((agent) => installed(agent) || named.includes(agent));
  // The lists are the CLIs' own, read where their terminals would start; no project open, no list: a field takes a name.
  const cwd = useActiveFolder().folder;
  const lists = useModelLists(
    offered.filter((agent) => listsModels(agent)),
    cwd,
  );
  // The rows whose typed model was not kept ("cli:level"), in the rows' order for their lines.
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
    <section data-model-levels aria-labelledby={title} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h5 id={title} className="min-w-0 flex-1 text-(length:--text-ui) leading-5 font-medium text-dp-text">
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
        {cli === "claude" ? t.claudeNote : t.description}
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
              <span className="block text-(length:--text-ui) leading-5 font-medium text-dp-text">{t.levels[level]}</span>
              <span className="block text-xs text-pretty text-dp-text-2">{t.levelHints[level]}</span>
            </span>
            <Rung ladder={cli} level={level} offered={offered} installed={installed} lists={lists} describedBy={refused.size > 0 ? format : undefined} onRefused={onRefused} />
          </li>
        ))}
      </ul>
      {LEVEL_KEYS.filter((level) => refused.has(`${cli}:${level}`)).map((level) => (
        <p key={level} role="alert" data-not-kept className="flex items-start gap-1.5 text-(length:--text-ui) leading-5 text-pretty text-dp-danger">
          <OctagonAlert aria-hidden className="size-4 shrink-0" />
          {t.notKept(AGENTS[ladders[cli]?.[level]?.agent ?? cli].label, t.levels[level].toLowerCase())}
        </p>
      ))}
      {/* The rule of a model name, said once a field has broken it: not before, a line nobody needed. */}
      {refused.size > 0 && (
        <p id={format} data-model-rule className="text-(length:--text-ui) leading-5 text-pretty text-dp-text-3">
          {t.format}
        </p>
      )}
    </section>
  );
}

interface RungProps {
  ladder: LadderCli;
  level: Level;
  offered: readonly LadderCli[];
  installed: (agent: LadderCli) => boolean;
  lists: Lists;
  describedBy: string | undefined;
  onRefused: (key: string, no: boolean) => void;
}

/**
 * One level of a ladder: a list of every offered agent's models, by agent, and, for an agent whose models are not listed
 * (Gemini; Codex with no project open), a field under it for the model typed. What Settings holds, edited in place.
 */
function Rung({ ladder, level, offered, installed, lists, describedBy, onRefused }: RungProps) {
  const t = useMessages(shellMessages).modelLevels;
  const rung = useModelRouter((s) => s.levels[ladder]?.[level]);
  const target = rung?.agent ?? ladder;
  const model = rung?.model ?? ladderDefault(target, level);
  // A choice's words: a listed model by its list's label, Claude's by its own, else its name; none, the agent's own default.
  const named = (agent: LadderCli, id: string | undefined) => (id === undefined ? t.ownDefault : (lists[agent]?.find((choice) => choice.id === id)?.label ?? modelLabel(id)));
  const shown = target === ladder ? named(target, model) : t.across(AGENTS[target].label, named(target, model));
  const typed = target !== "claude" && !lists[target];
  return (
    <span className="flex w-48 shrink-0 flex-col gap-1">
      <Select
        value={valueOf(target, model)}
        onValueChange={(next) => {
          const chosen = readValue(next);
          if (chosen) void setRung(ladder, level, chosen);
        }}
      >
        <SelectTrigger size="sm" data-cli={target} aria-label={t.levelPick(AGENTS[ladder].label, t.levels[level].toLowerCase())} className="w-full">
          <SelectValue>{shown}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {offered.map((agent) => (
            <SelectGroup key={agent} data-agent={agent}>
              <SelectLabel>{installed(agent) ? AGENTS[agent].label : t.notInstalled(AGENTS[agent].label)}</SelectLabel>
              {choicesOf(agent, agent === target ? model : undefined, lists[agent], t).map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {typed && <ModelField key={`${ladder}:${level}:${target}`} ladder={ladder} level={level} agent={target} describedBy={describedBy} onRefused={onRefused} />}
    </span>
  );
}

/**
 * The choices of one agent in a level's list: Claude's four models; a CLI's own default then its listed models; one that
 * lists none, a single choice (its model then typed in the field), named by what is typed. `held`: the model the level
 * holds on that agent, kept as a choice when it is no longer offered, so the list never shows blank.
 */
function choicesOf(agent: LadderCli, held: string | undefined, listed: readonly ModelChoice[] | undefined, t: (typeof shellMessages)["modelLevels"]): { value: string; label: string }[] {
  if (agent === "claude") {
    const known = MODEL_CHOICES.map((choice) => ({ value: valueOf(agent, choice.model), label: choice.modelLabel }));
    return held && !MODEL_CHOICES.some((choice) => choice.model === held) ? [...known, { value: valueOf(agent, held), label: modelLabel(held) }] : known;
  }
  if (!listed) return [{ value: valueOf(agent, held), label: held ?? t.ownDefault }];
  const choices = [{ value: valueOf(agent, undefined), label: t.ownDefault }, ...listed.map((choice) => ({ value: valueOf(agent, choice.id), label: choice.label }))];
  return held && !listed.some((choice) => choice.id === held) ? [...choices, { value: valueOf(agent, held), label: t.unlisted(held) }] : choices;
}

/** The model of a level on an agent whose models are not listed, typed: saved when the field is left or on Enter. */
function ModelField({ ladder, level, agent, describedBy, onRefused }: { ladder: LadderCli; level: Level; agent: LadderCli; describedBy: string | undefined; onRefused: (key: string, no: boolean) => void }) {
  const t = useMessages(shellMessages).modelLevels;
  const stored = useModelRouter((s) => s.levels[ladder]?.[level]?.model ?? "");
  const [draft, setDraft] = useState(stored);
  const [invalid, setInvalid] = useState(false);
  const key = `${ladder}:${level}`;
  const save = () => {
    if (draft.trim() === stored) {
      setInvalid(false);
      onRefused(key, false);
      return;
    }
    void setRung(ladder, level, { agent, model: draft }).then((kept) => {
      setInvalid(!kept);
      onRefused(key, !kept);
      if (kept) setDraft(draft.trim());
    });
  };
  return (
    <span className="relative block w-full">
      <Input
        value={draft}
        placeholder={t.empty}
        spellCheck={false}
        autoComplete="off"
        aria-label={t.modelFor(AGENTS[agent].label, t.levels[level].toLowerCase())}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        data-cli={agent}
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
