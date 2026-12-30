/**
 * What a new chat of each project starts in, and the model and effort it starts on, for the Chat view's page: by the page's
 * own project ids. The app's gate holds a launch to the same (`@/engine/clientGate` launch), whatever the page shows.
 */
import { accountsStore } from "@/accounts/store";
import { agentPresetsStore } from "@/agentPresets/store";
import { engineModelsStore, runsAs, windowInName, windowsOf } from "@/agents/engineModels";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { projectOfPlace } from "@/engine/cardsAnywhere";
import { shellStore } from "@/engine/roster";
import { startCeiling, startOf } from "@/engine/startMode";
import { modelLabel } from "@/mission/router";
import { proxyModelsStore } from "@/modelProxy/models";
import { projectsStore } from "@/store/projects";

export async function startsMessage() {
  const folders = Object.values(shellStore.getState().shell.projects).flatMap(({ id, workspaceRoot }) => (typeof workspaceRoot === "string" ? [{ id, cwd: workspaceRoot, project: projectOfPlace(workspaceRoot) }] : []));
  const starts = await Promise.all(
    folders.map(async ({ id, cwd, project }) => {
      const [mode, { model, effort }] = await Promise.all([startCeiling(project), startOf(project, cwd)]);
      // "opus" as the model it stands for: the page lists models by their ids.
      const slug = runsAs(model);
      // "opus[1m]" says its window itself: the page's row shows that one, where the model has a choice.
      const size = windowsOf(slug).find(({ id }) => id === windowInName(model))?.id;
      return { id, mode, start: { slug, name: modelLabel(slug), ...(effort ? { effort } : {}), ...(size ? { contextWindow: size } : {}) } };
    }),
  );
  return { dp: "starts", modes: Object.fromEntries(starts.map(({ id, mode }) => [id, mode])), models: Object.fromEntries(starts.map(({ id, start }) => [id, start])) } as const;
}

/** Whether `route`, the page's, is the screen of a chat not started yet. */
export const isNewChat = (route: string): boolean => route === "/" || route.startsWith("/draft/");

/**
 * Tells the page now, and again when its projects, their Default presets, the person's account or their models change.
 * `again`: their Claude settings are files, which nothing watches: read anew as a new chat's screen opens.
 */
export function sayStarts(tell: (message: Awaited<ReturnType<typeof startsMessage>>) => void): { again: () => void; end: () => void } {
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
    accountsStore.subscribe((state, before) => (state.active !== before.active || state.profiles !== before.profiles) && say()),
    proxyModelsStore.subscribe((state, before) => state.list !== before.list && say()),
    engineModelsStore.subscribe(say),
    modelRouterStore.subscribe((state, before) => state.levels !== before.levels && say()),
  ];
  say();
  return {
    again: say,
    end: () => {
      // No answer on its way is the last one any more.
      last += 1;
      for (const stop of off) stop();
    },
  };
}
