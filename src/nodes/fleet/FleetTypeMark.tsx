import { MARK } from "@/agentPresets/Marks";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import { useFleetType } from "@/fleetTypes/useFleetType";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";

/** Its hint reaches the keyboard: a tab stop with the house focus ring, as the panel's finished count. */
const FOCUS = "focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none";

/**
 * A fleet's type beside its name, in the header (docs/design/fleets.md, "On the Fleet"): its name in a hairline tag (a
 * mark, docs/design-system.md), its name and description as the hint. A type deleted since the fleet was made reads "Type deleted"
 * in the wait tone, the fleet running as Generic. Generic shows nothing: it is today's Fleet, and most fleets are. Nothing
 * either while the project's types are read. It gives way under 448px of header, with the chips.
 */
export function FleetTypeMark({ nodeId }: { nodeId: string }) {
  const t = useMessages(fleetTypesMessages);
  const { type, deleted } = useFleetType(nodeId);
  if (type) {
    // The hint names it whole: a long name is cut in the tag.
    return (
      <Hint label={type.description ? t.typeHint(type.name, type.description) : type.name} side="bottom">
        <span data-fleet-type={type.name} tabIndex={0} className={cn(MARK, "max-w-40 shrink-0 truncate @max-md/head:hidden", FOCUS)}>
          {type.name}
        </span>
      </Hint>
    );
  }
  if (!deleted) return null;
  return (
    <Hint label={t.deletedType} side="bottom">
      <span data-fleet-type="" tabIndex={0} className={cn(MARK, "shrink-0 text-dp-wait @max-md/head:hidden", FOCUS)}>
        {t.deletedMark}
      </span>
    </Hint>
  );
}
