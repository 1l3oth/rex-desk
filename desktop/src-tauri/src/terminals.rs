// What the terminals (src/terminals.js, src/terminal-host.js) need from Windows and Node cannot do.
//
// The process that holds them runs in a Windows Job of its own: when it crashes, Windows ends every program in its terminals. This
// program makes the Job, starts the process in it, gives that process the only handle and leaves, so it never stands in the way of
// an update.
use std::collections::HashMap;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::ptr::{null, null_mut};
use crate::native::out;
use crate::programs::{self, on_one_line};
use windows_sys::Win32::Foundation::{CloseHandle, DuplicateHandle, SetHandleInformation, DUPLICATE_SAME_ACCESS, HANDLE, HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::TOKEN_QUERY;
use windows_sys::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
use windows_sys::Win32::System::JobObjects::{CreateJobObjectW, JobObjectExtendedLimitInformation, OpenJobObjectW, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE};
use windows_sys::Win32::System::Threading::{CreateProcessW, DeleteProcThreadAttributeList, GetCurrentProcess, GetStartupInfoW, InitializeProcThreadAttributeList, OpenProcessToken, TerminateProcess, UpdateProcThreadAttribute, CREATE_NO_WINDOW, EXTENDED_STARTUPINFO_PRESENT, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROC_THREAD_ATTRIBUTE_JOB_LIST, STARTF_USESTDHANDLES, STARTUPINFOEXW, STARTUPINFOW};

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

// The person's settings as Windows gives them to a new program now, with everything installed since Rex Desk started and nothing of
// Rex Desk's own. Empty when Windows does not tell.
pub fn settings() -> Vec<(OsString, OsString)> {
    let mut all = Vec::new();
    unsafe {
        let mut token: HANDLE = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 { return all; }
        let mut block: *mut core::ffi::c_void = null_mut();
        let made = CreateEnvironmentBlock(&mut block, token, 0);
        CloseHandle(token);
        if made == 0 { return all; }
        let mut at = block as *const u16;
        while *at != 0 {
            let mut end = at;
            while *end != 0 { end = end.add(1); }
            let text = std::slice::from_raw_parts(at, end.offset_from(at) as usize);
            // From the second letter: Windows has names of its own that begin with "=".
            if let Some(cut) = (1..text.len()).find(|cut| text[*cut] == u16::from(b'=')) { all.push((OsString::from_wide(&text[..cut]), OsString::from_wide(&text[cut + 1..]))); }
            at = end.add(1);
        }
        DestroyEnvironmentBlock(block);
    }
    all
}

// `--rex-environment`: the same as NAME=value, each ended by a zero byte.
pub fn environment() -> i32 {
    let all = settings();
    if all.is_empty() { return 1; }
    out(all.iter().map(|(name, value)| format!("{}={}\0", name.to_string_lossy(), value.to_string_lossy())).collect::<String>().as_bytes())
}

struct Program { pid: u32, parent: u32, name: String, line: String }

// `--rex-under <pid>...`: these programs and everything below them, one a line: number, parent, name, command line.
pub fn under(roots: &[String]) -> i32 {
    let roots: Vec<u32> = roots.iter().filter_map(|text| text.parse().ok()).collect();
    let mut text = String::from("programs\n");
    for item in below(&roots, programs::all()) {
        text += &format!("{}\t{}\t{}\t{}\n", item.pid, item.parent, item.name, on_one_line(&item.line));
    }
    out(text.as_bytes())
}

fn below(roots: &[u32], all: Vec<programs::Program>) -> Vec<Program> {
    let mut children: HashMap<u32, Vec<usize>> = HashMap::new();
    for (at, item) in all.iter().enumerate() { if item.pid != item.parent { children.entry(item.parent).or_default().push(at); } }
    let mut found: Vec<Program> = Vec::new();
    let mut next: Vec<(usize, u64)> = all.iter().enumerate().filter(|(_, item)| roots.contains(&item.pid)).map(|(at, _)| (at, 0)).collect();
    while let Some((at, parents)) = next.pop() {
        let programs::Program { pid, parent, name, started, .. } = &all[at];
        // A number is given out again: a program older than its "parent" belongs to another one.
        if *started < parents || found.iter().any(|item| item.pid == *pid) { continue; }
        found.push(Program { pid: *pid, parent: *parent, name: name.clone(), line: programs::line(*pid) });
        next.extend(children.get(pid).into_iter().flatten().map(|child| (*child, *started)));
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_runs_below_a_program_and_the_line_it_was_started_with() {
        let mut child = std::process::Command::new("cmd.exe").args(["/c", "ping -n 20 127.0.0.1 >nul"]).spawn().unwrap();
        let end = std::time::Instant::now() + std::time::Duration::from_secs(20);
        let found = loop {
            let found = below(&[std::process::id()], programs::all());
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
