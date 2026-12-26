#!/usr/bin/env node
// Is the built client the one these sources make? t3/build.mjs writes a stamp beside it: every file of ours that went
// into the bundle (told by the build itself, t3/vite.config.ts `ourFilesPlugin`) and what decides it, each by its hash.
//
//   node t3/stamp.mjs   exit 0 and the files stamped, one a line; exit 1 and what changed since (src-tauri/build.rs)
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const STAMP = "dp-stamp.json";
/** What decides a build and is no module of it. */
const ALWAYS = ["t3/lock.json", "t3/manifest.json", "t3/vite.config.ts", "t3/edits.mjs", "t3/links.mjs", "t3/words.mjs", "t3/build.mjs", ...fs.readdirSync(path.join(root, "t3", "public")).map((name) => `t3/public/${name}`)];

/** A file's hash, the same whichever line ends its checkout gave it; null for one that is gone. */
function hashOf(file) {
  try {
    return createHash("sha256").update(fs.readFileSync(path.join(root, file)).toString("latin1").replaceAll("\r\n", "\n"), "latin1").digest("hex");
  } catch {
    return null;
  }
}

/** Stamps the client in `out`, made of `modules` (paths from the repository's root). */
export function writeStamp(out, modules) {
  const files = [...new Set([...ALWAYS, ...modules])].sort();
  fs.writeFileSync(path.join(out, STAMP), JSON.stringify(Object.fromEntries(files.map((file) => [file, hashOf(file)])), null, 1));
}

/** The stamped files, and those that are not as they were; null with no stamp to read. */
export function readStamp(out) {
  try {
    const stamped = JSON.parse(fs.readFileSync(path.join(out, STAMP), "utf8"));
    const files = Object.keys(stamped);
    return { files, changed: files.filter((file) => hashOf(file) !== stamped[file]) };
  } catch {
    return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stamp = readStamp(path.join(root, "src-tauri", "chat-client"));
  console.log(!stamp ? "it has no stamp" : (stamp.changed.length > 0 ? stamp.changed : stamp.files).join("\n"));
  process.exit(stamp && stamp.changed.length === 0 ? 0 : 1);
}
