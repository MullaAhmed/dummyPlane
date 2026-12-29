import type { ComponentProps, ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";

export interface PanelHeadProps extends Omit<ComponentProps<"header">, "title"> {
  /** The panel's mark, the one of what opened it. */
  icon?: LucideIcon;
  /** What the panel is. A panel named by its tabs has none: they come as children. */
  title?: ReactNode;
  /** `h3` where the panel's name is a heading of its view. */
  titleAs?: "span" | "h3";
  /** The title is a name, which may be long: it gives way and cuts. */
  cut?: boolean;
  /** The panel's own actions, before the close. */
  actions?: ReactNode;
  /** The close button: its name, what it does, and what the panel marks it with. */
  close: Omit<ComponentProps<typeof IconButton>, "children"> & { [key: `data-${string}`]: string | boolean | undefined };
}

/**
 * The one head of a side panel (docs/design-system.md, Surfaces and layers): 40px over a hairline, a 16px mark in the
 * second ink, the title, what it is about (`children`), its actions, then the close.
 */
export function PanelHead({ icon: Icon, title, titleAs: Title = "span", cut, actions, close, className, children, ...props }: PanelHeadProps) {
  return (
    <header className={cn("flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3", className)} {...props}>
      {Icon && <Icon aria-hidden className="size-4 shrink-0 text-dp-text-2" />}
      {title !== undefined && <Title className={cn(cut ? "min-w-0 truncate" : "shrink-0", "text-sm font-medium")}>{title}</Title>}
      {children}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {actions}
        <IconButton {...close}>
          <X />
        </IconButton>
      </span>
    </header>
  );
}
