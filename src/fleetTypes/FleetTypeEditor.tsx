import { useId } from "react";
import { CopyPlus, Network, Trash2 } from "lucide-react";
import { Choice } from "@/agentPresets/PresetEditor";
import type { AgentPreset } from "@/agentPresets/types";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import { KIT_COLUMN, KIT_DETAIL, KIT_FOOT, KIT_LINE_FIELD, KIT_NAME_FIELD, KIT_SCROLL, KitHead } from "@/libraryPage/kitParts";
import { DetailPart, PROSE, Rows, SETTING_HINT, SettingRow } from "@/settings/parts";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { useProjects } from "@/store/projects";
import { CommitField } from "./fields";
import { fleetTypesMessages } from "./messages";
import { scratchFolderRefusal } from "./read";
import { fleetTypeErrorText, saveFleetType } from "./save";
import { StartFleetButton } from "./StartFleetButton";
import { FleetTypeError } from "./store";
import type { FleetType } from "./types";
import { WorkflowTab } from "./WorkflowTab";

/** A setting's control, at the right of its row: one width for all, as in the other sections. */
const CONTROL = "w-56";
/** What of the name a refusal is said in place for. */
const NAME_REFUSALS = ["blankName", "reservedName", "nameTaken"] as const;
/** What of the scratch folder a refusal is said in place for. */
const SCRATCH_REFUSALS = ["scratchRelative", "scratchClimbs", "scratchInRepo"] as const;

/**
 * One fleet type, read and edited on one page, as a preset is: its head (name, what it is for; Start a Fleet, Duplicate,
 * Delete), its team (its lanes across its phases), its missions' rules, its instructions. Each change is saved as it is
 * made. A mission under way never changes: it was told the type when its plan was proposed.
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
  const refused = async (name: string) => {
    const error = await saveFleetType(props.projectId, type.id, { name }, NAME_REFUSALS);
    return error ? fleetTypeErrorText(error) : null;
  };
  return (
    <section aria-label={type.name} data-fleet-type-editor={type.id} className={KIT_DETAIL}>
      <div className={KIT_SCROLL}>
        <div className={KIT_COLUMN}>
          <KitHead
            icon={Network}
            name={
              <div data-fleet-type-name="" className="min-w-0 max-w-full">
                <CommitField label={t.general.name} value={type.name} fresh={props.fresh} onSettled={props.onFreshDone} onCommit={refused} inputClassName={KIT_NAME_FIELD} />
              </div>
            }
            line={
              <div data-fleet-type-description="">
                <CommitField label={t.general.description} placeholder={t.general.descriptionPlaceholder} value={type.description} onCommit={(description) => void saveFleetType(props.projectId, type.id, { description })} inputClassName={KIT_LINE_FIELD} />
              </div>
            }
            actions={
              <>
                <IconButton label={t.duplicate} onClick={props.onDuplicate}>
                  <CopyPlus />
                </IconButton>
                <IconButton label={t.delete} onClick={props.onDelete} className="hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
                  <Trash2 />
                </IconButton>
                <StartFleetButton name={type.name} typeId={type.id} />
              </>
            }
          />
          <DetailPart heading="h4" label={t.parts.team} hint={<p className={cn(PROSE, SETTING_HINT, "text-dp-text-3")}>{t.workflow.lead}</p>}>
            <WorkflowTab projectId={props.projectId} type={type} presets={props.presets} presetsReady={props.presetsReady} />
          </DetailPart>
          <General {...props} />
          <Playbook projectId={props.projectId} type={type} />
        </div>
      </div>
      <p className={cn(KIT_FOOT, SETTING_HINT)}>{t.appliesNext}</p>
    </section>
  );
}

function General({ projectId, type }: Parameters<typeof FleetTypeEditor>[0]) {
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
    <DetailPart heading="h4" label={t.parts.missions}>
      <Rows className="-my-3 border-y-0">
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
      </Rows>
    </DetailPart>
  );
}

/** The text added to the Fleet's instructions and its Manager's: saved when the field is left, never at each key. */
function Playbook({ projectId, type }: { projectId: string; type: FleetType }) {
  const { playbook: t, parts } = useMessages(fleetTypesMessages);
  const id = useId();
  const hint = useId();
  return (
    <DetailPart label={parts.instructions} htmlFor={id} hint={<p id={hint} className={cn(PROSE, SETTING_HINT, "text-dp-text-3")}>{t.hint}</p>}>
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
        className="field-sizing-content min-h-48 max-h-[70vh] text-(length:--text-ui) leading-6 md:text-(length:--text-ui)"
      />
    </DetailPart>
  );
}
