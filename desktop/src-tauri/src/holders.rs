// Windows moves a folder only when no program has anything in it open. The installer (windows/hooks.nsh) asks here who still
// does, so it can say the name, and lets it end what Rex Desk itself left behind. Asking Windows for the users of a file takes
// about 0.1 s and the folder has over a thousand, so each is first opened for this program alone: only one that refuses is asked about.
use std::collections::HashMap;
use std::ffi::c_void;
use std::fs;
use std::io::{Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_SHARING_VIOLATION, FILETIME, HANDLE, HWND, INVALID_HANDLE_VALUE, LPARAM, WAIT_OBJECT_0};
use windows_sys::Win32::Storage::FileSystem::{CreateFileW, GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_WRITE_DATA, OPEN_EXISTING};
use windows_sys::Win32::System::SystemInformation::GetSystemTime;
use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows_sys::Win32::System::Threading::{GetCurrentProcessId, GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE};
use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible};

const FILE_PROCESS_IDS_USING_FILE: u32 = 47;
const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004_u32 as i32;
const MOST_ASKED: usize = 24;

#[repr(C)]
struct IoStatus {
    status: *mut c_void,
    information: usize,
}
#[link(name = "ntdll")]
extern "system" {
    fn NtQueryInformationFile(file: HANDLE, status: *mut IoStatus, answer: *mut c_void, length: u32, class: u32) -> i32;
}

struct Held(HANDLE);
impl Drop for Held {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

pub struct Program {
    pid: u32,
    parent: u32,
    started: u64,
    file: PathBuf,
    window: bool,
    console: bool,
    // The program that started it has ended.
    alone: bool,
    uses: Vec<PathBuf>,
    // While this handle is open Windows gives the number to no other program, so what is ended is what was looked at.
    handle: Option<Held>,
    may_end: bool,
}

fn wide(path: &Path) -> Vec<u16> {
    let long = if path.is_absolute() && !path.as_os_str().to_string_lossy().starts_with(r"\\") { r"\\?\" } else { "" };
    // Windows takes a path that starts with \\?\ as it is written, so it knows no / there.
    long.encode_utf16().chain(path.as_os_str().encode_wide().map(|letter| if letter == u16::from(b'/') { u16::from(b'\\') } else { letter })).chain(Some(0)).collect()
}

fn open(path: &Path, access: u32, share: u32) -> Result<Held, u32> {
    let handle = unsafe { CreateFileW(wide(path).as_ptr(), access, share, std::ptr::null(), OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, std::ptr::null_mut()) };
    if handle == INVALID_HANDLE_VALUE { Err(unsafe { GetLastError() }) } else { Ok(Held(handle)) }
}

// Nothing is written: a running program refuses an open that could write, and an open folder refuses one that shares nothing.
fn refuses(path: &Path, folder: bool) -> bool {
    open(path, if folder { FILE_LIST_DIRECTORY } else { FILE_READ_DATA | FILE_WRITE_DATA }, 0).err() == Some(ERROR_SHARING_VIOLATION)
}

fn users(path: &Path) -> Vec<u32> {
    let Ok(file) = open(path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE) else { return Vec::new() };
    let mut answer = vec![0usize; 512];
    loop {
        let mut status = IoStatus { status: std::ptr::null_mut(), information: 0 };
        let code = unsafe { NtQueryInformationFile(file.0, &mut status, answer.as_mut_ptr().cast(), (answer.len() * size_of::<usize>()) as u32, FILE_PROCESS_IDS_USING_FILE) };
        if code == STATUS_INFO_LENGTH_MISMATCH && answer.len() < 1 << 16 {
            answer.resize(answer.len() * 4, 0);
            continue;
        }
        if code != 0 {
            return Vec::new();
        }
        let count = (answer[0] as u32 as usize).min(answer.len() - 1);
        return answer[1..=count].iter().map(|pid| *pid as u32).collect();
    }
}

fn walk(path: &Path, found: &mut Vec<PathBuf>) {
    if found.len() >= MOST_ASKED {
        return;
    }
    let Ok(about) = fs::symlink_metadata(path) else { return };
    if refuses(path, about.is_dir()) {
        found.push(path.to_path_buf());
    }
    if about.is_dir() {
        for entry in fs::read_dir(path).into_iter().flatten().flatten() {
            walk(&entry.path(), found);
        }
    }
}

fn parents() -> HashMap<u32, u32> {
    let mut all = HashMap::new();
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return all;
    }
    let snapshot = Held(snapshot);
    let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
    entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
    let mut more = unsafe { Process32FirstW(snapshot.0, &mut entry) };
    while more != 0 {
        all.insert(entry.th32ProcessID, entry.th32ParentProcessID);
        more = unsafe { Process32NextW(snapshot.0, &mut entry) };
    }
    all
}

fn started(handle: HANDLE) -> u64 {
    let mut times: [FILETIME; 4] = unsafe { std::mem::zeroed() };
    let [born, ended, kernel, user] = &mut times;
    if unsafe { GetProcessTimes(handle, born, ended, kernel, user) } == 0 { 0 } else { (u64::from(born.dwHighDateTime) << 32) | u64::from(born.dwLowDateTime) }
}

fn image(handle: HANDLE) -> PathBuf {
    let mut name = vec![0u16; 32768];
    let mut length = name.len() as u32;
    if unsafe { QueryFullProcessImageNameW(handle, 0, name.as_mut_ptr(), &mut length) } == 0 { PathBuf::new() } else { PathBuf::from(String::from_utf16_lossy(&name[..length as usize])) }
}

unsafe extern "system" fn note_window(window: HWND, seen: LPARAM) -> i32 {
    if IsWindowVisible(window) != 0 && GetWindowTextLengthW(window) > 0 {
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        (*(seen as *mut Vec<u32>)).push(pid);
    }
    1
}

fn with_windows() -> Vec<u32> {
    let mut seen: Vec<u32> = Vec::new();
    unsafe { EnumWindows(Some(note_window), &mut seen as *mut Vec<u32> as LPARAM) };
    seen
}

// A program of the command line says so in its header (subsystem 3), a program with windows says 2.
fn console(file: &Path) -> bool {
    let mut head = [0u8; 4096];
    let size = fs::File::open(file).and_then(|mut file| file.read(&mut head)).unwrap_or(0);
    let at = u32::from_le_bytes([head[60], head[61], head[62], head[63]]) as usize;
    at + 94 <= size && head[at..at + 4] == *b"PE\0\0" && head[at + 92] == 3
}

// The name Windows itself shows for a program, like "Notepad"; the file name when it has none.
fn title(file: &Path) -> String {
    let own = || file.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let path: Vec<u16> = file.as_os_str().encode_wide().chain(Some(0)).collect();
    let size = unsafe { GetFileVersionInfoSizeW(path.as_ptr(), std::ptr::null_mut()) };
    if size == 0 {
        return own();
    }
    let mut info = vec![0u8; size as usize];
    if unsafe { GetFileVersionInfoW(path.as_ptr(), 0, size, info.as_mut_ptr().cast()) } == 0 {
        return own();
    }
    let ask = |what: &str| -> Option<&[u16]> {
        let (mut found, mut length) = (std::ptr::null_mut::<c_void>(), 0u32);
        let what: Vec<u16> = what.encode_utf16().chain(Some(0)).collect();
        let done = unsafe { VerQueryValueW(info.as_ptr().cast(), what.as_ptr(), &mut found, &mut length) };
        (done != 0 && !found.is_null() && length > 0).then(|| unsafe { std::slice::from_raw_parts(found.cast::<u16>(), length as usize) })
    };
    let language = ask(r"\VarFileInfo\Translation").filter(|pair| pair.len() >= 2).map(|pair| format!("{:04x}{:04x}", pair[0], pair[1])).unwrap_or_else(|| "040904b0".into());
    let name = ask(&format!(r"\StringFileInfo\{language}\FileDescription")).map(|text| String::from_utf16_lossy(text).trim_matches(['\0', ' ']).to_string()).unwrap_or_default();
    if name.is_empty() { own() } else { name }
}

fn programs(folder: &Path) -> Vec<Program> {
    let mut places = Vec::new();
    walk(folder, &mut places);
    let mut uses: Vec<(u32, Vec<PathBuf>)> = Vec::new();
    for place in places {
        for pid in users(&place) {
            match uses.iter_mut().find(|item| item.0 == pid) {
                Some(item) => item.1.push(place.clone()),
                None => uses.push((pid, vec![place.clone()])),
            }
        }
    }
    let own = unsafe { GetCurrentProcessId() };
    let mut found: Vec<Program> = uses.into_iter().filter(|item| item.0 != own).map(|(pid, uses)| {
        let mut may_end = true;
        let mut handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE | PROCESS_TERMINATE, 0, pid) };
        if handle.is_null() {
            may_end = false;
            handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        }
        let handle = (!handle.is_null()).then(|| Held(handle));
        let (began, file) = handle.as_ref().map(|held| (started(held.0), image(held.0))).unwrap_or_default();
        Program { pid, parent: 0, started: began, console: console(&file), file, window: false, alone: false, uses, handle, may_end }
    }).collect();
    let (above, windows) = (parents(), with_windows());
    for program in &mut found {
        program.parent = above.get(&program.pid).copied().unwrap_or(0);
        program.window = windows.contains(&program.pid);
        // Windows gives numbers out again: a "parent" that is younger than its child is another program.
        program.alone = !above.contains_key(&program.parent) || born(program.parent) > program.started;
    }
    found
}

fn born(pid: u32) -> u64 {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() { 0 } else { started(Held(handle).0) }
}

// Left behind by Rex Desk: a tool connection whose starter ended with the server. It stands in the server's folder, has no
// window, is a program of the command line and is older than the installer. What it started itself goes with it. A browser or an
// editor of the person has a window or is no such program, and a command of a working agent still has its starter.
fn left_behind(programs: &[Program], folder: &Path, before: u64) -> Vec<u32> {
    let stands = folder.join("app");
    let mut left: Vec<u32> = programs.iter().filter(|item| item.alone && item.console && !item.window && item.started != 0 && item.started < before && item.uses.contains(&stands)).map(|item| item.pid).collect();
    loop {
        let more: Vec<u32> = programs.iter().filter(|item| !item.alone && !left.contains(&item.pid) && left.contains(&item.parent)).map(|item| item.pid).collect();
        if more.is_empty() {
            return left;
        }
        left.extend(more);
    }
}

// Rex Desk's own two programs, by their whole path: a tool connection of another app can start the bundled node.exe again.
fn is_own(file: &Path, folder: &Path) -> bool {
    let same = |other: PathBuf| file.as_os_str().eq_ignore_ascii_case(other.as_os_str());
    same(folder.join("node").join("node.exe")) || folder.parent().is_some_and(|install| same(install.join("rex-desk.exe")))
}

fn one_line(text: &str, most: usize) -> String {
    text.chars().map(|letter| if letter.is_control() { ' ' } else { letter }).take(most).collect()
}

fn told(program: &Program, folder: &Path) -> String {
    let uses: Vec<String> = program.uses.iter().take(3).map(|place| match place.strip_prefix(folder) { Ok(rest) if !rest.as_os_str().is_empty() => rest.display().to_string(), _ => "the folder itself".into() }).collect();
    format!("{} (process {}, started by {}): {}", program.file.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "unknown".into()), program.pid, program.parent, uses.join(", "))
}

// Written here and not by the installer, whose log lines cannot hold a name in Khmer or Korean.
fn note(log: &str, text: &str) {
    let mut now = unsafe { std::mem::zeroed() };
    unsafe { GetSystemTime(&mut now) };
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(log) {
        let _ = write!(file, "{:04}-{:02}-{:02}T{:02}:{:02}:{:02} installer: {text}\r\n", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
    }
}

// Arguments: the folder (or file) in the way, where the answer goes, the installer's log, the installer's process, and "end".
pub fn run(args: &[String]) -> i32 {
    let [folder, answer, log, installer, rest @ ..] = args else { return 2 };
    let folder = PathBuf::from(folder);
    let mut found = programs(&folder);
    let left = left_behind(&found, &folder, installer.parse().map(born).unwrap_or(0));
    let mut ended = Vec::new();
    if rest.first().is_some_and(|word| word == "end") {
        found.retain(|program| {
            let Some(handle) = &program.handle else { return true };
            if !program.may_end || !(left.contains(&program.pid) || is_own(&program.file, &folder)) {
                return true;
            }
            // Ending the first one can end the next by itself.
            if unsafe { TerminateProcess(handle.0, 1) } != 0 {
                ended.push(told(program, &folder));
            }
            unsafe { WaitForSingleObject(handle.0, 3000) != WAIT_OBJECT_0 }
        });
    }
    let mut names: Vec<String> = Vec::new();
    for name in found.iter().map(|program| title(&program.file)).filter(|name| !name.is_empty()) {
        if !names.contains(&name) {
            names.push(name);
        }
    }
    let kind = if found.is_empty() { "" } else if !names.is_empty() && found.iter().all(|program| program.window) { "close" } else { "restart" };
    let names = one_line(&names[..names.len().min(3)].join(", "), 120);
    let who = one_line(&found.iter().map(|program| told(program, &folder)).collect::<Vec<_>>().join("; "), 900);
    if !ended.is_empty() {
        note(log, &format!("ended what Rex Desk left running: {}", one_line(&ended.join("; "), 900)));
    }
    // A static text of Windows shows one & as an underlined letter.
    let text = format!("\u{feff}[held]\r\nkind={kind}\r\nshown={}\r\nwho={who}\r\n", names.replace('&', "&&"));
    let bytes: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
    if !found.is_empty() && !fs::read(answer).is_ok_and(|last| last == bytes) {
        note(log, &format!("still open: {who}"));
        note(log, &format!("in the way: {kind} {names}"));
    }
    if fs::write(answer, bytes).is_ok() { 0 } else { 1 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command, Stdio};

    fn program(pid: u32, parent: u32, started: u64) -> Program {
        Program { pid, parent, started, file: PathBuf::new(), window: false, console: true, alone: false, uses: vec![PathBuf::from(r"C:\Rex\payload\app")], handle: None, may_end: false }
    }

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rex-holders-{name}-{}", std::process::id())).join("payload");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("app").join("src")).unwrap();
        fs::write(dir.join("app").join("src").join("server.js"), "x").unwrap();
        dir
    }

    fn standing(dir: &Path) -> Child {
        Command::new("cmd.exe").args(["/d", "/k"]).current_dir(dir).stdin(Stdio::piped()).stdout(Stdio::null()).creation_flags(0x0800_0000).spawn().unwrap()
    }

    #[test]
    fn a_program_standing_in_the_folder_is_named_with_the_place() {
        let dir = folder("stands");
        assert!(programs(&dir).is_empty());
        let mut child = standing(&dir.join("app"));
        std::thread::sleep(std::time::Duration::from_millis(500));
        let found = programs(&dir);
        assert_eq!(found.iter().map(|item| item.pid).collect::<Vec<_>>(), [child.id()]);
        assert_eq!(found[0].uses, [dir.join("app")]);
        assert_eq!(found[0].parent, std::process::id());
        assert_eq!(title(&found[0].file), "Windows Command Processor");
        assert!(found[0].console && !found[0].window && !found[0].alone);
        assert!(!console(Path::new(r"C:\Windows\explorer.exe")));
        assert!(fs::rename(&dir, dir.with_extension("old")).is_err());
        child.kill().unwrap();
        child.wait().unwrap();
        drop(found);
        assert!(programs(&dir).is_empty());
        fs::rename(&dir, dir.with_extension("old")).unwrap();
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn only_a_forgotten_tool_connection_counts_as_left_behind() {
        let folder = Path::new(r"C:\Rex\payload");
        let left = |all: &[Program]| left_behind(all, folder, 200);
        let tool = || Program { alone: true, ..program(10, 7, 100) };
        // The tool and all it started, a browser with a window too.
        assert_eq!(left(&[tool(), program(11, 10, 110), Program { window: true, console: false, ..program(12, 11, 120) }]), [10, 11, 12]);
        // A command of a working agent, whose starter still runs.
        assert!(left(&[program(20, 8, 100)]).is_empty());
        for other in [Program { window: true, ..tool() }, Program { console: false, ..tool() }, Program { started: 300, ..tool() }, Program { started: 0, ..tool() }, Program { uses: vec![folder.join("app").join("src")], ..tool() }] {
            assert!(left(&[other]).is_empty());
        }
    }

    #[test]
    fn rex_desks_own_programs_are_known_by_their_whole_path() {
        let payload = Path::new(r"C:\Apps\Rex Desk\payload");
        assert!(is_own(Path::new(r"c:\apps\rex desk\PAYLOAD\node\node.exe"), payload));
        assert!(is_own(Path::new(r"C:\Apps\Rex Desk\rex-desk.exe"), payload));
        assert!(!is_own(Path::new(r"C:\Program Files\nodejs\node.exe"), payload));
        assert!(!is_own(Path::new(r"C:\Apps\Rex Desk\other.exe"), payload));
        assert!(!is_own(Path::new(""), payload));
    }
}
