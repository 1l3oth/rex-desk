// On Windows every version of Rex Desk lies whole in a folder of its own beside rex-desk.exe:
//   versions\current     names the one in use. The installer writes it last, so an install that was cut off changes nothing.
//   versions\installing  names the one that is being written.
//   versions\<version>   the engine, the packed code and their marks.
// Rex Desk 0.1.8 and older keep theirs in "payload" ("payload.old" after an update that was cut off).
use std::{
    cmp::Reverse,
    fs,
    path::{Path, PathBuf},
};

pub const FOLDER: &str = "versions";
pub const ENGINE: &str = "rex-desk-engine.exe";
const CURRENT: &str = "current";
const INSTALLING: &str = "installing";
const FINISHED: &str = ".rex-desk-complete";
// Written by the server once it has answered with its desk open (src/versions.js).
const ANSWERED: &str = ".rex-desk-answered";
const BEFORE: [&str; 2] = ["payload", "payload.old"];
// Its number, which the first installer with version folders reads from the program it replaces.
const BEFORE_NUMBER: &str = ".rex-desk-version";
// The installer holds it while it works. Windows frees it when the installer dies.
const LOCK: &str = "Local\\RexDeskPayloadSwap";

#[derive(Debug, Clone, PartialEq)]
pub struct Version {
    pub number: String,
    pub folder: PathBuf,
    pub engine: PathBuf,
}

#[derive(Debug, PartialEq)]
pub enum Found {
    Use(Version),
    Installing,
    // The folder is there, this file of it is not.
    Broken(PathBuf),
    Nothing,
}

fn parts(number: &str) -> Option<Vec<u64>> {
    number.split('.').map(|part| part.parse().ok()).collect()
}
fn is_number(name: &str) -> bool {
    name.len() < 40 && name.contains('.') && parts(name).is_some()
}
fn word(file: &Path) -> String {
    fs::read_to_string(file).unwrap_or_default().trim().to_string()
}

// One version by its name in "current": a number, or a folder of the older kind.
fn named(install: &Path, name: &str) -> Option<Version> {
    if BEFORE.contains(&name) {
        let folder = install.join(name);
        let number = Some(word(&folder.join(BEFORE_NUMBER))).filter(|text| is_number(text)).unwrap_or_else(|| "0.0.0".into());
        return Some(Version { number, engine: folder.join("node").join("node.exe"), folder });
    }
    if !is_number(name) {
        return None;
    }
    let folder = install.join(FOLDER).join(name);
    Some(Version { number: name.into(), engine: folder.join(ENGINE), folder })
}

impl Version {
    pub fn app(&self) -> PathBuf {
        self.folder.join("app")
    }
    // The first of the two files nothing starts without that is not there.
    fn missing(&self) -> Option<PathBuf> {
        [self.engine.clone(), self.app().join("src").join("server.js")].into_iter().find(|file| !file.is_file())
    }
    fn name(&self) -> String {
        self.folder.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()
    }
    // An .msi and the portable copy leave no mark: what they put there counts, unless an installer was cut off while writing it.
    fn whole(&self, install: &Path) -> bool {
        let name = self.name();
        let cut_off = if name == BEFORE[0] { install.join("payload.pending").is_file() } else { word(&install.join(FOLDER).join(INSTALLING)) == name };
        self.missing().is_none() && (self.folder.join(FINISHED).is_file() || !cut_off)
    }
}

// The version in use; else the one this program came with; else the newest that is whole; else the older kind.
fn candidates(install: &Path, own: &str) -> Vec<Version> {
    let mut there: Vec<Version> = fs::read_dir(install.join(FOLDER)).into_iter().flatten().flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| is_number(name))
        .filter_map(|name| named(install, &name))
        .collect();
    there.sort_by_key(|version| Reverse(parts(&version.number)));
    let current = named(install, &word(&install.join(FOLDER).join(CURRENT)));
    current.into_iter().chain(named(install, own)).chain(there).chain(BEFORE.iter().filter_map(|name| named(install, name))).collect()
}

pub fn find(install: &Path, own: &str) -> Found {
    find_with(install, own, LOCK)
}

fn find_with(install: &Path, own: &str, lock: &str) -> Found {
    let known = candidates(install, own);
    if !known.iter().any(|version| version.folder.is_dir()) {
        return Found::Nothing;
    }
    let Some(_held) = lock::take(lock) else { return Found::Installing };
    if let Some(version) = known.iter().find(|version| version.whole(install)) {
        return Found::Use(version.clone());
    }
    known.iter().filter(|version| version.folder.is_dir()).find_map(Version::missing).map_or(Found::Nothing, Found::Broken)
}

// The older version to open instead of this one, which did not start. None once this one has answered on this computer: then the reason
// is not that it is new.
pub fn before(install: &Path, failed: &Version) -> Option<Version> {
    if failed.folder.join(ANSWERED).is_file() {
        return None;
    }
    candidates(install, &failed.number).into_iter().find(|version| parts(&version.number) < parts(&failed.number) && version.whole(install))
}

// Put here by an installer, and its server never had its desk open. An .msi and a portable copy say nothing of that.
pub fn never_opened(install: &Path, version: &Version) -> bool {
    word(&install.join(FOLDER).join(CURRENT)) == version.name() && !version.folder.join(ANSWERED).is_file()
}

// From now on, until the next update.
pub fn choose(install: &Path, version: &Version) {
    let folder = install.join(FOLDER);
    let next = folder.join("current.new");
    let _ = fs::write(&next, version.name()).and_then(|()| fs::rename(&next, folder.join(CURRENT)));
}

#[cfg(windows)]
mod lock {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject};

    // Another Rex Desk that looks at the same moment holds it for a blink: several AI programs can ask for their connection at once.
    const BLINK_MS: u32 = 400;

    pub struct Held(HANDLE);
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
            let handle = CreateMutexW(std::ptr::null(), 0, wide.as_ptr());
            if handle.is_null() {
                return None;
            }
            // A lock left by an installer that died comes as abandoned, which is fine.
            let answer = WaitForSingleObject(handle, BLINK_MS);
            if answer == WAIT_OBJECT_0 || answer == WAIT_ABANDONED {
                return Some(Held(handle));
            }
            CloseHandle(handle);
            None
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

    struct Install(PathBuf);
    impl Drop for Install {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    impl Install {
        fn new(name: &str) -> Self {
            let folder = std::env::temp_dir().join(format!("rex-versions-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&folder);
            fs::create_dir_all(&folder).unwrap();
            Install(folder)
        }
        fn write(&self, file: &str, text: &str) {
            let file = file.split('/').fold(self.0.clone(), |folder, part| folder.join(part));
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
        fn version(&self, number: &str, marks: &[&str]) {
            for file in [ENGINE, "app/src/server.js"].iter().chain(marks) {
                self.write(&format!("versions/{number}/{file}"), number);
            }
        }
        fn payload(&self, number: &str) {
            for file in ["node/node.exe", "app/src/server.js", BEFORE_NUMBER] {
                self.write(&format!("payload/{file}"), number);
            }
        }
        fn lock(&self) -> String {
            format!("Local\\{}", self.0.file_name().unwrap().to_string_lossy())
        }
        fn find(&self, own: &str) -> Found {
            find_with(&self.0, own, &self.lock())
        }
        fn used(&self, own: &str) -> Version {
            match self.find(own) {
                Found::Use(version) => version,
                other => panic!("{other:?}"),
            }
        }
        fn current(&self) -> String {
            word(&self.0.join(FOLDER).join(CURRENT))
        }
    }

    #[test]
    fn the_version_in_use_is_the_one_that_is_named() {
        let at = Install::new("named");
        at.version("0.2.0", &[FINISHED]);
        at.version("0.2.1", &[FINISHED]);
        at.write("versions/current", "0.2.0\r\n");
        let version = at.used("0.2.1");
        assert_eq!(version.number, "0.2.0");
        assert!(version.engine.ends_with(ENGINE) && version.app().ends_with("app"));
    }

    #[test]
    fn an_install_that_was_cut_off_changes_nothing() {
        let at = Install::new("cut-off");
        at.payload("0.1.8");
        at.version("0.2.0", &[]);
        at.write("versions/installing", "0.2.0");
        let version = at.used("0.2.0");
        assert_eq!((version.name().as_str(), version.number.as_str()), ("payload", "0.1.8"));
        at.version("0.1.9", &[FINISHED]);
        assert_eq!(at.used("0.2.0").number, "0.1.9", "the newest that is whole goes before the older kind");
        fs::remove_dir_all(at.0.join("payload")).unwrap();
        fs::remove_dir_all(at.0.join("versions").join("0.1.9")).unwrap();
        assert_eq!(at.find("0.2.0"), Found::Nothing, "half a version is not started");
    }

    #[test]
    fn an_msi_and_a_portable_copy_need_no_marks() {
        let at = Install::new("plain");
        at.version("0.2.0", &[]);
        assert_eq!(at.used("0.2.0").number, "0.2.0");
        at.version("0.10.0", &[]);
        assert_eq!(at.used("0.2.0").number, "0.2.0", "the one the program came with");
        assert_eq!(at.used("0.3.0").number, "0.10.0", "numbers count, not letters");
    }

    #[test]
    fn a_file_that_was_taken_away_is_named_when_no_other_version_is_left() {
        let at = Install::new("taken");
        assert_eq!(at.find("0.2.0"), Found::Nothing);
        at.version("0.2.0", &[FINISHED]);
        at.write("versions/current", "0.2.0");
        let engine = at.0.join("versions").join("0.2.0").join(ENGINE);
        fs::remove_file(&engine).unwrap();
        assert_eq!(at.find("0.2.0"), Found::Broken(engine));
        at.version("0.1.9", &[FINISHED, ANSWERED]);
        assert_eq!(at.used("0.2.0").number, "0.1.9");
    }

    #[test]
    fn a_new_version_that_never_answered_gives_way_to_the_one_before() {
        let at = Install::new("before");
        at.payload("0.1.8");
        at.version("0.2.0", &[FINISHED]);
        at.write("versions/current", "0.2.0");
        let old = before(&at.0, &at.used("0.2.0")).expect("the old one is still there");
        assert_eq!((old.number.as_str(), at.current().as_str()), ("0.1.8", "0.2.0"), "not before it has opened");
        choose(&at.0, &old);
        assert_eq!(at.current(), "payload");
        assert_eq!(at.used("0.2.0"), old, "it stays in use");
        assert_eq!(before(&at.0, &old), None, "and never goes on to the one that failed");
    }

    #[test]
    fn a_version_that_worked_here_is_not_left() {
        let at = Install::new("answered");
        at.version("0.1.9", &[FINISHED, ANSWERED]);
        at.version("0.2.0", &[FINISHED, ANSWERED]);
        at.write("versions/current", "0.2.0");
        assert_eq!(before(&at.0, &at.used("0.2.0")), None);
    }

    #[test]
    fn only_a_version_an_installer_put_here_can_be_one_that_never_opened() {
        let at = Install::new("opened");
        at.version("0.2.0", &[FINISHED]);
        let version = at.used("0.2.0");
        assert!(!never_opened(&at.0, &version), "a portable copy leaves no word of it");
        at.write("versions/current", "0.2.0");
        assert!(never_opened(&at.0, &version));
        at.write("versions/0.2.0/.rex-desk-answered", "");
        assert!(!never_opened(&at.0, &version));
    }

    #[cfg(windows)]
    #[test]
    fn two_that_look_at_the_same_moment_both_find_it() {
        let at = Install::new("both");
        at.version("0.2.0", &[FINISHED]);
        let (name, (tell, told)) = (at.lock(), std::sync::mpsc::channel());
        let other = std::thread::spawn(move || {
            let _held = lock::take(&name).expect("the other one looks first");
            tell.send(()).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(50));
        });
        told.recv().unwrap();
        assert_eq!(at.used("0.2.0").number, "0.2.0");
        other.join().unwrap();
    }

    #[test]
    fn a_name_that_leads_somewhere_else_is_not_followed() {
        let at = Install::new("names");
        at.version("0.2.0", &[FINISHED]);
        for name in ["..", "../../elsewhere", "", "C:\\Windows", "0.2.0/../0.3.0"] {
            at.write("versions/current", name);
            assert_eq!(at.used("0.2.0").number, "0.2.0", "{name}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn nothing_opens_while_the_installer_works() {
        let at = Install::new("locked");
        at.version("0.2.0", &[FINISHED]);
        let (name, (tell, told), (end, ended)) = (at.lock(), std::sync::mpsc::channel(), std::sync::mpsc::channel::<()>());
        let installer = std::thread::spawn(move || {
            let held = lock::take(&name).expect("the installer takes the lock");
            tell.send(()).unwrap();
            let _ = ended.recv();
            // It dies: Windows marks the lock as abandoned.
            std::mem::forget(held);
        });
        told.recv().unwrap();
        assert_eq!(at.find("0.2.0"), Found::Installing);
        end.send(()).unwrap();
        installer.join().unwrap();
        assert_eq!(at.used("0.2.0").number, "0.2.0");
    }
}
