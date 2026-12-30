// dummyPlane's build of the chat engine's web client: upstream's own config (vendor/t3code/apps/web/vite.config.ts, untouched), with
// our settings laid over it. t3/build.mjs copies this file beside upstream's config as dummyplane.vite.config.ts and runs
// `vp build --config dummyplane.vite.config.ts` there, so its imports resolve in upstream's own node_modules.
//
// What it changes, and only here:
// - overrides: an upstream module listed in t3/manifest.json "overrides" is swapped for ours (src/t3-overrides/<same path>)
//   when anything imports it. An override's own imports resolve as if it stood at the upstream path, so it reads like
//   the file it replaces. `t3-upstream:<path>` imports the upstream file itself (an override that wraps it).
// - the third-party licence manifest lists the web bundle's packages alone (upstream's lists the server's and the desktop
//   app's too, which are not installed here);
// - cloud, login and telemetry settings are emptied, and the server is found at the page's own origin;
// - the output goes to DP_CHAT_OUT (src-tauri/chat-client).
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type Plugin, type UserConfig } from "vite-plus";
import { thirdPartyLicensesPlugin } from "../../scripts/lib/third-party-licenses";
import upstream from "./vite.config.ts";

const root = process.env.DP_ROOT;
const out = process.env.DP_CHAT_OUT;
if (!root || !out) throw new Error("run through t3/build.mjs: DP_ROOT and DP_CHAT_OUT are unset");

const vendor = path.join(root, "vendor", "t3code");
// The rule an edit is applied by, shared with an update's re-application (t3/edits.mjs). This file is copied beside upstream's
// own config for the build, so it is reached from the repository's root.
const { applyEdits } = (await import(pathToFileURL(path.join(root, "t3", "edits.mjs")).href)) as {
  applyEdits: (code: string, edits: [string, string][]) => { ok: true; code: string } | { ok: false; find: string };
};
// No link to upstream's sites, by the same list as the scan's.
const { ownLinks } = (await import(pathToFileURL(path.join(root, "t3", "links.mjs")).href)) as { ownLinks: (code: string) => string };
// The bare name in the client's text (t3/words.mjs), rewritten by the same rules as the scan reads by.
const { PHRASES, LANGUAGES, rewritePhrases, rewriteTranslation, CARD_WORDS, OPTION_NAMES, sayAsCard } = (await import(pathToFileURL(path.join(root, "t3", "words.mjs")).href)) as {
  PHRASES: [string, string][];
  LANGUAGES: Set<string>;
  rewritePhrases: (code: string, found: Set<string>) => string;
  CARD_WORDS: Map<string, string>;
  OPTION_NAMES: Map<string, string>;
  sayAsCard: (code: string, parse: (code: string) => unknown, found: Set<string>) => string;
  rewriteTranslation: (code: string) => string;
};
/** The phrases the build has met, over its chunks and its workers'. */
const phrasesFound = new Set<string>();
const overridesDir = path.join(root, "src", "t3-overrides");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "t3", "manifest.json"), "utf8")) as {
  overrides: Record<string, { upstreamBlob: string | null; why: string }>;
  patches: Record<string, { upstreamBlob: string | null; why: string; edits: [find: string, replace: string][] }>;
};
const norm = (p: string) => path.resolve(p).replace(/\\/g, "/").toLowerCase();

/** Upstream path (normalized, absolute) -> our file. */
const swapped = new Map<string, string>();
const plain = process.env.DP_NO_OVERRIDES === "1";
for (const rel of plain ? [] : Object.keys(manifest.overrides)) {
  const ours = path.join(overridesDir, rel);
  if (!fs.existsSync(ours)) throw new Error(`t3/manifest.json lists an override with no file: src/t3-overrides/${rel}`);
  swapped.set(norm(path.join(vendor, rel)), ours);
}
/** Our file (normalized) -> the upstream path it stands for. */
const standsFor = new Map([...swapped].map(([up, ours]) => [norm(ours), path.join(vendor, path.relative(overridesDir, ours))]));

function overridesPlugin(): Plugin {
  return {
    name: "dummyplane:t3-overrides",
    enforce: "pre",
    async resolveId(source, importer, options) {
      // Its own resolve below comes back through here: answered by the others.
      if ((options?.custom as { dpOverrides?: boolean } | undefined)?.dpOverrides || swapped.size === 0) return null;
      const [bare, query = ""] = source.split("?");
      if (bare.startsWith("t3-upstream:")) {
        return path.join(vendor, bare.slice("t3-upstream:".length)) + (query ? `?${query}` : "");
      }
      // An override's imports resolve from where the upstream file stands.
      const at = importer ? standsFor.get(norm(importer.split("?")[0])) : undefined;
      const resolved = await this.resolve(source, at ?? importer, {
        ...options,
        skipSelf: true,
        custom: { ...options?.custom, dpOverrides: true },
      });
      if (!resolved || resolved.external) return at ? resolved : null;
      const [id, q = ""] = resolved.id.split("?");
      const ours = swapped.get(norm(id));
      if (ours) return ours + (q ? `?${q}` : "");
      return at ? resolved : null;
    },
  };
}

/**
 * Upstream's name in what the client says (TRADEMARK.md): its strings (192 "T3 Code" in 99 files, most of them gt source
 * strings) say dummyPlane's. Done on the built chunks, after gt hashed its strings, so every translation is still found;
 * the licence manifest (an asset, not a chunk) keeps its copyright lines as they are. t3/brand-check.mjs checks the
 * result.
 */
export const BRAND_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/T3 Code/g, "dummyPlane"],
  [/T3 Connect/g, "Connect"],
];
// Its sites' addresses become dummyPlane's own (t3/links.mjs): a copied thread link opens in dummyPlane, never on upstream's site.

/** dummyPlane's bridge (t3/bridge.ts), loaded by the page before the app. */
function bridgePlugin(): Plugin {
  const id = "/@dp-bridge";
  // Who sent a message, read as the app's own feed reads it (src/engine/together/sender.ts); none while that is not
  // in the tree, and the client then shows agents' messages as upstream does.
  const sender = path.join(root, "src", "engine", "together", "sender.ts");
  const stub = "\0dp:sender-stub";
  return {
    name: "dummyplane:bridge",
    resolveId: (source) => {
      if (source === id) return path.join(root, "t3", "bridge.ts");
      if (source === "dp:sender") return fs.existsSync(sender) ? sender : stub;
      // The browser's sleep rule, the app's own (src/engine/browser/sleepRule.ts): the client's tabs sleep by it too.
      // When a press answers what asks, the app's own rule (src/lib/answerHold.ts): the page's requests are held by it too.
      if (source === "dp:answers") return path.join(root, "src", "lib", "answerHold.ts");
      // A double click's second press, once the first has answered.
      if (source === "dp:answer-tail") return path.join(root, "t3", "answerTail.ts");
      // What the model and effort buttons show and pick.
      if (source === "dp:model") return path.join(root, "t3", "model.ts");
      // The dark code colours that read on our grounds.
      if (source === "dp:code") return path.join(root, "t3", "readableCode.ts");
      // What an error of a chat is, as the canvas card tells it (src/engine/errorKinds.ts).
      if (source === "dp:errors") return path.join(root, "src", "engine", "errorKinds.ts");
      if (source === "dp:sleep") return path.join(root, "src", "engine", "browser", "sleepRule.ts");
      return null;
    },
    load: (loaded) => (loaded === stub ? "export const whoSent = (message) => ({ sender: null, note: null, text: message.text }); export const agentMark = () => ({ initial: \"?\", tint: \"#888\" });" : null),
    // Before Vite reads the page's scripts, so the bridge is bundled with them, ahead of the app.
    transformIndexHtml: {
      order: "pre",
      handler: (html, ctx) => (ctx.filename.endsWith("index.html") ? html.replace("<head>", `<head><script type="module" src="${id}"></script>`) : html),
    },
  };
}

function brandPlugin(): Plugin {
  const rename = (code: string) => rewritePhrases(BRAND_WORDS.reduce((text, [from, to]) => text.replace(from, to), ownLinks(code)), phrasesFound);
  return {
    name: "dummyplane:brand",
    enforce: "post",
    renderChunk(code, chunk) {
      const named = LANGUAGES.has(chunk.name) ? rewriteTranslation(rename(code)) : rename(code);
      // Its English alone: the client's own modules and their catalogue, not a library's or another language's.
      const own = chunk.name === "en" || (!LANGUAGES.has(chunk.name) && chunk.moduleIds.some((id) => !id.includes("node_modules")));
      const renamed = own ? sayAsCard(named, (text) => this.parse(text), phrasesFound) : named;
      return renamed === code ? null : { code: renamed, map: null };
    },
    transformIndexHtml(html) {
      return rename(html);
    },
    // After every chunk, the workers' before them: a phrase nothing said any more was reworded upstream.
    generateBundle(_options, bundle) {
      if (!Object.values(bundle).some((file) => file.fileName === "index.html")) return;
      const gone = [...PHRASES.map(([from]) => from), ...CARD_WORDS.keys(), ...OPTION_NAMES.keys()].filter((from) => !phrasesFound.has(from));
      if (gone.length) this.error(`t3/words.mjs: the client no longer says ${gone.map((from) => JSON.stringify(from)).join(", ")}`);
    },
  };
}

/**
 * What the Chat view does without (about 100 MB of the bundle, memory when loaded): the engines of the Office previews
 * (Word, PowerPoint, Excel), every font they lay out with and their shared archive reader, and the phone and tablet models of the device view, whose
 * calls the proxy refuses anyway. Left out of the output: a preview that asks for one shows its own failure.
 */
export const LEFT_OUT = [/(?:^|\/)(?:docx|pptx|xlsx)_[\w]*_bg-[\w-]+\.wasm$/, /(?:^|\/)(?:fontpack|ooxml_opc_bg)-[\w-]+\.wasm$/, /\.(?:otf|ttf)-[\w-]+\.zst$/, /\.glb$/];

function leaveOutPlugin(): Plugin {
  return {
    name: "dummyplane:leave-out",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) if (LEFT_OUT.some((re) => re.test(name))) delete bundle[name];
    },
  };
}

/** Says which files of ours the bundle was made of (`DP_OURS`), for its stamp (t3/stamp.mjs). */
function ourFilesPlugin(): Plugin {
  return {
    name: "dummyplane:our-files",
    apply: "build",
    generateBundle() {
      if (!process.env.DP_OURS) return;
      const ours = [...this.getModuleIds()].flatMap((id) => {
        const file = path.relative(root!, id.split("?")[0]).replace(/\\/g, "/");
        return /^(?:t3|src)\//.test(file) && fs.existsSync(path.join(root!, file)) ? [file] : [];
      });
      fs.writeFileSync(process.env.DP_OURS, JSON.stringify(ours));
    },
  };
}

/**
 * Patches: a few lines changed inside a module too large to own a copy of, applied as the build reads it (the vendored
 * file stays as upstream). Each `find` must be in the file exactly once, or the build stops: an update that moved it is
 * reviewed, never guessed.
 */
function patchesPlugin(): Plugin {
  const patched = new Map(Object.entries(manifest.patches ?? {}).map(([rel, patch]) => [norm(path.join(vendor, rel)), { rel, patch }]));
  return {
    name: "dummyplane:t3-patches",
    enforce: "pre",
    // First of all: upstream's own message compiler (gt) reprints a module in a "pre" hook of its own, so an edit is matched
    // against the upstream file as it is, as t3/update/merge.mjs `reapplyEdits` matches it on an update.
    transform: {
      order: "pre",
      handler(code, id) {
        const entry = patched.get(norm(id.split("?")[0]));
        if (!entry) return null;
        const applied = applyEdits(code, entry.patch.edits);
        if (!applied.ok) this.error(`t3 patch of ${entry.rel} no longer applies: ${JSON.stringify(applied.find.slice(0, 80))}`);
        return { code: applied.code, map: null };
      },
    },
  };
}

/**
 * The styles our patches use: Tailwind reads the vendored files as they stand on disk, never the edits above, so a class
 * no upstream file has would be left out of the stylesheet without a word. The patches' new lines are written to a file
 * it is told to read, as it is our overrides' own folder. First in the list too: before Tailwind compiles the sheet.
 */
function patchStylesPlugin(): Plugin {
  const sheet = norm(path.join(vendor, "apps", "web", "src", "index.css"));
  const lines = path.join(root!, "t3", ".cache", "patched-lines.txt");
  return {
    name: "dummyplane:patch-styles",
    enforce: "pre",
    transform: {
      order: "pre",
      handler(code, id) {
        if (norm(id.split("?")[0]) !== sheet) return null;
        fs.mkdirSync(path.dirname(lines), { recursive: true });
        fs.writeFileSync(lines, Object.values(manifest.patches ?? {}).flatMap(({ edits }) => edits.map(([, ours]) => ours)).join("\n"));
        return { code: `${code}\n${[lines, overridesDir, path.join(root!, "t3", "agentRows.ts")].map((from) => `@source ${JSON.stringify(from.replace(/\\/g, "/"))};\n`).join("")}`, map: null };
      },
    },
  };
}

const flat = (plugins: unknown[]): unknown[] => plugins.flatMap((p) => (Array.isArray(p) ? flat(p) : [p]));

export default defineConfig(async (env) => {
  const config = (await (typeof upstream === "function" ? upstream(env) : upstream)) as UserConfig;
  const plugins = flat(config.plugins ?? []).flatMap((plugin) => {
    const name = (plugin as Plugin | null)?.name;
    if (name === "t3code:third-party-licenses") {
      return [
        thirdPartyLicensesPlugin({
          bundleName: "web",
          configFile: new URL("../../third-party-licenses.config.json", import.meta.url),
          packageManifests: [{ bundle: "web", path: new URL("./package.json", import.meta.url) }],
        }),
      ];
    }
    return plugin ? [plugin] : [];
  });
  const define = { ...(config.define ?? {}) } as Record<string, string>;
  for (const key of [
    "VITE_WS_URL",
    "VITE_HTTP_URL",
    "VITE_T3CODE_RELAY_URL",
    "VITE_CLERK_PUBLISHABLE_KEY",
    "VITE_CLERK_JWT_TEMPLATE",
    "VITE_CLERK_CLI_OAUTH_CLIENT_ID",
    "VITE_RELAY_OTLP_TRACES_URL",
    "VITE_RELAY_OTLP_TRACES_DATASET",
    "VITE_RELAY_OTLP_TRACES_TOKEN",
    "VITE_HOSTED_APP_URL",
    "VITE_HOSTED_APP_CHANNEL",
    "T3CODE_DESKTOP_UPDATE_REPOSITORY",
  ]) {
    define[`import.meta.env.${key}`] = JSON.stringify("");
  }
  // What draws agents' outputs, built before (t3/build.mjs): the names of its script and sheet, for the bridge.
  define.__DP_OUTPUTS__ = process.env.DP_OUTPUTS || '{"script":"","styles":[]}';
  return {
    ...config,
    plugins: [overridesPlugin(), ...(plain ? [] : [patchesPlugin(), patchStylesPlugin()]), ...(plugins as Plugin[]), ...(plain ? [] : [brandPlugin(), leaveOutPlugin(), bridgePlugin(), ourFilesPlugin()])],
    // Workers and the second page are bundled apart: patched and renamed the same.
    worker: {
      ...config.worker,
      plugins: () => [...(plain ? [] : [patchesPlugin()]), ...((config.worker?.plugins as (() => Plugin[]) | undefined)?.() ?? []), ...(plain ? [] : [brandPlugin(), leaveOutPlugin()])],
    },
    // dummyPlane's icons and manifest, never upstream's.
    publicDir: plain ? config.publicDir : path.join(root, "t3", "public"),
    define,
    build: {
      ...config.build,
      outDir: out,
      emptyOutDir: true,
      // Maps would double the bundle the app carries.
      sourcemap: false,
    },
  };
});
