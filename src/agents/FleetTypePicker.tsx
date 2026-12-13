import { Network } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import type { FleetType } from "@/fleetTypes/types";
import { useMessages } from "@/i18n";
import { FOOT, MenuBack, NAME, NEUTRAL_TILE, ROW } from "./menuRows";

/** A fleet type's line: two lines at most, then an ellipsis, 12 px. */
const LINE = "line-clamp-2 text-xs leading-4 text-pretty text-dp-text-2";

/**
 * The Fleet's chip of the ＋ menu's row, for Generic: today's Fleet. Each type has its own mark, its first letter on the
 * same chip: the one network glyph on every row told none apart.
 */
function FleetChip({ name }: { name?: string }) {
  return (
    <span data-fleet-chip={name === undefined ? "generic" : "type"} aria-hidden className={`${NEUTRAL_TILE} text-xs font-medium uppercase select-none`}>
      {name === undefined ? <Network className="size-4" /> : ([...name.trim()][0] ?? "?")}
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
  // grid-cols-1 is one track of minmax(0, 1fr): a line wider than the popover wraps inside it, it does not widen the list past the edge.
  return (
    <div className="grid grid-cols-1">
      <MenuBack onClick={onBack}>{t.picker.title}</MenuBack>
      <div role="group" aria-label={t.picker.title} className="mt-1 grid grid-cols-1">
        {/* Focused on mount: the menu's own focus rule leaves a control a view focused itself. */}
        <Button type="button" variant="ghost" data-fleet-type-pick="generic" autoFocus onClick={() => onPick()} className={ROW}>
          <FleetChip />
          <span className="min-w-0 flex-1">
            <span className={NAME}>{t.generic.name}</span>
            <span className={LINE}>{t.generic.description}</span>
          </span>
        </Button>
        {types.map((type) => (
          <Button key={type.id} type="button" variant="ghost" data-fleet-type-pick={type.id} onClick={() => onPick(type.id)} className={ROW}>
            <FleetChip name={type.name} />
            <span className="min-w-0 flex-1">
              <span className={NAME}>{type.name}</span>
              {/* Two lines at most, then an ellipsis: the whole one is in the type's header tag and its Settings row. */}
              <span className={LINE}>{type.description || t.picker.summary(type.roles.length, type.phases.length)}</span>
            </span>
          </Button>
        ))}
      </div>
      <p className={FOOT}>{hint}</p>
    </div>
  );
}
