// The programs that run on this computer, as Windows itself lists them: for the Monitor page, and to find out whose number stands in
// runtime.lock (src/one-desk.js, owner.rs). Antivirus programs take a hidden PowerShell or tasklist that reads this for an attack.
use std::ptr::null_mut;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

#[link(name = "ntdll")]
extern "system" {
    fn NtQuerySystemInformation(class: i32, info: *mut core::ffi::c_void, size: u32, needed: *mut u32) -> i32;
    fn NtQueryInformationProcess(process: HANDLE, class: i32, info: *mut core::ffi::c_void, size: u32, needed: *mut u32) -> i32;
}
const PROCESSES: i32 = 5;
const COMMAND_LINE: i32 = 60;
const TOO_SMALL: i32 = 0xC000_0004_u32 as i32;

#[repr(C)]
struct Text { bytes: u16, _room: u16, at: *const u16 }
impl Text {
    unsafe fn read(&self) -> String { if self.at.is_null() { String::new() } else { String::from_utf16_lossy(std::slice::from_raw_parts(self.at, self.bytes as usize / 2)) } }
}

// SYSTEM_PROCESS_INFORMATION up to the memory in use. windows-sys names only some of these fields.
#[repr(C)]
struct Entry {
    next: u32, _threads: u32, _private: i64, _hard_faults: u32, _most_threads: u32, _cycles: u64,
    created: i64, user: i64, kernel: i64, name: Text, _priority: i32, pid: usize, parent: usize, _handles: u32, session: u32,
    _key: usize, _most_virtual: usize, _virtual: usize, _faults: u32, _most_memory: usize, memory: usize,
}

// started and spent in steps of 100 nanoseconds, started since the year 1601.
pub struct Program { pub pid: u32, pub parent: u32, pub name: String, pub started: u64, pub spent: u64, pub memory: u64, pub session: u32 }

// Empty when Windows does not tell.
pub fn all() -> Vec<Program> {
    let mut room = vec![0u64; 1 << 17];
    loop {
        let asked = unsafe { NtQuerySystemInformation(PROCESSES, room.as_mut_ptr() as _, std::mem::size_of_val(room.as_slice()) as u32, null_mut()) };
        if asked == TOO_SMALL && room.len() < 1 << 23 { room.resize(room.len() * 2, 0); continue; }
        return if asked < 0 { Vec::new() } else { unsafe { listed(room.as_ptr() as *const u8) } };
    }
}

unsafe fn listed(mut at: *const u8) -> Vec<Program> {
    let mut all = Vec::new();
    loop {
        let item = &*(at as *const Entry);
        all.push(Program { pid: item.pid as u32, parent: item.parent as u32, name: item.name.read(), started: item.created as u64, spent: (item.user + item.kernel) as u64, memory: item.memory as u64, session: item.session });
        if item.next == 0 { return all; }
        at = at.add(item.next as usize);
    }
}

// The line it was started with; nothing for a program we may not ask.
pub fn line(pid: u32) -> String {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return String::new(); }
        let mut room = vec![0u64; 8200];
        let asked = NtQueryInformationProcess(process, COMMAND_LINE, room.as_mut_ptr() as _, std::mem::size_of_val(room.as_slice()) as u32, null_mut());
        CloseHandle(process);
        let text = &*(room.as_ptr() as *const Text);
        if asked < 0 { String::new() } else { text.read() }
    }
}

pub fn on_one_line(text: &str) -> String { text.replace(['\t', '\r', '\n', '\0'], " ") }

fn since_1970(started: u64) -> u64 { (started / 10_000).saturating_sub(11_644_473_600_000) }

// `--rex-programs [pid]`: all programs or this one, one a line: number, parent, start in milliseconds since 1970, processor time in
// milliseconds, bytes of memory, name, command line. In the list of all, only programs of the person who is signed in are opened
// for their line: those of Windows itself (lsass above all) are never touched.
pub fn run(only: Option<u32>) -> i32 {
    let all = all();
    if all.is_empty() { return 1; }
    let own = std::process::id();
    let session = all.iter().find(|item| item.pid == own).map(|item| item.session);
    let mut text = String::from("programs\n");
    for item in all.iter().filter(|item| only.is_none() || only == Some(item.pid)) {
        let line = if only.is_some() || (item.session != 0 && Some(item.session) == session) { on_one_line(&line(item.pid)) } else { String::new() };
        text += &format!("{}\t{}\t{}\t{}\t{}\t{}\t{}\n", item.pid, item.parent, since_1970(item.started), item.spent / 10_000, item.memory, on_one_line(&item.name), line);
    }
    crate::native::out(text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_this_program_with_its_start_its_memory_and_its_line() {
        let own = std::process::id();
        let all = all();
        let me = all.iter().find(|item| item.pid == own).expect("this program is in the list");
        let file = std::env::current_exe().unwrap().file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(me.name, file);
        assert!(me.memory > 1 << 20, "{}", me.memory);
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        assert!(since_1970(me.started) <= now && now - since_1970(me.started) < 3_600_000, "{} {now}", since_1970(me.started));
        assert!(line(own).contains(file.trim_end_matches(".exe")), "{}", line(own));
        assert!(all.iter().any(|item| item.pid == 4), "the others are there too");
    }

    #[test]
    fn a_text_of_several_lines_stays_on_one() {
        assert_eq!(on_one_line("a\tb\r\nc\0"), "a b  c ");
    }
}
