import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { agentPresetsMessages } from "./messages";
import type { AgentPresetTemplate } from "./templates";

/**
 * "New from template": the registry's templates, each with its line. Picking one shows what it sets up before it is
 * added. With none yet, the menu says so on a row greyed by its ink (docs/design-system.md, Disabled). The Settings
 * section's and the Presets pop-up's; `className` places its button where it stands (the section stacks it under New
 * preset, as wide).
 */
export function TemplateMenu({
  templates,
  onPick,
  disabled,
  className,
}: {
  templates: readonly AgentPresetTemplate[];
  onPick: (template: AgentPresetTemplate) => void;
  disabled?: boolean;
  className?: string;
}) {
  const t = useMessages(agentPresetsMessages);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" data-template-menu disabled={disabled} className={cn("text-dp-text-2 hover:text-dp-text", className)}>
          {t.fromTemplate}
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {templates.length === 0 ? (
          <DropdownMenuItem disabled className="data-disabled:text-dp-text-3 data-disabled:opacity-100">
            {t.noTemplates}
          </DropdownMenuItem>
        ) : (
          templates.map((template) => (
            <DropdownMenuItem key={template.id} data-template={template.id} onSelect={() => onPick(template)} className="flex-col items-start gap-0">
              <span className="text-(length:--text-ui) text-dp-text">{template.preset.name}</span>
              <span className="text-(length:--text-ui) leading-5 text-dp-text-2">{template.description(t)}</span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
