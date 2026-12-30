// Whose process number is in runtime.lock? After a hard stop the system can give it to any other program, and that one is never
// taken for the server, and never ended. What cannot be found out counts as the server, as src/one-desk.js does it.
#[cfg(not(windows))]
use std::process::Command;

fn can_be_server(name: &str) -> bool {
    let name = name.to_lowercase();
    name.is_empty() || name.contains("node") || name.contains("rex-desk-engine")
}

#[cfg(windows)]
pub fn is_server(pid: u32) -> bool {
    let all = crate::terminals::programs();
    all.is_empty() || all.iter().any(|(number, _, name)| *number == pid && can_be_server(name))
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
        assert!(can_be_server("node.exe") && can_be_server("node") && can_be_server("") && can_be_server("rex-desk-engine.exe"));
        assert!(!can_be_server("svchost.exe") && !can_be_server("rex-desk.exe"));
        assert!(!is_server(std::process::id()), "this test is no Node program");
        assert!(!is_server(u32::MAX - 3), "nobody has this number");
    }
}
