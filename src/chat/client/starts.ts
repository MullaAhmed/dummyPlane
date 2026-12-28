/**
 * What a new chat of each project starts in, for the Chat view's page: by the page's own project ids. The app's gate holds
 * a launch to the same (`@/engine/clientGate` launch), whatever the page shows.
 */
import { agentPresetsStore } from "@/agentPresets/store";
import { projectOfPlace } from "@/engine/cardsAnywhere";
import { shellStore } from "@/engine/roster";
import { startCeiling } from "@/engine/startMode";
import type { ChatMode } from "@/nodes/types";
import { projectsStore } from "@/store/projects";

export async function startsMessage() {
  const folders = Object.values(shellStore.getState().shell.projects).flatMap(({ id, workspaceRoot }) => (typeof workspaceRoot === "string" ? [[id, projectOfPlace(workspaceRoot)] as const] : []));
  const starts = await Promise.all(folders.map(async ([id, project]): Promise<[string, ChatMode]> => [id, await startCeiling(project)]));
  return { dp: "starts", modes: Object.fromEntries(starts) } as const;
}

/** Tells the page now, and again when its projects or their Default presets change. Answers the end of it. */
export function sayStarts(tell: (message: Awaited<ReturnType<typeof startsMessage>>) => void): () => void {
  let last = 0;
  const say = () => {
    const mine = ++last;
    startsMessage()
      .then((message) => mine === last && tell(message))
      .catch((error: unknown) => console.warn("the page was not told what a new chat starts in", error));
  };
  const off = [
    agentPresetsStore.subscribe((state, before) => state.version !== before.version && say()),
    projectsStore.subscribe((state, before) => state.projects !== before.projects && say()),
    shellStore.subscribe((state, before) => state.shell.projects !== before.shell.projects && say()),
  ];
  say();
  return () => {
    last = -1;
    for (const end of off) end();
  };
}
