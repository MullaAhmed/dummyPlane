//! The other spellings Windows has for one path, read as the path they name: a verbatim or device prefix (`\\?\C:\x`,
//! `\\.\C:\x`, `\??\C:\x`), a UNC path through one (`\\?\UNC\host\share\x`), and the administrative share of a drive of
//! this PC (`\\localhost\c$\x`, `\\127.0.0.1\c$`, `\\[::1]\c$`, `\\<COMPUTERNAME>\c$`), which are `C:\x`. A prefixed
//! path that names no drive (`\\?\Volume{…}\x`, `\\?\GLOBALROOT\…`, a device) cannot be read for sure: it is judged as a
//! target that cannot be worked out.

/// `text`, its separators already `/`, as the drive path it names. `None` for a prefixed path that names no drive.
/// `computer` is this PC's name.
pub(super) fn normal(text: &str, computer: Option<&str>) -> Option<String> {
    let prefixed = ["//?/", "//./", "/??/"]
        .iter()
        .find_map(|prefix| strip_ci(text, prefix));
    let text = match prefixed {
        None => text.to_string(),
        Some(rest) if is_drive(rest) => rest.to_string(),
        Some(rest) => format!("//{}", strip_ci(rest, "UNC/")?),
    };
    Some(admin_share(&text, computer).unwrap_or(text))
}

/// Whether `text` starts with a drive's letter and colon, alone or followed by `/`.
fn is_drive(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() >= 2
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes.len() == 2 || bytes[2] == b'/')
}

/// `text` without `prefix`, whatever its case.
fn strip_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let head = text.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| &text[prefix.len()..])
}

/// `//<this PC>/<d>$/x` as `D:/x`.
fn admin_share(text: &str, computer: Option<&str>) -> Option<String> {
    let after = text.strip_prefix("//")?;
    let (host, tail) = after.split_once('/')?;
    if !this_pc(host, computer) {
        return None;
    }
    let (share, rest) = tail.split_once('/').unwrap_or((tail, ""));
    let bytes = share.as_bytes();
    (bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b'$').then(|| {
        format!(
            "{}:/{}",
            (bytes[0] as char).to_ascii_uppercase(),
            rest.trim_start_matches('/')
        )
    })
}

/// Whether a UNC host names this PC: its loopback names and addresses, its own name, or the variable that holds it.
fn this_pc(host: &str, computer: Option<&str>) -> bool {
    let host = host.to_ascii_lowercase();
    // WebDAV's `@SSL` and `@<port>` after the host name the same host.
    let mut host = host.as_str();
    while let Some((before, after)) = host.rsplit_once('@') {
        if after == "ssl" || (!after.is_empty() && after.bytes().all(|b| b.is_ascii_digit())) {
            host = before;
        } else {
            break;
        }
    }
    let host = host.strip_suffix('.').unwrap_or(host);
    let loopback_v4 = host
        .strip_prefix("127.")
        .is_some_and(|rest| rest.split('.').count() == 3 && rest.split('.').all(is_octet))
        || ipv4(host).is_some_and(|address| address >> 24 == 127);
    // This PC's name, also with its domain after it.
    let first = host.split('.').next().unwrap_or(host);
    loopback_v4
        || computer.is_some_and(|name| !name.is_empty() && first == name.to_ascii_lowercase())
        || matches!(
            host,
            "localhost"
                | "."
                | "[::1]"
                | "::1"
                | "0--1.ipv6-literal.net"
                | "[::ffff:127.0.0.1]"
                | "$computername"
                | "${computername}"
                | "%computername%"
                | "$env:computername"
                | "${env:computername}"
        )
}

/// An IPv4 address as Windows reads one in a host: one to four numbers, each decimal, hex (`0x7f`) or octal (`0177`),
/// the last filling what is left (`127.1`, `0x7f.1`, `2130706433`).
fn ipv4(host: &str) -> Option<u32> {
    let parts: Vec<&str> = host.split('.').collect();
    if parts.is_empty() || parts.len() > 4 {
        return None;
    }
    let number = |part: &str| -> Option<u64> {
        if let Some(hex) = part.strip_prefix("0x") {
            u64::from_str_radix(hex, 16).ok()
        } else if part.len() > 1 && part.starts_with('0') {
            u64::from_str_radix(&part[1..], 8).ok()
        } else if !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()) {
            part.parse().ok()
        } else {
            None
        }
    };
    let numbers: Vec<u64> = parts
        .iter()
        .map(|part| number(part))
        .collect::<Option<_>>()?;
    let (last, head) = numbers.split_last()?;
    let mut value: u64 = 0;
    for (at, part) in head.iter().enumerate() {
        if *part > 255 {
            return None;
        }
        value |= part << (24 - 8 * at);
    }
    let room = 32 - 8 * head.len() as u32;
    if room < 64 && *last >= 1u64 << room {
        return None;
    }
    u32::try_from(value | last).ok()
}

fn is_octet(part: &str) -> bool {
    !part.is_empty() && part.len() <= 3 && part.bytes().all(|b| b.is_ascii_digit())
}

/// A part of a Windows path as Windows reads it: without the dots and spaces that end it. `..` and `.` keep their
/// meaning (also with spaces after them); a part of only dots and spaces is no name (`None`).
pub(super) fn part_name(part: &str) -> Option<&str> {
    let spaced = part.trim_end_matches(' ');
    if spaced == ".." {
        return Some("..");
    }
    let name = part.trim_end_matches(['.', ' ']);
    (!name.is_empty()).then_some(name)
}

/// The home folder of `~name`: beside the user's own (`C:/Users/name` for `C:/Users/me`). `None` for a name that is
/// none (`~1`, `~+2`: the folders of `pushd`), or a home with no folder above it.
pub(super) fn user_home(home: &str, name: &str) -> Option<String> {
    let valid = !name.is_empty()
        && !name.bytes().all(|b| b.is_ascii_digit())
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
        && !name.starts_with(['-', '.']);
    let (above, _) = home.rsplit_once('/')?;
    (valid && !above.is_empty()).then(|| format!("{above}/{name}"))
}

#[cfg(test)]
pub(super) fn ipv4_of_test(host: &str) -> Option<u32> {
    ipv4(host)
}
