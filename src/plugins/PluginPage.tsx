import { useState } from "react";
import { toast } from "sonner";
import { AGENTS } from "@/agents/catalog";
import { folderName } from "@/canvas/ExtensionList";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import { InPresets } from "@/agentPresets/AddToPreset";
import { Tag } from "@/components/Tag";
import { KIT_DETAIL } from "@/libraryPage/kitParts";
import { DetailPart, Rows, SETTING_HINT } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { ChoiceStays } from "./ChoiceStays";
import type { InstalledPlugin, Marketplace, Where } from "./ipc";
import { pluginsMessages } from "./messages";
import { BringsCard, COLUMN, Fact, Facts, Head, InstallLine, PAGE, Part, PlaceSwitch, Problem, SourceText, Spinner } from "./parts";
import { usePlugins } from "./pluginsStore";
import { useRunPlugin } from "./useRunPlugin";

/** Where a CLI with no command to switch a plugin keeps it. */
const SETTINGS_FILE: Record<Where["cli"], string> = { claude: "~/.claude/settings.json", codex: "~/.codex/config.toml" };

/**
 * An installed plugin: whether it is on, here and in every project, first; then what it is, what it brings, and where
 * it comes from. Update and Remove stand by its name.
 */
export function PluginPage({ where, plugin, marketplace, onMarketplaces }: { where: Where; plugin: InstalledPlugin; marketplace: Marketplace | undefined; onMarketplaces: () => void }) {
  const t = useMessages(pluginsMessages);
  const busy = usePlugins((s) => s.busy[where.cli]);
  const run = useRunPlugin();
  const [removing, setRemoving] = useState(false);
  const cli = AGENTS[where.cli].label;
  const updating = busy?.do === "update" && busy.id === plugin.id;
  const goes = busy?.do === "remove" && busy.id === plugin.id;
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
            {where.cli !== "claude" && <Tag data-plugin-tool={where.cli}>{cli}</Tag>}
          </>
        }
      >
        {plugin.can.remove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-plugin-remove
            disabled={busy !== undefined}
            aria-busy={goes || undefined}
            onClick={() => setRemoving(true)}
            className="text-dp-text-2 hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger"
          >
            {goes && <Spinner />}
            {goes ? t.removing : t.remove}
          </Button>
        )}
        {plugin.can.update && (
          <Button type="button" variant="outline" size="sm" data-plugin-update disabled={busy !== undefined} aria-busy={updating || undefined} onClick={() => void run(where, { do: "update", id: plugin.id, places: plugin.installs })}>
            {updating && <Spinner />}
            {updating ? t.updating : t.update}
          </Button>
        )}
      </Head>
          <Problem where={where} subject={plugin.id} />
          <State where={where} plugin={plugin} />
          {where.projectId !== null && plugin.group !== "elsewhere" && plugin.group !== "builtIn" && <InPresets projectId={where.projectId} kind="plugins" name={plugin.name} ids={[plugin.id]} />}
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
        </div>
      </div>
      {removing && (
        <RemoveDialog
          plugin={plugin}
          onAnswer={(keepData) => {
            setRemoving(false);
            if (keepData !== null) void run(where, { do: "remove", id: plugin.id, places: plugin.installs, keepData });
          }}
        />
      )}
    </section>
  );
}

/** On or off, in this project and in every one; where neither can be switched, its state and why. */
function State({ where, plugin }: { where: Where; plugin: InstalledPlugin }) {
  const t = useMessages(pluginsMessages);
  const busy = usePlugins((s) => s.busy[where.cli]);
  const run = useRunPlugin();
  const turning = busy?.do === "switch" && busy.id === plugin.id ? busy : undefined;
  const cli = AGENTS[where.cli].label;

  if (plugin.group === "elsewhere")
    return (
      <div data-plugin-state="elsewhere" className="flex flex-col gap-3 border-y border-dp-line py-3">
        <p className="text-(length:--text-ui) leading-5 text-dp-text">
          {where.projectId === null ? t.elsewhereNoProject(projectNames(plugin.otherProjects)) : t.elsewhere(projectNames(plugin.otherProjects))}
        </p>
        <InstallLine where={where} id={plugin.id} name={plugin.name} />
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
          onChange={(on) => void run(where, { do: "switch", id: plugin.id, on, place: "here" })}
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
          onChange={(on) => void run(where, { do: "switch", id: plugin.id, on, place: "everywhere" })}
        />
      )}
    </Rows></DetailPart>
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

/** What goes with a plugin, before it goes; its saved data can be kept. Cancel is first: the keyboard starts on it. */
function RemoveDialog({ plugin, onAnswer }: { plugin: InstalledPlugin; onAnswer: (keepData: boolean | null) => void }) {
  const t = useMessages(pluginsMessages);
  const [keep, setKeep] = useState(false);
  const size = formatSize(plugin.dataBytes);
  const lines = [
    plugin.installs.includes("everywhere") ? t.removeEverywhere : t.removeHere,
    ...(plugin.installs.includes("shared") ? [t.removeShared] : []),
    ...(plugin.hasOptions ? [t.removeOptions] : []),
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && onAnswer(null)}>
      <DialogContent showCloseButton={false} data-remove-plugin>
        <DialogHeader>
          <DialogTitle>{t.removeTitle(plugin.name)}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1">
              {lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </DialogDescription>
        </DialogHeader>
        {plugin.dataBytes > 0 && (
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
