import type { ReactNode } from "react";
import { Users } from "lucide-react";
import { toast, type ExternalToast } from "sonner";
import { CutLine } from "@/components/CutLine";
import { AgentNewsMark } from "@/notifications/NewsMark";

/** The mark of news from several agents at once. */
export const crowdMark = (): ReactNode => <Users aria-hidden data-mark="agents" className="size-4 text-dp-text-2" />;

/** Who did what to the thing named above it: a label's second line, so meta at 12 px, two lines at most (sonner only adds the classes: they need the last word). */
const META = "text-xs! leading-4! line-clamp-2!";

/**
 * An agent did something: quiet news (docs/design-system.md, Alerts). The agent's own mark, the thing on one line, then who
 * and what. It leaves by itself with every other toast that asks nothing. `id`, `description`, `action` and `cancel` are
 * given even when there is none: sonner merges a toast into the one it replaces, which would keep the last one's.
 */
export function toastNews(agentId: string, title: string, options: Pick<ExternalToast, "id" | "duration" | "description" | "action" | "cancel" | "onAutoClose" | "onDismiss"> & { icon?: ReactNode } = {}) {
  return toast(<CutLine>{title}</CutLine>, { classNames: { description: META }, duration: undefined, description: undefined, action: undefined, cancel: undefined, icon: <AgentNewsMark agentId={agentId} />, ...options });
}
