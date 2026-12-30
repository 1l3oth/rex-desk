// What the terminals (src/terminals.js, src/terminal-host.js) need from Windows and Node cannot do.
//
// The process that holds them runs in a Windows Job of its own: when it crashes, Windows ends every program in its terminals. This
// program makes the Job, starts the process in it, gives that process the only handle and leaves, so it never stands in the way of
// an update.
use std::collections::HashMap;
use std::io::Write;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{CloseHandle, DuplicateHandle, SetHandleInformation, DUPLICATE_SAME_ACCESS, FILETIME, HANDLE, HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::TOKEN_QUERY;
use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows_sys::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
use windows_sys::Win32::System::JobObjects::{CreateJobObjectW, JobObjectExtendedLimitInformation, OpenJobObjectW, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE};
use windows_sys::Win32::System::Threading::{CreateProcessW, DeleteProcThreadAttributeList, GetCurrentProcess, GetProcessTimes, GetStartupInfoW, InitializeProcThreadAttributeList, OpenProcess, OpenProcessToken, TerminateProcess, UpdateProcThreadAttribute, CREATE_NO_WINDOW, EXTENDED_STARTUPINFO_PRESENT, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROC_THREAD_ATTRIBUTE_JOB_LIST, PROCESS_QUERY_LIMITED_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOEXW, STARTUPINFOW};

const JOB_OBJECT_SET_ATTRIBUTES: u32 = 0x2;

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain([0]).collect() }

pub fn ends_all(job: HANDLE, yes: bool) -> bool {
    let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
    if yes { limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; }
    unsafe { SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits as *const _ as _, std::mem::size_of_val(&limits) as u32) != 0 }
}

// `--rex-held <program> <script>`. The script gets the Job's name and this program's place. 0 when it runs.
pub fn start(program: &str, script: &str) -> i32 {
    let mut random = [0u8; 16];
    let own = std::env::current_exe().map(|file| file.to_string_lossy().into_owned()).unwrap_or_default();
    if [program, script, &own].iter().any(|text| text.is_empty() || text.contains('"')) || getrandom::fill(&mut random).is_err() { return 2; }
    let name = format!("Local\\RexDesk-{}", random.iter().map(|byte| format!("{byte:02x}")).collect::<String>());
    unsafe {
        let job = CreateJobObjectW(null(), wide(&name).as_ptr());
        if job.is_null() { return 1; }
        let done = ends_all(job, true) && start_in(job, program, &format!("\"{program}\" \"{script}\" {name} \"{own}\""));
        CloseHandle(job);
        if done { 0 } else { 1 }
    }
}

// The open files a program gets from the one that starts it, as Node and the C runtime write them: how many, a byte about each, then
// their handles. The server's line to the terminals is number 3: Node closes number 0 as soon as this program has left.
unsafe fn lines(block: *const u8, size: usize) -> Vec<HANDLE> {
    if block.is_null() || size < 4 { return Vec::new(); }
    let count = (block as *const u32).read_unaligned() as usize;
    if count > 16 || size < 4 + count * (1 + std::mem::size_of::<HANDLE>()) { return Vec::new(); }
    (0..count).map(|at| (block.add(4 + count + at * std::mem::size_of::<HANDLE>()) as *const HANDLE).read_unaligned()).filter(|handle| !handle.is_null() && *handle != INVALID_HANDLE_VALUE).collect()
}

unsafe fn start_in(job: HANDLE, program: &str, line: &str) -> bool {
    let mut given: STARTUPINFOW = std::mem::zeroed();
    GetStartupInfoW(&mut given);
    let mut own = lines(given.lpReserved2, given.cbReserved2 as usize);
    if own.iter().any(|line| SetHandleInformation(*line, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) == 0) { return false; }
    own.sort(); own.dedup();
    if own.is_empty() { return false; }
    let mut size = 0;
    InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size);
    let mut room = vec![0usize; size.div_ceil(std::mem::size_of::<usize>())];
    let list = room.as_mut_ptr() as _;
    if InitializeProcThreadAttributeList(list, 2, 0, &mut size) == 0 { return false; }
    // In the Job from its first moment, and nothing of ours goes along but the lines the server gave.
    let ready = UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST as usize, &job as *const _ as _, std::mem::size_of::<HANDLE>(), null_mut(), null()) != 0
        && UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize, own.as_ptr() as _, std::mem::size_of_val(own.as_slice()), null_mut(), null()) != 0;
    let mut about: STARTUPINFOEXW = std::mem::zeroed();
    about.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
    about.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    (about.StartupInfo.hStdInput, about.StartupInfo.hStdOutput, about.StartupInfo.hStdError) = (given.hStdInput, given.hStdOutput, given.hStdError);
    (about.StartupInfo.lpReserved2, about.StartupInfo.cbReserved2) = (given.lpReserved2, given.cbReserved2);
    about.lpAttributeList = list;
    let mut process: PROCESS_INFORMATION = std::mem::zeroed();
    let started = ready && CreateProcessW(wide(program).as_ptr(), wide(line).as_mut_ptr(), null(), null(), 1, EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW, null(), null(), &about.StartupInfo, &mut process) != 0;
    DeleteProcThreadAttributeList(list);
    if !started { return false; }
    // Not one that its children get too: then the Job would outlive it.
    let mut theirs: HANDLE = null_mut();
    let handed = DuplicateHandle(GetCurrentProcess(), job, process.hProcess, &mut theirs, 0, 0, DUPLICATE_SAME_ACCESS) != 0;
    if !handed { TerminateProcess(process.hProcess, 1); }
    CloseHandle(process.hThread); CloseHandle(process.hProcess);
    handed
}

// `--rex-let-go <name>`, before that process ends by itself: its terminals are closed then, and a program with a window of its own
// that was opened from one (an editor with unsaved text) goes on.
pub fn let_go(name: &str) -> i32 {
    if !name.starts_with("Local\\RexDesk-") { return 2; }
    unsafe {
        let job = OpenJobObjectW(JOB_OBJECT_SET_ATTRIBUTES, 0, wide(name).as_ptr());
        if job.is_null() { return 1; }
        let done = ends_all(job, false);
        CloseHandle(job);
        if done { 0 } else { 1 }
    }
}

// `--rex-environment`: the person's settings as Windows gives them to a new program now, with everything installed since Rex Desk
// started and nothing of Rex Desk's own. NAME=value, each ended by a zero byte.
pub fn environment() -> i32 {
    unsafe {
        let mut token: HANDLE = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 { return 1; }
        let mut block: *mut core::ffi::c_void = null_mut();
        let made = CreateEnvironmentBlock(&mut block, token, 0);
        CloseHandle(token);
        if made == 0 { return 1; }
        let (mut at, mut text) = (block as *const u16, Vec::new());
        while *at != 0 {
            let mut end = at;
            while *end != 0 { end = end.add(1); }
            text.extend_from_slice(String::from_utf16_lossy(std::slice::from_raw_parts(at, end.offset_from(at) as usize)).as_bytes());
            text.push(0);
            at = end.add(1);
        }
        DestroyEnvironmentBlock(block);
        out(&text)
    }
}

fn out(bytes: &[u8]) -> i32 { let mut to = std::io::stdout(); if to.write_all(bytes).and_then(|_| to.flush()).is_ok() { 0 } else { 2 } }

struct Program { pid: u32, parent: u32, name: String, line: String }

// `--rex-under <pid>...`: these programs and everything below them, one a line: number, parent, name, command line.
pub fn under(roots: &[String]) -> i32 {
    let roots: Vec<u32> = roots.iter().filter_map(|text| text.parse().ok()).collect();
    let mut text = String::from("programs\n");
    for item in below(&roots, programs()) {
        text += &format!("{}\t{}\t{}\t{}\n", item.pid, item.parent, item.name, item.line.replace(['\t', '\r', '\n', '\0'], " "));
    }
    out(text.as_bytes())
}

fn below(roots: &[u32], all: Vec<(u32, u32, String)>) -> Vec<Program> {
    let mut children: HashMap<u32, Vec<usize>> = HashMap::new();
    for (at, (pid, parent, _)) in all.iter().enumerate() { if pid != parent { children.entry(*parent).or_default().push(at); } }
    let mut found: Vec<Program> = Vec::new();
    let mut next: Vec<(usize, u64)> = all.iter().enumerate().filter(|(_, item)| roots.contains(&item.0)).map(|(at, _)| (at, 0)).collect();
    while let Some((at, parents)) = next.pop() {
        let (pid, parent, name) = &all[at];
        let (started, line) = about(*pid);
        // A number is given out again: a program older than its "parent" belongs to another one.
        if started < parents || found.iter().any(|item| item.pid == *pid) { continue; }
        found.push(Program { pid: *pid, parent: *parent, name: name.clone(), line });
        next.extend(children.get(pid).into_iter().flatten().map(|child| (*child, started)));
    }
    found
}

pub fn programs() -> Vec<(u32, u32, String)> {
    let mut all = Vec::new();
    unsafe {
        let list = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if list == INVALID_HANDLE_VALUE { return all; }
        let mut item: PROCESSENTRY32W = std::mem::zeroed();
        item.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(list, &mut item);
        while more != 0 {
            let end = item.szExeFile.iter().position(|unit| *unit == 0).unwrap_or(item.szExeFile.len());
            all.push((item.th32ProcessID, item.th32ParentProcessID, String::from_utf16_lossy(&item.szExeFile[..end])));
            more = Process32NextW(list, &mut item);
        }
        CloseHandle(list);
    }
    all
}

#[link(name = "ntdll")]
extern "system" { fn NtQueryInformationProcess(process: HANDLE, class: i32, info: *mut core::ffi::c_void, size: u32, needed: *mut u32) -> i32; }
const PROCESS_COMMAND_LINE: i32 = 60;
#[repr(C)]
struct Text { bytes: u16, room: u16, at: *const u16 }

// When it started, and the line it was started with. Zero and nothing for a program we may not ask.
fn about(pid: u32) -> (u64, String) {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return (0, String::new()); }
        let mut times: [FILETIME; 4] = std::mem::zeroed();
        let [started, ended, kernel, user] = &mut times;
        let known = GetProcessTimes(process, started, ended, kernel, user) != 0;
        let since = if known { (started.dwHighDateTime as u64) << 32 | started.dwLowDateTime as u64 } else { 0 };
        let mut room = vec![0u64; 8200];
        let size = std::mem::size_of_val(room.as_slice()) as u32;
        let asked = NtQueryInformationProcess(process, PROCESS_COMMAND_LINE, room.as_mut_ptr() as _, size, null_mut());
        CloseHandle(process);
        let text = &*(room.as_ptr() as *const Text);
        let line = if asked >= 0 && !text.at.is_null() { String::from_utf16_lossy(std::slice::from_raw_parts(text.at, text.bytes as usize / 2)) } else { String::new() };
        (since, line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_runs_below_a_program_and_the_line_it_was_started_with() {
        let mut child = std::process::Command::new("cmd.exe").args(["/c", "ping -n 20 127.0.0.1 >nul"]).spawn().unwrap();
        let end = std::time::Instant::now() + std::time::Duration::from_secs(20);
        let found = loop {
            let found = below(&[std::process::id()], programs());
            if found.iter().any(|item| item.name.eq_ignore_ascii_case("ping.exe")) || std::time::Instant::now() > end { break found; }
            std::thread::sleep(std::time::Duration::from_millis(100));
        };
        let ping = found.iter().find(|item| item.name.eq_ignore_ascii_case("ping.exe")).expect("ping below us");
        assert!(ping.line.contains("-n 20 127.0.0.1"), "{}", ping.line);
        assert_eq!(ping.parent, child.id());
        assert!(!found.iter().any(|item| item.name.eq_ignore_ascii_case("explorer.exe")));
        let _ = std::process::Command::new("taskkill").args(["/PID", &child.id().to_string(), "/T", "/F"]).output();
        let _ = child.wait();
    }

    #[test]
    fn lets_go_only_of_our_own_jobs() {
        assert_eq!(let_go("Global\\Something"), 2);
        assert_eq!(let_go("Local\\RexDesk-of-nobody"), 1);
    }
}
