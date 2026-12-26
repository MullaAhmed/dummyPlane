import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
import { excalidrawThinSelection } from "./scripts/excalidraw-thin-selection.mjs";
import { excalidrawNodeLinkIcons } from "./scripts/excalidraw-link-icon.mjs";
import { excalidrawIdleFrames } from "./scripts/excalidraw-idle-frames.mjs";
import { excalidrawTopHit } from "./scripts/excalidraw-top-hit.mjs";

const host = process.env.TAURI_DEV_HOST;
/** Where this checkout's agents work, by its whole path: a server run inside one of their worktrees still sees its own files. */
const agentsFolder = fileURLToPath(new URL("./.dummyplane/worktrees", import.meta.url)).replace(/\\/g, "/");

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss(), excalidrawThinSelection(), excalidrawNodeLinkIcons(), excalidrawIdleFrames(), excalidrawTopHit()],
  // In dev, Excalidraw is pre-bundled apart from the app's plugins: the same rewrites run there.
  optimizeDeps: { rolldownOptions: { plugins: [excalidrawThinSelection(), excalidrawNodeLinkIcons(), excalidrawIdleFrames(), excalidrawTopHit()] } },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // OpenUI's dev widget loads its code from a CDN: never in dummyPlane (src/openui/devtoolsStub.ts).
      "@openuidev/devtools": fileURLToPath(new URL("./src/openui/devtoolsStub.ts", import.meta.url)),
    },
  },
  // Two pages: the app, and the corner widget's own window (src/widget), which loads none of the canvas.
  build: {
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        widget: fileURLToPath(new URL("./widget.html", import.meta.url)),
      },
    },
  },
  // Tauri expects a fixed port and its own Rust errors left visible.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**", "**/vendor/**", `${agentsFolder}/**`] },
  },
  // Agents' worktrees live under .dummyplane/worktrees/, some under .claude/: their copies of the tests are not ours; vendor/ holds T3 Code's, run by its own build.
  // OpenUI's kit ships its components as ES modules with extensionless imports, which Node cannot load: Vite reads them.
  test: { exclude: [...configDefaults.exclude, ".claude/**", ".dummyplane/worktrees/**", "vendor/**"], server: { deps: { inline: [/@openuidev\//] } } },
}));
