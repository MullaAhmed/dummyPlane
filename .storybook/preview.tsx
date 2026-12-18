// First: the backend is mocked before any module of the app can call it, and Excalidraw finds its fonts in public/.
import "./mocks/install";
import "@/app/assetPath";
import "./preview.css";
import type { Preview } from "@storybook/react-vite";
import { toast } from "sonner";
import { BUILT_IN_GROUNDS, DEFAULT_GROUND } from "@/app/ground";
import { DEFAULT_THEME, PALETTES, startTheme, type ThemeChoice } from "@/app/theme";
import { applyLook, withApp } from "./decorators";
import { applyFixtures, type Fixtures } from "./fixtures";
import { resetStores } from "./mocks/zustand";

document.documentElement.lang = "en";
// What main.tsx does first: the stores write the palette and the ground on <html> from now on.
startTheme();

const palettes = Object.keys(PALETTES) as ThemeChoice[];

const preview: Preview = {
  // Every component gets its Docs page, its stories each in a frame of their own (the Glass ground is fixed to it).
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
      description: "The Glass palette's ground (Settings › Themes › Background)",
      toolbar: {
        title: "Ground",
        icon: "photo",
        items: BUILT_IN_GROUNDS.map((id) => ({ value: id, title: `${id[0].toUpperCase()}${id.slice(1)}` })),
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { palette: DEFAULT_THEME, ground: DEFAULT_GROUND },
  parameters: {
    layout: "fullscreen",
    // The ground is the app's (decorators.tsx), never Storybook's.
    backgrounds: { disable: true },
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
    docs: { story: { inline: false, height: "360px" } },
    // The areas of README.md, in this order.
    options: { storySort: { order: ["Docs", "Redesign", "Primitives", "Shell", "Commands", "Home", "Canvas", "Menus", "Nodes", "Outputs", "Agents", "Notifications", "Autonomy", "Accounts", "Fleet", "Fleets", "Settings", "Presets", "Plugins", "Skills", "Memory", "Notes", "Suggestions", "Studio", "Review", "Git", "Loops", "Widget", "*"] } },
  },
  decorators: [withApp],
  // Before each story: every store back to its first state, the look of the toolbar, the backend's defaults, then the
  // story's fixtures (parameters.fixtures, merged from its file's).
  beforeEach: async ({ parameters, globals }) => {
    resetStores();
    // Sonner's list is no store: a toast of the last story would stay over this one.
    toast.dismiss();
    applyLook(globals);
    await applyFixtures(parameters.fixtures as Fixtures | undefined);
  },
};

export default preview;
