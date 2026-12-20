// First: the backend is mocked before any module of the app can call it, and Excalidraw finds its fonts in public/.
import "./mocks/install";
import "@/app/assetPath";
import "./preview.css";
import type { Preview } from "@storybook/react-vite";
import { toast } from "sonner";
import { sb } from "storybook/test";
import { openAccounts } from "@/accounts/store";
import { resetTellings } from "@/agents/agentChanges";
import { BUILT_IN_GROUNDS, DEFAULT_GROUND, PLAIN_GROUND } from "@/app/ground";
import { DEFAULT_THEME, PALETTES, startTheme, type ThemeChoice } from "@/app/theme";
import { forgetScene } from "@/canvas/sceneCache";
import { forgetNotesSessions } from "@/notes/notesSession";
import { setLivePtys } from "@/nodes/terminal/registry";
import { forgetWorktrees } from "@/nodes/terminal/worktree";
import { dropUnsavedSkill } from "@/skills/unsavedSkill";
import { ThemedDocs } from "./blocks/DocsPage";
import { applyLook, withApp } from "./decorators";
import { applyFixtures, exampleProjects, type Fixtures } from "./fixtures";
import { fails, LEFT, releaseHeld, resetIpc, takeSceneReads } from "./mocks/ipc";
import { resetStores } from "./mocks/zustand";
import { followPage, framingGlobals } from "./pageLook";

// The browser's stories stand on a made engine (fixtures/browser.tsx): spied on, the real code unless a story says.
sb.mock(import("../src/engine/browser/live.ts"), { spy: true });
sb.mock(import("../src/engine/browser/access.ts"), { spy: true });

document.documentElement.lang = "en";
// What main.tsx does first: the stores write the palette and the ground on <html> from now on.
startTheme();
followPage();

const palettes = Object.keys(PALETTES) as ThemeChoice[];

// A fire-and-forget call of the story left is failed by `releaseHeld`: nothing of it for the console of the next.
window.addEventListener("unhandledrejection", (event) => {
  if ((event.reason as { message?: unknown } | null)?.message === LEFT) event.preventDefault();
});

// A story drawn in a frame for looking only (`Screen`: the redesign's "today" side, `bare` on) hands the focus a dialog
// takes on its own (its first field) back to the page around it: kept there, the manager's shortcuts (Alt+→) would stop
// at that story. Not for the stories framed in a Docs page: their focus (a ring, a hint) is what they show.
if (window.parent !== window.top && new URLSearchParams(location.search).get("args")?.includes("bare:!true")) {
  document.addEventListener("focusin", () => window.parent.focus(), true);
}

/**
 * What the story before left out of reach of the stores' reset, in the modules of the app and in the browser: the
 * answers it was still owed, the accounts (read once a page), the scenes it read (the canvas keeps each), the worktrees
 * it read (kept 15 s), the processes still running in Rust (a terminal reads them at boot), the agent-change toasts
 * under way, the open note and the half-typed skill, and what a component keeps in localStorage.
 */
async function forgetStoryBefore() {
  await releaseHeld();
  for (const id of takeSceneReads()) forgetScene(id);
  forgetWorktrees();
  setLivePtys([]);
  resetTellings();
  forgetNotesSessions();
  for (const project of exampleProjects()) dropUnsavedSkill(project.id);
  localStorage.removeItem("dp.widget.collapsed");
  localStorage.removeItem("dummyplane.recentFunctions");
  // `loadAccounts` keeps its one read, and only a read that fails forgets it: `openAccounts` is what reads again.
  resetIpc({ accounts_list: fails("io", LEFT) });
  openAccounts();
  await releaseHeld();
}

const preview: Preview = {
  // Every component gets its Docs page, its stories each in a frame of their own (the background is fixed to it).
  tags: ["autodocs"],
  globalTypes: {
    palette: {
      description: "The app's palette (Settings › Themes)",
      toolbar: {
        title: "Palette",
        icon: "paintbrush",
        items: palettes.map((id) => ({ value: id, title: PALETTES[id].name, right: PALETTES[id].scheme })),
        dynamicTitle: true,
      },
    },
    ground: {
      description: "What stands behind the panes (Settings › Themes › Background)",
      toolbar: {
        title: "Background",
        icon: "photo",
        items: [PLAIN_GROUND, ...BUILT_IN_GROUNDS].map((id) => ({ value: id, title: `${id[0].toUpperCase()}${id.slice(1)}` })),
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { palette: framingGlobals()?.palette ?? DEFAULT_THEME, ground: framingGlobals()?.ground ?? DEFAULT_GROUND },
  parameters: {
    layout: "fullscreen",
    // The ground is the app's (decorators.tsx), never Storybook's.
    backgrounds: { disable: true },
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
    docs: { container: ThemedDocs, story: { inline: false, height: "360px" } },
  },
  decorators: [withApp],
  // Before each story: the story before forgotten, every store back to its first state, the look of the toolbar, the
  // backend's defaults, then the story's fixtures (parameters.fixtures, merged from its file's).
  beforeEach: async ({ parameters, globals }) => {
    await forgetStoryBefore();
    resetStores();
    // Sonner's list is no store: a toast of the last story would stay over this one.
    toast.dismiss();
    applyLook(globals);
    await applyFixtures(parameters.fixtures as Fixtures | undefined);
  },
};

export default preview;
