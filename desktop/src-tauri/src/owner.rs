// Whose process number is in runtime.lock? After a hard stop the system can give it to any other program, and that one is never
// taken for the server, and never ended. What cannot be found out counts as the server, as src/one-desk.js does it.
use std::process::Command;

// The program's name in the answer of tasklist: "node.exe","1234","Console",...
#[cfg(any(windows, test))]
fn listed(text: &str, pid: u32) -> Option<String> {
    text.lines().find_map(|line| {
        let mut parts = line.trim().trim_start_matches('"').split("\",\"");
        let name = parts.next()?;
        (parts.next()? == pid.to_string()).then(|| name.to_string())
    })
}

fn can_be_server(name: &str) -> bool {
    let name = name.to_lowercase();
    name.is_empty() || name.contains("node") || name.contains("rex-desk-engine")
}

#[cfg(windows)]
pub fn is_server(pid: u32) -> bool {
    use std::os::windows::process::CommandExt;
    let mut command = Command::new("tasklist");
    command.args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"]).creation_flags(0x0800_0000);
    let Ok(out) = command.output() else { return true };
    if !out.status.success() { return true; }
    listed(&String::from_utf8_lossy(&out.stdout), pid).is_some_and(|name| can_be_server(&name))
}

#[cfg(not(windows))]
pub fn is_server(pid: u32) -> bool {
    if !Command::new("kill").args(["-0", &pid.to_string()]).status().map(|status| status.success()).unwrap_or(false) {
        return false;
    }
    let last = |text: &str| text.trim().rsplit('/').next().unwrap_or("").to_string();
    #[cfg(target_os = "linux")]
    let name = std::fs::read_link(format!("/proc/{pid}/exe")).map(|file| last(&file.to_string_lossy())).unwrap_or_default();
    #[cfg(not(target_os = "linux"))]
    let name = Command::new("ps").args(["-p", &pid.to_string(), "-o", "comm="]).output().map(|out| last(&String::from_utf8_lossy(&out.stdout))).unwrap_or_default();
    can_be_server(&name)
}

// Waits in the background for the end of a server this window started. On Mac and Linux an ended program that nobody waited for keeps
// its number, and would count as running for as long as the window is open.
pub fn collect(mut child: std::process::Child) {
    std::thread::spawn(move || { let _ = child.wait(); });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn a_server_this_window_started_does_not_count_once_it_has_ended() {
        let child = Command::new("sleep").arg("60").spawn().unwrap();
        let pid = child.id().to_string();
        let there = || Command::new("kill").args(["-0", &pid]).status().unwrap().success();
        collect(child);
        assert!(there());
        assert!(Command::new("kill").args(["-9", &pid]).status().unwrap().success());
        let gone = (0..100).any(|_| { std::thread::sleep(std::time::Duration::from_millis(50)); !there() });
        assert!(gone, "its number is still taken");
    }

    #[test]
    fn only_a_node_program_can_be_the_server() {
        let text = "\r\n\"svchost.exe\",\"123\",\"Services\",\"0\",\"9,000 K\"\r\n\"node.exe\",\"1234\",\"Console\",\"1\",\"90,000 K\"\r\n";
        assert_eq!(listed(text, 1234).as_deref(), Some("node.exe"));
        assert_eq!(listed(text, 123).as_deref(), Some("svchost.exe"));
        assert_eq!(listed("INFO: No tasks are running which match the specified criteria.", 12), None);
        assert!(can_be_server("node.exe") && can_be_server("node") && can_be_server("") && can_be_server("rex-desk-engine.exe"));
        assert!(!can_be_server("svchost.exe") && !can_be_server("rex-desk.exe"));
        assert!(!is_server(std::process::id()), "this test is no Node program");
    }
}
