// Builds src/outputPage, what draws agents' outputs in the Chat view's page: the app's own parts with the app's own dependencies
// (the chat page has others), as files of the page's bundle. t3/build.mjs runs it before upstream's build, into DP_OUTPUTS_OUT, and tells
// that build their names (told.json): the page's bridge loads them with the first output, never before.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import { scopeCss } from "./scope-css.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (file: string) => path.join(root, file).replace(/\\/g, "/");
const out = process.env.DP_OUTPUTS_OUT;
if (!out) throw new Error("run through t3/build.mjs: DP_OUTPUTS_OUT is unset");

/**
 * Names of its own, `dp-` first. A paired browser takes the app's build and this one from one address, the page's files first
 * (src-tauri/src/chat_client/proxy.rs `serve_file`), and both make some of the same files: under the app's name, the sheet scoped below
 * was given for the app's own, and its outputs had no style (t3/same-names.mjs looks for that at every app build).
 * The hash is Vite's, taken before the sheet is scoped, so what scopes it is in a sheet's name too: a browser keeps these a year.
 */
const scoper = createHash("sha256").update(fs.readFileSync(at("t3/scope-css.mjs"), "utf8").replaceAll("\r\n", "\n")).digest("hex").slice(0, 6);
const NAMES = {
  entryFileNames: "assets/dp-[name]-[hash].js",
  chunkFileNames: "assets/dp-[name]-[hash].js",
  assetFileNames: ({ names }: { names: readonly string[] }) => `assets/dp-[name]-[hash]${names.some((name) => name.endsWith(".css")) ? `-${scoper}` : ""}[extname]`,
};

/** What an output is drawn with: the classes written there are in the sheet, no other of the app's. */
const DRAWN = ["src/outputPage", "src/openui", "src/nodes/output/VerdictMark.tsx", "src/shell/buttons.tsx", "src/shell/GreyedHint.tsx", "src/components/ui/button.tsx", "src/components/ui/tooltip.tsx", "src/components/ui/dialog.tsx", "src/studio/markdown.tsx"];

/** The app's sheet in place of page.css: one source for the tokens, the layers and the rules, less the canvas's. */
function sheet(): Plugin {
  const page = at("src/outputPage/page.css");
  return {
    name: "dummyplane:outputs-sheet",
    enforce: "pre",
    transform: {
      order: "pre",
      handler(code, id) {
        if (id.split("?")[0] !== page) return null;
        const index = fs.readFileSync(at("src/index.css"), "utf8");
        this.addWatchFile(at("src/index.css"));
        const from = index.replace('@import "tailwindcss";', '@import "tailwindcss" source(none);').replace('@import "./theme/excalidraw.css";', "").replaceAll('"./theme/', '"../theme/');
        if (!from.includes("source(none)")) this.error("src/index.css no longer imports tailwindcss as this build reads it");
        const imports = from.lastIndexOf("@import");
        const end = from.indexOf("\n", imports) + 1;
        return { code: `${from.slice(0, end)}${DRAWN.map((file) => `@source ${JSON.stringify(at(file))};\n`).join("")}${from.slice(end)}${code}`, map: null };
      },
    },
  };
}

/** Scoped once whole, and the kit's chart hints opened where ours are. */
function scope(): Plugin {
  return {
    name: "dummyplane:outputs-scope",
    enforce: "post",
    transform: {
      order: "pre",
      handler(code, id) {
        if (!/PortalTooltip[\\/]ChartTooltip\.js/.test(id)) return null;
        const moved = code.replace("document.body)", "(globalThis.__dpOver ?? document.body))");
        if (moved === code) this.error("the kit's chart hint no longer opens in document.body");
        return { code: moved, map: null };
      },
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) if (file.type === "asset" && file.fileName.endsWith(".css")) file.source = scopeCss(String(file.source));
    },
  };
}

/** The files of ours it is made of, for the bundle's stamp (t3/stamp.mjs), and the script's name. */
function told(): Plugin {
  return {
    name: "dummyplane:outputs-told",
    generateBundle(_options, bundle) {
      const files = [...this.getModuleIds()].flatMap((id) => {
        const file = path.relative(root, id.split("?")[0]).replace(/\\/g, "/");
        return /^src\//.test(file) && fs.existsSync(path.join(root, file)) ? [file] : [];
      });
      const entry = Object.values(bundle).find((file) => file.type === "chunk" && file.isEntry);
      if (!entry) this.error("the outputs' script was not made");
      const styles = [...((entry as { viteMetadata?: { importedCss: Set<string> } }).viteMetadata?.importedCss ?? [])].map((file) => `/${file}`);
      if (styles.length === 0) this.error("the outputs' stylesheet was not made");
      this.emitFile({ type: "asset", fileName: "told.json", source: JSON.stringify({ script: `/${entry.fileName}`, styles, files: [...files, "src/index.css", "src/theme/tokens.css", "t3/scope-css.mjs", "t3/outputs.vite.config.ts", "package.json"] }) });
    },
  };
}

export default defineConfig({
  root,
  configFile: false,
  base: "/",
  publicDir: false,
  plugins: [sheet(), react(), tailwindcss(), scope(), told()],
  resolve: {
    alias: [
      { find: "@/host", replacement: at("src/outputPage/stubs/host.ts") },
      { find: "sonner", replacement: at("src/outputPage/stubs/toast.ts") },
      { find: "@/links/route", replacement: at("src/outputPage/stubs/route.ts") },
      { find: "@openuidev/devtools", replacement: at("src/openui/devtoolsStub.ts") },
      { find: /^@\//, replacement: `${at("src")}/` },
    ],
  },
  build: {
    outDir: out,
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: { outputs: at("src/outputPage/page.tsx") },
      preserveEntrySignatures: "strict",
      // The kit names any icon of lucide's: one file for them, not 1,600.
      output: { ...NAMES, codeSplitting: { groups: [{ name: "icons", test: /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/ }] } },
    },
  },
});
