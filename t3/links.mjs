// No link of dummyPlane's client leads to upstream's sites (the user, 2026-12-26: a copy gave an app.t3.codes link). One list
// for the build, which rewrites what is left in the built chunks (t3/vite.config.ts), and the scan, which fails on any
// other (t3/brand-check.mjs). A link that opened something is dealt with where it is shown: src/t3-overrides, patches.

/** dummyPlane's own form of upstream's hosted app: `dummyplane://open/threads/<environment>/<thread>` (src/links/t3Link.ts). */
export const OWN_APP = "dummyplane://open";
const REPO = "https://github.com/MullaAhmed/dummyPlane";

/** Exact addresses, never a whole host: a link a new upstream release brings must fail the scan, and be looked at. */
export const LINKS = [
  [/https:\/\/app\.t3\.codes/g, OWN_APP],
  // The page shown when the client fails to start.
  [/https:\/\/github\.com\/pingdotgg\/t3code\/issues\/new/g, `${REPO}/issues/new`],
  [/https:\/\/t3\.codes\/download/g, `${REPO}/releases/latest`],
  // Screens that never open here (upstream Connect, onboarding): in the bundle all the same.
  [/https:\/\/t3\.chat\/settings\/subscription/g, "about:blank"],
  [/https:\/\/t3\.codes\/privacy-policy/g, "about:blank"],
  [/https:\/\/github\.com\/pingdotgg\/t3code\/blob\/main\/docs\/user\/t3-connect-troubleshooting\.md/g, "about:blank"],
  // The sample chats of Settings > Appearance.
  [/https:\/\/github\.com\/pingdotgg\/t3code\/(pull|issues)\/(?=\$\{)/g, "https://github.com/example/project/$1/"],
  [/ See https:\/\/t3\.codes for documentation\./g, ""],
];

export const ownLinks = (code) => LINKS.reduce((text, [from, to]) => text.replace(from, to), code);

/** Not a link anyone is given: the name of the schema of a repository's t3.json. */
const SCHEMA = "https://t3.codes/schema/t3.json";
const T3_SITE = /(?:[\w-]+\.)*t3\.codes|https?:\/\/(?:[\w-]+\.)*t3\.(?:chat|gg)|github\.com\/pingdotgg/gi;

/** The upstream addresses in `text`, each with where it is. A regex that only reads one (`app\.t3\.codes`) is none. */
export const t3LinksIn = (text) =>
  [...text.matchAll(T3_SITE)].filter((m) => !text.startsWith(SCHEMA, m.index - "https://".length)).map((m) => ({ link: m[0], index: m.index }));
