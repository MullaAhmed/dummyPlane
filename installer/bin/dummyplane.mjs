#!/usr/bin/env node
// npx dummyplane: download the latest dummyPlane, check its signature, install it.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HELP, parseArgs, UsageError } from "../lib/args.mjs";
import { download } from "../lib/download.mjs";
import { installMac, installWindows, windowsSetupArgs } from "../lib/install.mjs";
import { chooseTarget, fetchManifest, normalizeVersion, parseManifest, targetFromKey, unsupportedMessage } from "../lib/manifest.mjs";
import { verifyFile } from "../lib/verify.mjs";

const { version: installerVersion } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) return console.log(HELP);
  if (opts.showVersion) return console.log(installerVersion);

  const target = opts.platform ? targetFromKey(opts.platform) : chooseTarget(process.platform, process.arch);
  if (!target) {
    console.error(unsupportedMessage(process.platform, process.arch));
    process.exitCode = 1;
    return;
  }

  const release = parseManifest(await fetchManifest(opts.version && normalizeVersion(opts.version)), target);
  console.log(`dummyPlane ${release.version} for ${target.name}`);

  const dir = await mkdtemp(join(tmpdir(), "dummyplane-"));
  const file = join(dir, target.saveAs);
  let keep = false;
  try {
    console.log(`Downloading ${release.file}`);
    await download(release.url, file);
    const { keyId } = await verifyFile(file, release.signature).catch((e) => {
      throw new Error(`${e.message} Nothing was installed and the download is deleted.`);
    });
    console.log(`Signature OK (key ${keyId}).`);

    if (opts.dryRun) {
      keep = true;
      const steps = target.kind === "nsis"
        ? `run it${opts.silent ? ` with ${windowsSetupArgs(opts).join(" ")}` : ""}`
        : `unpack it, copy dummyPlane.app into /Applications (or ~/Applications)${opts.launch ? " and open it" : ""}`;
      console.log(`Verified file: ${file}\nDry run: would ${steps}. Nothing was installed or started.`);
      return;
    }
    console.log("Installing...");
    console.log(await (target.kind === "nsis" ? installWindows(file, opts) : installMac(file, opts)));
  } finally {
    if (!keep) await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

main().catch((e) => {
  console.error(`dummyplane: ${e.message}`);
  process.exitCode = e instanceof UsageError ? 2 : 1;
});
