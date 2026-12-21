// The window going black. The page asks for one frame every two seconds while the window is on screen and in front; when
// that frame has not come after six seconds, the part of WebView2 that draws (its GPU process) has hung without crashing,
// so no crash report is ever written. The person used to end a WebView2 process in Task Manager to get the window back;
// the shell now does the same by itself: it ends the hung GPU process, which WebView2 starts again at once and draws the
// page again. If the page stalls again within a minute, the view is reloaded. Every event goes to window-events.log in
// the data folder, with which process and which page, so a black screen always leaves a trace.
use std::{
    fs::OpenOptions,
    io::Write,
    path::PathBuf,
    sync::Mutex,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

// Runs in the top page of every Rex Desk window (initialization script). One frame request at a time, only while the window
// is visible and in front, so it costs nothing at rest and never wakes a hidden or minimized window.
// A tick that comes late (the computer woke from sleep, or the page was busy for seconds) starts the wait again: a late
// timer can run before the frame it waits for, which is not a hung GPU.
pub const PAINT_WATCH: &str = r#"(()=>{if(window.top!==window||window.__rexPaintWatch)return;window.__rexPaintWatch=1;let since=0,told=0,tick=0;
const frame=()=>{since=0};
setInterval(()=>{if(document.visibilityState!=='visible'||!document.hasFocus()){since=0;return}
const now=performance.now(),late=tick&&now-tick>3000;tick=now;if(late){since=0;return}if(!since){since=now;requestAnimationFrame(frame);return}
const ms=now-since;if(ms<6000||now-told<20000)return;told=now;
window.open('https://rexdesk.window/stalled?ms='+Math.round(ms)+'&at='+encodeURIComponent(location.pathname+location.hash).slice(0,200),'_blank')},2000)})();"#;

// What to do when the page says it stopped painting: the first time, end the GPU process; again within a minute, reload.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Step { RestartGpu, Reload }

static LAST: Mutex<Option<Instant>> = Mutex::new(None);

// Windows with nothing loaded: a chat window just made, or one whose page process ended. While the server does not answer
// they would stay empty and dark, so main.rs gives them the start page.
static BLANK: Mutex<Vec<String>> = Mutex::new(Vec::new());
fn blanks() -> std::sync::MutexGuard<'static, Vec<String>> { BLANK.lock().unwrap_or_else(|e| e.into_inner()) }
pub fn blank(label: &str) { let mut list = blanks(); if !list.iter().any(|item| item == label) { list.push(label.into()); } }
pub fn loaded(label: &str, url: &tauri::Url) { if url.scheme() != "about" { blanks().retain(|item| item != label); } }
pub fn is_blank(label: &str) -> bool { blanks().iter().any(|item| item == label) }

pub fn next_step(last: Option<Instant>, now: Instant) -> Step {
    match last {
        Some(at) if now.duration_since(at).as_secs() < 60 => Step::Reload,
        _ => Step::RestartGpu,
    }
}

pub fn log(data: &std::path::Path, line: &str) {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(data.join("window-events.log")) {
        let _ = writeln!(file, "{secs} {line}");
    }
}

#[cfg(windows)]
pub fn stalled(window: &tauri::WebviewWindow, data: PathBuf, ms: &str, at: &str) {
    let step = {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        let step = next_step(*last, Instant::now());
        *last = Some(Instant::now());
        step
    };
    let (label, ms, at) = (window.label().to_string(), ms.to_string(), at.to_string());
    let _ = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment8, COREWEBVIEW2_PROCESS_KIND, COREWEBVIEW2_PROCESS_KIND_GPU};
        use windows::core::Interface;
        let gpu = (|| -> Option<u32> {
            let infos = webview.environment().cast::<ICoreWebView2Environment8>().ok()?.GetProcessInfos().ok()?;
            let mut count = 0u32;
            infos.Count(&mut count).ok()?;
            (0..count).find_map(|index| {
                let info = infos.GetValueAtIndex(index).ok()?;
                let (mut kind, mut pid) = (COREWEBVIEW2_PROCESS_KIND::default(), 0i32);
                info.Kind(&mut kind).ok()?;
                info.ProcessId(&mut pid).ok()?;
                (kind == COREWEBVIEW2_PROCESS_KIND_GPU).then_some(pid as u32)
            })
        })();
        let ended = step == Step::RestartGpu && gpu.map(end_process).unwrap_or(false);
        let done = if ended { "ended the GPU process so WebView2 starts it again" } else {
            if let Ok(core) = webview.controller().CoreWebView2() { let _ = core.Reload(); }
            "reloaded the view"
        };
        log(&data, &format!("stalled window={label} no-frame-for={ms}ms page={at} gpu-pid={} -> {done}", gpu.map(|p| p.to_string()).unwrap_or_else(|| "?".into())));
    });
}

#[cfg(windows)]
fn end_process(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    // SAFETY: the pid comes from this window's own WebView2 list of processes; the handle is closed right after.
    unsafe {
        let process = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if process.is_null() { return false; }
        let done = TerminateProcess(process, 1) != 0;
        CloseHandle(process);
        done
    }
}

// WebView2's own reports: a part that ended or a page that stopped answering. A page that ended or stopped answering is
// reloaded (otherwise it stays on an empty or frozen view); the GPU process is restarted by WebView2 itself.
#[cfg(windows)]
pub fn watch_failures(window: &tauri::WebviewWindow, data: PathBuf) {
    let label = window.label().to_string();
    let _ = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2ProcessFailedEventArgs2, COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE, COREWEBVIEW2_PROCESS_FAILED_REASON,
        };
        use windows::core::Interface;
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = webview2_com::ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            args.ProcessFailedKind(&mut kind)?;
            let (mut reason, mut code, mut what) = (COREWEBVIEW2_PROCESS_FAILED_REASON::default(), 0i32, String::new());
            if let Ok(more) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
                let _ = more.Reason(&mut reason);
                let _ = more.ExitCode(&mut code);
                let mut text = windows::core::PWSTR::null();
                if more.ProcessDescription(&mut text).is_ok() { what = webview2_com::take_pwstr(text); }
            }
            let reload = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED;
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED { blank(&label); }
            if reload { if let Some(core) = sender { let _ = core.Reload(); } }
            log(&data, &format!("process-failed window={label} kind={} reason={} exit={code} what={what:?}{}", kind.0, reason.0, if reload { " -> reloaded the view" } else { "" }));
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_ProcessFailed(&handler, &mut token);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn first_stall_restarts_gpu_then_reloads_within_a_minute() {
        let now = Instant::now();
        assert_eq!(next_step(None, now), Step::RestartGpu);
        assert_eq!(next_step(Some(now), now + Duration::from_secs(20)), Step::Reload);
        assert_eq!(next_step(Some(now), now + Duration::from_secs(61)), Step::RestartGpu);
    }

    #[test]
    fn a_window_is_blank_until_something_real_loads() {
        blank("chat-test-1");
        blank("chat-test-1");
        loaded("chat-test-1", &"about:blank".parse().unwrap());
        assert!(is_blank("chat-test-1"));
        loaded("chat-test-1", &"http://127.0.0.1:4317/".parse().unwrap());
        assert!(!is_blank("chat-test-1"));
    }

    #[test]
    fn watch_only_asks_while_visible_and_in_front() {
        assert!(PAINT_WATCH.contains("visibilityState!=='visible'||!document.hasFocus()"));
        assert!(PAINT_WATCH.contains("rexdesk.window/stalled"));
        assert!(!PAINT_WATCH.contains("requestAnimationFrame(tick"), "no frame loop at rest");
    }
}
