import { lazy, type ComponentType } from "react";
import { FileDiff, GitPullRequest, Globe, type LucideIcon } from "lucide-react";
import type { PaneId } from "./besideStore";

export interface Pane {
  id: PaneId;
  icon: LucideIcon;
  /** Its body and its head's own buttons (`PaneHead`), for the chat of this node. Loaded on its own (`lazy`). */
  Body: ComponentType<{ nodeId: string }>;
}

// Each is loaded on its own, when first opened.
const ChangesPane = lazy(() => import("./changes/ChangesPane"));
const PullsPane = lazy(() => import("./pulls/PullsPane"));
const BrowserPane = lazy(() => import("./browser/BrowserPane"));

/** What the chat view offers beside the conversation, in the order of its buttons. Only what works is listed. */
export const PANES: readonly Pane[] = [
  { id: "changes", icon: FileDiff, Body: ChangesPane },
  { id: "pulls", icon: GitPullRequest, Body: PullsPane },
  { id: "browser", icon: Globe, Body: BrowserPane },
];
