// The stylesheet of the outputs drawn in the Chat view's page (src/outputPage), made to reach nothing but them. The chat page has
// Tailwind too, with the same class names, layers and animations on other tokens: ours would restyle its page, and its page ours.
// - every rule holds under `.dp-outputs` alone, at the weight it had (`:where`); what our sheet says of the root element is said of `.dp-outputs`;
// - all of it stands in one layer, `dp-page-outputs`, declared after upstream's own (the page loads it last): ours wins inside `.dp-outputs`;
// - animations have names of their own. Fonts and registered properties are the document's, as CSS has it.
import { createRequire } from "node:module";

// Vite's own: it is no dependency of ours.
const postcss = createRequire(createRequire(import.meta.url).resolve("vite"))("postcss");

const ROOT = ".dp-outputs";
const LAYER = "dp-page-outputs";
/** The element the app's sheet writes its tokens on: `:root`, `:host`, `html`, `body`, with what is asked of it. */
const TOP = /^(?::root|:host|html|body)(?![\w-])/;

/** One selector of a list, scoped. */
export function scoped(selector) {
  const one = selector.trim();
  if (TOP.test(one)) return one.replace(TOP, ROOT).replace(/(\s)body(?![\w-])/g, "$1*");
  if (one === "*") return `${ROOT}, :where(${ROOT}) *`;
  return `:where(${ROOT}) ${one}`;
}

/** @param {string} css */
export function scopeCss(css) {
  const root = postcss.parse(css);
  const names = new Set();
  root.walkAtRules(/keyframes$/, (rule) => {
    names.add(rule.params);
    rule.params = `dp-${rule.params}`;
  });
  const renamed = names.size ? new RegExp(`(?<![\\w-])(${[...names].map((name) => name.replace(/[^\w-]/g, "\\$&")).join("|")})(?![\\w-])`, "g") : null;
  root.walkDecls((decl) => {
    if (renamed && /^(?:-webkit-)?animation(?:-name)?$|^--animate-/.test(decl.prop)) decl.value = decl.value.replace(renamed, "dp-$1");
  });
  root.walkRules((rule) => {
    for (let up = rule.parent; up; up = up.parent) if (up.type === "rule" || (up.type === "atrule" && /keyframes$/.test(up.name))) return;
    rule.selectors = rule.selectors.map(scoped);
  });
  const document = [];
  const inside = [];
  for (const node of root.nodes) (node.type === "atrule" && ["font-face", "property", "charset", "import"].includes(node.name) ? document : inside).push(node.clone());
  const layer = postcss.atRule({ name: "layer", params: LAYER, nodes: inside });
  return postcss.root({ nodes: [...document, layer] }).toString();
}
