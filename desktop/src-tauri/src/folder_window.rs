// The system's own window to pick a folder, for the start page: the server that opens it otherwise (src/repositories.js) does not run then.
use std::path::PathBuf;

const NOT_OPEN: &str = "The window to choose a folder did not open.";

#[cfg(windows)]
fn picked(title: &str) -> Result<String, String> {
    let title = title.to_string();
    // A thread of its own: the window needs one that Windows was told about in this way.
    std::thread::spawn(move || crate::shell::ask(&title).map_err(|_| NOT_OPEN.to_string())).join().map_err(|_| NOT_OPEN.to_string())?
}

#[cfg(not(windows))]
fn picked(title: &str) -> Result<String, String> {
    let mac = cfg!(target_os = "macos");
    let mut command = std::process::Command::new(if mac { "osascript" } else { "zenity" });
    if mac {
        command.args(["-e", "on run argv", "-e", "POSIX path of (choose folder with prompt (item 1 of argv))", "-e", "end run", title]);
    } else {
        command.args(["--file-selection", "--directory"]).arg(format!("--title={title}"));
    }
    let done = command.output().map_err(|_| NOT_OPEN.to_string())?;
    if done.status.success() { return Ok(String::from_utf8_lossy(&done.stdout).trim_end_matches('\n').to_string()); }
    // A Mac answers a closed window with error -128, zenity with exit code 1.
    let closed = if mac { String::from_utf8_lossy(&done.stderr).contains("-128") } else { done.status.code() == Some(1) };
    if closed { Ok(String::new()) } else { Err(NOT_OPEN.into()) }
}

/// The folder the person chose, or nothing when they closed the window.
pub fn ask(title: &str) -> Result<Option<PathBuf>, String> {
    Ok(Some(picked(title)?).filter(|path| !path.is_empty()).map(PathBuf::from))
}
