// Every setting the page's search knows, by its id and its page, written to setting-rows.json: what the app's Settings must
// have a place for (src/settings/pageRows.ts), and `pageRows.test.ts` holds it to. And the page's own keys as it ships them,
// written to default-keys.json: what the app's list of shortcuts goes back to (src/commands/chatKeys.ts), and every action a
// key can have, to key-commands.json: each has its own words there.
// Run it after a sync (needs vendor/t3code).
import { readFileSync, writeFileSync } from "node:fs";

const source = readFileSync(new URL("../vendor/t3code/apps/web/src/components/settings/settingsSearch.ts", import.meta.url), "utf8");
const list = source.slice(source.indexOf("const SETTINGS_SEARCH_ITEMS"), source.indexOf("const SEARCH_ITEMS_BY_ID"));
const rows = [...list.matchAll(/^ {4}id: "([a-z0-9-]+)",$([\s\S]*?)^ {4}to: "(\/settings\/[a-z-]+)",$/gm)].map(([, id, , to]) => [id, to]);
const ids = [...list.matchAll(/^ {4}id: "/gm)].length;
if (rows.length !== ids) throw new Error(`${ids} ids, but ${rows.length} read with their page: the list is written otherwise now`);
writeFileSync(new URL("setting-rows.json", import.meta.url), `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(",\n")}\n]\n`);
console.log(`${rows.length} settings`);

// The page's keys as it ships them: a list written in its own code, some of it made by a map over numbered commands.
const keys = readFileSync(new URL("../vendor/t3code/packages/shared/src/keybindings.ts", import.meta.url), "utf8");
const from = keys.indexOf("export const DEFAULT_KEYBINDINGS");
const body = keys.slice(keys.indexOf("= [", from) + 3, keys.indexOf("\n];", from));
const numbered = (prefix) => Array.from({ length: 9 }, (_, at) => `${prefix}.${at + 1}`);
const defaults = new Function("THREAD_JUMP_KEYBINDING_COMMANDS", "MODEL_PICKER_JUMP_KEYBINDING_COMMANDS", `return [${body}]`)(numbered("thread.jump"), numbered("modelPicker.jump"));
if (defaults.length < 40 || defaults.some((one) => typeof one.key !== "string" || typeof one.command !== "string")) throw new Error("the default keys are written otherwise now");
writeFileSync(new URL("default-keys.json", import.meta.url), `[\n${defaults.map((one) => `  ${JSON.stringify(one)}`).join(",\n")}\n]\n`);
console.log(`${defaults.length} default keys`);

// Every action the page can bind a key to: each needs plain words in the app's list (src/commands/chatKeys.ts).
const contract = readFileSync(new URL("../vendor/t3code/packages/contracts/src/keybindings.ts", import.meta.url), "utf8");
const start = contract.indexOf("export const THREAD_JUMP_KEYBINDING_COMMANDS");
const end = contract.indexOf("] as const;", contract.indexOf("export const STATIC_KEYBINDING_COMMANDS")) + 1;
const lists = contract.slice(start, end).replace(/^export type [\s\S]*?;\r?$/gm, "").replace(/^export /gm, "").replace(/ as const/g, "");
const commands = new Function(`${lists}; return STATIC_KEYBINDING_COMMANDS;`)();
if (commands.length < 60 || commands.some((one) => typeof one !== "string")) throw new Error("the actions are written otherwise now");
writeFileSync(new URL("key-commands.json", import.meta.url), `[\n${commands.map((one) => `  ${JSON.stringify(one)}`).join(",\n")}\n]\n`);
console.log(`${commands.length} actions`);
