import { notificationsStore, type NotificationEntry, type Plane } from "@/notifications/store";
import { PROJECT_ID, WORKSPACE_ID } from "./names";

const plane = (nodeId: string | null): Plane => ({ projectId: PROJECT_ID, workspaceId: WORKSPACE_ID, nodeId, projectName: "example-project", workspaceName: "Workspace 1" });

/** The bell's history, newest first: a question, a done, a failure, a board, then two read. */
export function exampleNotifications(now = Date.now()): NotificationEntry[] {
  const ago = (minutes: number) => now - minutes * 60_000;
  return [
    { id: "n1", at: ago(2), type: "question", kind: "info", title: "Thor · Waiting", description: "Run the migration on the staging database?", read: false, plane: plane("t-thor") },
    { id: "n2", at: ago(3), type: "finished", kind: "success", title: "Wanda · Done", description: "Docs check: 4 links fixed, 1 left", read: false, plane: plane("t-wanda") },
    { id: "n3", at: ago(5), type: "finished", kind: "error", title: "Nehemia · Failed", description: "End-to-end test: the sign-in page never loads", read: false, plane: plane("t-nehemia") },
    { id: "n4", at: ago(14), type: "board", kind: "success", title: "Board done", description: "All 6 cards finished", read: false, plane: plane("b-1") },
    { id: "n5", at: ago(22), type: "finished", kind: "success", title: "Storm · Done", description: "Lint sweep: clean on 214 files", read: true, plane: plane("t-storm") },
    { id: "n6", at: ago(190), type: "finished", kind: "plain", title: "Sif · Ready", description: "Ready for your next message", read: true, plane: plane("t-sif") },
  ];
}

/** The notifications history, read (the panel shows it as loaded). */
export function seedNotifications(entries: NotificationEntry[]) {
  notificationsStore.setState({ entries, loaded: true });
}
