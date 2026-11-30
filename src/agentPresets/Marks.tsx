import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { agentPresetsMessages } from "./messages";

/** Default and Sub-agent default, as words beside a name (docs/design-system.md, Marks): never a dot. */
export function Marks({ isDefault, isSubagentDefault, className }: { isDefault: boolean; isSubagentDefault: boolean; className?: string }) {
  const t = useMessages(agentPresetsMessages);
  if (!isDefault && !isSubagentDefault) return null;
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)}>
      {isDefault && (
        <span data-mark="default" className={MARK}>
          {t.defaultMark}
        </span>
      )}
      {isSubagentDefault && (
        <span data-mark="subagent" className={MARK}>
          {t.subagentMark}
        </span>
      )}
    </span>
  );
}

/** A mark: a word in a hairline tag, the chip's radius, quiet ink. */
export const MARK ="rounded-sm border border-dp-line px-1.5 text-xs leading-5 text-dp-text-2";
