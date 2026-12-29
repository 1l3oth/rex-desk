// The one way the desk is opened in a window: door.rs lets the server prove itself first, and leftovers.rs clears what an earlier page
// left. Never on the window's own thread: every step here waits for it.
use crate::{door, heal, leftovers};
use std::{
    sync::{atomic::{AtomicBool, Ordering}, mpsc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, Url, WebviewWindow};

static KNOWN: Mutex<door::Known> = Mutex::new(door::Known::new());
// The person chose to open the desk without a proof. Until this program ends.
static ANYWAY: AtomicBool = AtomicBool::new(false);
static UNPROVEN: Mutex<Option<Instant>> = Mutex::new(None);
// A program writes the key a moment after the server is up, and on a slow disk that takes a while.
const PATIENCE: Duration = Duration::from_secs(20);

fn known() -> MutexGuard<'static, door::Known> { KNOWN.lock().unwrap_or_else(|e| e.into_inner()) }
pub fn anyway() { ANYWAY.store(true, Ordering::SeqCst); }

struct Windows<'a> {
    app: &'a tauri::AppHandle,
    port: u16,
    // Which address each window gets. Asked only after the proof, because the window key goes along with it.
    address: &'a dyn Fn(&str) -> Option<Url>,
    start: &'a dyn Fn(&WebviewWindow),
    open: Vec<(String, Option<Url>)>,
}

// The page itself is asked: the window can already say its new address while the old page still runs.
fn shows_desk(window: &WebviewWindow, port: u16) -> bool {
    if heal::is_blank(window.label()) { return false; }
    let (tell, told) = mpsc::channel();
    if window.eval_with_callback("location.host", move |answer| { let _ = tell.send(answer); }).is_err() { return true; }
    told.recv_timeout(Duration::from_secs(2)).map(|answer| answer.contains(&format!(":{port}"))).unwrap_or(true)
}

// A file with text nobody saved, in any window but these. All are asked at once, and one that cannot be asked gives no answer.
fn unsaved(app: &tauri::AppHandle, port: u16, but: &[(String, Option<Url>)]) -> Option<String> {
    let asked: Vec<_> = app.webview_windows().into_values().filter(|window| !heal::is_blank(window.label()) && !but.iter().any(|(label, _)| label == window.label())).map(|window| {
        let (tell, told) = mpsc::channel();
        let _ = window.eval_with_callback(door::LOOK, move |answer| { let _ = tell.send(answer); });
        told
    }).collect();
    let until = Instant::now() + Duration::from_secs(2);
    asked.into_iter().find_map(|told| door::unsaved(told.recv_timeout(until.saturating_duration_since(Instant::now())).ok().as_deref(), port))
}

impl door::Window for Windows<'_> {
    fn proven(&mut self) -> Option<String> { door::proven(self.port) }
    // The windows that are being opened have left their page already.
    fn unsaved(&mut self) -> Option<String> { unsaved(self.app, self.port, &self.open) }
    fn empty(&mut self) -> bool {
        let mut left: Vec<WebviewWindow> = self.app.webview_windows().into_values().filter(|window| shows_desk(window, self.port)).collect();
        for window in &left {
            let label = window.label();
            if !self.open.iter().any(|(item, _)| item == label) {
                let own = if label.starts_with("page-") { window.url().ok() } else { None };
                self.open.push((label.to_string(), own));
            }
            (self.start)(window);
        }
        let until = Instant::now() + Duration::from_secs(10);
        while !left.is_empty() && Instant::now() < until {
            thread::sleep(Duration::from_millis(50));
            left.retain(|window| shows_desk(window, self.port));
        }
        left.is_empty()
    }
    fn clear(&mut self) -> bool {
        // All windows share one store, so any of them will do.
        let Some(window) = self.app.webview_windows().into_values().next() else { return false };
        let (tell, told) = mpsc::channel();
        let asked = window.with_webview(move |page| {
            let done = Box::new(move |good| { let _ = tell.send(good); });
            #[cfg(windows)]
            match unsafe { page.controller().CoreWebView2() } { Ok(page) => leftovers::clear(&page, done), Err(_) => done(false) }
            #[cfg(target_os = "macos")]
            leftovers::clear(unsafe { &*page.inner().cast() }, done);
            #[cfg(target_os = "linux")]
            leftovers::clear(&page.inner(), done);
        });
        asked.is_ok() && told.recv_timeout(Duration::from_secs(20)).unwrap_or(false)
    }
    fn load(&mut self) {
        for (label, own) in &self.open {
            let Some(window) = self.app.get_webview_window(label) else { continue };
            if let Some(url) = own.clone().or_else(|| (self.address)(label)) { let _ = window.navigate(url); }
        }
    }
}

// Opens the desk in these windows. False: the server has not proven itself, nothing was opened and it can be asked again.
// must: without a proof nothing opens. A checkout has no program that keeps the key on Windows, so there it opens without a terminal.
pub fn open(app: &tauri::AppHandle, port: u16, labels: Vec<String>, must: bool, address: &dyn Fn(&str) -> Option<Url>, start: &dyn Fn(&WebviewWindow)) -> bool {
    let main = labels.iter().any(|label| label == "main");
    let mut windows = Windows { app, port, address, start, open: labels.into_iter().map(|label| (label, None)).collect() };
    let opened = door::open(&mut windows, &mut known(), main, !must || ANYWAY.load(Ordering::SeqCst));
    let mut since = UNPROVEN.lock().unwrap_or_else(|e| e.into_inner());
    if opened == door::Opened::NotProven { since.get_or_insert_with(Instant::now); return false; }
    *since = None;
    true
}
// The start page offers to open the desk without a terminal when it is stuck, so that nobody is locked out.
pub fn waits_anew() { *UNPROVEN.lock().unwrap_or_else(|e| e.into_inner()) = None; }
pub fn stuck() -> bool { UNPROVEN.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|since| since.elapsed() >= PATIENCE) }

pub fn may_load_anew() -> bool { door::may_load_anew(&mut known()) }

// The main window's page asks for its key when the person first needs a terminal.
pub fn answer(app: &tauri::AppHandle, port: u16) {
    let Some(main) = app.get_webview_window("main") else { return };
    let answer = door::answer(door::proven(port), &mut known(), || unsaved(app, port, &[]));
    let _ = main.eval(door::script(&answer, port));
}
