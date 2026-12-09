// What OpenUI weighs in a production build (the budget of the output-nodes plan, §2.7).
//
//   node scripts/measure-openui.mjs [--out DIR] [--probe] [--main-kb N]
//
// It runs `vite build` into DIR (default D:/temp/a3-run/measure/dist; never the repo's dist), with the manifest on, then
// prints the gzip sizes of:
//   - main: the entry chunk and the chunks it loads at start, and the other entry (the widget);
//   - the first OpenUI render: the chunk of src/openui/kit/KitOutputView.tsx, what it imports, and what it loads from an effect
//     (a dynamic import), less what main already holds and less the per-icon chunks of lucide-react, which load only when used;
//   - the CSS, and the number of files in dist/assets.
// --probe adds a throwaway entry that loads the kit (react-ui's genui-lib) by itself, to size it before any surface uses it.
// --main-kb N is the main entry's gzip size before the move, to check it grew by 2 kB at most.
// The budget: 660 kB gzip of JS for the first render, 20 kB gzip of CSS, 2,100 files (Tauri embeds the assets; the count only slows the build); main at most 2 kB over its baseline.
// Exit code 1 when a budget is breached.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const out = resolve(value("--out", "D:/temp/a3-run/measure/dist"));
const baselineMain = value("--main-kb") === undefined ? null : Number(value("--main-kb"));
const BUDGET = { firstRenderKb: 660, cssKb: 20, files: 2100, mainGrowthKb: 2 };

const wrapper = join(root, "vite.measure.config.ts");
const probe = join(root, ".measure-probe.ts");
const cleanup = () => {
  for (const file of [wrapper, probe]) rmSync(file, { force: true });
};

writeFileSync(
  wrapper,
  `import base from "./vite.config";
export default (env: unknown) => {
  const config = (base as unknown as (env: unknown) => Record<string, any>)(env);
  const input = { ...config.build.rolldownOptions.input, ${flag("--probe") ? 'probe: ".measure-probe.ts"' : ""} };
  return { ...config, build: { ...config.build, manifest: true, outDir: ${JSON.stringify(out)}, emptyOutDir: true, rolldownOptions: { ...config.build.rolldownOptions, input } } };
};
`,
);
if (flag("--probe")) writeFileSync(probe, `(globalThis as { __kitProbe?: unknown }).__kitProbe = [() => import("@openuidev/react-ui/genui-lib"), () => import("./src/openui/kit/KitView")];\n`);

try {
  const build = spawnSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--config", wrapper], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  if (build.status !== 0) {
    console.error(build.stdout.slice(-3000), build.stderr.slice(-3000));
    process.exit(build.status ?? 1);
  }
} finally {
  cleanup();
}

const manifest = JSON.parse(readFileSync(join(out, ".vite/manifest.json"), "utf8"));
const gz = (file) => gzipSync(readFileSync(join(out, file)), { level: 9 }).length;
const kb = (bytes) => Math.round((bytes / 1024) * 10) / 10;
/** What loads when code is shown, not when an output first draws: the Code Studio's highlighter and the language packs it pulls. Counted apart. */
const isHighlighter = (key) => /(^|[\\/])src[\\/]openui[\\/]highlight\.ts$/.test(key) || /(^|[\\/])src[\\/]studio[\\/]/.test(manifest[key]?.src ?? key) || /@codemirror|@lezer|codemirror/.test(manifest[key]?.src ?? key);
const isIcon = (key) => /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/.test(key) || /lucide-react.*[\\/]icons[\\/]/.test(manifest[key]?.src ?? key);

/** Every chunk reached from `keys` by static imports (and, with `dynamic`, by dynamic imports), less `skip`, less the per-icon chunks. */
function reach(keys, { dynamic = false, skip = new Set() } = {}) {
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key) || skip.has(key) || !manifest[key] || isIcon(key) || isHighlighter(key)) return;
    seen.add(key);
    for (const next of manifest[key].imports ?? []) visit(next);
    if (dynamic) for (const next of manifest[key].dynamicImports ?? []) visit(next);
  };
  keys.forEach(visit);
  return seen;
}
const sizeOf = (keys) => [...keys].reduce((sum, key) => sum + gz(manifest[key].file), 0);

const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry);
const mainKeys = entries.filter(([, chunk]) => chunk.name === "main").map(([key]) => key);
const mainSet = reach(mainKeys);
const viewKey = Object.keys(manifest).find((key) => key.endsWith("src/openui/kit/KitOutputView.tsx"));
const firstRender = viewKey ? reach([viewKey], { dynamic: true, skip: mainSet }) : new Set();
const probeKey = entries.find(([, chunk]) => chunk.name === "probe")?.[0];
const probeSet = probeKey ? reach([probeKey], { dynamic: true, skip: mainSet }) : new Set();

const cssOf = (keys) => new Set([...keys].flatMap((key) => manifest[key].css ?? []));
const cssGz = (files) => kb([...files].reduce((sum, file) => sum + gz(file), 0));
const appCss = new Set(Object.values(manifest).flatMap((chunk) => chunk.css ?? []));
const openuiCss = cssOf(new Set([...firstRender, ...probeSet]));
const assets = existsSync(join(out, "assets")) ? readdirSync(join(out, "assets")) : [];
const widget = entries.filter(([, chunk]) => chunk.name === "widget").map(([key]) => key);

const result = {
  mainGzKb: kb(sizeOf(mainSet)),
  widgetGzKb: widget.length ? kb(sizeOf(reach(widget))) : null,
  firstRenderGzKb: viewKey ? kb(sizeOf(firstRender)) : null,
  firstRenderChunks: [...firstRender].map((key) => [manifest[key].file, kb(gz(manifest[key].file))]).sort((a, b) => b[1] - a[1]),
  probeGzKb: probeKey ? kb(sizeOf(probeSet)) : null,
  probeChunks: [...probeSet].map((key) => [manifest[key].file, kb(gz(manifest[key].file))]).sort((a, b) => b[1] - a[1]),
  cssGzKb: cssGz(openuiCss),
  appCssGzKb: cssGz(appCss),
  distAssetFiles: assets.length,
  iconChunks: assets.filter((name) => /^[a-z0-9-]+-[A-Za-z0-9_-]{6,}\.js$/.test(name) && statSize(name) < 4096).length,
};
function statSize(name) {
  return readFileSync(join(out, "assets", name)).length;
}

const failures = [];
if (result.firstRenderGzKb !== null && result.firstRenderGzKb > BUDGET.firstRenderKb) failures.push(`first render ${result.firstRenderGzKb} kB gzip > ${BUDGET.firstRenderKb}`);
if (result.probeGzKb !== null && result.probeGzKb > BUDGET.firstRenderKb) failures.push(`kit probe ${result.probeGzKb} kB gzip > ${BUDGET.firstRenderKb}`);
if (result.cssGzKb > BUDGET.cssKb) failures.push(`css ${result.cssGzKb} kB gzip > ${BUDGET.cssKb}`);
if (result.distAssetFiles > BUDGET.files) failures.push(`${result.distAssetFiles} files in dist/assets > ${BUDGET.files}`);
// With --probe the probe shares chunks with main and shifts them: main is measured without it.
if (baselineMain !== null && !flag("--probe") && result.mainGzKb > baselineMain + BUDGET.mainGrowthKb) failures.push(`main ${result.mainGzKb} kB gzip > ${baselineMain} + ${BUDGET.mainGrowthKb}`);

writeFileSync(join(out, "..", "measure.json"), JSON.stringify({ ...result, budget: BUDGET, failures }, null, 2));
console.log(`main entry (start-up chunks)   ${result.mainGzKb} kB gzip${baselineMain !== null ? ` (baseline ${baselineMain})` : ""}`);
if (result.widgetGzKb !== null) console.log(`widget entry                   ${result.widgetGzKb} kB gzip`);
console.log(`first OpenUI render, JS        ${result.firstRenderGzKb === null ? "KitOutputView is not in the build" : `${result.firstRenderGzKb} kB gzip (budget ${BUDGET.firstRenderKb})`}`);
for (const [file, size] of result.firstRenderChunks.slice(0, 8)) console.log(`    ${String(size).padStart(7)} kB  ${file}`);
if (result.probeGzKb !== null) console.log(`kit probe (genui-lib + our view)   ${result.probeGzKb} kB gzip (budget ${BUDGET.firstRenderKb})`);
for (const [file, size] of result.probeChunks.slice(0, 10)) console.log(`    ${String(size).padStart(7)} kB  ${file}`);
console.log(`CSS of the OpenUI chunks        ${result.cssGzKb} kB gzip (budget ${BUDGET.cssKb}); all the app's CSS: ${result.appCssGzKb}`);
console.log(`dist/assets files              ${result.distAssetFiles} (budget ${BUDGET.files}), of which small per-icon chunks: ${result.iconChunks}`);
console.log(failures.length ? `OVER BUDGET: ${failures.join("; ")}` : "within budget");
process.exit(failures.length ? 1 : 0);
