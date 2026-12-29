// The entrance to the terminals (src/terminal-door.js, src/door-key.js). The server keeps a key in a folder of this person alone, new at
// every start. This program reads it, lets the server prove that it has the same one, and only then opens the desk and hands the
// page its own key. The same key must answer before and after a load: then the page in between came from that server.
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::PathBuf,
    time::{Duration, Instant},
};

// The same places as doorFolder in src/door-key.js.
#[cfg(windows)]
fn folders() -> Vec<PathBuf> { std::env::var_os("LOCALAPPDATA").map(|base| PathBuf::from(base).join("Rex Desk Door")).into_iter().collect() }
#[cfg(target_os = "macos")]
fn folders() -> Vec<PathBuf> { std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library").join("Application Support").join("Rex Desk Door")).into_iter().collect() }
// Two on Linux: a server that was started outside a login session does not know the first.
#[cfg(all(unix, not(target_os = "macos")))]
fn folders() -> Vec<PathBuf> {
    let set = |name: &str| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from);
    [set("XDG_RUNTIME_DIR").map(|base| base.join("rex-desk-door")), set("HOME").map(|home| home.join(".local").join("state").join("rex-desk-door"))].into_iter().flatten().collect()
}

fn letters(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    bytes.chunks(3).flat_map(|part| {
        let whole = part.iter().fold(0u32, |sum, byte| sum << 8 | *byte as u32) << (8 * (3 - part.len()));
        (0..=part.len()).map(move |at| LETTERS[(whole >> (18 - 6 * at)) as usize & 63] as char)
    }).collect()
}
fn hmac(key: &[u8], text: &[u8]) -> Vec<u8> {
    let mut block = [0u8; 64];
    if key.len() > 64 { block[..32].copy_from_slice(&Sha256::digest(key)); } else { block[..key.len()].copy_from_slice(key); }
    let pad = |with: u8| block.map(|byte| byte ^ with);
    let inner = Sha256::new().chain_update(pad(0x36)).chain_update(text).finalize();
    Sha256::new().chain_update(pad(0x5c)).chain_update(inner).finalize().to_vec()
}
fn said(key: &str, what: &str) -> String { letters(&hmac(key.as_bytes(), format!("rexdesk door 1|{what}").as_bytes())) }
fn proof(key: &str, nonce: &[u8], port: u16, pid: u64) -> String { said(key, &format!("prove|{}|{port}|{pid}", letters(nonce))) }
pub fn page_key(key: &str) -> String { said(key, "page") }
fn app_key(key: &str) -> String { said(key, "app") }

fn good_key(text: &str) -> Option<String> {
    let key = text.trim();
    (key.len() >= 32 && key.len() <= 128 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then(|| key.to_string())
}
fn key_in(folders: &[PathBuf], port: u16) -> Vec<String> {
    folders.iter().filter_map(|folder| rights::read(&folder.join(format!("terminal-{port}.key")))).filter_map(|text| good_key(&text)).collect()
}

// The whole answer, not only its next part: a program that sends a letter now and then would hold the desk for hours.
const ANSWERS: Duration = Duration::from_secs(6);

// What the server says to a number it cannot have seen before.
fn asked(port: u16, nonce: &[u8; 32], within: Duration) -> Option<(u64, String)> {
    let until = Instant::now() + within;
    let host = format!("127.0.0.1:{port}");
    let mut stream = TcpStream::connect_timeout(&host.parse::<SocketAddr>().ok()?, Duration::from_secs(2)).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).ok()?;
    stream.write_all(format!("POST /api/door/prove HTTP/1.0\r\nHost: {host}\r\nx-rex-desk: 1\r\nContent-Type: application/octet-stream\r\nContent-Length: 32\r\nConnection: close\r\n\r\n").as_bytes()).ok()?;
    stream.write_all(nonce).ok()?;
    let (mut answer, mut part) = (Vec::new(), [0u8; 1024]);
    while answer.len() < 8192 {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() { return None; }
        stream.set_read_timeout(Some(left)).ok()?;
        let size = stream.read(&mut part).ok()?;
        if size == 0 { break; }
        answer.extend_from_slice(&part[..size]);
    }
    read_answer(&String::from_utf8_lossy(&answer))
}
fn read_answer(text: &str) -> Option<(u64, String)> {
    let (head, body) = text.split_once("\r\n\r\n")?;
    if head.split_whitespace().nth(1) != Some("200") { return None; }
    let after = |name: &str| body.split_once(&format!("\"{name}\":")).map(|(_, rest)| rest.trim_start());
    let pid = after("pid")?.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok()?;
    let proof = after("proof")?.strip_prefix('"')?.split('"').next()?.to_string();
    Some((pid, proof))
}

// The key of the server that answers on the port, when it proves that it has it.
pub fn proven(port: u16) -> Option<String> { proven_in(&folders(), port) }
fn proven_in(folders: &[PathBuf], port: u16) -> Option<String> {
    key_in(folders, port).into_iter().find(|key| {
        let mut nonce = [0u8; 32];
        getrandom::fill(&mut nonce).is_ok() && asked(port, &nonce, ANSWERS).is_some_and(|(pid, answer)| answer == proof(key, &nonce, port, pid))
    })
}

// A line to the server for as long as this program runs. When it quits or crashes the system closes the line, and the server ends
// the terminals: nobody could see them any more. A new server gets a new line.
pub fn hold(port: u16) {
    loop {
        hold_once(&folders(), port);
        std::thread::sleep(Duration::from_secs(3));
    }
}
// Back when the line is gone. False when there was none.
fn hold_once(folders: &[PathBuf], port: u16) -> bool {
    let Some(key) = proven_in(folders, port) else { return false };
    line(port, &key).is_some()
}
fn line(port: u16, key: &str) -> Option<()> {
    let host = format!("127.0.0.1:{port}");
    let mut stream = TcpStream::connect_timeout(&host.parse::<SocketAddr>().ok()?, Duration::from_secs(2)).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).ok()?;
    stream.write_all(format!("POST /api/door/app HTTP/1.0\r\nHost: {host}\r\nx-rex-desk: 1\r\nx-rex-door: {}\r\nContent-Length: 0\r\n\r\n", app_key(key)).as_bytes()).ok()?;
    let mut part = [0u8; 512];
    let mut size = stream.read(&mut part).ok()?;
    if !String::from_utf8_lossy(&part[..size]).starts_with("HTTP/1.1 200") { return None; }
    while size > 0 { size = stream.read(&mut part).unwrap_or(0); }
    Some(())
}

pub trait Window {
    // The key the server proves to have now.
    fn proven(&mut self) -> Option<String>;
    // A file with text nobody saved, in a window that would be sent away.
    fn unsaved(&mut self) -> Option<String>;
    // Nothing of an earlier page runs any more, in no window of this program.
    fn empty(&mut self) -> bool;
    // What an earlier page may have left behind: service workers, their stores and the page cache.
    fn clear(&mut self) -> bool;
    fn load(&mut self);
}
#[derive(Debug, PartialEq, Eq)]
pub enum Opened { WithTerminal, Without, NotProven }

#[derive(Default)]
pub struct Known {
    // Of the server whose page the windows show, and nothing of an earlier page was left when it came in.
    key: Option<String>,
    // With this one clearing up did not work. Not again before the next key: every try takes the desk away for a while.
    failed: Option<String>,
    // With this one the page was told to load anew. Not twice, or it could go on for ever.
    sent: Option<String>,
    // It was told so and has not asked for it yet.
    anew: bool,
}
impl Known { pub const fn new() -> Self { Self { key: None, failed: None, sent: None, anew: false } } }

// Opens the desk. main: its main window too; a chat that gets its own window never sends the others away.
// anyway: also without a proof, and then without a terminal.
pub fn open(window: &mut impl Window, known: &mut Known, main: bool, anyway: bool) -> Opened {
    known.anew = false;
    let Some(key) = window.proven() else {
        // Nothing is opened, so what the windows show still comes from the server that is known: it may only have been busy.
        if !anyway { return Opened::NotProven; }
        known.key = None;
        window.load();
        return Opened::Without;
    };
    if known.key.as_ref() != Some(&key) {
        known.key = None;
        if main && known.failed.as_ref() != Some(&key) {
            // Later, when every window is free: the page is told so only after all of them said it.
            if window.unsaved().is_some() { known.sent = None; }
            else if window.empty() && window.clear() { known.key = Some(key); } else { known.failed = Some(key); }
        }
    }
    window.load();
    if known.key.is_some() { Opened::WithTerminal } else { Opened::Without }
}

// What the page of the main window hears when it asks for its key.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Answer {
    key: Option<String>,
    // Another server proves itself now than the one this page came from, so the page must be loaded anew first.
    again: bool,
    // That would take away what somebody wrote in this file.
    unsaved: Option<String>,
}
pub fn answer(now: Option<String>, known: &mut Known, unsaved: impl FnOnce() -> Option<String>) -> Answer {
    let mut answer = Answer::default();
    let Some(key) = now else { return answer };
    if known.key.as_ref() == Some(&key) { answer.key = Some(page_key(&key)); return answer; }
    if known.failed.as_ref() == Some(&key) { return answer; }
    answer.unsaved = unsaved();
    if answer.unsaved.is_none() && known.sent.as_ref() != Some(&key) { known.sent = Some(key); known.anew = true; answer.again = true; }
    answer
}
// The page asks for it only after it was told to, so nothing else loads the desk anew. Once each time.
pub fn may_load_anew(known: &mut Known) -> bool { std::mem::take(&mut known.anew) }

// Every page of the desk says which file has text nobody saved (ui/src/components/files/window.tsx): "+" and its name.
pub const LOOK: &str = "location.host+'|'+(window.rexUnsaved?window.rexUnsaved():'')";
// A page that gives no answer may hold some, so it counts as one that does. The name goes on to another page: only signs that mean nothing there.
pub fn unsaved(answer: Option<&str>, port: u16) -> Option<String> {
    let Some((place, name)) = answer.and_then(|answer| answer.trim().trim_matches('"').split_once('|')) else { return Some(String::new()) };
    let name = name.strip_prefix('+').filter(|_| place.ends_with(&format!(":{port}")))?;
    Some(if name.len() <= 900 && name.chars().all(|c| c.is_ascii_alphanumeric() || "%-_.!~*()".contains(c)) { name.to_string() } else { String::new() })
}

// Tells the page of the main window, and only our own page: an event reaches no page that is shown inside it.
// Its own origin, not that of its address: a page in a sandbox has the same address and no origin.
pub fn script(answer: &Answer, port: u16) -> String {
    let word = |text: &Option<String>| text.as_ref().map(|text| format!("'{text}'")).unwrap_or("null".into());
    format!("if(window.origin==='http://127.0.0.1:{port}')window.dispatchEvent(new CustomEvent('rex-door',{{detail:{{key:{},again:{},unsaved:{}}}}}))", word(&answer.key), answer.again, word(&answer.unsaved))
}

#[cfg(unix)]
mod rights {
    use std::{fs, io::Read, os::unix::fs::MetadataExt, path::Path};
    extern "C" { fn geteuid() -> u32; }

    fn own(found: &fs::Metadata) -> bool { found.uid() == unsafe { geteuid() } && found.mode() & 0o077 == 0 }
    pub fn read(file: &Path) -> Option<String> {
        let folder = fs::symlink_metadata(file.parent()?).ok()?;
        let named = fs::symlink_metadata(file).ok()?;
        if !folder.is_dir() || !own(&folder) || !named.is_file() { return None; }
        let mut open = fs::File::open(file).ok()?;
        let found = open.metadata().ok()?;
        // The opened file is the one that was looked at, not what a link led to in between.
        if !own(&found) || (found.dev(), found.ino()) != (named.dev(), named.ino()) { return None; }
        let mut text = String::new();
        open.by_ref().take(1024).read_to_string(&mut text).ok()?;
        Some(text)
    }
}

// Windows: this person, the system and administrators may open the folder and the file, nobody else, and nothing is taken over from the
// folder above. Set and then read back.
#[cfg(windows)]
mod rights {
    use std::{ffi::OsStr, io::Read, os::windows::{ffi::OsStrExt, io::{FromRawHandle, IntoRawHandle, AsRawHandle}}, path::Path, ptr::{null, null_mut}};
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, ERROR_ALREADY_EXISTS, GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo, SetSecurityInfo, SE_FILE_OBJECT};
    use windows_sys::Win32::Security::{GetAce, GetSecurityDescriptorControl, GetSecurityDescriptorDacl, GetTokenInformation, TokenUser, ACCESS_ALLOWED_ACE, ACL, DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SECURITY_ATTRIBUTES, SE_DACL_PROTECTED, TOKEN_QUERY, TOKEN_USER};
    use windows_sys::Win32::Storage::FileSystem::{CreateDirectoryW, CreateFileW, DeleteFileW, GetFileInformationByHandle, MoveFileExW, BY_HANDLE_FILE_INFORMATION, CREATE_NEW, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, OPEN_EXISTING, READ_CONTROL, WRITE_DAC};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    const SYSTEM: &str = "S-1-5-18";
    const ADMINISTRATORS: &str = "S-1-5-32-544";
    const ALLOWED: u8 = 0;

    fn wide(text: &OsStr) -> Vec<u16> { text.encode_wide().chain([0]).collect() }
    fn failed(what: &str) -> String { format!("{what} (error {})", unsafe { GetLastError() }) }
    fn name_of(sid: PSID) -> Option<String> {
        let mut text: *mut u16 = null_mut();
        unsafe {
            if sid.is_null() || ConvertSidToStringSidW(sid, &mut text) == 0 { return None; }
            let length = (0..).take_while(|at| *text.add(*at) != 0).count();
            let name = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
            LocalFree(text as _);
            Some(name)
        }
    }
    fn me() -> Option<String> {
        unsafe {
            let mut token: HANDLE = null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 { return None; }
            let mut room = [0u64; 32];
            let mut size = 0;
            let found = GetTokenInformation(token, TokenUser, room.as_mut_ptr() as _, std::mem::size_of_val(&room) as u32, &mut size);
            CloseHandle(token);
            if found == 0 { return None; }
            name_of((*(room.as_ptr() as *const TOKEN_USER)).User.Sid)
        }
    }

    struct Description(PSECURITY_DESCRIPTOR);
    impl Drop for Description { fn drop(&mut self) { unsafe { LocalFree(self.0 as _) }; } }
    fn for_us(folder: bool) -> Result<Description, String> {
        let me = me().ok_or("this person has no number")?;
        let down = if folder { "OICI" } else { "" };
        let text = format!("O:{me}D:P(A;{down};FA;;;SY)(A;{down};FA;;;BA)(A;{down};FA;;;{me})");
        let mut made: PSECURITY_DESCRIPTOR = null_mut();
        if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(OsStr::new(&text)).as_ptr(), 1, &mut made, null_mut()) } == 0 { return Err(failed("the rights could not be written down")); }
        Ok(Description(made))
    }

    fn open(path: &Path, access: u32) -> Option<std::fs::File> {
        let handle = unsafe { CreateFileW(wide(path.as_os_str()).as_ptr(), access, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, null(), OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, null_mut()) };
        (handle != INVALID_HANDLE_VALUE).then(|| unsafe { std::fs::File::from_raw_handle(handle as _) })
    }
    fn is(file: &std::fs::File, folder: bool) -> bool {
        let mut about: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        let known = unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut about) } != 0;
        known && about.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0 && (about.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) == folder
    }
    // Owner and everybody who is let in must be this person, the system or administrators.
    fn only_ours(file: &std::fs::File) -> bool {
        let Some(me) = me() else { return false };
        let ours = |sid: PSID| name_of(sid).is_some_and(|name| name == me || name == SYSTEM || name == ADMINISTRATORS);
        unsafe {
            let (mut owner, mut list, mut made): (PSID, *mut ACL, PSECURITY_DESCRIPTOR) = (null_mut(), null_mut(), null_mut());
            if GetSecurityInfo(file.as_raw_handle() as _, SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION, &mut owner, null_mut(), &mut list, null_mut(), &mut made) != 0 { return false; }
            let made = Description(made);
            let (mut control, mut revision) = (0, 0);
            // No list at all means everybody.
            if list.is_null() || !ours(owner) || GetSecurityDescriptorControl(made.0, &mut control, &mut revision) == 0 || control & SE_DACL_PROTECTED == 0 { return false; }
            (0..(*list).AceCount as u32).all(|at| {
                let mut entry = null_mut();
                if GetAce(list, at, &mut entry) == 0 { return false; }
                let entry = entry as *const ACCESS_ALLOWED_ACE;
                (*entry).Header.AceType == ALLOWED && ours(&(*entry).SidStart as *const u32 as PSID)
            })
        }
    }

    pub fn read(file: &Path) -> Option<String> {
        let folder = open(file.parent()?, READ_CONTROL)?;
        if !is(&folder, true) || !only_ours(&folder) { return None; }
        let key = open(file, GENERIC_READ)?;
        if !is(&key, false) || !only_ours(&key) { return None; }
        let mut text = String::new();
        key.take(1024).read_to_string(&mut text).ok()?;
        Some(text)
    }

    fn own_folder(folder: &Path) -> Result<(), String> {
        let rights = for_us(true)?;
        let with = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: rights.0, bInheritHandle: 0 };
        if unsafe { CreateDirectoryW(wide(folder.as_os_str()).as_ptr(), &with) } == 0 && unsafe { GetLastError() } != ERROR_ALREADY_EXISTS { return Err(failed("the folder could not be made")); }
        let open = open(folder, READ_CONTROL | WRITE_DAC).ok_or_else(|| failed("the folder could not be opened"))?;
        if !is(&open, true) { return Err("a link or a file is in the place of the folder".into()); }
        if only_ours(&open) { return Ok(()); }
        let (mut list, mut there, mut usual): (*mut ACL, i32, i32) = (null_mut(), 0, 0);
        unsafe {
            if GetSecurityDescriptorDacl(rights.0, &mut there, &mut list, &mut usual) == 0 || SetSecurityInfo(open.as_raw_handle() as _, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, null_mut(), null_mut(), list, null()) != 0 { return Err(failed("the rights of the folder could not be set")); }
        }
        if only_ours(&open) { Ok(()) } else { Err("others may open the folder".into()) }
    }

    pub fn keep(file: &Path, key: &str) -> Result<(), String> {
        let folder = file.parent().ok_or("no folder")?;
        own_folder(folder)?;
        // A new file under a new name, then moved over: what somebody put there before is never written into.
        let mut number = [0u8; 6];
        getrandom::fill(&mut number).map_err(|error| error.to_string())?;
        let fresh = folder.join(format!("{}.new", super::letters(&number)));
        let rights = for_us(false)?;
        let with = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: rights.0, bInheritHandle: 0 };
        let handle = unsafe { CreateFileW(wide(fresh.as_os_str()).as_ptr(), GENERIC_WRITE, 0, &with, CREATE_NEW, FILE_FLAG_OPEN_REPARSE_POINT, null_mut()) };
        if handle == INVALID_HANDLE_VALUE { return Err(failed("the key could not be written")); }
        let mut out = unsafe { std::fs::File::from_raw_handle(handle as _) };
        let written = std::io::Write::write_all(&mut out, key.as_bytes()).map_err(|error| error.to_string());
        unsafe { CloseHandle(out.into_raw_handle() as _) };
        let done = written.and_then(|_| if unsafe { MoveFileExW(wide(fresh.as_os_str()).as_ptr(), wide(file.as_os_str()).as_ptr(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) } == 0 { Err(failed("the key could not be put in its place")) } else { Ok(()) });
        if done.is_err() { unsafe { DeleteFileW(wide(fresh.as_os_str()).as_ptr()) }; return done; }
        if read(file).as_deref() == Some(key) { return Ok(()); }
        unsafe { DeleteFileW(wide(file.as_os_str()).as_ptr()) };
        Err("others may read the key".into())
    }
}

// rex-desk.exe --rex-door-key <file>, with the key on stdin: Windows' part of src/door-key.js.
#[cfg(windows)]
pub fn run(file: &str) -> i32 {
    let mut text = String::new();
    if std::io::stdin().take(1024).read_to_string(&mut text).is_err() { return 2; }
    let Some(key) = good_key(&text) else { return 2 };
    match rights::keep(std::path::Path::new(file), &key) {
        Ok(()) => if std::io::stdout().write_all(b"ok").is_ok() { 0 } else { 2 },
        Err(why) => { let _ = writeln!(std::io::stderr(), "{why}"); 1 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, net::TcpListener, path::Path};

    fn place(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("rex-door-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        folder
    }
    #[cfg(windows)]
    fn keep(folder: &Path, port: u16, key: &str) { rights::keep(&folder.join(format!("terminal-{port}.key")), key).unwrap(); }
    #[cfg(unix)]
    fn keep(folder: &Path, port: u16, key: &str) {
        use std::os::unix::fs::PermissionsExt;
        let file = folder.join(format!("terminal-{port}.key"));
        fs::create_dir_all(folder).unwrap();
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(&file, key).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    }

    // The numbers come from Node: src/door-key.js must say the same.
    #[test]
    fn says_what_the_server_says() {
        let key = "k".repeat(43);
        let nonce: Vec<u8> = (0..32).collect();
        assert_eq!(letters(&nonce), "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
        assert_eq!(letters(&[255]), "_w");
        assert_eq!(proof(&key, &nonce, 5001, 1234), "r7J8wEb0HPrStDpjJHczt8USmfhGwN6L9K3FNIfIwUo");
        assert_eq!(page_key(&key), "xR0PGOsmswQvygIn1kws7YgXd3kmWVelXZ5buJE_Qic");
        assert_eq!(app_key(&key), "LRvWWkCoxX1Y6r0Az5soUO1LybUpA-Y9iC20xXdtfUM");
    }

    #[test]
    fn reads_the_answer_and_nothing_else() {
        assert_eq!(read_answer("HTTP/1.1 200 OK\r\nA: b\r\n\r\n{\"pid\":77,\"proof\":\"ab-_\"}"), Some((77, "ab-_".into())));
        for no in ["", "HTTP/1.1 403 Forbidden\r\n\r\n{\"pid\":77,\"proof\":\"ab\"}", "HTTP/1.1 200 OK\r\n\r\n{\"pid\":\"x\",\"proof\":\"ab\"}", "HTTP/1.1 200 OK\r\n\r\n{\"pid\":77}"] { assert_eq!(read_answer(no), None, "{no}"); }
    }

    // One server for one question. key: the one it answers with.
    fn server_with(key: Option<String>) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut got = Vec::new();
            let mut room = [0u8; 1024];
            loop {
                let count = stream.read(&mut room).unwrap_or(0);
                got.extend_from_slice(&room[..count]);
                let end = got.windows(4).position(|four| four == b"\r\n\r\n");
                if count == 0 || end.is_some_and(|at| got.len() >= at + 36) { break; }
            }
            let nonce = got[got.len() - 32..].to_vec();
            let answer = match key { Some(key) => format!("HTTP/1.1 200 OK\r\n\r\n{{\"pid\":9,\"proof\":\"{}\"}}", proof(&key, &nonce, port, 9)), None => "HTTP/1.1 200 OK\r\n\r\n<html>hello</html>".into() };
            let _ = stream.write_all(answer.as_bytes());
        });
        port
    }

    #[test]
    fn only_the_server_with_the_key_of_the_file_is_the_server() {
        let (folder, key) = (place("proof"), "a".repeat(43));
        let good = server_with(Some(key.clone()));
        assert_eq!(proven_in(&[folder.clone()], good), None, "no file");
        let good = server_with(Some(key.clone()));
        keep(&folder, good, &key);
        assert_eq!(proven_in(&[place("none"), folder.clone()], good), Some(key.clone()));
        for other in [Some("b".repeat(43)), None] {
            let port = server_with(other);
            keep(&folder, port, &key);
            assert_eq!(proven_in(&[folder.clone()], port), None);
        }
        let _ = fs::remove_dir_all(&folder);
    }

    #[test]
    fn the_line_stays_until_the_server_closes_it_and_only_a_proven_server_gets_one() {
        let (folder, key) = (place("line"), "a".repeat(43));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let theirs = key.clone();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut room = [0u8; 1024];
            let size = stream.read(&mut room).unwrap();
            let asked = String::from_utf8_lossy(&room[..size]).into_owned();
            stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n\n").unwrap();
            std::thread::sleep(Duration::from_millis(400));
            (asked.starts_with("POST /api/door/app HTTP/1.0\r\n") && asked.contains(&format!("x-rex-door: {}\r\n", app_key(&theirs))), asked.contains(&theirs))
        });
        let from = std::time::Instant::now();
        assert_eq!(line(port, &key), Some(()));
        assert!(from.elapsed() >= Duration::from_millis(400), "it waited for the end");
        assert_eq!(server.join().unwrap(), (true, false), "with its own word, never the key itself");
        let other = server_with(Some("b".repeat(43)));
        keep(&folder, other, &key);
        assert!(!hold_once(&[folder.clone()], other));
        let _ = fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_new_key_replaces_the_old_one_and_a_broken_one_is_none() {
        let folder = place("keep");
        keep(&folder, 5001, &"a".repeat(43));
        keep(&folder, 5001, &"b".repeat(43));
        assert_eq!(key_in(&[folder.clone()], 5001), vec!["b".repeat(43)]);
        assert!(key_in(&[folder.clone()], 5002).is_empty());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1, "nothing half written is left");
        assert_eq!(good_key("short"), None);
        assert_eq!(good_key(&format!("{}\n", "a".repeat(43))), Some("a".repeat(43)));
        assert_eq!(good_key(&format!("{} x", "a".repeat(43))), None);
        let _ = fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_key_that_others_can_read_is_none() {
        let folder = place("open");
        keep(&folder, 5001, &"a".repeat(43));
        let file = folder.join("terminal-5001.key");
        // Written like any other file: it takes over the rights of the folder above, or gets the usual ones.
        fs::remove_file(&file).unwrap();
        fs::write(&file, "a".repeat(43)).unwrap();
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap(); }
        assert!(key_in(&[folder.clone()], 5001).is_empty(), "the file");
        // A folder made in the usual way, with a good file in it.
        let usual = place("usual");
        fs::create_dir_all(&usual).unwrap();
        keep(&folder, 5001, &"a".repeat(43));
        fs::rename(&file, usual.join("terminal-5001.key")).unwrap();
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; fs::set_permissions(&usual, fs::Permissions::from_mode(0o755)).unwrap(); }
        assert!(key_in(&[usual.clone()], 5001).is_empty(), "the folder");
        #[cfg(windows)]
        {
            // The program closes it again.
            keep(&usual, 5001, &"c".repeat(43));
            assert_eq!(key_in(&[usual.clone()], 5001), vec!["c".repeat(43)]);
        }
        let _ = (fs::remove_dir_all(&folder), fs::remove_dir_all(&usual));
    }

    #[test]
    fn a_server_that_answers_letter_by_letter_does_not_hold_the_desk() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            while stream.write_all(b"H").is_ok() { std::thread::sleep(Duration::from_millis(100)); }
        });
        let from = Instant::now();
        assert_eq!(asked(port, &[7; 32], Duration::from_millis(700)), None);
        assert!(from.elapsed() < Duration::from_millis(3000), "{:?}", from.elapsed());
    }

    #[derive(Default)]
    struct Told { keys: Vec<Option<String>>, did: Vec<&'static str>, cannot: &'static str }
    impl Window for Told {
        fn proven(&mut self) -> Option<String> { self.did.push("prove"); self.keys.remove(0) }
        fn unsaved(&mut self) -> Option<String> { self.did.push("ask"); (self.cannot == "ask").then(|| "Notes.md".into()) }
        fn empty(&mut self) -> bool { self.did.push("empty"); self.cannot != "empty" }
        fn clear(&mut self) -> bool { self.did.push("clear"); self.cannot != "clear" }
        fn load(&mut self) { self.did.push("load"); }
    }
    fn told(key: Option<&str>, cannot: &'static str) -> Told { Told { keys: vec![key.map(String::from)], did: vec![], cannot } }
    fn with(key: &str) -> Known { Known { key: Some(key.into()), ..Known::new() } }
    // What the page hears while this key is proven and no text waits.
    fn heard(key: &str, known: &mut Known) -> Answer { answer(Some(key.into()), known, || None) }
    fn gets(key: &str) -> Answer { Answer { key: Some(page_key(key)), ..Answer::default() } }
    fn anew() -> Answer { Answer { again: true, ..Answer::default() } }

    #[test]
    fn the_desk_is_loaded_anew_only_after_the_page_was_told_to_ask_for_it() {
        let mut known = with("one");
        assert!(!may_load_anew(&mut known));
        assert_eq!(heard("one", &mut known), gets("one"));
        answer(Some("two".into()), &mut known, || Some("Notes.md".into()));
        assert!(!may_load_anew(&mut known), "text somebody wrote comes first");
        assert_eq!(heard("two", &mut known), anew());
        assert!(may_load_anew(&mut known));
        assert!(!may_load_anew(&mut known), "once");
        // Opened for another reason meanwhile.
        assert_eq!(heard("three", &mut known), anew());
        open(&mut told(Some("three"), ""), &mut known, true, false);
        assert!(!may_load_anew(&mut known));
    }

    #[test]
    fn proves_then_clears_then_loads() {
        let mut known = Known::new();
        let mut first = told(Some("one"), "");
        assert_eq!(open(&mut first, &mut known, true, false), Opened::WithTerminal);
        assert_eq!(first.did, ["prove", "ask", "empty", "clear", "load"]);
        let mut again = told(Some("one"), "");
        assert_eq!(open(&mut again, &mut known, true, false), Opened::WithTerminal);
        assert_eq!(again.did, ["prove", "load"], "the same server: nothing foreign can have come in");
        let mut new = told(Some("two"), "");
        open(&mut new, &mut known, true, true);
        assert_eq!(new.did, ["prove", "ask", "empty", "clear", "load"]);
        assert_eq!(heard("two", &mut known), gets("two"));
    }

    #[test]
    fn without_a_proof_nothing_is_loaded_and_without_clearing_there_is_no_key() {
        let mut known = with("one");
        let mut none = told(None, "");
        assert_eq!(open(&mut none, &mut known, true, false), Opened::NotProven);
        assert_eq!(none.did, ["prove"]);
        let mut anyway = told(None, "");
        assert_eq!(open(&mut anyway, &mut known, true, true), Opened::Without);
        assert_eq!(anyway.did, ["prove", "load"]);
        assert_eq!(heard("one", &mut known), anew(), "what was known counts no more: the page came from somebody without a proof");
        for cannot in ["empty", "clear"] {
            let mut known = with("one");
            let mut left = told(Some("two"), cannot);
            assert_eq!(open(&mut left, &mut known, true, false), Opened::Without);
            assert_eq!(left.did.last(), Some(&"load"), "the desk opens all the same");
            assert_eq!(heard("two", &mut known).key, None);
        }
    }

    #[test]
    fn a_server_that_was_busy_once_is_still_the_same_and_no_window_is_sent_away() {
        let mut known = with("one");
        open(&mut told(None, ""), &mut known, true, false);
        let mut later = told(Some("one"), "");
        assert_eq!(open(&mut later, &mut known, true, false), Opened::WithTerminal);
        assert_eq!(later.did, ["prove", "load"]);
    }

    #[test]
    fn text_nobody_saved_stays_where_it_is_and_the_page_hears_which_file() {
        let mut known = with("one");
        let mut writes = told(Some("two"), "ask");
        assert_eq!(open(&mut writes, &mut known, true, false), Opened::Without);
        assert_eq!(writes.did, ["prove", "ask", "load"], "no window was sent away and nothing cleared");
        let file = || Some("Notes.md".to_string());
        for _ in 0..3 { assert_eq!(answer(Some("two".into()), &mut known, file), Answer { unsaved: file(), ..Answer::default() }); }
        // Saved: the next time somebody wants a terminal, the desk is loaded anew and has one.
        assert_eq!(heard("two", &mut known), anew());
        assert_eq!(open(&mut told(Some("two"), ""), &mut known, true, false), Opened::WithTerminal);
        assert_eq!(heard("two", &mut known), gets("two"));
    }

    #[test]
    fn a_page_is_never_told_twice_to_load_anew() {
        for cannot in ["empty", "clear"] {
            let mut known = with("one");
            assert_eq!(heard("two", &mut known), anew());
            open(&mut told(Some("two"), cannot), &mut known, true, false);
            for _ in 0..3 { assert_eq!(heard("two", &mut known), Answer::default(), "{cannot}"); }
        }
        // Opened without a terminal because clearing up did not work: the page is not sent into the same again.
        for cannot in ["empty", "clear"] {
            let mut known = Known::new();
            open(&mut told(Some("one"), cannot), &mut known, true, false);
            assert_eq!(heard("one", &mut known), Answer::default());
            let mut later = told(Some("one"), "");
            assert_eq!(open(&mut later, &mut known, true, false), Opened::Without);
            assert_eq!(later.did, ["prove", "load"], "and no window goes away for it");
            // A server that has started anew has a new key, and so a new try.
            assert_eq!(open(&mut told(Some("two"), ""), &mut known, true, false), Opened::WithTerminal);
        }
    }

    #[test]
    fn a_window_that_was_slow_once_does_not_keep_the_terminal_away() {
        let mut known = with("one");
        assert_eq!(heard("two", &mut known), anew());
        assert_eq!(open(&mut told(Some("two"), "ask"), &mut known, true, false), Opened::Without);
        assert_eq!(heard("two", &mut known), anew(), "every window is free now");
        assert_eq!(open(&mut told(Some("two"), ""), &mut known, true, false), Opened::WithTerminal);
        assert_eq!(heard("two", &mut known), gets("two"));
    }

    #[test]
    fn a_chat_that_gets_its_own_window_sends_nobody_away() {
        let mut known = with("one");
        let mut chat = told(Some("two"), "");
        assert_eq!(open(&mut chat, &mut known, false, false), Opened::Without);
        assert_eq!(chat.did, ["prove", "load"]);
        assert_eq!(heard("two", &mut known), anew(), "the main window still shows the page of before");
    }

    #[test]
    fn a_window_says_whether_it_holds_text() {
        let says = |answer: &str| unsaved(Some(answer), 5001);
        assert_eq!(says("\"127.0.0.1:5001|\""), None);
        assert_eq!(says("\"127.0.0.1:5001|+Notes%20of%20May.md\"").as_deref(), Some("Notes%20of%20May.md"));
        assert_eq!(says("\"tauri.localhost|\""), None, "the start page");
        assert_eq!(says("\"|\""), None, "nothing loaded yet");
        assert_eq!(unsaved(None, 5001).as_deref(), Some(""), "no answer");
        assert_eq!(says("null").as_deref(), Some(""));
        // What a page says reaches the main window only as a name.
        for bad in ["\"127.0.0.1:5001|+');alert(1)//\"", "\"127.0.0.1:5001|+a\\u0027b\"", "\"127.0.0.1:5001|+a b\""] { assert_eq!(says(bad).as_deref(), Some(""), "{bad}"); }
        assert!(script(&Answer { unsaved: Some("Notes.md".into()), ..Answer::default() }, 5001).ends_with("{detail:{key:null,again:false,unsaved:'Notes.md'}}))"));
    }

    #[test]
    fn the_page_gets_its_key_only_from_the_server_that_was_there_before() {
        assert_eq!(heard("one", &mut with("one")), gets("one"));
        assert_eq!(heard("two", &mut with("one")), anew());
        assert_eq!(answer(None, &mut with("one"), || None), Answer::default());
        assert_eq!(heard("one", &mut Known::new()), anew());
    }
}
