// Where the data lies: the usual folder, or the one the note in .rexdesk names. While the drive of that note is away nothing is opened and
// the note stays as it is: an empty desk in its place would be opened for good.
use std::{
    fs,
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

// desktop/loading/index.html knows this message by the words around the drive and then offers "Try again" and "Choose another folder".
const AWAY: (&str, &str) = ("Drive ", " is not connected");

fn note_file() -> Option<PathBuf> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    home.map(|home| PathBuf::from(home).join(".rexdesk").join("data-folder.txt"))
}

fn noted(note: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(note).ok()?;
    let line = text.lines().next()?.trim().trim_start_matches('\u{feff}');
    if line.is_empty() { None } else { Some(PathBuf::from(line)) }
}

fn write_note(note: &Path, folder: &Path) {
    if let Some(parent) = note.parent() { let _ = fs::create_dir_all(parent); }
    let _ = fs::write(note, folder.to_string_lossy().as_bytes());
}

fn holds_workspace(folder: &Path) -> bool {
    folder.join("accounts.json").is_file() || folder.join("desk.sqlite").is_file()
}

fn workspace_in(folder: &Path) -> Option<PathBuf> {
    fn at(folder: &Path) -> Option<PathBuf> {
        [folder.to_path_buf(), folder.join(".local"), folder.join("Rex Desk")].into_iter().find(|candidate| holds_workspace(candidate))
    }
    at(folder).or_else(|| {
        let mut folders: Vec<PathBuf> = fs::read_dir(folder).ok()?.flatten().map(|entry| entry.path()).filter(|path| path.is_dir()).collect();
        folders.sort();
        folders.iter().find_map(|folder| at(folder))
    })
}

// The drive a folder lies on: "E:\" or "\\server\share\" on Windows, elsewhere the place where another drive shows up. None: the computer's own.
fn drive_of(folder: &Path) -> Option<PathBuf> {
    if cfg!(windows) { return folder.ancestors().last().filter(|root| root.has_root()).map(Path::to_path_buf); }
    let depth = [("/Volumes", 3), ("/mnt", 3), ("/run/media", 5), ("/media", 4)].into_iter().find(|(place, _)| folder.starts_with(place))?.1;
    Some(folder.components().take(depth).collect())
}

// The drive the note names, when it is not there. A folder that is gone from a drive that is there is something else.
fn missing_drive(saved: &Path) -> Option<PathBuf> {
    if saved.is_dir() { return None; }
    drive_of(saved).filter(|drive| !drive.is_dir())
}

fn away_message(drive: &Path) -> String {
    format!("{}{}{}", AWAY.0, drive.display().to_string().trim_end_matches('\\'), AWAY.1)
}

fn says_away(why: &str) -> bool {
    why.starts_with(AWAY.0) && why.ends_with(AWAY.1)
}

// saved: the folder the note names. It is taken as it is, also while there is no workspace in it: the first sign-in makes one. Rex Desk
// 0.1.8, asked before that sign-in, wrote down a folder inside the usual one, and one deeper each time. So a desk can lie above that note,
// below it, or inside the usual folder with no note left.
fn data_folder(saved: Option<&Path>, usual: &Path) -> PathBuf {
    let Some(saved) = saved else { return workspace_in(usual).unwrap_or_else(|| usual.to_path_buf()) };
    if saved != usual && saved.starts_with(usual) {
        let above = saved.ancestors().take_while(|folder| folder.starts_with(usual)).find(|folder| holds_workspace(folder)).map(Path::to_path_buf);
        return above.or_else(|| workspace_in(saved)).or_else(|| workspace_in(usual)).unwrap_or_else(|| usual.to_path_buf());
    }
    if !saved.is_dir() { return usual.to_path_buf(); }
    workspace_in(saved).unwrap_or_else(|| saved.to_path_buf())
}

// Another drive can stand where the noted one was, so a note about a folder that is gone stays too.
fn note_changes(saved: Option<&Path>, usual: &Path, found: &Path, ask: bool) -> bool {
    match saved {
        None => ask || holds_workspace(found),
        Some(saved) => saved != found && (saved.is_dir() || saved.starts_with(usual)),
    }
}

fn choose_by(note: Option<&Path>, usual: &Path, ask: bool) -> Result<PathBuf, String> {
    let saved = note.and_then(noted);
    if let Some(drive) = saved.as_deref().and_then(missing_drive) { return Err(away_message(&drive)); }
    let found = data_folder(saved.as_deref(), usual);
    if let Some(note) = note { if note_changes(saved.as_deref(), usual, &found, ask) { write_note(note, &found); } }
    Ok(found)
}

pub fn choose(usual: PathBuf, ask: bool) -> Result<PathBuf, String> {
    choose_by(note_file().as_deref(), &usual, ask)
}

const NOT_USABLE: &str = "That folder cannot be used.";

// Where a desk goes in the folder the person picked: the one that is there already, the folder itself when it is empty, else a folder of its own in it.
fn place_in(picked: &Path) -> PathBuf {
    if let Some(found) = workspace_in(picked) { return found; }
    let empty = fs::read_dir(picked).is_ok_and(|mut entries| entries.next().is_none());
    if empty { picked.to_path_buf() } else { picked.join("Rex Desk") }
}

// The note names the new folder only once a file could be written there: a note about a folder that does not work would be the next dead end.
fn take_by(note: &Path, picked: &Path) -> Result<(), String> {
    // The drive came back while the person was choosing: their own data opens.
    if noted(note).as_deref().and_then(missing_drive).is_none() { return Ok(()); }
    let (folder, unusable) = (place_in(picked), |_: std::io::Error| NOT_USABLE.to_string());
    let trial = folder.join(".rex-desk-trial");
    fs::create_dir_all(&folder).map_err(unusable)?;
    fs::write(&trial, "x").map_err(unusable)?;
    let _ = fs::remove_file(&trial);
    write_note(note, &folder);
    if noted(note).as_deref() == Some(folder.as_path()) { Ok(()) } else { Err(NOT_USABLE.into()) }
}

/// The person chose another folder on the start page, because the drive of the noted one is away. Nothing on that drive is touched.
pub fn take(picked: &Path) -> Result<(), String> {
    take_by(&note_file().ok_or(NOT_USABLE)?, picked)
}

// At the start of the window. While the drive is away it says so once and waits until a button of the start page has started the server; only
// that page starts it, so that two starts never meet. The bool says whether it waited.
pub fn wait_for_drive<T>(look: impl Fn() -> Result<T, String>, say: impl Fn(String), started: impl Fn() -> bool) -> Result<(T, bool), String> {
    let first = look();
    match first {
        Err(why) if says_away(&why) => say(why),
        other => return other.map(|found| (found, false)),
    }
    loop {
        if started() { if let Ok(found) = look() { return Ok((found, true)); } }
        thread::sleep(Duration::from_secs(if cfg!(test) { 0 } else { 2 }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    fn wrote(folder: &Path, file: &str) {
        fs::create_dir_all(folder).unwrap();
        fs::write(folder.join(file), "x").unwrap();
    }

    fn fresh(name: &str) -> PathBuf {
        let all = std::env::temp_dir().join(format!("rex-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&all);
        fs::create_dir_all(&all).unwrap();
        all
    }

    fn drive_that_is_away() -> PathBuf {
        if !cfg!(windows) { return PathBuf::from("/Volumes/Rex drive that is away"); }
        ('D'..='Z').rev().map(|letter| PathBuf::from(format!("{letter}:\\"))).find(|drive| !drive.is_dir()).expect("a free drive letter")
    }

    #[test]
    fn a_start_without_the_drive_says_so_and_leaves_the_note() {
        let all = fresh("drive-away");
        let (usual, note, drive) = (all.join("usual"), all.join("data-folder.txt"), drive_that_is_away());
        let own = drive.join("Data").join("Rex Desk");
        wrote(&usual, "desk.sqlite");
        write_note(&note, &own);
        for ask in [true, false, true] {
            let why = choose_by(Some(&note), &usual, ask).unwrap_err();
            assert!(says_away(&why) && why.contains(drive.display().to_string().trim_end_matches('\\')), "{why}");
            assert_eq!(noted(&note), Some(own.clone()), "the next start looks there again");
        }
        let _ = fs::remove_dir_all(&all);
    }

    #[test]
    fn a_folder_that_is_gone_from_its_drive_opens_the_usual_one_and_is_found_again_later() {
        let all = fresh("folder-gone");
        let (usual, own, note) = (all.join("usual"), all.join("own"), all.join("data-folder.txt"));
        write_note(&note, &own);
        for ask in [true, false] { assert_eq!(choose_by(Some(&note), &usual, ask), Ok(usual.clone())); }
        assert_eq!(noted(&note), Some(own.clone()));
        wrote(&own, "desk.sqlite");
        assert_eq!(choose_by(Some(&note), &usual, true), Ok(own));
        let _ = fs::remove_dir_all(&all);
    }

    #[test]
    fn the_note_is_written_when_there_is_none_or_when_it_names_the_wrong_folder_inside() {
        let all = fresh("note");
        let (usual, own, note) = (all.join("usual"), all.join("own"), all.join("data-folder.txt"));
        assert_eq!(choose_by(Some(&note), &usual, false), Ok(usual.clone()));
        assert_eq!(noted(&note), None, "nobody was asked and there is no desk yet");
        assert_eq!(choose_by(Some(&note), &usual, true), Ok(usual.clone()));
        assert_eq!(noted(&note), Some(usual.clone()));
        write_note(&note, &usual.join("Rex Desk"));
        assert_eq!(choose_by(Some(&note), &usual, false), Ok(usual.clone()));
        assert_eq!(noted(&note), Some(usual.clone()));
        wrote(&own.join("Rex Desk"), "desk.sqlite");
        write_note(&note, &own);
        assert_eq!(choose_by(Some(&note), &usual, true), Ok(own.join("Rex Desk")));
        assert_eq!(noted(&note), Some(own.join("Rex Desk")));
        let _ = fs::remove_dir_all(&all);
    }

    #[test]
    fn another_folder_is_noted_only_when_the_person_chose_one_that_works() {
        let all = fresh("another-folder");
        let (note, own, usual) = (all.join("data-folder.txt"), drive_that_is_away().join("Data"), all.join("usual"));
        let (empty, full, desk, file) = (all.join("empty"), all.join("full"), all.join("desk"), all.join("a-file"));
        fs::create_dir_all(&empty).unwrap();
        wrote(&full, "letter.txt");
        wrote(&desk.join("Rex Desk"), "desk.sqlite");
        fs::write(&file, "x").unwrap();
        write_note(&note, &own);
        assert_eq!(take_by(&note, &file), Err(NOT_USABLE.to_string()));
        assert_eq!(noted(&note), Some(own.clone()), "a folder that does not work changes nothing");
        for (picked, place) in [(&empty, empty.clone()), (&full, full.join("Rex Desk")), (&desk, desk.join("Rex Desk"))] {
            write_note(&note, &own);
            assert_eq!(take_by(&note, picked), Ok(()));
            assert_eq!(noted(&note), Some(place.clone()));
            assert_eq!(choose_by(Some(&note), &usual, false), Ok(place.clone()));
            assert!(!place.join(".rex-desk-trial").exists());
        }
        assert_eq!(take_by(&note, &empty), Ok(()));
        assert_eq!(noted(&note), Some(desk.join("Rex Desk")), "a drive that is there keeps its note");
        let _ = fs::remove_dir_all(&all);
    }

    #[test]
    fn the_drive_of_a_folder() {
        #[cfg(windows)]
        assert_eq!(drive_of(Path::new("E:\\Data\\Rex Desk")), Some(PathBuf::from("E:\\")));
        #[cfg(not(windows))]
        for (folder, drive) in [("/Volumes/Work/Rex Desk", Some("/Volumes/Work")), ("/media/me/Work/Rex", Some("/media/me/Work")),
            ("/run/media/me/Work/Rex", Some("/run/media/me/Work")), ("/mnt/work/Rex", Some("/mnt/work")), ("/home/me/Rex", None)] {
            assert_eq!(drive_of(Path::new(folder)), drive.map(PathBuf::from));
        }
    }

    #[test]
    fn the_start_waits_until_the_person_tried_again() {
        let (looks, said) = (Cell::new(0), RefCell::new(Vec::new()));
        let away = || away_message(Path::new("E:\\"));
        let look = || { looks.set(looks.get() + 1); if looks.get() < 3 { Err(away()) } else { Ok("here") } };
        assert_eq!(wait_for_drive(look, |why| said.borrow_mut().push(why), || true), Ok(("here", true)));
        assert_eq!(*said.borrow(), [away()], "said once");
        assert_eq!(wait_for_drive(|| Ok(1), |_| panic!("nothing to say"), || false), Ok((1, false)));
        assert_eq!(wait_for_drive(|| Err::<i32, _>("Another fault".to_string()), |_| panic!("not about a drive"), || false), Err("Another fault".to_string()));
    }

    #[test]
    fn the_data_folder_stays_where_it_is_before_and_after_the_first_sign_in() {
        let all = fresh("data-folder");
        let usual = all.join("Rex Desk");
        let (inside, deeper) = (usual.join("Rex Desk"), usual.join("Rex Desk").join("Rex Desk"));
        let from = |saved: &Path| data_folder(Some(saved), &usual);
        assert_eq!(data_folder(None, &usual), usual);
        wrote(&usual, "server.log");
        for note in [&usual, &inside, &deeper] { assert_eq!(from(note), usual, "before the sign-in, {}", note.display()); }
        wrote(&deeper, "server.log");
        assert_eq!(from(&deeper), usual, "a server that ran there left no workspace");
        wrote(&inside, "accounts.json");
        assert_eq!(from(&deeper), inside, "the person signed in there");
        assert_eq!(data_folder(None, &usual), inside, "the note is gone");
        fs::remove_file(inside.join("accounts.json")).unwrap();
        wrote(&deeper, "accounts.json");
        for note in [&usual, &inside, &deeper] { assert_eq!(from(note), deeper, "signed in two deeper, {}", note.display()); }
        fs::remove_file(deeper.join("accounts.json")).unwrap();
        wrote(&usual, "accounts.json");
        for note in [&usual, &inside, &deeper] { assert_eq!(from(note), usual, "after the sign-in, {}", note.display()); }
        let _ = fs::remove_dir_all(&all);
    }

    #[test]
    fn a_data_folder_of_the_persons_own_is_followed() {
        let all = fresh("own-folder");
        let (usual, own) = (all.join("usual"), all.join("own"));
        wrote(&own, "server.log");
        assert_eq!(data_folder(Some(&own), &usual), own);
        wrote(&own.join("Rex Desk"), "desk.sqlite");
        assert_eq!(data_folder(Some(&own), &usual), own.join("Rex Desk"));
        let _ = fs::remove_dir_all(&all);
    }
}
