import { lazy, type ComponentType } from "react";
import { Globe, type LucideIcon } from "lucide-react";
import type { PaneId } from "./besideStore";

export interface Pane {
  id: PaneId;
  icon: LucideIcon;
  /** Its body and its head's own buttons (`PaneHead`), for the chat of this node. Loaded on its own (`lazy`). */
  Body: ComponentType<{ nodeId: string }>;
}

/** What the chat view offers beside the conversation, in the order of its buttons. Only what works is listed. */
export const PANES: readonly Pane[] = [{ id: "browser", icon: Globe, Body: lazy(() => import("./browser/BrowserPane")) }];
