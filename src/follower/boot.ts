/**
 * The follower's own start, in place of `@/app/boot`: its connection, its copy of what the window tells, and how the interface
 * looks. Nothing here starts, saves, repairs or answers anything, and nothing of the app's own start is reached from
 * here (`acts.test.ts`).
 */
import { startTheme, loadThemeSettings } from "@/app/theme";
import { setHost } from "@/host";
import { WIRE_PATH } from "@/host/wire";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import type { Place } from "./doc";
import { actWith, createActor } from "./acts";
import { changeWith } from "./changes";
import { createEditor, editWith } from "./edits";
import { followerHost } from "./host";
import { createTerminals, terminalsWith } from "./terminal/stream";
import { installFollowerLinks } from "./links";
import { createLink, type Link } from "./link";
import { createMirror, mirrorStore } from "./mirror";
import { go, heldTo, routeStore, startRoute, type Route } from "./route";

/** What the shared parts read of the project and its tabs, written as this browser's own: never through the stores' actions, which save. */
function showPlace(places: readonly Place[], { projectId, canvasId }: Route) {
  projectsStore.setState({
    projects: places.map(({ id, name, path, missing }) => ({ id, name, path, missing, lastOpenedAt: 0 })) as ReturnType<typeof projectsStore.getState>["projects"],
    activeId: projectId,
    view: projectId ? "project" : "home",
  });
  const tabs = places.find((place) => place.id === projectId)?.tabs ?? [];
  workspacesStore.setState({
    projectId,
    workspaces: tabs.map((tab, position) => ({ ...tab, position, pantheon: null })) as ReturnType<typeof workspacesStore.getState>["workspaces"],
    activeId: canvasId,
    lastCanvasId: canvasId,
    status: "ready",
  });
}

const socketAt = ({ protocol, host }: Location) => `${protocol === "https:" ? "wss" : "ws"}://${host}${WIRE_PATH}`;

export let link: Link | null = null;

export function bootFollower(open: () => WebSocket = () => new WebSocket(socketAt(location))): () => void {
  const mine = (link = createLink({ open }));
  setHost(followerHost(mine));
  startTheme();
  const mirror = createMirror(mine);
  const actor = createActor(mine);
  actWith(actor);
  const terminals = createTerminals(mine);
  terminalsWith(terminals);
  changeWith(mine);
  const editor = createEditor(mine, mirror);
  editWith(editor);
  const places = () => mirrorStore.getState().places;
  const look = () => {
    const route = routeStore.getState();
    const known = places();
    if (known) showPlace(known, route);
    mirror.look(route.projectId, route.canvasId);
  };
  const off = [
    startRoute(places),
    routeStore.subscribe(look),
    mirrorStore.subscribe((now, before) => {
      if (now.places === before.places || !now.places) return;
      // The first time, and when what it looks at was closed or renamed on the PC.
      const route = routeStore.getState();
      go(heldTo(now.places, route), { replace: true });
      look();
    }),
    mirror.start(),
    actor.start(),
    editor.start(),
    terminals.start(),
    installFollowerLinks(),
    // Asked again after each cut: the PC's look may have changed meanwhile.
    mine.onArrival(() => void loadThemeSettings()),
  ];
  look();
  off.push(mine.start());
  return () => {
    for (const end of off) end();
    link = null;
    actWith(null);
    terminalsWith(null);
    changeWith(null);
    editWith(null);
  };
}
