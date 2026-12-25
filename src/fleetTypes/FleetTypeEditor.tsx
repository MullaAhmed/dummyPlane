import { useEffect, useId, useState } from "react";
import { Copy, Trash2 } from "lucide-react";
import { Choice } from "@/agentPresets/PresetEditor";
import type { AgentPreset } from "@/agentPresets/types";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import { DETAIL, DETAIL_HEAD, DETAIL_PAGE, DETAIL_TITLE, DetailPart, PROSE, SETTING_HINT, SettingRow, SettingsGroup } from "@/settings/parts";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { useProjects } from "@/store/projects";
import { CommitField } from "./fields";
import { fleetTypesMessages } from "./messages";
import { scratchFolderRefusal } from "./read";
import { fleetTypeErrorText, saveFleetType } from "./save";
import { FleetTypeError } from "./store";
import type { FleetType } from "./types";
import { WorkflowTab } from "./WorkflowTab";

/** Workflow first: what the type is, its lanes across its phases; its settings and its playbook after. */
export type FleetTypeTab = "workflow" | "general" | "playbook";
const TABS: readonly FleetTypeTab[] = ["workflow", "general", "playbook"];

/** A setting's control, at the right of its row: one width for all, as in the other sections. */
const CONTROL = "w-56";
/** What of the name a refusal is said in place for. */
const NAME_REFUSALS = ["blankName", "reservedName", "nameTaken"] as const;
/** What of the scratch folder a refusal is said in place for. */
const SCRATCH_REFUSALS = ["scratchRelative", "scratchClimbs", "scratchInRepo"] as const;

/**
 * One fleet type, edited in place: its tabs (Workflow: its lanes across its phases; Settings; Playbook), each change
 * saved as it is made. A mission under way never changes: it was told the type when its plan was proposed.
 */
export function FleetTypeEditor(props: {
  projectId: string;
  type: FleetType;
  /** The repo's agent presets, which a role's preset is picked from; `presetsReady`: they were read (a role's preset not among them is then deleted). */
  presets: readonly AgentPreset[];
  presetsReady: boolean;
  /** Gives the name field the keyboard: a type just created, once (`onFreshDone` when it is left). */
  fresh: boolean;
  onFreshDone: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { type } = props;
  const t = useMessages(fleetTypesMessages);
  // A type just made opens on its settings, where its name waits to be typed; any other on its workflow.
  const [tab, setTab] = useState<FleetTypeTab>(props.fresh ? "general" : "workflow");
  // The type made may be drawn a render before it is known to be the fresh one (the list shows it first): turn then.
  useEffect(() => {
    if (props.fresh) setTab("general");
  }, [props.fresh]);
  return (
    <section aria-label={type.name} data-fleet-type-editor={type.id} className={DETAIL}>
      <header className={cn(DETAIL_HEAD, "flex-nowrap pb-2")}>
        <div className="flex min-w-0 flex-col">
          <h4 title={type.name} className={DETAIL_TITLE}>
            {type.name}
          </h4>
          {type.description.trim() !== "" && <p className="min-w-0 text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{type.description}</p>}
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton label={t.duplicate} onClick={props.onDuplicate}>
            <Copy />
          </IconButton>
          <IconButton label={t.delete} onClick={props.onDelete} className="hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
            <Trash2 />
          </IconButton>
        </span>
      </header>
      <PanelTabs value={tab} onValueChange={(next) => setTab(next as FleetTypeTab)} className="min-h-0 flex-1">
        <PanelTabsList look="line" className="w-auto shrink-0 gap-3 @xl/detail:gap-4">
          {TABS.map((value) => (
            <PanelTabsTrigger key={value} value={value} data-fleet-type-tab={value}>
              {t.tabs[value]}
            </PanelTabsTrigger>
          ))}
        </PanelTabsList>
        {/* Not a scrolling page: the workflow scrolls its grid itself, under the panel that edits a lane or a phase. */}
        <PanelTabsContent value="workflow" className="flex min-h-0 flex-1 flex-col">
          <WorkflowTab projectId={props.projectId} type={type} presets={props.presets} presetsReady={props.presetsReady} after={<AppliesNext />} />
        </PanelTabsContent>
        <PanelTabsContent value="general" className={cn(DETAIL_PAGE, "pt-6")}>
          <General {...props} />
          <AppliesNext />
        </PanelTabsContent>
        <PanelTabsContent value="playbook" className={cn(DETAIL_PAGE, "pt-6")}>
          <Playbook projectId={props.projectId} type={type} />
          <AppliesNext />
        </PanelTabsContent>
      </PanelTabs>
    </section>
  );
}

/** When a change counts, at the end of each tab. */
function AppliesNext() {
  const t = useMessages(fleetTypesMessages);
  return <p className={cn("pt-4", PROSE, SETTING_HINT)}>{t.appliesNext}</p>;
}

function General({ projectId, type, fresh, onFreshDone }: Parameters<typeof FleetTypeEditor>[0]) {
  const t = useMessages(fleetTypesMessages);
  const g = t.general;
  const save = (patch: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => saveFleetType(projectId, type.id, patch, inline);
  const refusedText = async (patch: Parameters<typeof saveFleetType>[2], inline: Parameters<typeof saveFleetType>[3]) => {
    const refused = await save(patch, inline);
    return refused ? fleetTypeErrorText(refused) : null;
  };
  // The store does not know the repo's folder, so the field checks the scratch folder against it before saving.
  const repo = useProjects((s) => s.projects.find((p) => p.id === projectId)?.path);
  const scratchText = (scratchFolder: string) => {
    const refusal = scratchFolderRefusal(scratchFolder, repo);
    return refusal ? Promise.resolve(fleetTypeErrorText(new FleetTypeError(refusal, scratchFolder))) : refusedText({ scratchFolder }, SCRATCH_REFUSALS);
  };
  return (
    <div className="flex flex-col gap-8">
      <SettingsGroup label={g.identity}>
        {/* Both under their names, as wide as the card: a line of text, which a 224 px field at the right cut (FORM-01). */}
        <SettingRow
          stacked
          label={g.name}
          hint={g.nameHint}
          data-fleet-type-name=""
          control={({ id, describedBy }) => (
            <CommitField id={id} describedBy={describedBy} className="w-full" value={type.name} fresh={fresh} onSettled={onFreshDone} onCommit={(name) => refusedText({ name }, NAME_REFUSALS)} />
          )}
        />
        <SettingRow
          stacked
          label={g.description}
          hint={g.descriptionHint}
          data-fleet-type-description=""
          control={({ id, describedBy }) => <CommitField id={id} describedBy={describedBy} className="w-full" value={type.description} onCommit={(description) => void save({ description })} />}
        />
      </SettingsGroup>
      <SettingsGroup label={g.mission}>
        <SettingRow
          label={g.budgets}
          hint={type.switches.budgets === "targets" ? g.budgetsTargetsHint : g.budgetsEnforcedHint}
          data-fleet-type-budgets=""
          control={({ id, describedBy }) => (
            <Choice
              id={id}
              describedBy={describedBy}
              value={type.switches.budgets}
              options={[
                { value: "enforced", label: g.budgetsEnforced },
                { value: "targets", label: g.budgetsTargets },
              ]}
              onChange={(value) => void save((latest) => ({ switches: { ...latest.switches, budgets: value === "targets" ? "targets" : "enforced" } }))}
            />
          )}
        />
        <SettingRow
          label={g.planApproval}
          hint={type.switches.planApproval === "phase" ? g.planPhaseHint : g.planWholeHint}
          data-fleet-type-plan=""
          control={({ id, describedBy }) => (
            <Choice
              id={id}
              describedBy={describedBy}
              value={type.switches.planApproval}
              options={[
                { value: "whole", label: g.planWhole },
                { value: "phase", label: g.planPhase },
              ]}
              onChange={(value) => void save((latest) => ({ switches: { ...latest.switches, planApproval: value === "phase" ? "phase" : "whole" } }))}
            />
          )}
        />
        <SettingRow
          label={g.maxActive}
          hint={g.maxActiveHint}
          data-fleet-type-max=""
          control={({ id, describedBy }) => (
            <CommitField
              numeric
              id={id}
              describedBy={describedBy}
              className={CONTROL}
              inputClassName="w-24"
              placeholder={g.maxActivePlaceholder}
              value={type.maxActive === null ? "" : String(type.maxActive)}
              onCommit={(text) => refusedText({ maxActive: text === "" ? null : Number(text) }, ["badCount"])}
            />
          )}
        />
        <SettingRow
          label={g.reportsFolder}
          hint={g.reportsFolderHint}
          data-fleet-type-reports=""
          control={({ id, describedBy }) => (
            <CommitField id={id} describedBy={describedBy} className={CONTROL} placeholder={g.reportsFolderPlaceholder} value={type.reportsFolder} onCommit={(reportsFolder) => void save({ reportsFolder })} />
          )}
        />
        <SettingRow
          label={g.scratchFolder}
          hint={g.scratchFolderHint}
          data-fleet-type-scratch=""
          control={({ id, describedBy }) => (
            <CommitField id={id} describedBy={describedBy} className={CONTROL} placeholder={g.scratchFolderPlaceholder} value={type.scratchFolder} onCommit={scratchText} />
          )}
        />
      </SettingsGroup>
    </div>
  );
}

/** The text added to the Fleet's instructions and its Manager's: saved when the field is left, never at each key. */
function Playbook({ projectId, type }: { projectId: string; type: FleetType }) {
  const t = useMessages(fleetTypesMessages).playbook;
  const id = useId();
  const hint = useId();
  return (
    <DetailPart label={t.label} htmlFor={id} hint={<p id={hint} className={cn(PROSE, SETTING_HINT)}>{t.hint}</p>}>
      <Textarea
        id={id}
        key={`playbook:${type.id}:${type.playbook}`}
        aria-describedby={hint}
        defaultValue={type.playbook}
        placeholder={t.placeholder}
        spellCheck={false}
        onBlur={(e) => {
          if (e.currentTarget.value !== type.playbook) void saveFleetType(projectId, type.id, { playbook: e.currentTarget.value });
        }}
        className="min-h-60 text-(length:--text-ui) md:text-(length:--text-ui)"
      />
    </DetailPart>
  );
}
