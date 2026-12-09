import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { fleetTypesMessages } from "./messages";
import type { FleetTypeTemplate } from "./types";

/**
 * "New from template": the registry's fleet type templates, each with its line, as the agent presets' menu is. With
 * none, there is no menu: nothing to offer, and no greyed item for a button that leads nowhere. `className` places its
 * button where it stands (the section stacks it under New fleet type, as wide).
 */
export function FleetTemplateMenu({ templates, onPick, className }: { templates: readonly FleetTypeTemplate[]; onPick: (template: FleetTypeTemplate) => void; className?: string }) {
  const t = useMessages(fleetTypesMessages);
  if (templates.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" data-template-menu className={cn("text-dp-text-2 hover:text-dp-text", className)}>
          {t.fromTemplate}
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {templates.map((template) => (
          <DropdownMenuItem key={template.id} data-template={template.id} onSelect={() => onPick(template)} className="flex-col items-start gap-0">
            <span className="text-(length:--text-ui) text-dp-text">{template.type.name}</span>
            <span className="text-(length:--text-ui) leading-5 text-dp-text-2">{template.description()}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
