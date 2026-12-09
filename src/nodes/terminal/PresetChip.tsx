import { TriangleAlert } from "lucide-react";
import { useTerminalPreset } from "@/agentPresets/terminalPreset";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";
import { Hint } from "@/shell/buttons";

/**
 * The agent preset a terminal started from, as a quiet fact at its header's end: the preset sets the model, the skills
 * and the instructions the agent works by, so the node says which. A preset this launch went without a plugin or
 * server for carries the warning, its names in the hint; one the repo no longer has says nothing here (the Edit
 * panel's Preset row does). Only for a terminal a preset applies to (`presetApplies`), and from 28rem of header on.
 */
export function PresetChip({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const t = useMessages(nodesMessages).header;
  const { preset } = useTerminalPreset(nodeId, payload);
  if (!preset) return null;
  const missing = (payload.presetMissing ?? []).filter((item) => item.kind !== "preset");
  return (
    <Hint label={missing.length > 0 ? t.presetMissing(preset.name, missing.map((item) => item.name)) : t.presetFrom(preset.name)}>
      <span data-preset-chip={preset.id} className="flex max-w-28 items-center gap-1 px-1 dp-chrome-text text-dp-text-3">
        {missing.length > 0 && <TriangleAlert aria-hidden data-preset-chip-missing className="size-3 shrink-0 text-dp-wait" />}
        <span className="min-w-0 truncate">{preset.name}</span>
      </span>
    </Hint>
  );
}
