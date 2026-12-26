#!/usr/bin/env node
// No name stands in both bundles with other content. A paired browser takes the whole app (dist) and the Chat view's page
// (src-tauri/chat-client) from one address, the page's files first (src-tauri/src/chat_client/proxy.rs `serve_file`): a file of the
// app's under a name the page has too is never given, and the app is drawn with the page's.
//
//   node t3/same-names.mjs [<app's build> <page's build>]   exit 0, or 1 and the names, one a line
//
// src-tauri/build.rs runs it, where both are there whichever was built first.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Each bundle's own page: a browser is given the app's as `/app` (app.html), never by this name. */
const OWN = new Set(["index.html"]);

const filesIn = (dir, under = "") => fs.readdirSync(path.join(dir, under), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(dir, `${under}${e.name}/`) : [`${under}${e.name}`]));

/** The names both folders have with other content; none when one of them is not built. */
export function sameNames(app, page) {
  if (!fs.existsSync(app) || !fs.existsSync(page)) return [];
  const there = new Set(filesIn(page));
  return filesIn(app).filter((name) => there.has(name) && !OWN.has(name) && !fs.readFileSync(path.join(app, name)).equals(fs.readFileSync(path.join(page, name))));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [app = path.join(root, "dist"), page = path.join(root, "src-tauri", "chat-client")] = process.argv.slice(2);
  const names = sameNames(path.resolve(app), path.resolve(page));
  if (names.length > 0) console.log(names.join("\n"));
  process.exit(names.length > 0 ? 1 : 0);
}
