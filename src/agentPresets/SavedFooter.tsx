import { useMessages } from "@/i18n";
import { KIT_FOOT } from "@/libraryPage/kitParts";
import { cn } from "@/lib/utils";
import { agentPresetsMessages } from "./messages";
import { useJustSaved } from "./savedStore";

/**
 * The preset editor's foot, on every tab: what a change does to the terminals started from the preset, in a short
 * resting line, and "Saved. …" for a few seconds after a save, until the next edit. A status, so a reader hears it.
 */
export function SavedFooter({ presetId }: { presetId: string }) {
  const t = useMessages(agentPresetsMessages);
  const saved = useJustSaved(presetId);
  return (
    <p
      role="status"
      data-preset-footer=""
      data-saved={saved ? "" : undefined}
      className={cn(
        KIT_FOOT,
        "text-(length:--text-ui) leading-5 text-pretty text-dp-text-2 transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out)",
        saved && "text-dp-text",
      )}
    >
      {saved ? t.appliesSaved : t.appliesNext}
    </p>
  );
}
