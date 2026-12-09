import { X } from "lucide-react";
import type { CommandContext } from "@/commands/command";
import { useAgents } from "@/agents/agentsStore";
import { useMenuLayouts } from "@/menus/menuLayout";
import { DIAL_RADIUS, HUB_RADIUS } from "./gesture";
import { RingDrawing } from "./RadialMenu";
import { lineOf, type RingKind, type RingLine } from "./rings";
import { ringSlotsOf } from "./ringSlots";

/** A ring is drawn for a node of its own kind: the context its slots are read in, for the preview. */
const SAMPLE: CommandContext = { project: true, workspaceId: null, terminalCount: 1, terminalId: "sample", groupId: "sample", fleetId: "sample" };

/** How much smaller than the live ring the preview is drawn: the dial is 384 px across, a column of Settings is not. */
const SCALE = 0.7;

/**
 * A ring as the person has arranged it, drawn by the same dial and chips the live ring uses, static: no gesture, no motion,
 * the hub at rest, every chip as it stands at rest (a command that cannot run in a sample is not greyed here). It redraws at
 * once when the layout changes. Hidden from assistive technology: the rows beside it say the same, in words.
 */
export function RingPreview({ kind }: { kind: RingKind }) {
  // Read again when the layout, or the agents found on this machine, change.
  useMenuLayouts();
  useAgents((s) => s.agents);
  const lines = ringSlotsOf(kind, SAMPLE).map((slot): RingLine | null => {
    const line = lineOf(slot, SAMPLE);
    return line && { ...line, enabled: true };
  });
  const side = 2 * DIAL_RADIUS * SCALE;
  return (
    <div data-ring-preview={kind} aria-hidden className="dp-radial relative mx-auto shrink-0" style={{ width: side, height: side }}>
      <div className="absolute" style={{ left: "50%", top: "50%", transform: `scale(${SCALE})`, transformOrigin: "0 0" }}>
        <RingDrawing lines={lines} pointed={null} chipData={(place) => ({ "data-preview-chip": place })} />
        <div data-preview-hub className="dp-dial-hub absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-dp-line bg-dp-surface text-dp-text-2" style={{ left: 0, top: 0, width: 2 * HUB_RADIUS, height: 2 * HUB_RADIUS }}>
          <X className="size-4" />
        </div>
      </div>
    </div>
  );
}
