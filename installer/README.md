# dummyplane

Installs [dummyPlane](https://github.com/MullaAhmed/dummyPlane), a canvas of agent terminals, from its latest GitHub release.

```sh
npx dummyplane
```

It finds the latest release, downloads the installer for your system, **checks its signature**, installs it and opens dummyPlane. It has no dependencies and needs Node 18 or newer. This package only installs dummyPlane: it has its own version number, and always installs the latest release unless you ask for another.

Other package managers:

```sh
pnpm dlx dummyplane
bunx dummyplane
```

## Platforms

| System | What it installs |
|---|---|
| Windows 10/11, x64 | `dummyPlane_<version>_x64-setup.exe`, for your user only (no administrator rights) |
| macOS, Apple Silicon (experimental) | `dummyPlane.app`, from the signed `dummyPlane_<version>_aarch64.app.tar.gz`, into `/Applications` (or `~/Applications` when that is not writable) |

Intel Macs, Windows on ARM and Linux are not covered yet: the command says so and points at [Build from source](https://github.com/MullaAhmed/dummyPlane#build-from-source).

dummyPlane is not code-signed yet. On Windows, SmartScreen may stop the setup: choose **More info**, then **Run anyway**. On macOS the installer removes the quarantine mark, so the first launch is not blocked.

## Options

```sh
npx dummyplane --version 0.4.0     # install that release instead of the latest
npx dummyplane --silent            # Windows: no setup window; installs, then opens dummyPlane
npx dummyplane --silent --no-launch
npx dummyplane --dry-run           # download and check only: installs and starts nothing
npx dummyplane --help
```

| Option | Meaning |
|---|---|
| `--version <x.y.z>` | Install that release. |
| `--silent` | Windows: run the setup without showing it, then open dummyPlane. It installs for your user, adds a desktop shortcut, and **closes a running dummyPlane without asking**, so the command refuses to run while dummyPlane is open. Without `--silent` the setup shows its wizard and asks. |
| `--no-launch` | Do not open dummyPlane afterwards (with `--silent` and on macOS; the Windows wizard asks on its last page). |
| `--dry-run` | Download and check the file, print its path and what would run, install nothing. |
| `-v`, `--installer-version` | Print this installer's version. |
| `-h`, `--help` | Show the options. |
| `--platform <key>` | For testing, with `--dry-run` only: check another system's file (`windows-x86_64` or `darwin-aarch64`). |

Exit code: 0 when it worked, 1 when it failed (including a download that fails its check), 2 for a command line it does not understand.

## How the download is checked

Before anything runs, the installer checks the file against dummyPlane's update key, the same check the app makes when it updates itself:

1. It reads `latest.json` of the release (`https://github.com/MullaAhmed/dummyPlane/releases/latest/download/latest.json`). That file lists, for each platform, the download and its [minisign](https://jedisct1.github.io/minisign/) signature made by Tauri's signer. It refuses a download that is not a file of this repository's own release.
2. It downloads the file into a new temporary folder.
3. It verifies the signature with the public key built into this package (the `plugins.updater.pubkey` of dummyPlane's `tauri.conf.json`, kept equal by a test): the key id, the Ed25519 signature of the file's BLAKE2b hash, and the signature of the signature's own comment.
4. If anything does not match, it prints why, **deletes the file and exits with code 1**. Nothing is installed.

The macOS `.dmg` carries no signature, which is why macOS installs from the signed `.app.tar.gz`. The temporary folder is removed afterwards (not after `--dry-run`, so you can look at the file).

## Without Node

Two one-line scripts do the same without Node. They check the SHA-256 that GitHub records for the file, not the signature:

```powershell
irm https://mullaahmed.github.io/dummyPlane/install.ps1 | iex
```

```sh
curl -fsSL https://mullaahmed.github.io/dummyPlane/install.sh | sh
```

## License

MIT, like dummyPlane.
