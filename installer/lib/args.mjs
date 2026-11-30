// The command line: flags in, one options object out.

export class UsageError extends Error {}

export const HELP = `dummyPlane installer

Downloads the latest dummyPlane release, checks its signature and installs it.

Usage: npx dummyplane [options]

Options:
  --version <x.y.z>        install that release instead of the latest
  --silent                 Windows: run the setup without showing it, then open dummyPlane
  --no-launch              do not open dummyPlane afterwards (with --silent, and on macOS)
  --dry-run                download and check only: install nothing, start nothing
  -v, --installer-version  print this installer's own version
  -h, --help               show this help

For testing, with --dry-run only:
  --platform <key>         check another platform's file: windows-x86_64 or darwin-aarch64
`;

/** @param {string[]} argv the arguments after the script name */
export function parseArgs(argv) {
  const o = { version: null, silent: false, launch: true, dryRun: false, platform: null, help: false, showVersion: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = eq < 0 ? arg : arg.slice(0, eq);
    const value = () => {
      const v = eq < 0 ? argv[++i] : arg.slice(eq + 1);
      if (!v || (eq < 0 && v.startsWith("-"))) throw new UsageError(`${flag} needs a value.`);
      return v;
    };
    switch (flag) {
      case "--version": o.version = value(); break;
      case "--platform": o.platform = value(); break;
      case "--silent": o.silent = true; break;
      case "--no-launch": o.launch = false; break;
      case "--dry-run": o.dryRun = true; break;
      case "-v": case "--installer-version": o.showVersion = true; break;
      case "-h": case "--help": o.help = true; break;
      default: throw new UsageError(`Unknown option ${arg}. Try --help.`);
    }
  }
  if (o.platform && !o.dryRun) throw new UsageError("--platform only works together with --dry-run.");
  return o;
}
