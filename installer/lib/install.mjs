// Installs a verified download: the NSIS setup on Windows, the .app on macOS.
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Runs a program and waits for it. `stdio` is "inherit" for tools, "ignore" for a setup with its own window. */
function run(cmd, args, stdio = "inherit") {
  return new Promise((resolve, reject) => {
    spawn(cmd, args, { stdio })
      .on("error", reject)
      .on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} stopped with code ${code}.`))));
  });
}

/**
 * The setup's arguments. /S is NSIS's silent switch (no wizard); with /R the setup opens the app it installed.
 * Without /S the setup shows its wizard, which asks for the same on its last page.
 */
export const windowsSetupArgs = ({ silent, launch }) => (silent ? (launch ? ["/S", "/R"] : ["/S"]) : []);

/** True when tasklist's output lists dummyplane.exe. */
export const listsDummyPlane = (tasklistOutput) => /^"dummyplane\.exe"/im.test(tasklistOutput);

// A silent setup closes a running dummyPlane without asking (Tauri's CheckIfAppIsRunning), and the terminals in it with it.
async function dummyPlaneIsRunning() {
  const out = await new Promise((resolve) => {
    execFile("tasklist", ["/FI", "IMAGENAME eq dummyplane.exe", "/FO", "CSV", "/NH"], (_err, stdout) => resolve(stdout ?? ""));
  });
  return listsDummyPlane(out);
}

export async function installWindows(setup, { silent, launch }) {
  if (silent && (await dummyPlaneIsRunning())) {
    throw new Error("dummyPlane is running, and a silent setup would close it without asking. Close it first, or run without --silent: the setup then asks.");
  }
  try {
    await run(setup, windowsSetupArgs({ silent, launch }), "ignore");
  } catch {
    throw new Error("The setup did not finish.");
  }
  if (!silent) return "The setup has finished.";
  return launch ? "dummyPlane is installed and opening." : "dummyPlane is installed.";
}

/** /Applications when we may write there, else ~/Applications. */
export function macAppsDir() {
  try {
    accessSync("/Applications", constants.W_OK);
    return "/Applications";
  } catch {
    return join(homedir(), "Applications");
  }
}

export async function installMac(tarball, { launch }) {
  const unpacked = await mkdtemp(join(dirname(tarball), "app-"));
  await run("tar", ["-xzf", tarball, "-C", unpacked]);
  const source = join(unpacked, "dummyPlane.app");
  if (!existsSync(source)) throw new Error("dummyPlane.app is not in the download.");

  const apps = macAppsDir();
  const app = join(apps, "dummyPlane.app");
  const staged = join(apps, ".dummyPlane.app.new");
  await mkdir(apps, { recursive: true });
  await rm(staged, { recursive: true, force: true });
  await run("ditto", [source, staged]); // ditto keeps what a plain copy would lose: symlinks, attributes, the code signature
  await rm(app, { recursive: true, force: true });
  await rename(staged, app);
  await run("xattr", ["-dr", "com.apple.quarantine", app], "ignore").catch(() => {});

  const wasRunning = await run("pgrep", ["-xi", "dummyplane"], "ignore").then(() => true, () => false);
  if (launch) await run("open", [app]);
  const note = wasRunning ? " A copy was already running: quit it and open dummyPlane again to use this one." : "";
  return `${launch ? `Installed ${app} and opened it.` : `Installed ${app}.`}${note}`;
}
