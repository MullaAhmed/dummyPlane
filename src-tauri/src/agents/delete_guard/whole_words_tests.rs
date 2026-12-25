//! The one rule of Full auto that was made narrower (2026-12-25), apart from the tests that hold every command of theirs
//! to be judged no looser than before (`full_auto_tests`): text fed to a command, or a command with a substitution, was
//! refused wherever it held the letters `git`, or `gh ` at the end of any word.

use super::full_auto_tests::{full, refused, went};

/// Text that only holds the letters of git or gh names neither: a search, a word of prose.
#[test]
fn only_whole_words_name_git_or_gh_in_what_is_fed_or_substituted() {
    for command in [
        "echo $(ls src | grep -c gitignore)",
        "grep -rn \"$(echo digit)\" src",
        "cat <<'E' > notes.md\nthough it is high enough\nE",
        "F=$(grep -l 'legitimate' a.txt); echo \"$F\"",
    ] {
        went(full(command), command);
    }
    for command in [
        "echo \"$(git push --force)\"",
        "cat <<'E' | bash\ngit push --force\nE",
        "bash <<'E'\ngh repo delete o/r\nE",
        "printf 'x\\ngit push -f' | bash",
        "echo $(${x:-git} push -f)",
        "echo $(/usr/bin/git push -f)",
        "echo $(git.exe push -f)",
        "echo $(\"git\" push -f)",
        "echo $(\\git push -f)",
        "echo $(${IFS}git push -f)",
    ] {
        refused(full(command));
    }
}
