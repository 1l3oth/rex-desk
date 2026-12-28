// Windows frees the lock when the installer dies, so a dead install is put back on the next start.
use std::{fs, path::Path};

pub const BACKUP: &str = "payload.old";
pub const BROKEN: &str = "payload.broken";
pub const FINISHED: &str = ".rex-desk-complete";
pub const PENDING: &str = "payload.pending";
pub const LOCK: &str = "Local\\RexDeskPayloadSwap";

#[derive(Debug, PartialEq)]
pub enum Outcome {
    Nothing,
    Waiting,
    Restored,
    KeptNew,
    Failed(String),
}

pub fn finished(payload: &Path) -> bool {
    payload.join(FINISHED).is_file()
}

pub fn usable(payload: &Path, node: &str) -> bool {
    finished(payload) || (payload.join("node").join(node).is_file() && payload.join("app").join("src").join("server.js").is_file())
}

// The first of the two files Rex Desk cannot start without that is not there.
pub fn missing(payload: &Path, node: &str) -> Option<std::path::PathBuf> {
    [payload.join("node").join(node), payload.join("app").join("src").join("server.js")].into_iter().find(|file| !file.is_file())
}

pub fn recover(folder: &Path, node: &str) -> Outcome {
    recover_with(folder, node, LOCK)
}

pub fn recover_with(folder: &Path, node: &str, lock: &str) -> Outcome {
    let Some(_held) = lock::take(lock) else {
        return Outcome::Waiting;
    };
    recover_now(folder, node, &mut || false)
}

pub(crate) fn recover_now(folder: &Path, node: &str, exit_here: &mut dyn FnMut() -> bool) -> Outcome {
    let (payload, backup) = (folder.join("payload"), folder.join(BACKUP));
    if !backup.is_dir() {
        let pending = folder.join(PENDING);
        if !pending.is_file() {
            return Outcome::Nothing;
        }
        if finished(&payload) {
            let _ = fs::remove_file(&pending);
            return Outcome::Nothing;
        }
        if !payload.exists() {
            return Outcome::Nothing;
        }
        return Outcome::Failed("the last install did not finish".into());
    }
    if finished(&payload) {
        let _ = fs::remove_dir_all(&backup);
        let _ = fs::remove_file(folder.join(PENDING));
        return Outcome::KeptNew;
    }
    if !usable(&backup, node) {
        return Outcome::Failed("neither the new nor the old payload is complete".into());
    }
    let pending = folder.join(PENDING);
    if pending.exists() && fs::remove_file(&pending).is_err() {
        return Outcome::Failed("could not clear payload.pending".into());
    }
    if exit_here() {
        return Outcome::Waiting;
    }
    let broken = folder.join(BROKEN);
    let _ = fs::remove_dir_all(&broken);
    if payload.exists() {
        if let Err(error) = fs::rename(&payload, &broken) {
            return Outcome::Failed(format!("could not move the broken payload: {error}"));
        }
    }
    if exit_here() {
        return Outcome::Waiting;
    }
    if let Err(error) = fs::rename(&backup, &payload) {
        let _ = fs::rename(&broken, &payload);
        return Outcome::Failed(format!("could not put the old payload back: {error}"));
    }
    if exit_here() {
        return Outcome::Waiting;
    }
    let _ = fs::remove_dir_all(&broken);
    Outcome::Restored
}

// Windows releases it when its owner exits, so a lock left by a dead installer is taken here as abandoned, which is fine.
#[cfg(windows)]
mod lock {
    use std::ffi::c_void;
    type Handle = *mut c_void;
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(attributes: *mut c_void, initial_owner: i32, name: *const u16) -> Handle;
        fn WaitForSingleObject(handle: Handle, milliseconds: u32) -> u32;
        fn ReleaseMutex(handle: Handle) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
    }
    const WAIT_OBJECT_0: u32 = 0;
    const WAIT_ABANDONED: u32 = 0x80;

    pub struct Held(Handle);
    impl Drop for Held {
        fn drop(&mut self) {
            unsafe {
                ReleaseMutex(self.0);
                CloseHandle(self.0);
            }
        }
    }

    pub fn take(name: &str) -> Option<Held> {
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        unsafe {
            let handle = CreateMutexW(std::ptr::null_mut(), 0, wide.as_ptr());
            if handle.is_null() {
                return None;
            }
            match WaitForSingleObject(handle, 0) {
                WAIT_OBJECT_0 | WAIT_ABANDONED => Some(Held(handle)),
                _ => {
                    CloseHandle(handle);
                    None
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod lock {
    pub struct Held;
    pub fn take(_name: &str) -> Option<Held> {
        Some(Held)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const NODE: &str = "node.exe";

    fn folder(name: &str) -> PathBuf {
        let base = std::env::var("REX_SWAP_TEST_DIR").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir());
        let dir = base.join(format!("rex-swap-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn lock_name(name: &str) -> String {
        format!("Local\\RexDeskPayloadSwapTest-{name}-{}", std::process::id())
    }
    fn payload(dir: &Path, version: &str, whole: bool, marked: bool) {
        fs::create_dir_all(dir.join("node")).unwrap();
        fs::create_dir_all(dir.join("app").join("src")).unwrap();
        fs::write(dir.join("app").join("version.txt"), version).unwrap();
        if whole {
            fs::write(dir.join("node").join(NODE), "node").unwrap();
            fs::write(dir.join("app").join("src").join("server.js"), version).unwrap();
        }
        if marked {
            fs::write(dir.join(FINISHED), "complete").unwrap();
        }
    }
    fn version(dir: &Path) -> String {
        fs::read_to_string(dir.join("payload").join("app").join("version.txt")).unwrap()
    }

    #[test]
    fn the_missing_file_is_named() {
        let dir = folder("missing");
        let place = dir.join("payload");
        payload(&place, "new", true, true);
        assert_eq!(missing(&place, NODE), None);
        fs::remove_file(place.join("app").join("src").join("server.js")).unwrap();
        assert_eq!(missing(&place, NODE), Some(place.join("app").join("src").join("server.js")));
        fs::remove_file(place.join("node").join(NODE)).unwrap();
        assert_eq!(missing(&place, NODE), Some(place.join("node").join(NODE)));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn no_backup_means_nothing_to_do() {
        let dir = folder("none");
        payload(&dir.join("payload"), "new", true, true);
        assert_eq!(recover_with(&dir, NODE, &lock_name("none")), Outcome::Nothing);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_payload_from_before_the_marker_still_starts() {
        let dir = folder("legacy-alone");
        payload(&dir.join("payload"), "old", true, false);
        assert_eq!(recover_with(&dir, NODE, &lock_name("legacy-alone")), Outcome::Nothing);
        assert_eq!(version(&dir), "old");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_unfinished_first_install_is_not_started() {
        let dir = folder("fresh");
        payload(&dir.join("payload"), "new", true, false);
        fs::write(dir.join(PENDING), "").unwrap();
        assert!(matches!(recover_with(&dir, NODE, &lock_name("fresh")), Outcome::Failed(_)));
        assert!(dir.join("payload").exists() && dir.join(PENDING).exists(), "nothing is moved");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_finished_first_install_that_lost_its_clean_up_starts() {
        let dir = folder("fresh-done");
        payload(&dir.join("payload"), "new", true, true);
        fs::write(dir.join(PENDING), "").unwrap();
        assert_eq!(recover_with(&dir, NODE, &lock_name("fresh-done")), Outcome::Nothing);
        assert!(!dir.join(PENDING).exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    fn installer_would_delete(dir: &Path) -> bool {
        dir.join(PENDING).exists() && !dir.join(BACKUP).exists() && !finished(&dir.join("payload"))
    }

    #[test]
    fn an_exit_between_any_two_restore_steps_never_leaves_a_copy_the_installer_deletes() {
        for stop_at in 1..=3 {
            let dir = folder(&format!("exit-{stop_at}"));
            payload(&dir.join(BACKUP), "old", true, false);
            payload(&dir.join("payload"), "new", true, false);
            fs::write(dir.join(PENDING), "").unwrap();
            let mut step = 0;
            let first = recover_now(&dir, NODE, &mut || {
                step += 1;
                step == stop_at
            });
            assert_eq!(first, Outcome::Waiting, "stopped at step {stop_at}");
            assert!(!installer_would_delete(&dir), "after an exit at step {stop_at}, the next installer would delete the payload");
            let again = recover_with(&dir, NODE, &lock_name(&format!("exit-{stop_at}")));
            assert!(matches!(again, Outcome::Restored | Outcome::Nothing), "step {stop_at}: {again:?}");
            assert_eq!(version(&dir), "old");
            assert!(!installer_would_delete(&dir));
            fs::remove_dir_all(&dir).unwrap();
        }
    }

    #[test]
    fn putting_the_old_version_back_clears_pending() {
        let dir = folder("pending-restore");
        payload(&dir.join(BACKUP), "old", true, false);
        payload(&dir.join("payload"), "new", true, false);
        fs::write(dir.join(PENDING), "").unwrap();
        assert_eq!(recover_with(&dir, NODE, &lock_name("pending-restore")), Outcome::Restored);
        assert!(!dir.join(PENDING).exists());
        assert_eq!(recover_with(&dir, NODE, &lock_name("pending-restore")), Outcome::Nothing, "the legacy copy then starts");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_first_install_in_progress_waits_without_a_backup() {
        use std::{sync::mpsc, thread};
        let dir = folder("fresh-locked");
        payload(&dir.join("payload"), "new", true, false);
        let name = lock_name("fresh-locked");
        let (held_tx, held_rx) = mpsc::channel();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let holder = {
            let name = name.clone();
            thread::spawn(move || {
                let held = lock::take(&name).expect("installer takes the lock");
                held_tx.send(()).unwrap();
                stop_rx.recv().unwrap();
                drop(held);
            })
        };
        held_rx.recv().unwrap();
        assert_eq!(recover_with(&dir, NODE, &name), Outcome::Waiting, "no backup, but the installer is writing");
        stop_tx.send(()).unwrap();
        holder.join().unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_broken_install_gets_the_old_version_back_at_once() {
        let dir = folder("broken");
        payload(&dir.join(BACKUP), "old", true, true);
        payload(&dir.join("payload"), "new", false, false);
        assert_eq!(recover_with(&dir, NODE, &lock_name("broken")), Outcome::Restored);
        assert_eq!(version(&dir), "old");
        assert!(finished(&dir.join("payload")));
        assert!(!dir.join(BACKUP).exists() && !dir.join(BROKEN).exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn node_and_server_alone_do_not_make_a_new_copy_finished() {
        let dir = folder("unmarked");
        payload(&dir.join(BACKUP), "old", true, true);
        payload(&dir.join("payload"), "new", true, false);
        assert_eq!(recover_with(&dir, NODE, &lock_name("unmarked")), Outcome::Restored, "no marker: the installer never checked it");
        assert_eq!(version(&dir), "old");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_backup_from_before_the_marker_is_still_put_back() {
        let dir = folder("legacy");
        payload(&dir.join(BACKUP), "old", true, false);
        payload(&dir.join("payload"), "new", false, false);
        assert_eq!(recover_with(&dir, NODE, &lock_name("legacy")), Outcome::Restored);
        assert_eq!(version(&dir), "old");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_new_payload_missing_entirely_gets_the_old_one_back() {
        let dir = folder("missing");
        payload(&dir.join(BACKUP), "old", true, true);
        assert_eq!(recover_with(&dir, NODE, &lock_name("missing")), Outcome::Restored);
        assert_eq!(version(&dir), "old");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_finished_install_that_lost_its_clean_up_keeps_the_new_version() {
        let dir = folder("complete");
        payload(&dir.join(BACKUP), "old", true, true);
        payload(&dir.join("payload"), "new", true, true);
        assert_eq!(recover_with(&dir, NODE, &lock_name("complete")), Outcome::KeptNew);
        assert_eq!(version(&dir), "new");
        assert!(!dir.join(BACKUP).exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_backup_that_cannot_be_removed_does_not_stop_a_finished_copy() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = folder("stuck");
        payload(&dir.join(BACKUP), "old", true, true);
        payload(&dir.join("payload"), "new", true, true);
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(dir.join(BACKUP).join("app").join("version.txt")).unwrap();
        assert_eq!(recover_with(&dir, NODE, &lock_name("stuck")), Outcome::KeptNew);
        assert_eq!(version(&dir), "new");
        drop(held);
        assert_eq!(recover_with(&dir, NODE, &lock_name("stuck")), Outcome::KeptNew, "removed on the next start");
        assert!(!dir.join(BACKUP).exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_broken_backup_is_never_swapped_in() {
        let dir = folder("both-broken");
        payload(&dir.join(BACKUP), "old", false, false);
        payload(&dir.join("payload"), "new", false, false);
        assert!(matches!(recover_with(&dir, NODE, &lock_name("both-broken")), Outcome::Failed(_)));
        assert_eq!(version(&dir), "new", "nothing is moved");
        assert!(dir.join(BACKUP).exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn nothing_moves_while_an_installer_holds_the_lock() {
        use std::{sync::mpsc, thread};
        let dir = folder("locked");
        payload(&dir.join(BACKUP), "old", true, true);
        payload(&dir.join("payload"), "new", false, false);
        let name = lock_name("locked");
        let (held_tx, held_rx) = mpsc::channel();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let holder = {
            let name = name.clone();
            thread::spawn(move || {
                let held = lock::take(&name).expect("installer takes the lock");
                held_tx.send(()).unwrap();
                stop_rx.recv().unwrap();
                drop(held);
            })
        };
        held_rx.recv().unwrap();
        assert_eq!(recover_with(&dir, NODE, &name), Outcome::Waiting);
        assert_eq!(version(&dir), "new", "nothing moved under the installer");
        assert!(dir.join(BACKUP).exists());
        stop_tx.send(()).unwrap();
        holder.join().unwrap();
        assert_eq!(recover_with(&dir, NODE, &name), Outcome::Restored);
        assert_eq!(version(&dir), "old");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_lock_left_by_a_dead_installer_does_not_block() {
        use std::thread;
        let dir = folder("dead");
        payload(&dir.join(BACKUP), "old", true, true);
        payload(&dir.join("payload"), "new", false, false);
        let name = lock_name("dead");
        // The owner thread ends without releasing: Windows marks the mutex abandoned, as when the installer is killed.
        let owner = name.clone();
        thread::spawn(move || std::mem::forget(lock::take(&owner).unwrap())).join().unwrap();
        assert_eq!(recover_with(&dir, NODE, &name), Outcome::Restored);
        assert_eq!(version(&dir), "old");
        fs::remove_dir_all(&dir).unwrap();
    }
}
