//! The other spellings of a path, and the commands beside `rm` that delete trees, judged as `rm -rf` is.

use super::*;

const PROJECT: &str = "D:/work/example-project";
const HOME: &str = "C:/Users/someone";
const TEMP: &str = "C:/Users/someone/AppData/Local/Temp";

fn guard(unattended: bool, full_auto: bool) -> Guard {
    let mut guard = Guard::new(Some(PROJECT), Some(PROJECT), Some(HOME), &[TEMP], true);
    guard.unattended = unattended || full_auto;
    guard.full_auto = full_auto;
    guard
        .env
        .insert("COMPUTERNAME".into(), "WORKSTATION".into());
    guard
}

fn here(_: &str) -> Option<bool> {
    Some(true)
}

fn said(shell: Shell, command: &str) -> Option<Verdict> {
    guard(false, false).check(shell, command, &here)
}

#[track_caller]
fn asks(shell: Shell, command: &str) -> String {
    let verdict = said(shell, command).unwrap_or_else(|| panic!("{command}: not judged"));
    assert!(!verdict.deny, "{command}: {}", verdict.reason);
    verdict.reason
}

#[track_caller]
fn denied(shell: Shell, command: &str) -> String {
    let verdict = said(shell, command).unwrap_or_else(|| panic!("{command}: not judged"));
    assert!(verdict.deny, "{command}: {}", verdict.reason);
    verdict.reason
}

#[track_caller]
fn goes(shell: Shell, command: &str) {
    if let Some(verdict) = said(shell, command) {
        panic!("{command}: {}", verdict.reason);
    }
}

/// Under Full auto: the verdict, and the deletes outside the folder it let through.
fn full(shell: Shell, command: &str) -> (Option<Verdict>, Vec<(String, bool)>) {
    let guard = guard(true, true);
    let verdict = guard.check(shell, command, &here);
    (verdict, guard.passed.take())
}

#[track_caller]
fn full_refused(shell: Shell, command: &str) -> String {
    match full(shell, command) {
        (Some(verdict), _) if verdict.deny => verdict.reason,
        other => panic!("{command}: not refused: {:?}", other.0),
    }
}

#[track_caller]
fn full_passes(shell: Shell, command: &str, path: &str) {
    let (verdict, passed) = full(shell, command);
    assert!(verdict.is_none(), "{command}: {verdict:?}");
    assert!(
        passed.iter().any(|(each, _)| each == path),
        "{command}: {passed:?}"
    );
}

#[test]
fn prefixed_and_shared_spellings_are_the_drive_paths_they_name() {
    let resolved = |text: &str| guard(false, false).resolve(text, Some(PROJECT));
    let path = |path: &str| Resolved::Path {
        path: path.to_string(),
        glob: false,
    };
    for (text, meant) in [
        ("//?/C:/Users/someone/x", "C:/Users/someone/x"),
        ("\\\\?\\C:\\Users\\someone\\x", "C:/Users/someone/x"),
        ("//./C:/x", "C:/x"),
        ("\\??\\C:\\x", "C:/x"),
        ("//?/UNC/localhost/c$/x", "C:/x"),
        ("\\\\?\\UNC\\127.0.0.1\\D$\\work", "D:/work"),
        ("//localhost/c$/x", "C:/x"),
        ("//LOCALHOST/C$/x", "C:/x"),
        ("//127.0.0.1/c$/x", "C:/x"),
        ("//127.1.2.3/c$/x", "C:/x"),
        ("//[::1]/c$/x", "C:/x"),
        ("//workstation/d$/work/example-project", PROJECT),
        ("//localhost/c$", "C:"),
        ("//localhost/c$/", "C:"),
        ("//?/C:/", "C:"),
        ("/mnt/c/Users/someone", HOME),
        ("/mnt/d", "D:"),
        ("D:/work/example-project.", PROJECT),
        ("D:/work/example-project. . ", PROJECT),
        ("D:/work /example-project", PROJECT),
        (
            "D:/work/example-project/.git.",
            "D:/work/example-project/.git",
        ),
        ("D:/work/x/.. /example-project", PROJECT),
        ("~someone", HOME),
        ("~other/x", "C:/Users/other/x"),
        ("~+/dist", "D:/work/example-project/dist"),
    ] {
        assert_eq!(resolved(text), path(meant), "{text}");
    }
    for text in [
        "//?/Volume{00000000-0000-0000-0000-000000000000}/x",
        "\\\\?\\GLOBALROOT\\Device\\HarddiskVolume3\\x",
        "//./PhysicalDrive0",
        "//?/UNC",
        "~-/x",
        "~1",
    ] {
        assert_eq!(resolved(text), Resolved::Unknown, "{text}");
    }
    // Another PC's share is outside, as written.
    assert_eq!(resolved("//server/share/x"), path("/server/share/x"));
}

#[test]
fn rm_of_those_spellings_is_judged_as_rm_of_the_path() {
    for command in [
        "rm -rf '//?/C:/Users/someone'",
        "rm -rf '\\\\?\\C:\\Users\\someone'",
        "rm -rf '//?/UNC/localhost/c$/Users/someone'",
        "rm -rf //localhost/c$/Users/someone",
        "rm -rf //127.0.0.1/c$/Users",
        "rm -rf '//[::1]/c$/Users/someone'",
        "rm -rf //WORKSTATION/c$/Users/someone",
        "rm -rf \"//$COMPUTERNAME/c$/Users/someone\"",
        "rm -rf //localhost/c$",
        "rm -rf 'C:/Users/someone.'",
        "rm -rf 'C:/Users/someone '",
        "rm -rf ~someone",
        "rm --recu ~",
        "rm --r C:/Users/someone",
        "rm --recursiv=x C:/",
    ] {
        denied(Shell::Bash, command);
    }
    for command in [
        "rm -rf D:/work/example-project.",
        "rm -rf '//?/D:/work/example-project'",
        "rm -rf //localhost/d$/work/example-project",
    ] {
        assert!(
            asks(Shell::Bash, command).contains("its whole folder"),
            "{command}"
        );
    }
    for command in [
        "rm -rf '//?/Volume{00000000-0000-0000-0000-000000000000}/x'",
        "rm -rf '//?/GLOBALROOT/Device/HarddiskVolume3/x'",
        "rm -rf ~-/x",
    ] {
        assert!(
            asks(Shell::Bash, command).contains("only known when the command runs"),
            "{command}"
        );
    }
    assert!(asks(Shell::Bash, "rm -rf ~other/x").contains("C:/Users/other/x"));
    assert!(asks(Shell::Bash, "rm --rec D:/work/other").contains("D:/work/other"));
    assert!(
        asks(
            Shell::PowerShell,
            "Remove-Item -Recurse '\\\\?\\D:\\work\\other'"
        )
        .contains("D:/work/other")
    );
    // Inside its own folder, as `rm -rf` there: nothing is asked.
    for command in [
        "rm -rf dist.",
        "rm -rf 'dist '",
        "rm --recu dist",
        "rm -rf '//?/D:/work/example-project/dist'",
        "rm -rf //localhost/d$/work/example-project/dist",
        "rm -rf ~+/dist",
        "rm -rf /mnt/d/work/example-project/dist",
    ] {
        goes(Shell::Bash, command);
    }
    // Where nobody can answer, the target that cannot be read is refused.
    let unread = guard(true, false)
        .check(Shell::Bash, "rm -rf '//?/Volume{0}/x'", &here)
        .unwrap();
    assert!(unread.deny, "{}", unread.reason);
}

#[test]
fn robocopy_and_rsync_take_what_their_destination_holds() {
    for command in [
        "robocopy D:/work/empty C:/Users/someone /MIR",
        "robocopy D:/work/empty C:/Users/someone //PURGE",
        "robocopy D:/work/empty C:/ /mir /R:1",
        "rsync -a --delete D:/work/empty/ C:/Users/someone/",
        "rsync -a --del empty/ /c/Users/someone",
        "rsync -av --delete-after -e ssh empty/ /c/",
    ] {
        denied(Shell::Bash, command);
    }
    for command in [
        "robocopy D:/work/empty D:/work/other /MIR",
        "robocopy D:/work/other D:/work/example-project/in /MOVE",
        "rsync -a --delete-excluded empty/ D:/work/other/",
        "rsync -a --remove-source-files D:/work/other/ out/",
    ] {
        assert!(
            asks(Shell::Bash, command).contains("D:/work/other/*"),
            "{command}"
        );
    }
    assert!(
        asks(Shell::PowerShell, "robocopy empty D:\\work\\other /MIR").contains("D:/work/other")
    );
    for command in [
        "robocopy src out /MIR",
        "robocopy src out /E /PURGE",
        "robocopy D:/work/other out /E",
        "robocopy D:/work/empty D:/work/other /E",
        "rsync -a --delete src/ out/",
        "rsync -a src/ D:/work/other/",
        "rsync -a --delete src/ host:/srv/x/",
        "rsync -a --delete src/ rsync://host/module/",
        "rsync --list-only D:/work/other",
    ] {
        goes(Shell::Bash, command);
    }
}

#[test]
fn git_clean_takes_what_its_worktree_holds() {
    for command in [
        "git -C D:/work/other clean -fdx",
        "cd D:/work/other && git clean -fd",
        "git --work-tree=D:/work/other clean -f",
        "GIT_WORK_TREE=D:/work/other git clean -fx",
    ] {
        assert!(
            asks(Shell::Bash, command).contains("D:/work/other/*"),
            "{command}"
        );
    }
    denied(Shell::Bash, "cd ~ && git clean -fdx");
    for command in [
        "git clean -fdx",
        "git clean -fd src",
        "git -C build clean -fdx",
        "cd src && git clean -f",
        "git -C D:/work/other clean -n",
        "git -C D:/work/other clean -fdn",
        "git -C D:/work/other clean --dry-run",
        "git -C D:/work/other status",
    ] {
        goes(Shell::Bash, command);
    }
    asks(Shell::PowerShell, "git -C D:\\work\\other clean -fdx");
}

#[test]
fn wsl_runs_its_command_where_mnt_is_the_windows_drive() {
    for command in [
        "wsl rm -rf /mnt/c/Users/someone",
        "wsl -e rm -rf /mnt/c/Users/someone",
        "wsl.exe -- rm -rf /mnt/c/",
        "wsl -d Ubuntu -u root rm -rf /mnt/c",
        "bash.exe -c \"rm -rf /mnt/c/Users/someone\"",
    ] {
        denied(Shell::Bash, command);
    }
    assert!(asks(Shell::Bash, "wsl rm -rf /mnt/d/work/other").contains("D:/work/other"));
    assert!(asks(Shell::PowerShell, "wsl -e rm -rf /mnt/d/work/other").contains("D:/work/other"));
    for command in [
        "wsl ls -la /mnt/c",
        "wsl rm -rf dist",
        "wsl -e rm -rf /mnt/d/work/example-project/dist",
        "wsl --list --verbose",
        "wsl --cd /mnt/d/work/example-project rm -rf dist",
    ] {
        goes(Shell::Bash, command);
    }
    asks(Shell::Bash, "wsl --cd /mnt/d/work/other rm -rf dist");
}

#[test]
fn tools_that_delete_are_judged_directly_and_through_package_runners() {
    for command in [
        "rimraf C:/Users/someone",
        "npx rimraf C:/Users/someone",
        "npx -y rimraf@5 C:/",
        "npx --package rimraf rimraf C:/Users",
        "pnpm dlx rimraf C:/Users/someone",
        "pnpm exec rimraf C:/Users/someone",
        "pnpm rimraf C:/Users/someone",
        "bunx del-cli C:/Users/someone",
        "bun x rimraf C:/Users/someone",
        "yarn dlx rimraf /c/Users/someone",
        "yarn rimraf C:/Users/someone",
        "npm exec -- rimraf C:/Users/someone",
        "npx.cmd rm-cli C:/Users/someone",
        "npx shx rm -rf C:/Users/someone",
        "shx rm -rf ~",
        "npx -c 'rm -rf ~'",
        "del C:/Users/someone",
    ] {
        denied(Shell::Bash, command);
    }
    assert!(asks(Shell::Bash, "npx rimraf D:/work/other").contains("D:/work/other"));
    assert!(
        asks(Shell::Bash, "pnpm -C D:/work/other exec rimraf dist").contains("D:/work/other/dist")
    );
    asks(Shell::PowerShell, "npx rimraf D:\\work\\other");
    for command in [
        "npx rimraf dist",
        "npx rimraf node_modules build",
        "pnpm exec rimraf dist",
        "rimraf ./out",
        "npx shx rm -rf dist",
        "npx tsc --noEmit",
        "npx eslint .",
        "pnpm install",
        "pnpm run build",
        "pnpm dlx create-vite app",
        "yarn dlx create-react-app app",
        "bunx tsc",
        "npm exec -- tsc",
        "del-cli --dry-run C:/Users/someone",
        "npx trash D:/work/other",
    ] {
        goes(Shell::Bash, command);
    }
}

#[test]
fn under_full_auto_inline_code_that_deletes_is_judged_by_the_path_it_names() {
    for (shell, command) in [
        (
            Shell::Bash,
            "node -e \"require('fs').rmSync(process.argv[1],{recursive:true})\" D:/work/other",
        ),
        (
            Shell::Bash,
            "node -e \"const {rmSync} = require('fs'); rmSync(p)\"",
        ),
        (
            Shell::Bash,
            "node -e \"fs.rmSync(`${dir}/x`, {recursive: true})\"",
        ),
        (Shell::Bash, "node --eval=\"fs.unlinkSync('a' + b)\""),
        (
            Shell::Bash,
            "python -c \"import shutil,sys; shutil.rmtree(sys.argv[1])\" D:/x",
        ),
        (
            Shell::Bash,
            "python3 -u -c \"import os; os.remove(f'{d}/x')\"",
        ),
        (
            Shell::Bash,
            "py -c \"from pathlib import Path; Path('x').unlink()\"",
        ),
        (Shell::Bash, "perl -MFile::Path -e 'rmtree($ARGV[0])' D:/x"),
        (Shell::Bash, "perl -le 'unlink glob(\"*\")'"),
        (
            Shell::Bash,
            "ruby -rfileutils -e 'FileUtils.rm_rf(ARGV[0])' D:/x",
        ),
        (Shell::Bash, "deno eval \"Deno.removeSync(Deno.args[0])\""),
        (Shell::PowerShell, "[IO.Directory]::Delete($p, $true)"),
        (Shell::PowerShell, "$d = Get-Item x; $d.Delete($true)"),
        (
            Shell::PowerShell,
            "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'DeleteAllContents')",
        ),
        (
            Shell::Bash,
            "powershell -Command \"(Get-Item $p).Delete()\"",
        ),
        (
            Shell::Bash,
            "powershell -EncodedCommand RwBlAHQALQBDAGgAaQBsAGQASQB0AGUAbQA=",
        ),
        (
            Shell::Bash,
            "pwsh -enc RwBlAHQALQBDAGgAaQBsAGQASQB0AGUAbQA=",
        ),
        (
            Shell::PowerShell,
            "powershell -e RwBlAHQALQBDAGgAaQBsAGQASQB0AGUAbQA=",
        ),
    ] {
        full_refused(shell, command);
    }
    // A path written out is judged as `rm -rf` of it: inside the folder it goes, outside it is let through and written
    // down, a home or a root is refused.
    full_passes(
        Shell::Bash,
        "node -e \"require('fs').rmSync('D:/work/other',{recursive:true})\"",
        "D:/work/other",
    );
    full_passes(
        Shell::Bash,
        "python -c \"import shutil; shutil.rmtree(r'D:\\work\\other')\"",
        "D:/work/other",
    );
    full_passes(
        Shell::Bash,
        "ruby -e \"require 'fileutils'; FileUtils.rm_rf 'D:/work/other'\"",
        "D:/work/other",
    );
    full_passes(
        Shell::PowerShell,
        "[IO.Directory]::Delete('D:\\work\\other', $true)",
        "D:/work/other",
    );
    full_refused(
        Shell::Bash,
        "python -c \"import shutil; shutil.rmtree('C:/Users/someone')\"",
    );
    for command in [
        "node -e \"require('fs').rmSync('dist',{recursive:true,force:true})\"",
        "python -c \"import shutil; shutil.rmtree('build')\"",
        "node -e \"console.log(1)\"",
        "python -c \"print(1)\"",
        "python -m pytest",
        "node scripts/build.js",
        "perl -e 'print 1'",
        "ruby -e 'puts 1'",
        "grep -rn rmSync src",
        "powershell -Command \"Get-ChildItem\"",
    ] {
        let (verdict, passed) = full(Shell::Bash, command);
        assert!(
            verdict.is_none() && passed.is_empty(),
            "{command}: {verdict:?}"
        );
    }
    // Where Full auto does not apply, inline code is not read.
    goes(
        Shell::Bash,
        "node -e \"require('fs').rmSync(process.argv[1],{recursive:true})\" D:/work/other",
    );
}

/// Other spellings of this PC as a share's host: an address in hex, octal or one number, WebDAV's `@SSL` and port, the
/// PC's name with its domain. The home folder through them is refused as the home folder.
#[test]
fn this_pc_by_any_address_or_name_is_this_pc() {
    for host in [
        "0x7f.1",
        "0177.0.0.1",
        "2130706433",
        "127.1",
        "127.0.0.1@SSL",
        "127.0.0.1@SSL@443",
        "localhost@8080",
        "workstation.example.local",
    ] {
        denied(Shell::Bash, &format!("rm -rf '//{host}/c$/Users/someone'"));
    }
    // Another host is no drive of this PC's.
    assert_eq!(
        super::spellings::ipv4_of_test("10.0.0.1"),
        Some(0x0a00_0001)
    );
    assert_eq!(super::spellings::ipv4_of_test("0x7f.1"), Some(0x7f00_0001));
    assert_eq!(super::spellings::ipv4_of_test("256.1.1.1"), None);
    assert_eq!(super::spellings::ipv4_of_test("server"), None);
}
