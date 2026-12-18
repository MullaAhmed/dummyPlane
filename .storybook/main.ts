import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { defineMain } from "@storybook/react-vite/node";

/*
 * Storybook 11 (@storybook/react-vite), the first line that peers Vite 8. It loads the app's own vite.config.ts (React,
 * Tailwind 4, the `@` alias, the OpenUI devtools stub, the Excalidraw rewrites) and keeps none of its `build` but the
 * target, so the app's two-page input and port 1420 never reach it. What it adds is below.
 */

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The redesign mock-ups (PNG renders kept outside the repo), for the Compare block: STORYBOOK_REDESIGN_DIR, else the
 * folder named in `.storybook/redesign-dir.local` (git-ignored, one line). Each of its `before*` and `after*` folders
 * is served at /redesign/<folder>, nothing else of it; no folder, no mock-ups, and nothing breaks.
 */
function redesignSets(): { from: string; to: string }[] {
  let dir = process.env.STORYBOOK_REDESIGN_DIR?.trim();
  if (!dir) {
    try {
      dir = readFileSync(here("./redesign-dir.local"), "utf8").trim();
    } catch {
      return [];
    }
  }
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^(before|after)/.test(entry.name))
    .map((entry) => ({ from: join(dir, entry.name), to: `/redesign/${entry.name}` }));
}

const sets = redesignSets();

export default defineMain({
  framework: { name: "@storybook/react-vite", options: {} },
  // Stories beside their component; the few pages of prose (the conventions) in .storybook/docs.
  stories: ["./docs/*.mdx", "../src/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-docs"],
  // The sidebar's areas, in README.md's order (Storybook 11 reads it here, not from the preview).
  storySorts: [{ order: ["Docs", "Redesign", "Primitives", "Shell", "Commands", "Home", "Canvas", "Menus", "Nodes", "Outputs", "Agents", "Notifications", "Autonomy", "Accounts", "Fleet", "Fleets", "Settings", "Presets", "Plugins", "Skills", "Memory", "Notes", "Suggestions", "Studio", "Review", "Git", "Loops", "Widget", "*"] }],
  // The app's public folder: Excalidraw's fonts (copied there by postinstall) and the favicon. first-paint.js is
  // served but never run: the palette toolbar sets what it would.
  staticDirs: ["../public", ...sets],
  // What the preview reads of the mock-ups: the folders served (import.meta.env.STORYBOOK_REDESIGN_SETS).
  env: (config) => ({ ...config, STORYBOOK_REDESIGN_SETS: sets.map((set) => set.to.replace("/redesign/", "")).join(",") }),
  core: { disableTelemetry: true },
  viteFinal: async (config) => {
    const { mergeConfig } = await import("vite");
    return mergeConfig(config, {
      // `@sb/…`: the fixtures, mocks and blocks of .storybook, for stories anywhere in src (tsconfig.json has the same path).
      resolve: { alias: { "@sb": slashed(here(".")).replace(/\/+$/, "") } },
      plugins: [storesKept()],
    });
  },
});

function slashed(path: string) {
  return path.replace(/\\/g, "/");
}

/**
 * The app's `zustand` is mocks/zustand.ts: the real one, keeping every store made so that each story starts from the
 * stores' first state (preview.tsx `resetStores`). Only for the app's own files: a library's stores are its own.
 */
function storesKept() {
  const src = slashed(here("../src/")).toLowerCase();
  const shim = slashed(here("./mocks/zustand.ts"));
  return {
    name: "dummyplane:stores-kept",
    enforce: "pre" as const,
    resolveId(source: string, importer: string | undefined) {
      if (source === "zustand" && importer && slashed(importer).toLowerCase().startsWith(src)) return shim;
      return null;
    },
  };
}
