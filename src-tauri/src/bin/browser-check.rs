// No console, however it is started: what it writes goes to its log file (`browser::check::invisible`).
#![windows_subsystem = "windows"]
//! The built-in browser's check (feature `browser-check`): see `dummyplane_lib::browser_check`.
fn main() {
    dummyplane_lib::browser_check();
}
