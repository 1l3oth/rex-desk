// What others ask of the installed program: another AI's connection to Rex Desk, and the uninstaller.
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW};
use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE};

struct Program(HANDLE);
impl Drop for Program {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}
impl Program {
    fn open(pid: u32) -> Option<Self> {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, 0, pid) };
        (!handle.is_null()).then_some(Program(handle))
    }
    fn file(&self) -> PathBuf {
        let mut name = vec![0u16; 32768];
        let mut length = name.len() as u32;
        if unsafe { QueryFullProcessImageNameW(self.0, 0, name.as_mut_ptr(), &mut length) } == 0 { return PathBuf::new(); }
        PathBuf::from(String::from_utf16_lossy(&name[..length as usize]))
    }
    fn end(&self) {
        unsafe {
            TerminateProcess(self.0, 1);
            WaitForSingleObject(self.0, 5000);
        }
    }
}

// Ends this one program and none that it started: agents and terminals go on without the server.
pub fn end_alone(pid: u32) {
    if let Some(program) = Program::open(pid) { program.end(); }
}

fn lies_in(file: &Path, folder: &Path) -> bool {
    let plain = |path: &Path| path.to_string_lossy().to_lowercase();
    file.is_absolute() && plain(file).starts_with(&format!("{}\\", plain(folder).trim_end_matches('\\')))
}

// `--rex-close`, before an uninstall: ends every program that runs from this folder, but not this one.
pub fn close() -> i32 {
    let own = std::process::id();
    let Some(folder) = Program::open(own).and_then(|this| this.file().parent().map(Path::to_path_buf)).filter(|folder| folder.parent().is_some()) else { return 2 };
    for _ in 0..25 {
        // The handle is held while its file is looked at, so what is ended is what was looked at.
        let ours: Vec<Program> = crate::terminals::programs().into_iter().filter(|(pid, _, _)| *pid != own)
            .filter_map(|(pid, _, _)| Program::open(pid)).filter(|program| lies_in(&program.file(), &folder)).collect();
        if ours.is_empty() { return 0; }
        ours.iter().for_each(Program::end);
        std::thread::sleep(Duration::from_millis(200));
    }
    1
}

// `--rex-connect`: MCP over stdin and stdout (src/stdio.js) from the version that is in use. Other programs keep this line in their
// settings, so it must not name a version.
pub fn connect() -> i32 {
    let runtime = match crate::runtime() {
        Ok(runtime) => runtime,
        Err(why) => { eprintln!("{why}"); return 1; }
    };
    let mut command = Command::new(&runtime.node);
    command.arg(runtime.app.join("src").join("stdio.js")).stdin(Stdio::inherit()).stdout(Stdio::inherit()).stderr(Stdio::inherit());
    if std::env::var_os("REX_DATA_DIR").is_none() { command.env("REX_DATA_DIR", &runtime.data); }
    let mut child = match crate::hidden(&mut command).spawn() {
        Ok(child) => child,
        Err(why) => { eprintln!("Rex Desk's connection did not start: {why}"); return 1; }
    };
    // Whoever started this program ends only this one: the connection goes with it.
    unsafe {
        use std::os::windows::io::AsRawHandle;
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if !job.is_null() && crate::terminals::ends_all(job, true) { AssignProcessToJobObject(job, child.as_raw_handle()); }
    }
    child.wait().ok().and_then(|status| status.code()).unwrap_or(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_lies_in_the_folder_is_ours() {
        let folder = Path::new("C:\\Users\\Me\\Rex Desk");
        assert!(lies_in(Path::new("c:\\users\\me\\rex desk\\versions\\0.2.0\\rex-desk-engine.exe"), folder));
        assert!(!lies_in(Path::new("C:\\Users\\Me\\Rex Desk Two\\rex-desk.exe"), folder));
        assert!(!lies_in(Path::new(""), folder));
    }

    #[test]
    fn a_program_is_ended_without_the_ones_it_started() {
        let mut child = Command::new("cmd.exe").args(["/c", "ping -n 30 127.0.0.1 >nul"]).spawn().unwrap();
        let below = || crate::terminals::programs().into_iter().find(|(_, parent, name)| *parent == child.id() && name.eq_ignore_ascii_case("ping.exe")).map(|(pid, _, _)| pid);
        let ping = (0..100).find_map(|_| { std::thread::sleep(Duration::from_millis(50)); below() }).expect("ping");
        end_alone(child.id());
        assert!(child.wait().is_ok());
        assert!(crate::terminals::programs().iter().any(|(pid, _, _)| *pid == ping), "what it started goes on");
        end_alone(ping);
        assert!(!crate::terminals::programs().iter().any(|(pid, _, _)| *pid == ping));
    }
}
