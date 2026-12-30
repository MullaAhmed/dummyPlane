// Every setting the page's search knows, by its id and its page, written to setting-rows.json: what the app's Settings must
// have a place for (src/settings/pageRows.ts), and `pageRows.test.ts` holds it to. Run it after a sync (needs vendor/t3code).
import { readFileSync, writeFileSync } from "node:fs";

const source = readFileSync(new URL("../vendor/t3code/apps/web/src/components/settings/settingsSearch.ts", import.meta.url), "utf8");
const list = source.slice(source.indexOf("const SETTINGS_SEARCH_ITEMS"), source.indexOf("const SEARCH_ITEMS_BY_ID"));
const rows = [...list.matchAll(/^ {4}id: "([a-z0-9-]+)",$([\s\S]*?)^ {4}to: "(\/settings\/[a-z-]+)",$/gm)].map(([, id, , to]) => [id, to]);
const ids = [...list.matchAll(/^ {4}id: "/gm)].length;
if (rows.length !== ids) throw new Error(`${ids} ids, but ${rows.length} read with their page: the list is written otherwise now`);
writeFileSync(new URL("setting-rows.json", import.meta.url), `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(",\n")}\n]\n`);
console.log(`${rows.length} settings`);
