import { EmptyState } from "@/components/EmptyState";
import { useMessages } from "@/i18n";
import { SectionTitle } from "@/settings/parts";
import { settingsMessages } from "@/settings/messages";

/**
 * The Settings page's "Agent presets" section: a placeholder until the presets are built (docs/design/agent-presets.md).
 * A "full" section of the registry (`src/settings/sections.tsx`): it lays out the whole right side itself, names
 * itself, and scrolls what it needs to. Replace this file's default export; the shell needs no change.
 */
export default function AgentPresetsSection() {
  const t = useMessages(settingsMessages);
  return (
    <div data-agent-presets className="flex min-h-0 flex-1 flex-col">
      <SectionTitle className="px-6 pt-5">{t.sections.agentPresets}</SectionTitle>
      <EmptyState>{t.agentPresets.empty}</EmptyState>
    </div>
  );
}
