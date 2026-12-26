import { useState } from "react";
import { toast } from "sonner";
import { AGENTS } from "@/agents/catalog";
import { folderName } from "@/canvas/ExtensionList";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatAgo } from "@/lib/format";
import { InPresets } from "@/agentPresets/AddToPreset";
import { Tag } from "@/components/Tag";
import { KIT_DETAIL } from "@/libraryPage/kitParts";
import { DetailPart, Rows, SETTING_HINT } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { ChoiceStays } from "./ChoiceStays";
import { pluginsMessages } from "./messages";
import { BringsCard, COLUMN, Fact, Facts, Head, InstallLine, PAGE, Part, PlaceSwitch, Problem, SourceText, Spinner } from "./parts";
import { differing, leadOf, memberOf, type Held, type Offered } from "./onePlugin";
import { PerTool, SETTINGS_FILE } from "./PerTool";
import { usePlugins } from "./pluginsStore";
import { useRunPlugin } from "./useRunPlugin";

/**
 * An installed plugin, one whichever tools have it (`held`): whether it is on, here and in every project, first; then what
 * it is, what it brings, and where it comes from. Update and Remove stand by its name and act in each tool that has it;
 * what differs between them, and what is done in one alone, is under "Advanced". `offers`: the tools that could have it too.
 */
export function PluginPage({ held, offers = [], onMarketplaces }: { held: readonly Held[]; offers?: readonly Offered[]; onMarketplaces: () => void }) {
  const t = useMessages(pluginsMessages);
  const busy = usePlugins((s) => s.busy);
  const run = useRunPlugin();
  /** What is asked about before it goes: every tool's, or one's from "Advanced". */
  const [removing, setRemoving] = useState<readonly Held[] | null>(null);
  const { where, plugin, marketplace } = leadOf(held);
  const cli = AGENTS[where.cli].label;
  const several = held.length + offers.length > 1;
  const taken = held.some((one) => busy[one.where.cli] !== undefined);
  const under = (what: "update" | "remove") => held.some((one) => {
    const its = busy[one.where.cli];
    return its?.do === what && its.id === one.plugin.id;
  });
  const updating = under("update");
  const goes = under("remove");
  const removable = held.filter((one) => one.plugin.can.remove);
  const updatable = held.filter((one) => one.plugin.can.update);
  const description = plugin.description?.trim();
  return (
    <section aria-label={plugin.name} data-plugin-page={plugin.id} className={KIT_DETAIL}>
      <div className={PAGE}>
        <div className={COLUMN}>
      <Head
        title={plugin.name}
        line={description || t.noDescription}
        aside={
          <>
            {plugin.version && <span className="max-w-48 shrink-0 truncate font-mono text-xs text-dp-text-3">{plugin.version}</span>}
            {plugin.group === "builtIn" && <Tag>{t.groups.builtIn}</Tag>}
            {!several && where.cli !== "claude" && <Tag data-plugin-tool={where.cli}>{cli}</Tag>}
          </>
        }
      >
        {removable.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-plugin-remove
            disabled={taken}
            aria-busy={goes || undefined}
            onClick={() => setRemoving(removable)}
            className="text-dp-text-2 hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger"
          >
            {goes && <Spinner />}
            {goes ? t.removing : t.remove}
          </Button>
        )}
        {updatable.length > 0 && (
          <Button type="button" variant="outline" size="sm" data-plugin-update disabled={taken} aria-busy={updating || undefined} onClick={() => updatable.forEach((one) => void run(one.where, { do: "update", id: one.plugin.id, places: one.plugin.installs }))}>
            {updating && <Spinner />}
            {updating ? t.updating : t.update}
          </Button>
        )}
      </Head>
          {[...held, ...offers].map((one) => (
            <Problem key={memberOf(one)} where={one.where} subject={one.plugin.id} several={several} />
          ))}
          <State held={held} />
          {where.projectId !== null && plugin.group !== "elsewhere" && plugin.group !== "builtIn" && <InPresets projectId={where.projectId} kind="plugins" name={plugin.name} ids={[...new Set(held.map((one) => one.plugin.id))]} />}
          {plugin.group !== "builtIn" || plugin.brings.length > 0 ? (
            <Part label={t.brings}>
              <BringsCard key={plugin.id} brings={plugin.brings} />
            </Part>
          ) : null}
          {plugin.group === "builtIn" ? (
            <p className={SETTING_HINT}>{t.comesWith(cli)}</p>
          ) : (
            <Part label={t.from}>
              <Facts>
                <Fact label={t.marketplace}>
                  <button type="button" onClick={onMarketplaces} className="rounded-sm text-left underline underline-offset-2 outline-none hover:text-dp-text-2 focus-visible:ring-2 focus-visible:ring-dp-accent/70">
                    {plugin.marketplace}
                  </button>
                </Fact>
                {marketplace?.source && (
                  <Fact label={t.source}>
                    <SourceText name={marketplace.name} source={marketplace.source} url={marketplace.url} />
                  </Fact>
                )}
                {plugin.installs.length > 0 && where.cli === "claude" && <Fact label={t.installedFor}>{plugin.installs.map((place) => t.places[place]).join(", ")}</Fact>}
                {plugin.group === "here" && plugin.otherProjects.length > 0 && <Fact label={t.otherProjects}>{projectNames(plugin.otherProjects)}</Fact>}
                {plugin.updatedAt && !Number.isNaN(Date.parse(plugin.updatedAt)) && <Fact label={t.updated}>{formatAgo(Date.parse(plugin.updatedAt))}</Fact>}
                {plugin.dataBytes > 0 && <Fact label={t.saved}>{formatSize(plugin.dataBytes)}</Fact>}
                {plugin.hasOptions && where.cli === "claude" && (
                  <Fact label={t.options}>
                    <ConfigureHint id={plugin.id} />
                  </Fact>
                )}
              </Facts>
            </Part>
          )}
          <PerTool held={held} offers={offers} onRemove={(one) => setRemoving([one])} />
        </div>
      </div>
      {removing && (
        <RemoveDialog
          held={removing}
          several={held.length > 1}
          onAnswer={(keepData) => {
            setRemoving(null);
            if (keepData === null) return;
            for (const one of removing) void run(one.where, { do: "remove", id: one.plugin.id, places: one.plugin.installs, keepData: keepData && one.plugin.dataBytes > 0 });
          }}
        />
      )}
    </section>
  );
}

/** On or off, in this project and in every one; where neither can be switched, its state and why. */
function State({ held }: { held: readonly Held[] }) {
  const t = useMessages(pluginsMessages);
  const { where, plugin } = leadOf(held);
  const busy = usePlugins((s) => s.busy[where.cli]);
  const run = useRunPlugin();
  const turning = busy?.do === "switch" && busy.id === plugin.id ? busy : undefined;
  const cli = AGENTS[where.cli].label;
  /** One switch for the person: each tool that has the plugin here and can switch it takes the change. */
  const turn = (on: boolean, place: "here" | "everywhere") => {
    for (const one of held) if (one.plugin.group !== "elsewhere" && (place === "here" ? one.plugin.can.switchHere : one.plugin.can.switchEverywhere)) void run(one.where, { do: "switch", id: one.plugin.id, on, place });
  };

  if (plugin.group === "elsewhere")
    return (
      <div data-plugin-state="elsewhere" className="flex flex-col gap-3 border-y border-dp-line py-3">
        <p className="text-(length:--text-ui) leading-5 text-dp-text">
          {where.projectId === null ? t.elsewhereNoProject(projectNames(plugin.otherProjects)) : t.elsewhere(projectNames(plugin.otherProjects))}
        </p>
        <InstallLine targets={held.map((one) => ({ where: one.where, id: one.plugin.id }))} name={plugin.name} />
      </div>
    );
  if (!plugin.can.switchHere && !plugin.can.switchEverywhere)
    return (
      <div data-plugin-state={plugin.on ? "on" : "off"} className="border-y border-dp-line py-3">
        <p className="text-(length:--text-ui) leading-5 text-dp-text">{t.stateOnly(plugin.on)}</p>
        <p className={SETTING_HINT}>{t.stateOnlyHint(cli, SETTINGS_FILE[where.cli])}</p>
      </div>
    );
  // "This project" follows "Every project" until something is set here: both move while the CLI writes it.
  const everywhere = turning?.place === "everywhere" ? turning.on : (plugin.onEverywhere ?? false);
  const followsAll = plugin.decidedBy === undefined || plugin.decidedBy === "everywhere";
  const here = turning && (turning.place === "here" || followsAll) ? turning.on : plugin.on;
  return (
    <DetailPart label={t.onOff}><Rows className="-my-3 border-y-0" data-plugin-state={here ? "on" : "off"}>
      {plugin.can.switchHere && (
        <PlaceSwitch
          data-switch="here"
          label={t.thisProject}
          hint={plugin.decidedBy ? t.decidedBy[plugin.decidedBy] : t.nothingDecides}
          on={here}
          pending={turning?.place === "here"}
          disabled={busy !== undefined && !turning}
          onChange={(on) => turn(on, "here")}
        />
      )}
      {plugin.can.switchHere && <ChoiceStays />}
      {plugin.can.switchEverywhere && (
        <PlaceSwitch
          data-switch="everywhere"
          label={t.everyProject}
          hint={t.everyProjectHint}
          on={everywhere}
          pending={turning?.place === "everywhere"}
          disabled={busy !== undefined && !turning}
          onChange={(on) => turn(on, "everywhere")}
        />
      )}
    </Rows>
      {/* In sight, never only under Advanced: the switch says one thing and a tool does another. */}
      {!turning &&
        differing(held).map((one) => (
          <p key={memberOf(one)} data-tool-keeps={one.where.cli} className={cn(SETTING_HINT, "pt-3")}>
            {t.keeps(AGENTS[one.where.cli].label, one.plugin.on)}
          </p>
        ))}
    </DetailPart>
  );
}

/** A plugin's own options are filled in where the CLI asks for them: the command, ready to copy. Secrets never pass here. */
function ConfigureHint({ id }: { id: string }) {
  const t = useMessages(pluginsMessages);
  const command = `/plugin configure ${id}`;
  return (
    <span className="flex flex-col gap-1">
      <span className={SETTING_HINT}>{t.optionsHint}</span>
      <span className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-xs break-all">{command}</code>
        <Button type="button" variant="outline" size="xs" onClick={() => void navigator.clipboard.writeText(command).then(() => toast.success(t.copied), () => undefined)}>
          {t.copy}
        </Button>
      </span>
    </span>
  );
}

/** What goes with a plugin, before it goes, tool by tool; its saved data can be kept. Cancel is first: the keyboard starts on it. */
function RemoveDialog({ held, several, onAnswer }: { held: readonly Held[]; several: boolean; onAnswer: (keepData: boolean | null) => void }) {
  const t = useMessages(pluginsMessages);
  const [keep, setKeep] = useState(false);
  const saved = held.reduce((bytes, one) => bytes + one.plugin.dataBytes, 0);
  const size = formatSize(saved);
  const name = held[0].plugin.name;
  const lines = held.flatMap(({ where, plugin }) =>
    [plugin.installs.includes("everywhere") ? t.removeEverywhere : t.removeHere, ...(plugin.installs.includes("shared") ? [t.removeShared] : []), ...(plugin.hasOptions ? [t.removeOptions] : [])].map((line) =>
      held.length > 1 ? t.ofTool(AGENTS[where.cli].label, line) : line,
    ),
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onAnswer(null)}>
      <DialogContent showCloseButton={false} data-remove-plugin>
        <DialogHeader>
          <DialogTitle>{several ? t.removeTitleFrom(name, held.map(({ where }) => AGENTS[where.cli].label).join(", ")) : t.removeTitle(name)}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1">
              {lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </DialogDescription>
        </DialogHeader>
        {saved > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-(length:--text-ui) text-dp-text">
            <Checkbox data-keep-data checked={keep} onCheckedChange={(next) => setKeep(next === true)} />
            {t.keepData(size)}
          </label>
        )}
        <DialogFooter>
          <QuietButton onClick={() => onAnswer(null)}>{t.cancel}</QuietButton>
          <Button variant="destructive" size="lg" data-confirm-remove onClick={() => onAnswer(keep)}>
            {t.remove}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const projectNames = (folders: readonly string[]) => [...new Set(folders.map(folderName))].join(", ");

/** "512 B", "48 KB", "1.2 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
