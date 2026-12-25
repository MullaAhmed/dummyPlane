//! The words of a shell command, as the guard reads them: a statement at a time, with the
//! quotes and escapes taken off as the shell does (an unquoted `\t` is `t` in Bash), the
//! redirections and comments left out, and what a `$( )`, a backtick pair or a PowerShell
//! `( )` holds read as statements of its own, before the one that holds it. A PowerShell
//! here-string and block comment are read whole, so a quote in one ends nothing.

use super::Shell;

/// A script as `agents::workplace` follows it: the commands in the order they run, without the words that run them
/// (`sudo`, `timeout 5`, `VAR=x`).
pub(in crate::agents) enum Step {
    /// A Bash shell of its own starts, and ends: a `cd` in it ends with it.
    Enter,
    Leave,
    Run {
        /// No folder, no `.exe`, lower case; empty for a statement of redirections or assignments alone.
        name: String,
        args: Vec<String>,
        /// The files its redirections name.
        files: Vec<String>,
    },
}

/// The steps of a command given to PowerShell, or to Bash.
pub(in crate::agents) fn steps(powershell: bool, command: &str) -> Vec<Step> {
    let shell = if powershell {
        Shell::PowerShell
    } else {
        Shell::Bash
    };
    statements(shell, command)
        .into_iter()
        .filter_map(|statement| match statement.words.first() {
            Some(word) if word == ENTER => Some(Step::Enter),
            Some(word) if word == LEAVE => Some(Step::Leave),
            Some(word) if word == OPEN || word == CLOSE => None,
            _ => {
                let at = command_at(shell, &statement.words).unwrap_or(statement.words.len());
                let mut words = statement.words.into_iter().skip(at);
                Some(Step::Run {
                    name: words
                        .next()
                        .map_or_else(String::new, |word| command_name(&word)),
                    args: words.collect(),
                    files: statement.files,
                })
            }
        })
        .collect()
}

/// How deep `$( )` inside `$( )` is read; deeper, its parenthesis ends the statement.
const MAX_NEST: u8 = 4;

/// One command of a script: its words, and whether a pipe fed it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Statement {
    pub words: Vec<String>,
    /// The statement before it ended with a `|`: its output is this one's input.
    pub piped: bool,
    /// A heredoc or a here-string is its input.
    pub text_in: bool,
    /// A file is its input (`< x.sql`), not the terminal by its name.
    pub file_in: bool,
    /// The files its redirections name.
    pub files: Vec<String>,
}

/// The words of the marks that stand where a Bash shell of its own starts and ends.
pub(super) const ENTER: &str = "\u{1}(";
pub(super) const LEAVE: &str = "\u{1})";
/// Those where a PowerShell block does: what is piped on after one comes from before it.
pub(super) const OPEN: &str = "\u{1}{";
pub(super) const CLOSE: &str = "\u{1}}";

impl Statement {
    fn mark(word: &str) -> Self {
        Statement {
            words: vec![word.to_string()],
            piped: false,
            text_in: false,
            file_in: false,
            files: Vec::new(),
        }
    }
}

/// The closing marks a text was found not to have from some point on: none stands later either, so no other
/// opener is searched to the end again, and a command of nothing but openers is still read in one pass.
#[derive(Default)]
struct NoEnd {
    single: bool,
    double: bool,
    comment: bool,
}

/// The statements of `command`, in the order they run.
pub(super) fn statements(shell: Shell, command: &str) -> Vec<Statement> {
    statements_in(shell, command, 0)
}

// The last `end_statement!` resets what is never read again.
#[allow(unused_assignments)]
fn statements_in(shell: Shell, command: &str, nest: u8) -> Vec<Statement> {
    let stripped;
    // Once, on the script as it was given: what stands in a `$( )` of it has had its bodies taken out already.
    let command = if shell == Shell::Bash && nest == 0 {
        stripped = without_heredocs(command, 0);
        stripped.as_str()
    } else {
        command
    };
    let mut statements: Vec<Statement> = Vec::new();
    let mut words: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut in_word = false;
    // The word after a redirection is a file, not an argument.
    let mut skip = false;
    // What the words in progress hold between `$( )`, backticks or parentheses: read before them.
    let mut inner: Vec<String> = Vec::new();
    // The statement being read was fed by a pipe.
    let mut piped = false;
    let mut text_in = false;
    let mut file_in = false;
    // The redirection being read hands the command a file.
    let mut reads = false;
    let mut files: Vec<String> = Vec::new();
    let mut no_end = NoEnd::default();
    let mut chars = command.chars().peekable();
    let (escape, backslash_escapes) = match shell {
        Shell::Bash => ('\\', true),
        Shell::PowerShell => ('`', false),
        Shell::Cmd => ('^', false),
    };
    // `nest` allows a group to be read as a script of its own.
    let groups = nest < MAX_NEST;
    macro_rules! end_word {
        () => {
            if in_word {
                let done = std::mem::take(&mut word);
                if std::mem::take(&mut skip) {
                    let typed = ["/dev/tty", "/dev/stdin", "con", "conin$"]
                        .iter()
                        .any(|name| done.eq_ignore_ascii_case(name));
                    file_in |= std::mem::take(&mut reads) && !typed;
                    files.push(done);
                } else {
                    words.push(done);
                }
                in_word = false;
            }
        };
    }
    macro_rules! end_statement {
        ($pipe:expr) => {
            end_word!();
            // A redirection's file does not stand past the statement: `read x < <(rm …)`.
            skip = false;
            reads = false;
            for script in inner.drain(..) {
                // Bash runs a substitution in a shell of its own: its `cd` ends with it.
                if shell == Shell::Bash {
                    statements.push(Statement::mark(ENTER));
                }
                statements.extend(statements_in(shell, &script, nest + 1));
                if shell == Shell::Bash {
                    statements.push(Statement::mark(LEAVE));
                }
            }
            if !words.is_empty() || !files.is_empty() {
                statements.push(Statement {
                    words: std::mem::take(&mut words),
                    piped,
                    text_in: std::mem::take(&mut text_in),
                    file_in: std::mem::take(&mut file_in),
                    files: std::mem::take(&mut files),
                });
                piped = $pipe;
            } else if $pipe {
                piped = true;
            }
        };
    }
    while let Some(c) = chars.next() {
        match c {
            '@' if shell == Shell::PowerShell => {
                in_word = true;
                match here_string(&mut chars, &mut no_end) {
                    Some((quote, body)) => {
                        // `@"` runs what its `$( )` hold.
                        if quote == '"' && groups {
                            inner.extend(substitutions(shell, &body));
                        }
                        word.push_str(&body);
                    }
                    None => word.push('@'),
                }
            }
            '<' if shell == Shell::PowerShell && block_comment(&mut chars, &mut no_end) => {
                end_word!();
            }
            // Bash's `$'it\'s'`: a quote a backslash escapes does not end it.
            '$' if shell == Shell::Bash && chars.peek() == Some(&'\'') => {
                chars.next();
                in_word = true;
                while let Some(q) = chars.next() {
                    match q {
                        '\'' => break,
                        '\\' => match chars.next() {
                            Some(next @ ('\'' | '\\')) => word.push(next),
                            Some(next) => {
                                word.push('\\');
                                word.push(next);
                            }
                            None => break,
                        },
                        q => word.push(q),
                    }
                }
            }
            '\'' if shell != Shell::Cmd => {
                in_word = true;
                while let Some(q) = chars.next() {
                    if q != '\'' {
                        word.push(q);
                    } else if shell == Shell::PowerShell && chars.peek() == Some(&'\'') {
                        chars.next();
                        word.push('\'');
                    } else {
                        break;
                    }
                }
            }
            '"' => {
                in_word = true;
                while let Some(q) = chars.next() {
                    match q {
                        '"' if shell == Shell::PowerShell && chars.peek() == Some(&'"') => {
                            chars.next();
                            word.push('"');
                        }
                        '"' => break,
                        '$' if groups && shell != Shell::Cmd && chars.peek() == Some(&'(') => {
                            chars.next();
                            let script = group(shell, &mut chars, &mut no_end);
                            word.push_str("$(");
                            word.push_str(&script);
                            word.push(')');
                            inner.push(script);
                        }
                        '`' if groups && shell == Shell::Bash => {
                            let script = until_backtick(&mut chars);
                            word.push('`');
                            word.push_str(&script);
                            word.push('`');
                            inner.push(script);
                        }
                        q if q == escape && shell != Shell::Cmd => match chars.peek().copied() {
                            Some('\n') => {
                                chars.next();
                            }
                            Some(next)
                                if !backslash_escapes || matches!(next, '$' | '`' | '"' | '\\') =>
                            {
                                chars.next();
                                // A backtick before `$` keeps the dollar literal in PowerShell.
                                word.push(next);
                            }
                            _ => word.push(q),
                        },
                        q => word.push(q),
                    }
                }
            }
            '$' if groups && shell != Shell::Cmd && chars.peek() == Some(&'(') => {
                chars.next();
                in_word = true;
                let script = group(shell, &mut chars, &mut no_end);
                word.push_str("$(");
                word.push_str(&script);
                word.push(')');
                inner.push(script);
            }
            // PowerShell's `${name}` is a variable, no block of its own; one that never ends is read as before.
            '$' if shell == Shell::PowerShell
                && chars.peek() == Some(&'{')
                && chars.clone().take_while(|c| *c != '\n').any(|c| c == '}') =>
            {
                in_word = true;
                word.push('$');
                for q in chars.by_ref() {
                    word.push(q);
                    if q == '}' {
                        break;
                    }
                }
            }
            // PowerShell's parentheses group an argument (`-Path (Join-Path $a b)`); they do not end a statement.
            '(' if groups && shell == Shell::PowerShell => {
                in_word = true;
                let script = group(shell, &mut chars, &mut no_end);
                word.push('(');
                word.push_str(&script);
                word.push(')');
                inner.push(script);
            }
            '`' if groups && shell == Shell::Bash => {
                in_word = true;
                let script = until_backtick(&mut chars);
                word.push('`');
                word.push_str(&script);
                word.push('`');
                inner.push(script);
            }
            c if c == escape => match chars.next() {
                Some('\n') | None => {}
                Some(next) => {
                    in_word = true;
                    word.push(next);
                }
            },
            '#' if !in_word && shell != Shell::Cmd => {
                for q in chars.by_ref() {
                    if q == '\n' {
                        break;
                    }
                }
                end_statement!(false);
            }
            '>' | '<' => {
                // A file descriptor before the operator is not a word.
                if in_word && !word.is_empty() && word.chars().all(|d| d.is_ascii_digit()) {
                    word.clear();
                    in_word = false;
                } else {
                    end_word!();
                }
                // `<<` and `<<<` hand the command its input.
                text_in |= c == '<' && shell == Shell::Bash && chars.peek() == Some(&'<');
                // PowerShell knows no `<` at all, a heredoc's neither.
                reads = c == '<'
                    && (shell == Shell::PowerShell
                        || !matches!(chars.peek(), Some('<' | '>' | '&' | '(')));
                while matches!(chars.peek(), Some('>' | '<')) {
                    chars.next();
                }
                if matches!(chars.peek(), Some('&' | '|')) {
                    chars.next();
                }
                skip = true;
            }
            '|' => {
                // `||` is a choice, `|&` and `|` a pipe.
                let pipe = match chars.peek() {
                    Some('|') => {
                        chars.next();
                        false
                    }
                    Some('&') => {
                        chars.next();
                        true
                    }
                    _ => true,
                };
                end_statement!(pipe);
            }
            ';' if shell == Shell::Cmd => {
                in_word = true;
                word.push(';');
            }
            '(' | ')' if shell == Shell::Bash => {
                end_statement!(false);
                statements.push(Statement::mark(if c == '(' { ENTER } else { LEAVE }));
            }
            '\n' | ';' | '&' | '(' | ')' => {
                end_statement!(false);
            }
            '{' | '}' if shell == Shell::PowerShell => {
                end_statement!(false);
                statements.push(Statement::mark(if c == '{' { OPEN } else { CLOSE }));
            }
            c if c.is_whitespace() => {
                end_word!();
            }
            c => {
                in_word = true;
                word.push(c);
            }
        }
    }
    end_statement!(false);
    statements
}

/// The text of a PowerShell here-string whose `@` was just read, and its quote: `@'` or `@"` last on its
/// line, up to a line that starts with `'@` or `"@`. `None`, nothing taken, when this is not one or it never ends.
fn here_string(
    chars: &mut std::iter::Peekable<std::str::Chars>,
    no_end: &mut NoEnd,
) -> Option<(char, String)> {
    let mut look = chars.clone();
    let quote = look.next().filter(|c| matches!(c, '\'' | '"'))?;
    let endless = if quote == '"' {
        &mut no_end.double
    } else {
        &mut no_end.single
    };
    if *endless {
        return None;
    }
    loop {
        match look.next()? {
            '\n' => break,
            c if c.is_whitespace() => {}
            _ => return None,
        }
    }
    let mut body = String::new();
    loop {
        let mut end = look.clone();
        if end.next() == Some(quote) && end.next() == Some('@') {
            *chars = end;
            // The last line break belongs to the closing mark.
            let kept = body.trim_end_matches(['\r', '\n']).len();
            body.truncate(kept);
            return Some((quote, body));
        }
        loop {
            let Some(c) = look.next() else {
                *endless = true;
                return None;
            };
            body.push(c);
            if c == '\n' {
                break;
            }
        }
    }
}

/// Takes PowerShell's `<# … #>` whose `<` was just read; false, nothing taken, when this is not one or it never ends.
fn block_comment(chars: &mut std::iter::Peekable<std::str::Chars>, no_end: &mut NoEnd) -> bool {
    let mut look = chars.clone();
    if no_end.comment || look.next() != Some('#') {
        return false;
    }
    let mut last = ' ';
    let closed = look
        .by_ref()
        .any(|c| std::mem::replace(&mut last, c) == '#' && c == '>');
    if closed {
        *chars = look;
    } else {
        no_end.comment = true;
    }
    closed
}

/// The scripts of the `$( )` (in Bash, the backtick pairs too) a text that is expanded holds.
fn substitutions(shell: Shell, text: &str) -> Vec<String> {
    let escape = if shell == Shell::Bash { '\\' } else { '`' };
    let mut chars = text.chars().peekable();
    let mut found = Vec::new();
    let mut no_end = NoEnd::default();
    while let Some(c) = chars.next() {
        if c == escape {
            chars.next();
        } else if c == '$' && chars.peek() == Some(&'(') {
            chars.next();
            found.push(group(shell, &mut chars, &mut no_end));
        } else if c == '`' && shell == Shell::Bash {
            found.push(until_backtick(&mut chars));
        }
    }
    found
}

/// What a statement does to the `case`s open where it stands (Bash): 1 opens one, -1 closes one. The `)` that ends a
/// pattern of an open one closes no shell of its own.
pub(super) fn case_turn(words: &[String]) -> isize {
    let mut words = words.iter().map(String::as_str).skip_while(|word| {
        matches!(
            *word,
            "if" | "then" | "else" | "elif" | "do" | "while" | "until" | "!" | "{" | "}" | "time"
        )
    });
    match words.next() {
        // `case x in esac` is closed where it opens.
        Some("case") => isize::from(words.last() != Some("esac")),
        Some("esac") => -1,
        _ => 0,
    }
}

/// What a `(` opened, up to its matching `)`, which is taken off: quotes hide a parenthesis, and in Bash the `)` that
/// ends a `case`'s pattern closes nothing.
fn group(
    shell: Shell,
    chars: &mut std::iter::Peekable<std::str::Chars>,
    no_end: &mut NoEnd,
) -> String {
    let mut out = String::new();
    // Per `(` still open, the `case`s in it that have no `esac` yet.
    let mut open = vec![0isize];
    // The statement being read, for those words: a quoted one is neither, nor what a comment holds.
    let mut words: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut comment = false;
    while let Some(c) = chars.next() {
        if shell == Shell::Bash {
            comment = c != '\n' && (comment || (c == '#' && word.is_empty()));
            let ends = !comment && matches!(c, '\n' | ';' | '&' | '|' | '(' | ')');
            if ends || c.is_whitespace() {
                if !word.is_empty() {
                    words.push(std::mem::take(&mut word));
                }
            } else if !comment {
                word.push(c);
            }
            if ends {
                if let Some(cases) = open.last_mut() {
                    *cases = (*cases + case_turn(&words)).max(0);
                }
                words.clear();
            }
        }
        match c {
            // A here-string is copied whole: its quotes and parentheses close nothing.
            '@' if shell == Shell::PowerShell => {
                if let Some((quote, body)) = here_string(chars, no_end) {
                    out.push_str(&format!("@{quote}\n{body}\n{quote}@"));
                    continue;
                }
            }
            '(' => open.push(0),
            // With a `case` open it ends a pattern.
            ')' if open.last() == Some(&0) => {
                open.pop();
                if open.is_empty() {
                    break;
                }
            }
            '\'' | '"' => {
                out.push(c);
                for q in chars.by_ref() {
                    out.push(q);
                    if q == c {
                        break;
                    }
                }
                continue;
            }
            _ => {}
        }
        out.push(c);
    }
    out
}

/// What a backtick opened, up to the one that closes it.
fn until_backtick(chars: &mut std::iter::Peekable<std::str::Chars>) -> String {
    let mut out = String::new();
    while let Some(c) = chars.next() {
        match c {
            '`' => break,
            '\\' => {
                out.push(c);
                if let Some(next) = chars.next() {
                    out.push(next);
                }
            }
            _ => out.push(c),
        }
    }
    out
}

/// A heredoc's body is text for its command (a script being written), not commands to run, and it is left out of
/// the script: nothing in it can end a quote or a parenthesis of what follows. A shell that reads it is asked about
/// (`reads_commands`). The `$( )` of a body whose delimiter is not quoted run all the same, each in a shell of its
/// own. A body that never ends takes the rest, as Bash reads it.
fn without_heredocs(command: &str, depth: u8) -> String {
    // No `<<`, no heredoc: the text is not walked a second time, which the hook's budget does not count.
    if !command.contains("<<") {
        return command.replace("\r\n", "\n");
    }
    let mut out = String::with_capacity(command.len());
    let mut open = Vec::new();
    let mut lines = command.lines();
    while let Some(line) = lines.next() {
        out.push_str(line);
        out.push('\n');
        for (delimiter, quoted) in heredocs(line, &mut open) {
            let mut body = String::new();
            for text in lines.by_ref() {
                if text.trim() == delimiter {
                    break;
                }
                if !quoted {
                    body.push_str(text);
                    body.push('\n');
                }
            }
            for script in substitutions(Shell::Bash, &body) {
                let script = if depth < MAX_NEST {
                    without_heredocs(&script, depth + 1)
                } else {
                    script
                };
                out.push_str("(\n");
                out.push_str(&script);
                out.push_str("\n)\n");
            }
        }
    }
    out
}

/// What the reader of heredocs stands in, from one line to the next: only in code does `<<` open one.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Within {
    /// `( )`, `$( )`.
    Parens,
    Backticks,
    /// `(( ))`, `$(( ))`: a `<<` there is a shift.
    Sum,
    /// A parenthesis inside a sum.
    Term,
    Single,
    /// `$'…'`.
    Ansi,
    Double,
}

/// The heredocs a line opens, each with the word that ends it and whether that word is quoted. `open` carries the
/// quotes and parentheses still open from the lines before. What this misreads is left in, to be read as commands.
fn heredocs(line: &str, open: &mut Vec<Within>) -> Vec<(String, bool)> {
    let mut found = Vec::new();
    let mut chars = line.chars().peekable();
    // A `#` starts a comment only where a word starts.
    let mut word_starts = true;
    while let Some(c) = chars.next() {
        let starts = std::mem::replace(
            &mut word_starts,
            c.is_whitespace() || matches!(c, ';' | '|' | '&' | '(' | ')'),
        );
        let within = open.last().copied();
        match within {
            Some(Within::Single) => {
                if c == '\'' {
                    open.pop();
                }
            }
            Some(Within::Ansi) => match c {
                '\\' => {
                    chars.next();
                }
                '\'' => {
                    open.pop();
                }
                _ => {}
            },
            Some(Within::Double) => match c {
                '\\' => {
                    chars.next();
                }
                '"' => {
                    open.pop();
                }
                '`' => open.push(Within::Backticks),
                '$' if chars.next_if_eq(&'(').is_some() => {
                    let sum = chars.next_if_eq(&'(').is_some();
                    open.push(if sum { Within::Sum } else { Within::Parens });
                    word_starts = true;
                }
                _ => {}
            },
            Some(Within::Sum | Within::Term) => match c {
                '(' => open.push(Within::Term),
                ')' if within == Some(Within::Term) => {
                    open.pop();
                }
                ')' if chars.next_if_eq(&')').is_some() => {
                    open.pop();
                }
                _ => {}
            },
            Some(Within::Parens | Within::Backticks) | None => match c {
                '\\' => {
                    chars.next();
                    word_starts = false;
                }
                '\'' => open.push(Within::Single),
                '"' => open.push(Within::Double),
                '$' if chars.next_if_eq(&'\'').is_some() => open.push(Within::Ansi),
                '#' if starts => break,
                '(' if chars.next_if_eq(&'(').is_some() => open.push(Within::Sum),
                '(' => open.push(Within::Parens),
                ')' if within == Some(Within::Parens) => {
                    open.pop();
                }
                '`' if within == Some(Within::Backticks) => {
                    open.pop();
                }
                '`' => open.push(Within::Backticks),
                '<' if chars.next_if_eq(&'<').is_some() => {
                    // `<<<` is a here-string.
                    if chars.next_if_eq(&'<').is_none()
                        && let Some(heredoc) = heredoc_word(&mut chars)
                    {
                        found.push(heredoc);
                    }
                }
                _ => {}
            },
        }
    }
    found
}

/// The word after `<<` or `<<-`, its quotes taken off; none for a number (`let x=1<<2`).
fn heredoc_word(chars: &mut std::iter::Peekable<std::str::Chars>) -> Option<(String, bool)> {
    chars.next_if_eq(&'-');
    while chars.next_if(|c| *c == ' ' || *c == '\t').is_some() {}
    let mut name = String::new();
    let mut quoted = false;
    while let Some(c) = chars.next_if(|c| !c.is_whitespace() && !";|&<>()".contains(*c)) {
        match c {
            '\'' | '"' => {
                quoted = true;
                name.extend(chars.by_ref().take_while(|q| *q != c));
            }
            '\\' => {
                quoted = true;
                name.extend(chars.next());
            }
            c => name.push(c),
        }
    }
    let number = name.starts_with(|c: char| c.is_ascii_digit());
    (!name.is_empty() && !number).then_some((name, quoted))
}

/// Whether `word` is `NAME=value` as Bash reads an assignment.
pub(super) fn assignment(word: &str) -> Option<(&str, &str)> {
    let (name, value) = word.split_once('=')?;
    let name = name.strip_suffix('+').unwrap_or(name);
    (name.chars().next().is_some_and(|c| !c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
    .then_some((name, value))
}

/// Words that run what follows: assignments, `sudo`, keywords. The index of the command itself.
pub(super) fn command_at(shell: Shell, words: &[String]) -> Option<usize> {
    match shell {
        Shell::Bash => bash_command_at(words),
        Shell::PowerShell => (!words.is_empty()).then_some(0),
        Shell::Cmd => cmd_command_at(words),
    }
}

fn bash_command_at(words: &[String]) -> Option<usize> {
    // The wrapper being read (`sudo`, `timeout`), and what it takes after its flags: `timeout 5`.
    let mut wrapper = String::new();
    let mut owed = 0usize;
    let mut at = 0;
    while at < words.len() {
        let word = &words[at];
        at += 1;
        let name = command_name(word);
        let keyword = matches!(
            word.as_str(),
            "if" | "then" | "else" | "elif" | "do" | "while" | "until" | "!" | "{"
        );
        if assignment(word).is_some() || keyword {
            wrapper.clear();
            owed = 0;
        } else if wrapper.is_empty() && is_wrapper(&name) {
            owed = usize::from(name == "timeout");
            wrapper = name;
        } else if !wrapper.is_empty() && word.starts_with('-') {
            // sudo -n, env -i; `sudo -u root`, `nice -n 5` and `timeout -s KILL 5` take a value.
            if takes_value(&wrapper, word) {
                at += 1;
            }
        } else if !wrapper.is_empty() && owed > 0 {
            owed -= 1;
        } else if !wrapper.is_empty() && is_wrapper(&name) {
            // sudo env rm, nohup nice rm
            owed = usize::from(name == "timeout");
            wrapper = name;
        } else {
            return Some(at - 1);
        }
    }
    None
}

/// Commands that run the command that follows them.
fn is_wrapper(name: &str) -> bool {
    matches!(
        name,
        "sudo"
            | "doas"
            | "command"
            | "builtin"
            | "exec"
            | "time"
            | "nohup"
            | "nice"
            | "env"
            | "setsid"
            | "stdbuf"
            | "busybox"
            | "winpty"
            | "timeout"
    )
}

/// The flags of a wrapper that are followed by their value.
fn takes_value(wrapper: &str, flag: &str) -> bool {
    match wrapper {
        "nice" => flag == "-n",
        "timeout" => matches!(flag, "-s" | "-k"),
        "sudo" | "doas" => matches!(flag, "-u" | "-g" | "-C" | "-D" | "-h" | "-p" | "-r" | "-t"),
        "env" => matches!(flag, "-u" | "-C"),
        _ => false,
    }
}

/// `cmd`'s own prefixes: `@`, `call`, `do`, `else`, and the test of an `if`.
fn cmd_command_at(words: &[String]) -> Option<usize> {
    let mut at = 0;
    while at < words.len() {
        let word = words[at].trim_start_matches('@').to_ascii_lowercase();
        at += 1;
        match word.as_str() {
            "" | "call" | "do" | "else" => {}
            "if" => {
                while words
                    .get(at)
                    .is_some_and(|w| w.eq_ignore_ascii_case("/i") || w.eq_ignore_ascii_case("not"))
                {
                    at += 1;
                }
                let test = words.get(at).map(|w| w.to_ascii_lowercase());
                at += match test.as_deref() {
                    Some("exist" | "defined" | "errorlevel" | "cmdextversion") => 2,
                    Some(t) if t.contains("==") => 1,
                    _ => 3,
                };
            }
            _ => return Some(at - 1),
        }
    }
    None
}

/// The name of a command: no folder, no `.exe`, lower case.
pub(super) fn command_name(word: &str) -> String {
    let name = word.rsplit(['/', '\\']).next().unwrap_or(word);
    let name = name.trim_start_matches('@').to_ascii_lowercase();
    name.strip_suffix(".exe")
        .map(str::to_string)
        .unwrap_or(name)
}
