import { useId, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AGENTS } from "@/agents/catalog";
import { installPresetPlugin } from "@/agentPresets/installPlugin";
import { KIT_CHIP } from "@/agentPresets/PresetKit";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { DETAIL_HEAD, DETAIL_PAGE, DETAIL_TITLE, DetailPart, SETTING_HINT, ToggleRow } from "@/settings/parts";
import type { Brings, PluginAction, Where } from "./ipc";
import { pluginsMessages } from "./messages";
import { failedTitle, nameOf, placeKey, subjectOf, usePlugins } from "./pluginsStore";
import { useRunPlugin } from "./useRunPlugin";

/** The parts the pages of Settings › Plugins are written with. Every name and description here is other people's: plain text. */

/** A page of the right side, and what stands in it, one under the other. */
export const PAGE = DETAIL_PAGE;
export const COLUMN = "flex flex-col gap-4";
/** Rows parted by hairlines, with no box round them, as a settings group's. */
export const CARD = "flex flex-col divide-y divide-dp-line";

/** The head of the right side: what is shown, a quiet word on it, and what can be done to it. */
export function Head({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <header className={DETAIL_HEAD}>
      <h4 title={title} className={DETAIL_TITLE}>
        {title}
      </h4>
      {aside}
      {children && <span className="ml-auto flex shrink-0 items-center gap-1">{children}</span>}
    </header>
  );
}

export const Part = DetailPart;

/** Work under way, beside the words that say so; still under reduced motion. */
export const Spinner = () => <Loader2 aria-hidden data-icon="inline-start" className="motion-safe:animate-spin" />;

/** One on/off of a plugin: where it holds, what decides it, its switch. Its new place shows at once while the CLI writes it. */
export function PlaceSwitch({
  label,
  hint,
  on,
  pending,
  disabled,
  onChange,
  ...data
}: {
  label: string;
  hint: string;
  on: boolean;
  /** This very switch is being turned. */
  pending: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
} & { [key: `data-${string}`]: string | undefined }) {
  return <ToggleRow {...data} label={label} hint={hint} checked={on} disabled={disabled} pending={pending && <Loader2 aria-hidden className="size-4 text-dp-text-3 motion-safe:animate-spin" />} onCheckedChange={onChange} />;
}

/** How many names of a kind show before the rest is asked for. */
const SHOWN_NAMES = 12;

/** What a plugin brings, kind by kind, each item by its name and, on hover, what it is. */
export function BringsCard({ brings }: { brings: Brings[] }) {
  const t = useMessages(pluginsMessages);
  if (brings.length === 0) return <p className={cn(SETTING_HINT, "text-dp-text-3")}>{t.bringsNothing}</p>;
  return (
    <div className={CARD}>
      {brings.map((part) => (
        <KindRow key={part.kind} part={part} />
      ))}
    </div>
  );
}

function KindRow({ part }: { part: Brings }) {
  const t = useMessages(pluginsMessages);
  const [whole, setWhole] = useState(false);
  // "2 more" in place of two names would save nothing.
  const cut = !whole && part.items.length > SHOWN_NAMES + 2;
  const shown = cut ? part.items.slice(0, SHOWN_NAMES) : part.items;
  return (
    <div data-brings={part.kind} className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0 @2xl/detail:flex-row @2xl/detail:gap-4">
      <p className="w-36 shrink-0 text-(length:--text-ui) leading-6 text-dp-text">
        {t.kinds[part.kind]} <span className="ml-1 font-mono text-xs text-dp-text-3 tabular-nums">{part.items.length}</span>
      </p>
      <ul aria-label={t.kinds[part.kind]} className="flex min-w-0 flex-wrap gap-1">
        {shown.map((item) => (
          <li key={item.name} title={[item.name, item.description].filter(Boolean).join("\n")} className={KIT_CHIP}>
            <span className="truncate">{item.name}</span>
          </li>
        ))}
        {cut && (
          <li>
            <Button type="button" variant="ghost" size="xs" onClick={() => setWhole(true)} className="text-dp-text-2 hover:text-dp-text">
              {t.more(part.items.length - SHOWN_NAMES)}
            </Button>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Facts, each a name and its value. `alone`: a part of the page of its own, under a hairline, its names in the label column. */
export function Facts({ children, alone = false }: { children: ReactNode; alone?: boolean }) {
  return <dl className={cn("grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-(length:--text-ui) leading-5", alone && "border-t border-dp-line py-4.5 @2xl/detail:grid-cols-[9.5rem_minmax(0,1fr)] @2xl/detail:gap-x-8")}>{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-dp-text-2">{label}</dt>
      <dd className="min-w-0 break-words text-dp-text">{children}</dd>
    </>
  );
}

/** A source as its marketplace gives it: a link when it is a public address, else its words. */
export function SourceText({ name, source, url, quiet = false }: { name: string; source: string; url?: string; /** In a list of them: the line shows under the pointer and the keyboard only. */ quiet?: boolean }) {
  const t = useMessages(pluginsMessages);
  const address = url ?? (/^https:\/\/\S+$/.test(source) ? source : undefined);
  if (!address) return <span className={cn("font-mono text-xs", quiet && "text-dp-text-3")}>{source}</span>;
  return (
    <button
      type="button"
      aria-label={t.openSource(name)}
      onClick={() => void openUrl(address).catch(() => undefined)}
      className={cn(
        "max-w-full rounded-sm text-left font-mono text-xs underline-offset-2 outline-none hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70",
        quiet ? "truncate text-dp-text-3 hover:underline" : "break-all text-dp-accent-ink underline",
      )}
    >
      {source}
    </button>
  );
}

/** Where to install, and the button that does: the only way a plugin is ever installed from here. */
export function InstallLine({ where, id, name }: { where: Where; id: string; name: string }) {
  const t = useMessages(pluginsMessages);
  const busy = usePlugins((s) => s.busy[where.cli]);
  const problem = usePlugins((s) => s.problem[where.cli]);
  const run = useRunPlugin();
  // A CLI without places, or no project open: for every project, said by nothing to choose.
  const choice = where.cli === "claude" && where.projectId !== null;
  const [place, setPlace] = useState<"everywhere" | "here">("everywhere");
  const labelId = useId();
  const mine = busy?.do === "install" && busy.id === id;
  // It goes on in a terminal (`Problem` says it, over this): no second Install beside that way.
  if (problem?.result.status === "needsTerminal" && subjectOf(problem.action) === id) return null;
  return (
    <div data-install-line className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {choice && (
          <>
            <span id={labelId} className="text-(length:--text-ui) text-dp-text-2">
              {t.installFor}
            </span>
            <Select value={place} onValueChange={(next) => setPlace(next === "here" ? "here" : "everywhere")} disabled={busy !== undefined}>
              <SelectTrigger aria-labelledby={labelId} data-install-place size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="everywhere">{t.installPlaces.everywhere}</SelectItem>
                <SelectItem value="here">{t.installPlaces.here}</SelectItem>
              </SelectContent>
            </Select>
          </>
        )}
        <Button type="button" size="sm" data-install disabled={busy !== undefined} aria-busy={mine || undefined} aria-label={mine ? undefined : `${t.install} ${name}`} onClick={() => void run(where, { do: "install", id, place: choice ? place : "everywhere" })}>
          {mine && <Spinner />}
          {mine ? t.installing : t.install}
        </Button>
      </div>
      <p className={SETTING_HINT}>{t.runsCode}</p>
    </div>
  );
}

/** A change that did not go through, on the page of what it was about (`subject`), with the way on there is. */
export function Problem({ where, subject }: { where: Where; subject: string }) {
  const t = useMessages(pluginsMessages);
  const problem = usePlugins((s) => s.problem[where.cli]);
  const list = usePlugins((s) => s.byPlace[placeKey(where)]?.list);
  const run = useRunPlugin();
  const clear = usePlugins((s) => s.clearProblem);
  if (!problem || subjectOf(problem.action) !== subject) return null;
  const { action, result } = problem;
  const name = nameOf(subject, list);
  if (result.status === "needsTerminal") {
    const open = () => {
      if (action.do !== "install" && action.do !== "update") return;
      clear(where.cli);
      void installPresetPlugin(action.id, terminalCommand(action));
    };
    return (
      <div data-needs-terminal className="flex flex-col items-start gap-2">
        <InlineProblem place="row" tone="warning" title={t.needsTerminal(name)} next={t.needsTerminalNext(AGENTS[where.cli].label)} />
        {/* Whole, never cut: it is what the person is asked to accept. */}
        <pre data-install-command className="max-h-40 w-full overflow-auto rounded-md border border-dp-line bg-dp-field p-2 font-mono text-xs break-all whitespace-pre-wrap text-dp-text">
          {result.command}
        </pre>
        {/* The terminal would run on the default account: with another one in use, the command is only shown. */}
        {!where.configDir && (
          <Button type="button" size="sm" data-to-terminal onClick={open}>
            {t.toTerminal}
          </Button>
        )}
      </div>
    );
  }
  return (
    <InlineProblem
      place="row"
      title={failedTitle(name, action)}
      next={t.failedNext[result.reason]}
      error={result.message}
      action={action.do === "addMarketplace" ? undefined : { label: t.retry, onClick: () => void run(where, action) }}
    />
  );
}

const terminalCommand = (action: Extract<PluginAction, { do: "install" | "update" }>) => (action.do === "update" ? "update" : action.place === "here" ? "installHere" : "install");
