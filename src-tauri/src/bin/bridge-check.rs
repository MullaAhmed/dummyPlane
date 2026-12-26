//! The check of the whole app's bridge (feature `bridge-check`): see `dummyplane_lib::bridge_check`.
fn main() {
    #[cfg(windows)]
    dummyplane_lib::bridge_check();
}
