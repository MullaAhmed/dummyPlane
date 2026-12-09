import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { agentPresetsMessages } from "./messages";
import { FLEET_ROLE_TEMPLATE_IDS, type AgentPresetTemplate } from "./templates";

/**
 * "New from template": the registry's templates, one line each (its name, then what it does in a few words), under
 * "General" and "Fleet roles". Picking one shows its full line and what it sets up before it is added. With none yet, the menu says so on a row greyed by its ink (docs/design-system.md, Disabled). The Settings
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
  const general = templates.filter((template) => !FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  const roles = templates.filter((template) => FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  const row = (template: AgentPresetTemplate) => (
    <DropdownMenuItem key={template.id} data-template={template.id} onSelect={() => onPick(template)} className="gap-2">
      <span className="shrink-0 text-(length:--text-ui) text-dp-text">{template.preset.name}</span>
      <span className="min-w-0 truncate text-xs text-dp-text-2">{t.templateShorts[template.id] ?? template.description(t)}</span>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" data-template-menu disabled={disabled} className={cn("text-dp-text-2 hover:text-dp-text", className)}>
          {t.fromTemplate}
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-112">
        {templates.length === 0 ? (
          <DropdownMenuItem disabled className="data-disabled:text-dp-text-3 data-disabled:opacity-100">
            {t.noTemplates}
          </DropdownMenuItem>
        ) : (
          <>
            {general.length > 0 && roles.length > 0 && <DropdownMenuLabel>{t.templateGroups.general}</DropdownMenuLabel>}
            {general.map(row)}
            {general.length > 0 && roles.length > 0 && <DropdownMenuSeparator />}
            {roles.length > 0 && general.length > 0 && <DropdownMenuLabel>{t.templateGroups.roles}</DropdownMenuLabel>}
            {roles.map(row)}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
