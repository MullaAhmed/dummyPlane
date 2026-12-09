import { ArrowLeft, Network } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import type { FleetType } from "@/fleetTypes/types";
import { useMessages } from "@/i18n";
import { BACK } from "./InstallPrompt";

/** A fleet type of the list: a full-width row, so no press scale. */
const ROW = "h-auto w-full justify-start gap-2.5 rounded-md border-0 px-2 py-1.5 text-left font-normal whitespace-normal active:scale-100";

/** The Fleet's chip of the ＋ menu's row, drawn again on each type's row: a type is a Fleet set up in advance. */
function FleetChip() {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-dp-accent-soft text-dp-accent-ink">
      <Network className="size-4" />
    </span>
  );
}

/**
 * The ＋ menu's "Fleet", once the repo has a fleet type: Generic first (today's Fleet), then each type with its line.
 * Generic has the keyboard, so Enter alone makes the fleet it always made. `onPick` takes the type's id, none for Generic.
 */
export function FleetTypePicker(props: { types: readonly FleetType[]; hint: string; onBack: () => void; onPick: (fleetTypeId?: string) => void }) {
  const { types, hint, onBack, onPick } = props;
  const t = useMessages(fleetTypesMessages);
  return (
    <div className="grid gap-2 p-1">
      <Button type="button" variant="ghost" size="xs" onClick={onBack} className={BACK}>
        <ArrowLeft className="size-3.5" /> {t.picker.title}
      </Button>
      <div role="group" aria-label={t.picker.title} className="grid gap-0.5">
        {/* Focused on mount: the menu's own focus rule leaves a control a view focused itself. */}
        <Button type="button" variant="ghost" data-fleet-type-pick="generic" autoFocus onClick={() => onPick()} className={ROW}>
          <FleetChip />
          <span className="min-w-0 flex-1">
            <span className="block text-(length:--text-ui) font-medium text-dp-text">{t.generic.name}</span>
            <span className="block text-(length:--text-ui) leading-5 text-dp-text-2">{t.generic.description}</span>
          </span>
        </Button>
        {types.map((type) => (
          <Button key={type.id} type="button" variant="ghost" data-fleet-type-pick={type.id} onClick={() => onPick(type.id)} className={ROW}>
            <FleetChip />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-(length:--text-ui) font-medium text-dp-text">{type.name}</span>
              <span className="block text-(length:--text-ui) leading-5 text-dp-text-2">{type.description || t.picker.summary(type.roles.length, type.phases.length)}</span>
            </span>
          </Button>
        ))}
      </div>
      <p className="border-t border-dp-line px-2 pt-2 text-(length:--text-ui) leading-5 text-dp-text-2">{hint}</p>
    </div>
  );
}
