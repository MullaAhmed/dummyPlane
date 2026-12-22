//! Getting the engine before a chat asks for it (`engine_fetch::Depot::get_quietly`): when the app is up and at rest, in
//! the background. What decides whether it may:
//! - the person removed the engine in Settings (`note_removed`): never again, until a chat asks for it itself
//!   (`note_wanted`); a mark in the local data folder, beside the engines' own;
//! - the connection is metered, where Windows says so at once (`metered`);
//! - an engine pointed at by hand runs instead (`DUMMYPLANE_ENGINE_EXE`).

use std::fs;
use std::path::{Path, PathBuf};

/// The mark of "the person removed the engine", in the app's local data folder.
fn mark(local: &Path) -> PathBuf {
    local.join("engine-removed")
}

/// The person removed the engine: none is fetched in the background from now on.
pub fn note_removed(local: &Path) {
    if let Err(err) = fs::create_dir_all(local).and_then(|()| fs::write(mark(local), "removed")) {
        log::warn!("the engine's removal not noted: {err}");
    }
}

/// A chat asks for the engine: the removal is over, and a new engine may be fetched ahead again.
pub fn note_wanted(local: &Path) {
    match fs::remove_file(mark(local)) {
        Err(err) if err.kind() != std::io::ErrorKind::NotFound => {
            log::warn!("the engine's removal not forgotten: {err}");
        }
        _ => {}
    }
}

/// Whether the person removed the engine and no chat wanted it since.
pub fn was_removed(local: &Path) -> bool {
    mark(local).exists()
}

/// Whether a cost that Windows names (`NLM_CONNECTION_COST`) is one a download should wait out: a fixed or variable
/// price, a limit passed, roaming. Unknown, and unrestricted, are not.
pub fn costs(cost: u32) -> bool {
    const FIXED: u32 = 0x2;
    const VARIABLE: u32 = 0x4;
    const OVER_LIMIT: u32 = 0x1_0000;
    const ROAMING: u32 = 0x4_0000;
    cost & (FIXED | VARIABLE | OVER_LIMIT | ROAMING) != 0
}

/// Whether the connection to the internet is metered, as Windows says it (its network list manager answers at once,
/// from what it knows). Not known, or elsewhere than Windows: no.
pub fn metered() -> bool {
    // A thread of its own: the call sets up COM, and must not change the mode of a thread that has one already.
    std::thread::spawn(cost_of_connection)
        .join()
        .ok()
        .flatten()
        .is_some_and(costs)
}

#[cfg(not(windows))]
fn cost_of_connection() -> Option<u32> {
    None
}

/// `INetworkCostManager::GetCost` of the network list manager, with no address: the connection to the internet.
#[cfg(windows)]
fn cost_of_connection() -> Option<u32> {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
        CoUninitialize,
    };
    use windows_sys::core::GUID;

    // The two methods of the interface that are used, in their place in its table.
    #[repr(C)]
    struct Table {
        query_interface: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        get_cost: unsafe extern "system" fn(*mut c_void, *mut u32, *const c_void) -> i32,
    }
    #[repr(C)]
    struct Manager {
        table: *const Table,
    }

    // NetworkListManager, and INetworkCostManager (netlistmgr.h).
    const CLASS: GUID = GUID {
        data1: 0xDCB0_0C01,
        data2: 0x570F,
        data3: 0x4A9B,
        data4: [0x8D, 0x69, 0x19, 0x9F, 0xDB, 0xA5, 0x72, 0x3B],
    };
    const COST_MANAGER: GUID = GUID {
        data1: 0xDCB0_0008,
        data2: 0x570F,
        data3: 0x4A9B,
        data4: [0x8D, 0x69, 0x19, 0x9F, 0xDB, 0xA5, 0x72, 0x3B],
    };

    // SAFETY: plain COM calls on this thread, in order: initialised, one object made, asked once, released, and the
    // initialisation undone only when it was ours. The table is the interface's, which the object answers to.
    unsafe {
        let started = CoInitializeEx(null(), COINIT_MULTITHREADED as u32) >= 0;
        let mut found: *mut c_void = null_mut();
        let made = CoCreateInstance(
            &CLASS,
            null_mut(),
            CLSCTX_INPROC_SERVER,
            &COST_MANAGER,
            &mut found,
        );
        let mut cost = None;
        if made >= 0 && !found.is_null() {
            let manager = found.cast::<Manager>();
            let mut said = 0u32;
            if ((*(*manager).table).get_cost)(found, &mut said, null()) >= 0 {
                cost = Some(said);
            }
            ((*(*manager).table).release)(found);
        }
        if started {
            CoUninitialize();
        }
        cost
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_removal_is_remembered_until_a_chat_wants_the_engine() {
        let dir = tempfile::tempdir().unwrap();
        let local = dir.path().join("local");
        assert!(!was_removed(&local));
        // Nothing to forget.
        note_wanted(&local);
        note_removed(&local);
        assert!(was_removed(&local));
        note_wanted(&local);
        assert!(!was_removed(&local));
    }

    #[test]
    fn a_price_or_a_limit_is_metered_and_an_unknown_cost_is_not() {
        // Unknown, unrestricted.
        assert!(!costs(0) && !costs(1));
        // Fixed, variable, over the limit, roaming.
        assert!(costs(2) && costs(4) && costs(0x1_0000) && costs(0x4_0000));
        assert!(costs(1 | 0x4_0000));
        // Congested alone costs nothing.
        assert!(!costs(0x2_0000 | 1));
    }

    #[test]
    fn the_connection_is_asked_without_a_crash() {
        // Whatever this PC answers; the call must come back, and a cost that is known is a known one.
        let _ = metered();
        #[cfg(windows)]
        eprintln!("cost of this connection: {:?}", cost_of_connection());
    }
}
