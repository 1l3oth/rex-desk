#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod door;
mod owner;
mod heal;
mod leftovers;
mod link;
mod opening;
#[cfg(windows)]
mod terminals;
#[cfg(windows)]
mod installed;
#[cfg(windows)]
mod native;
#[cfg(windows)]
mod programs;
#[cfg(windows)]
mod serve;
#[cfg(windows)]
mod shell;
#[cfg(windows)]
mod toast;
#[cfg(windows)]
mod sight;
mod takeover;
mod versions;
mod window_key;

use std::{
    fs,
    io::Write,
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::{atomic::{AtomicBool, AtomicUsize, Ordering}, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

// A window that is minimized, closed to the tray or fully behind other windows still says "visible" to its page in WebView2, so the
// page is told here: the motion that shows who is working stops then (ui/src/lib/rest.ts). Asked again after every page load, which forgets it.
static OUT_OF_SIGHT: Mutex<Vec<String>> = Mutex::new(Vec::new());
fn tell_sight(window: &tauri::WebviewWindow, loaded: bool) {
    let here = window.clone();
    // Always on the main thread: what another thread tells the page waits in a line and could come after something newer, and the page
    // must hear last what was found last.
    let _ = window.run_on_main_thread(move || {
        let out = here.is_minimized().unwrap_or(false) || !here.is_visible().unwrap_or(true) || behind(&here);
        let label = here.label().to_string();
        let mut list = OUT_OF_SIGHT.lock().unwrap_or_else(|e| e.into_inner());
        let was = list.contains(&label);
        if out && !was { list.push(label) } else if !out && was { list.retain(|item| *item != label) }
        if was != out || loaded { let _ = here.eval(&sight_script(out)); }
    });
}
#[cfg(windows)]
fn behind(window: &tauri::WebviewWindow) -> bool { window.hwnd().is_ok_and(|handle| sight::covered(handle.0 as _)) }
// macOS holds a page that nobody can see by itself.
#[cfg(not(windows))]
fn behind(_window: &tauri::WebviewWindow) -> bool { false }
// No event says that another window came to lie over this one or went away.
#[cfg(windows)]
fn watch_sight(app: tauri::AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(400));
        for window in app.webview_windows().values() { tell_sight(window, false); }
    });
}
fn sight_script(out: bool) -> String { format!("window.__rexOutOfSight={out};window.dispatchEvent(new Event('rex-sight'))") }
fn sight_event(window: &tauri::WebviewWindow, event: &WindowEvent) {
    if matches!(event, WindowEvent::Resized(_) | WindowEvent::Focused(_)) { tell_sight(window, false); }
}

fn show_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        fix_size(&window);
        let _ = window.set_focus();
        tell_sight(&window, false);
    }
}

// A window that ended up smaller than its minimum (Windows restored it to a title bar while the server restarted) is
// maximized again, so Rex Desk never comes back as a 159x38 strip.
fn fix_size(window: &tauri::WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    if let Ok(size) = window.inner_size() {
        let (width, height) = (size.width as f64 / scale, size.height as f64 / scale);
        if width < 480.0 || height < 480.0 {
            let _ = window.maximize();
        }
    }
}

// The server's port: 4317, or in a debug build only REX_DESK_TEST_PORT, so a test desk never meets the real one.
fn port() -> u16 {
    if cfg!(debug_assertions) { if let Some(port) = std::env::var("REX_DESK_TEST_PORT").ok().and_then(|v| v.parse().ok()) { return port; } }
    4317
}
fn address() -> String { format!("127.0.0.1:{}", port()) }
static PENDING_LINK: Mutex<Option<link::Target>> = Mutex::new(None);

// A click on a Rex Desk notification starts the program with its link. The window comes to the front on that screen; while
// the start page is up (Rex Desk is starting or restarting) the screen is kept for when the server answers. On Windows the
// second start hands its right to come to the front to this window (the single instance plugin).
fn open_from_args(app: &tauri::AppHandle, args: &[String]) {
    show_window(app);
    let Some(target) = link::from_args(args) else { return };
    let Some(window) = app.get_webview_window("main") else { return };
    let on_rex_desk = window.url().map(|url| url.scheme() == "http" && url.host_str() == Some("127.0.0.1")).unwrap_or(false);
    if on_rex_desk {
        if let Some(script) = target.script() { let _ = window.eval(&script); }
    } else if let Ok(mut pending) = PENDING_LINK.lock() {
        *pending = Some(target);
    }
}

fn home_url(runtime: &Runtime) -> tauri::Url {
    let mut url = server_url(runtime);
    if let Some(target) = PENDING_LINK.lock().ok().and_then(|mut pending| pending.take()) {
        url.set_fragment(target.fragment().as_deref());
    }
    url
}
static OPENED: AtomicUsize = AtomicUsize::new(0);
// The label of the files' own window (/files), so a click on a file in any chat can bring it to the front.
static FILES_WINDOW: Mutex<String> = Mutex::new(String::new());
static SOLID: AtomicUsize = AtomicUsize::new(100);
const LEAST_SOLID: usize = 20;

fn set_solid(window: &tauri::WebviewWindow, percent: usize) {
    let percent = percent.clamp(LEAST_SOLID, 100);
    SOLID.store(percent, Ordering::Relaxed);
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, GWL_EXSTYLE, LWA_ALPHA, WS_EX_LAYERED};
        if let Ok(handle) = window.hwnd() {
            let hwnd = handle.0 as windows_sys::Win32::Foundation::HWND;
            // SAFETY: the handle is this live window's own; these calls only change how it is drawn.
            unsafe {
                let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                if percent >= 100 {
                    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style & !(WS_EX_LAYERED as isize));
                } else {
                    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED as isize);
                    SetLayeredWindowAttributes(hwnd, 0, ((percent * 255) / 100) as u8, LWA_ALPHA);
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    if let Ok(ns) = window.ns_window() {
        let (ns, alpha) = (ns as usize, percent as f64 / 100.0);
        // SAFETY: the pointer is this live window's NSWindow; setAlphaValue: runs on the main thread as AppKit requires.
        let _ = window.run_on_main_thread(move || unsafe { mac_alpha(ns as *mut std::ffi::c_void, alpha) });
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let _ = window;
}
#[cfg(target_os = "macos")]
#[link(name = "objc", kind = "dylib")]
extern "C" {
    fn sel_registerName(name: *const std::os::raw::c_char) -> *mut std::ffi::c_void;
    fn objc_msgSend();
}
#[cfg(target_os = "macos")]
unsafe fn mac_alpha(window: *mut std::ffi::c_void, alpha: f64) {
    let send: unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void, f64) = std::mem::transmute(objc_msgSend as unsafe extern "C" fn() as *const ());
    send(window, sel_registerName(c"setAlphaValue:".as_ptr()), alpha);
}
// A pinned window also shows over another app that is full screen: on every Space (bit 0), beside a full-screen window (bit 8).
#[cfg(target_os = "macos")]
unsafe fn mac_over_full_screen(window: *mut std::ffi::c_void, on: bool) {
    const OVER: usize = 1 | 1 << 8;
    const OWN_FULL_SCREEN: usize = 1 << 7;
    let get: unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void) -> usize = std::mem::transmute(objc_msgSend as unsafe extern "C" fn() as *const ());
    let set: unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void, usize) = std::mem::transmute(objc_msgSend as unsafe extern "C" fn() as *const ());
    let now = get(window, sel_registerName(c"collectionBehavior".as_ptr()));
    let next = if on { (now | OVER) & !OWN_FULL_SCREEN } else { (now & !OVER) | OWN_FULL_SCREEN };
    set(window, sel_registerName(c"setCollectionBehavior:".as_ptr()), next);
}
fn make_solid(window: &tauri::WebviewWindow) {
    set_solid(window, 100);
    let _ = window.eval("window.__rexSolid && window.__rexSolid(100)");
}
static RESTARTING: AtomicBool = AtomicBool::new(false);
static LAST_ERROR: Mutex<String> = Mutex::new(String::new());

fn set_error(message: &str) {
    if let Ok(mut last) = LAST_ERROR.lock() {
        *last = message.to_string();
    }
}

#[tauri::command]
fn startup_error() -> String {
    LAST_ERROR.lock().map(|last| last.clone()).unwrap_or_default()
}

// A red dot for the taskbar icon while something waits for the person. Drawn at 32 by 32 with smooth edges (each pixel
// is sampled 16 times), so Windows scales it down cleanly at any display scale instead of showing jagged steps.
#[cfg(target_os = "windows")]
const DOT_SIZE: u32 = 32;
#[cfg(target_os = "windows")]
fn badge_dot() -> &'static [u8] {
    use std::sync::OnceLock;
    static DOT: OnceLock<Vec<u8>> = OnceLock::new();
    DOT.get_or_init(|| {
        let size = DOT_SIZE as usize;
        let centre = size as f32 / 2.0;
        let (outer, inner) = (centre - 1.0, centre - 3.2);
        let mut pixels = vec![0u8; size * size * 4];
        for y in 0..size {
            for x in 0..size {
                let (mut red, mut ring) = (0.0f32, 0.0f32);
                for sy in 0..4 {
                    for sx in 0..4 {
                        let (px, py) = (x as f32 + (sx as f32 + 0.5) / 4.0, y as f32 + (sy as f32 + 0.5) / 4.0);
                        let distance = ((px - centre).powi(2) + (py - centre).powi(2)).sqrt();
                        if distance <= inner { red += 1.0 } else if distance <= outer { ring += 1.0 }
                    }
                }
                let (red, ring) = (red / 16.0, ring / 16.0);
                let alpha = red + ring;
                if alpha <= 0.0 { continue; }
                // Straight (not premultiplied) colour: the mix of red and white, at the coverage of both.
                let mix = |r: f32, w: f32| ((r * red + w * ring) / alpha).round() as u8;
                let at = (y * size + x) * 4;
                pixels[at..at + 4].copy_from_slice(&[mix(229.0, 255.0), mix(57.0, 255.0), mix(70.0, 255.0), (alpha * 255.0).round() as u8]);
            }
        }
        pixels
    })
}

// Wry's default flags stay. Pop-ups share the main window's browser, so they get the same flags.
// Mac windows accept the first mouse press (accept_first_mouse), so a header of a window behind others moves it at once.
// __REX_DRAG: the page may ask Tauri itself to move the window (capabilities/window-drag.json); without it the page asks through /drag.
const SHELL_SCRIPT: &str = if cfg!(target_os = "macos") { "window.__REX_SHELL = 'macos'; window.__REX_DRAG = true;" } else if cfg!(target_os = "windows") { "window.__REX_SHELL = 'windows'; window.__REX_DRAG = true;" } else { "window.__REX_SHELL = 'linux'; window.__REX_DRAG = true;" };
// BackForwardCache: "back" loads a page anew, so none from before the server proved itself comes again (door.rs).
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,BackForwardCache --autoplay-policy=no-user-gesture-required";

// Windows (WebView2): the window never showed the microphone prompt, so voice failed with NotAllowedError. For the
// microphone on Rex Desk's own page (127.0.0.1:4317) in the main window, Rex Desk asks itself with a Windows Yes/No box;
// WebView2 remembers a Yes, a No is not saved so the next press of the mic asks again. Windows' own microphone privacy
// switch still applies. Camera, other sites and pop-ups keep WebView2's normal handling.
#[cfg(windows)]
fn allow_own_microphone(window: &tauri::WebviewWindow) {
    let owner = window.hwnd().map(|handle| handle.0 as isize).unwrap_or(0);
    let main = window.clone();
    let _ = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2PermissionRequestedEventArgs3, COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PERMISSION_STATE_DENY};
        use windows::core::Interface;
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONQUESTION, MB_SETFOREGROUND, MB_YESNO};
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        struct Later(webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PermissionRequestedEventArgs, webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Deferral);
        unsafe impl Send for Later {}
        impl Later { fn take(self) -> (webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PermissionRequestedEventArgs, webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Deferral) { (self.0, self.1) } }
        let handler = webview2_com::PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            let mut uri = windows::core::PWSTR::null();
            args.Uri(&mut uri)?;
            let own = tauri::Url::parse(&webview2_com::take_pwstr(uri)).map(|url| url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port())).unwrap_or(false);
            if kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE || !own { return Ok(()) }
            // A modal box inside this callback could hang the request (WebView2 reentrancy): defer it, return, then ask.
            let later = Later(args.clone(), args.GetDeferral()?);
            // run_on_main_thread runs at once when called on the UI thread, so it is called from a short-lived thread: the
            // box is then queued on the event loop and opens only after this callback has returned.
            let main = main.clone();
            std::thread::spawn(move || { let _ = main.run_on_main_thread(move || {
                let (args, deferral) = later.take();
                let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
                let (text, title) = (wide("Allow Rex Desk to use your microphone for voice messages?"), wide("Rex Desk"));
                let yes = MessageBoxW(owner as _, text.as_ptr(), title.as_ptr(), MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND) == IDYES;
                if !yes { if let Ok(more) = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>() { let _ = more.SetSavesInProfile(false); } }
                let _ = args.SetState(if yes { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY });
                let _ = deferral.Complete();
            }); });
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_PermissionRequested(&handler, &mut token);
    });
}
// The color behind a page that sets no background of its own. Rex Desk's own file window keeps the app's dark color, so
// it never flashes white while it opens. Any other page (an agent's report, an HTML file) shows as in a normal browser,
// on white: the dark color put those pages' own dark headings on dark, near invisible.
fn page_background(url: &tauri::Url) -> tauri::window::Color {
    if url.path() == "/files" { tauri::window::Color(10, 14, 25, 255) } else { tauri::window::Color(255, 255, 255, 255) }
}

// A chat in a window of its own: "run:<id>", "room:<id>" or "main:" names it; the window label and the page address come
// from that key only, so a page can never open some other address this way.
fn chat_window(key: &str) -> Option<(String, String)> {
    let (kind, id) = key.split_once(':')?;
    let safe = id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let page = match kind {
        "main" if id.is_empty() => "/chat".to_string(),
        "run" if !id.is_empty() && safe => format!("/chat/{id}"),
        "room" if !id.is_empty() && safe => format!("/room/{id}"),
        // Learn Rex Desk in a window of its own (ui/src/components/study.tsx), so a new user reads a step and does it in the app.
        "study" if id.is_empty() => "/study".to_string(),
        _ => return None,
    };
    Some((format!("chat-{kind}-{id}"), page))
}
fn chat_key(label: &str) -> Option<String> {
    let (kind, id) = label.strip_prefix("chat-")?.split_once('-')?;
    Some(format!("{kind}:{id}"))
}
// The main window hides a chat that has a window of its own; it learns the list each time one opens or closes.
fn tell_detached(app: &tauri::AppHandle, gone: Option<&str>) {
    let keys: Vec<String> = app.webview_windows().keys().filter(|label| Some(label.as_str()) != gone).filter_map(|label| chat_key(label)).map(|key| format!("{key:?}")).collect();
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.eval(&format!("window.__rexDetached && window.__rexDetached([{}])", keys.join(",")));
    }
}
// The main window or a chat's own window kept above other apps. File and report windows follow: while one is pinned they
// open above it too, or they would open hidden behind it.
fn pinned(app: &tauri::AppHandle, gone: Option<&str>) -> bool {
    app.webview_windows().iter().any(|(label, window)| !label.starts_with("page-") && Some(label.as_str()) != gone && window.is_always_on_top().unwrap_or(false))
}
fn pages_follow(app: &tauri::AppHandle, on: bool) {
    for (label, window) in app.webview_windows() {
        if label.starts_with("page-") { set_on_top(&window, on); }
    }
}
fn set_on_top(window: &tauri::WebviewWindow, on: bool) {
    let _ = window.set_always_on_top(on);
    // tao moves the window into the top layer by a deferred SetWindowPos but sets its WS_EX_TOPMOST bit at once; when the
    // move lands after the bit, Windows skips it and the window stays under other apps while it says it is on top. Leaving
    // the top layer and joining it again here, right away, puts it there for sure, without taking focus.
    #[cfg(target_os = "windows")]
    if let Ok(handle) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
        let hwnd = handle.0 as windows_sys::Win32::Foundation::HWND;
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
        // SAFETY: the handle is this live window's own; these calls change only its place among other windows.
        unsafe {
            SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
            if on { SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags); }
        }
    }
    #[cfg(target_os = "macos")]
    if let Ok(ns) = window.ns_window() {
        let ns = ns as usize;
        // SAFETY: the pointer is this live window's NSWindow; its collection behavior is set on the main thread as AppKit requires.
        let _ = window.run_on_main_thread(move || unsafe { mac_over_full_screen(ns as *mut std::ffi::c_void, on) });
    }
}
// Smallest a phone, largest a tablet.
const CHAT_MIN: (f64, f64) = (375.0, 667.0);
const CHAT_MAX: (f64, f64) = (1024.0, 1366.0);
const CHAT_SIZE: (f64, f64) = (430.0, 780.0);
// Where a new chat window opens: whole inside the screen's work area (never under the taskbar or off the edge),
// at the right side so it leaves the main window's list alone, below the main window's title bar so its buttons stay
// free, each further one a step to the left.
fn chat_spot(app: &tauri::AppHandle) -> ((f64, f64), Option<(f64, f64)>) {
    let monitor = app.get_webview_window("main").and_then(|main| main.current_monitor().ok().flatten()).or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return (CHAT_SIZE, None) };
    let (scale, area) = (monitor.scale_factor(), monitor.work_area());
    let (left, top) = (area.position.x as f64 / scale, area.position.y as f64 / scale);
    let (wide, tall) = (area.size.width as f64 / scale, area.size.height as f64 / scale);
    let (gap, bar) = (16.0, 48.0);
    let size = (CHAT_SIZE.0.min(wide - 2.0 * gap).max(320.0), CHAT_SIZE.1.min(tall - bar - gap).max(400.0));
    let open = app.webview_windows().keys().filter(|label| chat_key(label).is_some()).count() as f64;
    let x = (left + wide - size.0 - gap - open * 32.0).max(left);
    let y = (top + tall - size.1 - gap).max(top + bar.min(tall - size.1).max(0.0));
    (size, Some((x, y)))
}
// The Learn window: narrow like a guide, beside the main window (right of it, else left of it, else over its right edge),
// as tall as the main window, so the guide and the app are both in view. A size and place it had before win when they
// still fall on a screen.
const STUDY_SIZE: (f64, f64) = (440.0, 760.0);
const STUDY_MIN: (f64, f64) = (360.0, 420.0);
fn study_spot(app: &tauri::AppHandle, saved: Option<(f64, f64, f64, f64)>) -> ((f64, f64), Option<(f64, f64)>) {
    let main = app.get_webview_window("main");
    let monitor = main.as_ref().and_then(|main| main.current_monitor().ok().flatten()).or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return (STUDY_SIZE, None) };
    if let Some((x, y, w, h)) = saved {
        let size = (w.max(STUDY_MIN.0), h.max(STUDY_MIN.1));
        // On a screen if a good piece of its top bar is: never a window lost off every screen after a screen was unplugged.
        let seen = app.available_monitors().unwrap_or_default().iter().any(|screen| {
            let scale = screen.scale_factor();
            let (left, top) = (screen.work_area().position.x as f64 / scale, screen.work_area().position.y as f64 / scale);
            let (wide, tall) = (screen.work_area().size.width as f64 / scale, screen.work_area().size.height as f64 / scale);
            x + size.0 - 80.0 > left && x + 80.0 < left + wide && y >= top - 8.0 && y + 40.0 < top + tall
        });
        if seen { return (size, Some((x, y))) }
    }
    let (scale, area) = (monitor.scale_factor(), monitor.work_area());
    let (left, top) = (area.position.x as f64 / scale, area.position.y as f64 / scale);
    let (wide, tall) = (area.size.width as f64 / scale, area.size.height as f64 / scale);
    let gap = 8.0;
    let (mut x, mut y, mut h) = (left + wide - STUDY_SIZE.0 - 16.0, top + 48.0, STUDY_SIZE.1);
    if let Some(main) = main {
        if let (Ok(place), Ok(size)) = (main.outer_position(), main.outer_size()) {
            let (mx, my) = (place.x as f64 / scale, place.y as f64 / scale);
            let (mw, mh) = (size.width as f64 / scale, size.height as f64 / scale);
            x = if mx + mw + gap + STUDY_SIZE.0 <= left + wide { mx + mw + gap } else if mx - gap - STUDY_SIZE.0 >= left { mx - gap - STUDY_SIZE.0 } else { (mx + mw - STUDY_SIZE.0 - 16.0).max(left) };
            y = my.max(top);
            h = mh;
        }
    }
    let h = h.min(top + tall - y).max(STUDY_MIN.1.min(tall));
    let y = y.min(top + tall - h).max(top);
    ((STUDY_SIZE.0.min(wide), h), Some((x.min(left + wide - STUDY_SIZE.0).max(left), y)))
}
fn detach(app: &tauri::AppHandle, key: &str, saved: Option<(f64, f64, f64, f64)>) {
    let Some((label, page)) = chat_window(key) else { return };
    let study = key == "study:";
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        tell_sight(&window, false);
        return;
    }
    let Some(mut url) = app.get_webview_window("main").and_then(|main| main.url().ok()) else { return };
    // The start page is http too on Windows; a chat window opens only from the desk itself.
    if url.host_str() != Some("127.0.0.1") {
        return;
    }
    url.set_path("/");
    url.set_query(Some("embed=1&detached=1"));
    url.set_fragment(Some(&page));
    let (handle, own) = (app.clone(), label.clone());
    let (size, spot) = if study { study_spot(app, saved) } else { chat_spot(app) };
    let (least, most) = if study { (STUDY_MIN, (4096.0, 4096.0)) } else { (CHAT_MIN, CHAT_MAX) };
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .disable_drag_drop_handler()
        .additional_browser_args(BROWSER_ARGS)
        .on_new_window(move |url, features| open_link(&handle, &own, url, features))
        .initialization_script(SHELL_SCRIPT)
        .initialization_script(format!("window.__REX_PORT = {};", port()))
        .initialization_script(heal::PAINT_WATCH)
        .on_page_load(|window, load| { heal::loaded(window.label(), load.url()); if load.event() == tauri::webview::PageLoadEvent::Started { desk_loaded(window.label(), load.url()); } if load.event() == tauri::webview::PageLoadEvent::Finished { tell_sight(&window, true) } })
        .background_color(tauri::window::Color(10, 14, 25, 255))
        .title("Rex Desk")
        .inner_size(size.0, size.1)
        .min_inner_size(least.0.min(size.0), least.1.min(size.1))
        .max_inner_size(most.0, most.1)
        .on_document_title_changed(|window, title| { let _ = window.set_title(&title); });
    let builder = match spot { Some((x, y)) => builder.position(x, y), None => builder };
    #[cfg(target_os = "windows")]
    let builder = builder.decorations(false).shadow(true);
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true).accept_first_mouse(true);
    heal::blank(&label);
    let Ok(window) = builder.build() else { return };
    #[cfg(windows)]
    allow_own_microphone(&window);
    #[cfg(windows)]
    if let Ok(runtime) = runtime() { heal::watch_failures(&window, runtime.data); }
    // The page saved where its own top-left corner was; Windows places a window by its outer frame, which reaches past
    // that by an invisible resize border. Moving by that border puts the window back exactly, so it never creeps over time.
    if let (true, Some((x, y, _, _)), Some(at)) = (study, saved, spot) {
        if at == (x, y) {
            if let (Ok(inner), Ok(outer), Ok(scale)) = (window.inner_position(), window.outer_position(), window.scale_factor()) {
                let (dx, dy) = ((inner.x - outer.x) as f64 / scale, (inner.y - outer.y) as f64 / scale);
                if dx != 0.0 || dy != 0.0 { let _ = window.set_position(tauri::LogicalPosition::new(x - dx, y - dy)); }
            }
        }
    }
    let (handle, own) = (app.clone(), label.clone());
    let seen = window.clone();
    window.on_window_event(move |event| {
        sight_event(&seen, event);
        if let WindowEvent::Destroyed = event {
            tell_detached(&handle, Some(&own));
            if !pinned(&handle, Some(&own)) { pages_follow(&handle, false); }
        }
    });
    tell_detached(app, None);
}

fn open_link(app: &tauri::AppHandle, from: &str, url: tauri::Url, features: tauri::webview::NewWindowFeatures) -> tauri::webview::NewWindowResponse<tauri::Wry> {
    if url.host_str() == Some("rexdesk.window") {
        let value = |name: &str| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
        match url.path() {
            "/detach" => {
                // Not in this callback: Windows can hang when a webview is made inside another webview's event.
                // The Learn window's last size and place, as the page saved them (x, y, w, h in screen points).
                let number = |name: &str| value(name).and_then(|value| value.parse::<f64>().ok()).filter(|value| value.is_finite());
                let saved = match (number("x"), number("y"), number("w"), number("h")) { (Some(x), Some(y), Some(w), Some(h)) if w > 0.0 && h > 0.0 => Some((x, y, w.min(4096.0), h.min(4096.0))), _ => None };
                if let Some(key) = value("key") { let app = app.clone(); thread::spawn(move || detach(&app, &key, saved)); }
            }
            "/undetach" => {
                if let Some(window) = value("key").and_then(|key| chat_window(&key)).and_then(|(label, _)| app.get_webview_window(&label)) { let _ = window.close(); }
            }
            "/detached" => tell_detached(app, None),
            // A chat window sends Needs you, settings or another chat to the main window, which comes to the front.
            "/main" => show_window(app),
            // A file opened from a chat went to the files' own window: that window comes to the front.
            "/files" => {
                let label = FILES_WINDOW.lock().unwrap_or_else(|e| e.into_inner()).clone();
                if let Some(window) = app.get_webview_window(&label) { let _ = window.unminimize(); let _ = window.set_focus(); }
            }
            _ => {}
        }
        if let Some(window) = app.get_webview_window(from) {
            match url.path() {
                "/minimize" => { let _ = window.minimize(); }
                "/maximize" => { if window.is_maximized().unwrap_or(false) { let _ = window.unmaximize(); } else { let _ = window.maximize(); } }
                "/close" => { if from == "main" { let _ = window.hide(); tell_sight(&window, false); } else { let _ = window.close(); } }
                "/drag" => { let _ = window.start_dragging(); }
                // The page asks for its key to the terminals; it hears the answer in the event rex-door.
                "/door" if from == "main" => { let app = app.clone(); thread::spawn(move || opening::answer(&app, port())); }
                // Another server answers than the one this page came from: the desk is opened anew.
                "/door-again" if from == "main" => {
                    let app = app.clone();
                    thread::spawn(move || {
                        if !opening::may_load_anew() { return; }
                        if let (Some(main), Ok(runtime)) = (app.get_webview_window("main"), runtime()) { to_start_page(&main, "busy=1"); open_desk_again(&app, &runtime); }
                    });
                }
                // The page stopped painting while on screen (heal.rs): end the hung GPU process, or reload, and log it.
                #[cfg(windows)]
                "/stalled" => {
                    if let Ok(runtime) = runtime() { heal::stalled(&window, runtime.data, &value("ms").unwrap_or_default(), &value("at").unwrap_or_default()); }
                }
                // A chat's own window grows to the right to make room for its side panel, and shrinks back when it closes.
                "/grow" if from != "main" => {
                    let by = value("w").and_then(|value| value.parse::<f64>().ok()).unwrap_or(0.0);
                    if let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) {
                        let size = size.to_logical::<f64>(scale);
                        let _ = window.set_size(tauri::LogicalSize::new((size.width + by).clamp(CHAT_MIN.0, CHAT_MAX.0), size.height));
                    }
                }
                "/ontop" => {
                    let on = value("v").as_deref() == Some("1");
                    if on { pages_follow(app, true); }
                    set_on_top(&window, on);
                    if !on && !pinned(app, Some(from)) { pages_follow(app, false); }
                }
                "/solid" => {
                    let value = value("v").and_then(|value| value.parse::<usize>().ok()).unwrap_or(100);
                    set_solid(&window, value);
                }
                "/badge" if from == "main" => {
                    let count = url.query_pairs().find(|(key, _)| key == "n").and_then(|(_, value)| value.parse::<i64>().ok()).unwrap_or(0);
                    #[cfg(target_os = "windows")]
                    { let _ = window.set_overlay_icon(if count > 0 { Some(tauri::image::Image::new(badge_dot(), DOT_SIZE, DOT_SIZE)) } else { None }); }
                    #[cfg(not(target_os = "windows"))]
                    { let _ = window.set_badge_count(if count > 0 { Some(count) } else { None }); }
                }
                _ => {}
            }
        }
        return tauri::webview::NewWindowResponse::Deny;
    }
    // Mac: "Open microphone settings" (recorder.js) hands macOS the Microphone page of Privacy & Security. Only that page.
    #[cfg(target_os = "macos")]
    if url.scheme() == "x-apple.systempreferences" && url.as_str().starts_with("x-apple.systempreferences:com.apple.preference.security") {
        let _ = Command::new("open").arg(url.as_str()).spawn();
        return tauri::webview::NewWindowResponse::Deny;
    }
    let own = url.host_str() == Some("127.0.0.1") && url.port() == Some(port());
    if !own {
        if matches!(url.scheme(), "http" | "https" | "mailto") {
            #[cfg(windows)]
            // Not `cmd /c start`: cmd reads every `&` as "run the next command", so a link like ...?port=1&state=2&challenge=3
            // reached the browser as ...?port=1 and the Rex Desk sign-in answered "This sign-in link is not complete".
            let mut command = { let mut command = Command::new("rundll32.exe"); command.args(["url.dll,FileProtocolHandler", url.as_str()]); command };
            #[cfg(not(windows))]
            let mut command = { let mut command = Command::new("open"); command.arg(url.as_str()); command };
            let _ = hidden(&mut command).spawn();
        }
        return tauri::webview::NewWindowResponse::Deny;
    }
    let label = format!("page-{}", OPENED.fetch_add(1, Ordering::Relaxed));
    if url.path() == "/files" { *FILES_WINDOW.lock().unwrap_or_else(|e| e.into_inner()) = label.clone(); }
    let built = WebviewWindowBuilder::new(app, label, WebviewUrl::External("about:blank".parse().unwrap()))
        .disable_drag_drop_handler()
        .additional_browser_args(BROWSER_ARGS)
        .window_features(features)
        .title("Rex Desk")
        .background_color(page_background(&url))
        .inner_size(1200.0, 820.0)
        .always_on_top(pinned(app, None))
        .on_document_title_changed(|window, title| { let _ = window.set_title(&title); })
        .build();
    match built {
        Ok(window) => tauri::webview::NewWindowResponse::Create { window },
        Err(_) => tauri::webview::NewWindowResponse::Deny,
    }
}
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// Whether the server answers: a real request to /api/boot (cheap, and answered even while Rex Desk opens), not only a
// connection, because Windows accepts connections for a server that is frozen, which left the window black. Any HTTP
// answer counts (an older server says "not found"). On a busy computer an answer may take a few seconds.
fn server_running() -> bool {
    use std::io::Read;
    let target: SocketAddr = address().parse().expect("valid address");
    let Ok(mut stream) = TcpStream::connect_timeout(&target, Duration::from_millis(2000)) else { return false };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    if stream.write_all(format!("GET /api/boot HTTP/1.0\r\nHost: {}\r\nConnection: close\r\n\r\n", address()).as_bytes()).is_err() {
        return false;
    }
    let mut head = [0u8; 5];
    stream.read_exact(&mut head).is_ok() && &head == b"HTTP/"
}

// The start page inside the program. Not read from the window: right after it is built its address is still about:blank,
// and opening that with a note added gave an empty dark window for as long as the server was frozen.
fn start_page(note: &str) -> tauri::Url {
    let base = if cfg!(windows) { "http://tauri.localhost/index.html" } else { "tauri://localhost/index.html" };
    let mut page: tauri::Url = base.parse().expect("valid address");
    page.set_query(Some(note));
    page
}

// A window with nothing on it (opened, reloaded or restored while the server does not answer) gets the start page until the
// server answers (open_desk_again). A window that shows something is left alone, and so is one that gives
// no answer: its page may only be busy, and moving it would lose typed text.
// With each window: when the desk was last asked for in it. It leaves the list only once the desk has really loaded (desk_loaded):
// the server can freeze again in between, and only the program moves a window off a start page with a note.
static ON_START_PAGE: Mutex<Vec<(String, Option<Instant>)>> = Mutex::new(Vec::new());
const ASK_AGAIN: Duration = Duration::from_secs(15);
fn start_pages() -> std::sync::MutexGuard<'static, Vec<(String, Option<Instant>)>> { ON_START_PAGE.lock().unwrap_or_else(|e| e.into_inner()) }
fn to_start_page(window: &tauri::WebviewWindow, note: &str) {
    { let mut list = start_pages(); list.retain(|(label, _)| label != window.label()); list.push((window.label().to_string(), None)); }
    let _ = window.navigate(start_page(note));
}
// Told when a page starts to show, not when a load ends: a load that a crash or the start page cut off ends too, with the
// desk's address.
fn desk_loaded(label: &str, url: &tauri::Url) {
    if url.host_str() == Some("127.0.0.1") { start_pages().retain(|(item, _)| item != label); }
}
// The windows to open the desk in now. One already asked gets time to load before it is asked again.
fn due(list: &mut [(String, Option<Instant>)], now: Instant) -> Vec<String> {
    list.iter_mut().filter(|(_, asked)| asked.is_none_or(|at| now.duration_since(at) >= ASK_AGAIN)).map(|(label, asked)| { *asked = Some(now); label.clone() }).collect()
}
// Says whether the main window was one of them.
fn open_desk_again(app: &tauri::AppHandle, runtime: &Runtime) -> bool {
    let (labels, main) = {
        let open = app.webview_windows();
        let mut list = start_pages();
        list.retain(|(label, _)| open.contains_key(label));
        (due(&mut list, Instant::now()), list.iter().any(|(label, _)| label == "main"))
    };
    if labels.is_empty() { return main; }
    let address = |label: &str| if let Some((_, page)) = chat_key(label).and_then(|key| chat_window(&key)) {
        let mut url = server_url(runtime);
        url.set_path("/");
        url.set_query(Some("embed=1&detached=1"));
        url.set_fragment(Some(&page));
        Some(url)
    } else if label == "main" { Some(home_url(runtime)) } else { None };
    // A page of its own (a file, a report) is not on the list of start pages: it is only away while the window is cleared.
    let start = |window: &tauri::WebviewWindow| if window.label().starts_with("page-") { let _ = window.navigate(start_page("busy=1")); } else {
        to_start_page(window, "busy=1");
        // It is opened again right here, so nobody else has to.
        for (label, at) in start_pages().iter_mut() { if label == window.label() { *at = Some(Instant::now()); } }
    };
    let asked = labels.clone();
    if !opening::open(app, port(), labels, runtime.bundled, &address, &start) {
        for (label, at) in start_pages().iter_mut() { if asked.contains(label) { *at = None; } }
    }
    main
}
fn show_start_if_empty(app: &tauri::AppHandle, note: &str) {
    const SHOWS: &str = "Boolean(document.body && document.body.childElementCount && location.protocol !== 'chrome-error:')";
    for (label, window) in app.webview_windows() {
        if label != "main" && !label.starts_with("chat-") { continue; }
        // Nothing has loaded in it yet. Asking the page gives no answer then: WebView2 keeps the question until something loads.
        if heal::is_blank(&label) { to_start_page(&window, note); continue; }
        let (tell, told) = std::sync::mpsc::channel();
        if window.eval_with_callback(SHOWS, move |answer| { let _ = tell.send(answer); }).is_err() { continue; }
        if told.recv_timeout(Duration::from_secs(2)).map(|answer| answer.trim() == "false").unwrap_or(false) {
            to_start_page(&window, note);
        }
    }
}

fn server_process_alive(runtime: &Runtime) -> bool {
    let Ok(text) = fs::read_to_string(runtime.data.join("runtime.lock")) else { return false };
    let Ok(pid) = text.trim().parse::<u32>() else { return false };
    owner::is_server(pid)
}

fn data_home(fallback: &PathBuf) -> PathBuf {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library").join("Application Support"));
    // Linux: the usual place for a program's own data, ~/.local/share (or XDG_DATA_HOME when the person set it).
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local").join("share")));
    base.unwrap_or_else(|| fallback.clone()).join("Rex Desk")
}

// Rex Desk's address with the window key, so "stay signed in" opens this window without the passphrase.
fn server_url(runtime: &Runtime) -> tauri::Url {
    let own = if runtime.bundled { data_home(&runtime.data) } else { runtime.data.clone() };
    format!("http://{}/{}", address(), window_key::query(&runtime.data, &own)).parse().expect("valid URL")
}

struct Runtime {
    node: PathBuf,
    app: PathBuf,
    data: PathBuf,
    bundled: bool,
    // Windows: the version this is, of those that lie in the install folder.
    installed: Option<versions::Version>,
}
impl Runtime {
    fn of(version: versions::Version, data: PathBuf) -> Self {
        Runtime { node: version.engine.clone(), app: version.app(), data, bundled: true, installed: Some(version) }
    }
    fn number(&self) -> &str {
        self.installed.as_ref().map_or(env!("CARGO_PKG_VERSION"), |version| version.number.as_str())
    }
}

fn checkout() -> Option<PathBuf> {
    let built = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..");
    std::env::var_os("REX_DESK_HOME")
        .map(PathBuf::from)
        .into_iter()
        .chain([built])
        .find(|root| root.join("src").join("server.js").is_file())
}

fn pointer_file() -> Option<PathBuf> {
    #[cfg(windows)]
    let home = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let home = std::env::var_os("HOME");
    home.map(|home| PathBuf::from(home).join(".rexdesk").join("data-folder.txt"))
}

fn saved_folder() -> Option<PathBuf> {
    let text = fs::read_to_string(pointer_file()?).ok()?;
    let line = text.lines().next()?.trim().trim_start_matches('\u{feff}');
    if line.is_empty() { None } else { Some(PathBuf::from(line)) }
}

fn remember_folder(folder: &PathBuf) {
    if let Some(file) = pointer_file() {
        if let Some(parent) = file.parent() { let _ = fs::create_dir_all(parent); }
        let _ = fs::write(file, folder.to_string_lossy().as_bytes());
    }
}

fn holds_workspace(folder: &Path) -> bool {
    folder.join("accounts.json").is_file() || folder.join("desk.sqlite").is_file()
}

fn workspace_in(folder: &Path) -> Option<PathBuf> {
    fn at(folder: &Path) -> Option<PathBuf> {
        [folder.to_path_buf(), folder.join(".local"), folder.join("Rex Desk")].into_iter().find(|candidate| holds_workspace(candidate))
    }
    at(folder).or_else(|| {
        let mut folders: Vec<PathBuf> = fs::read_dir(folder).ok()?.flatten().map(|entry| entry.path()).filter(|path| path.is_dir()).collect();
        folders.sort();
        folders.iter().find_map(|folder| at(folder))
    })
}

// saved: the folder the note names. It is taken as it is, also while there is no workspace in it: the first sign-in makes one. Rex Desk
// 0.1.8, asked before that sign-in, wrote down a folder inside the usual one, and one deeper each time. So a desk can lie above that note,
// below it, or inside the usual folder with no note left.
fn data_folder(saved: Option<&Path>, usual: &Path, ask: bool) -> PathBuf {
    let Some(saved) = saved else { return workspace_in(usual).unwrap_or_else(|| usual.to_path_buf()) };
    if saved != usual && saved.starts_with(usual) {
        let above = saved.ancestors().take_while(|folder| folder.starts_with(usual)).find(|folder| holds_workspace(folder)).map(Path::to_path_buf);
        return above.or_else(|| workspace_in(saved)).or_else(|| workspace_in(usual)).unwrap_or_else(|| usual.to_path_buf());
    }
    if ask && !saved.is_dir() { return usual.to_path_buf(); }
    workspace_in(saved).unwrap_or_else(|| saved.to_path_buf())
}

fn choose_data(usual: PathBuf, ask: bool) -> PathBuf {
    let saved = saved_folder();
    let found = data_folder(saved.as_deref(), &usual, ask);
    if saved.as_ref() != Some(&found) && (ask || saved.is_some() || holds_workspace(&found)) { remember_folder(&found); }
    found
}

fn runtime() -> Result<Runtime, String> {
    runtime_with(false)
}

const MISSING: &str = "Rex Desk files are missing. Reinstall Rex Desk.";

fn runtime_with(ask: bool) -> Result<Runtime, String> {
    let exe = std::env::current_exe().map_err(|_| MISSING.to_string())?;
    let folder = exe.parent().ok_or(MISSING)?;
    let mut why = MISSING.to_string();
    if cfg!(windows) {
        match versions::find(folder, env!("CARGO_PKG_VERSION")) {
            versions::Found::Use(version) => { let data = choose_data(data_home(&version.folder), ask); return Ok(Runtime::of(version, data)); }
            versions::Found::Installing => return Err("Rex Desk is being updated right now. Open it again once the update has finished.".into()),
            versions::Found::Broken(file) => why = format!("A file of Rex Desk is missing: {}. A protection program (antivirus) may have removed it. Allow Rex Desk in that program, then install Rex Desk again. Your chats are kept.", file.display()),
            versions::Found::Nothing => {}
        }
    } else {
        for beside in [folder.join("payload"), folder.join("..").join("Resources").join("payload"), folder.join("..").join("lib").join("Rex Desk").join("payload")] {
            let (node, app) = (beside.join("node").join("node"), beside.join("app"));
            if node.is_file() && app.join("src").join("server.js").is_file() {
                return Ok(Runtime { node, app, data: choose_data(data_home(&beside), ask), bundled: true, installed: None });
            }
        }
    }
    checkout().map(|root| Runtime { node: PathBuf::from("node"), data: root.join(".local"), app: root, bundled: false, installed: None }).ok_or(why)
}

fn hidden(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

fn start_server(runtime: &Runtime) -> std::io::Result<Child> {
    let fresh_install = !runtime.data.exists();
    fs::create_dir_all(&runtime.data)?;
    if fresh_install {
        let _ = fs::write(runtime.data.join("new-install"), "1");
    }
    let mut command = Command::new(&runtime.node);
    command
        .arg("src/server.js")
        .current_dir(&runtime.app)
        .env("REX_DATA_DIR", &runtime.data)
        .env("PORT", port().to_string())
        .stdin(std::process::Stdio::null())
        .stdout(log_file(runtime, "server.log")?)
        .stderr(log_file(runtime, "server-error.log")?);
    if cfg!(windows) && runtime.bundled {
        command.env("REX_DESK_LINKS", link::SCHEME);
    }
    if runtime.bundled {
        command.env("REX_DESK_VERSION", runtime.number());
        if let Ok(executable) = std::env::current_exe() {
            command.env("REX_DESK_EXE", executable);
        }
        if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
            command.env("REX_CLONE_DIR", PathBuf::from(home).join("Rex Desk repositories"));
        }
    }
    // On Windows the server starts outside the window's job (the group Windows ties its child processes to). Started inside
    // it, servers often hung before running any code, which left the window black; started outside, the same server opens in
    // seconds, and it also no longer ends with the window. Where Windows does not allow leaving the job, it starts as before.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        command.creation_flags(CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB);
        if let Ok(child) = command.spawn() {
            return Ok(child);
        }
        command.stdout(log_file(runtime, "server.log")?).stderr(log_file(runtime, "server-error.log")?);
    }
    hidden(&mut command).spawn()
}

const START_MARK: &str = "=== Rex Desk server starting";

fn log_file(runtime: &Runtime, name: &str) -> std::io::Result<fs::File> {
    let path = runtime.data.join(name);
    if fs::metadata(&path).map(|meta| meta.len() > 5 * 1024 * 1024).unwrap_or(false) {
        let _ = fs::rename(&path, runtime.data.join(format!("{name}.old")));
    }
    let mut file = fs::OpenOptions::new().create(true).append(true).open(&path)?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_secs()).unwrap_or(0);
    let _ = writeln!(file, "{START_MARK} (app {}, unix time {stamp}) ===", runtime.number());
    Ok(file)
}

fn crash_log(runtime: &Runtime) -> String {
    let text = fs::read_to_string(runtime.data.join("server-error.log")).unwrap_or_default();
    text.rsplit_once(START_MARK).map(|(_, last)| last.split_once('\n').map(|(_, rest)| rest).unwrap_or("").to_string()).unwrap_or(text)
}

fn crash_reason(runtime: &Runtime) -> String {
    let text = crash_log(runtime);
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty() && !line.starts_with("at ")).collect();
    let reason = lines[lines.len().saturating_sub(4)..].join("\n");
    if reason.is_empty() { format!("Rex Desk stopped while starting. See {}", runtime.data.join("server-error.log").display()) } else { format!("Rex Desk stopped while starting:\n{reason}") }
}

const NO_ANSWER: &str = "Rex Desk is already running, but it does not answer yet. Wait a moment: it opens by itself. If nothing changes, press Restart Rex Desk. If that does not help, restart the computer.";

struct Start<'a> { runtime: &'a Runtime, child: &'a mut Child, for_good: bool }
impl takeover::Desk for Start<'_> {
    fn answers(&mut self) -> bool { server_running() }
    fn ended(&mut self) -> bool { matches!(self.child.try_wait(), Ok(Some(_))) }
    fn refused(&mut self) -> bool { crash_log(self.runtime).contains("already running") }
    // The Restart button, pressed meanwhile, starts the new one itself.
    fn held(&mut self) -> bool { (self.for_good && RESTARTING.load(Ordering::SeqCst)) || server_process_alive(self.runtime) }
    fn start(&mut self) -> Result<(), String> {
        *self.child = start_server(self.runtime).map_err(|error| format!("Could not start Rex Desk: {error}"))?;
        Ok(())
    }
    fn say(&mut self, text: &str) { set_error(text) }
}

enum NotOpen { Held(String), Failed(String) }

// for_good: an old server that is still closing is waited for as long as it takes.
fn wait_for_start(runtime: &Runtime, child: &mut Child, for_good: bool) -> Result<(), NotOpen> {
    let start = Duration::from_secs(360);
    // One that is still starting answers soon. After a while the start page says what is going on, and the wait goes on.
    let waits = takeover::Waits { start, old: (!for_good).then_some(start), quiet: Duration::from_secs(30), look: Duration::from_millis(250) };
    match takeover::wait(&mut Start { runtime, child, for_good }, &waits, NO_ANSWER) {
        takeover::End::Open => Ok(()),
        takeover::End::Crashed => if wait_for_server(2) { Ok(()) } else { Err(NotOpen::Failed(crash_reason(runtime))) },
        takeover::End::TooLong => Err(NotOpen::Failed(format!("Rex Desk did not start. See {}", runtime.data.join("server-error.log").display()))),
        takeover::End::StillHeld => Err(NotOpen::Held(NO_ANSWER.into())),
        takeover::End::NotStarted(why) => Err(NotOpen::Failed(why)),
    }
}

// Starts the server and waits until it answers. A new version that does not start gives way to the one before it.
fn open_server(runtime: &mut Runtime, for_good: bool) -> Result<(), String> {
    let (child, why) = match start_server(runtime) {
        Err(error) => (None, format!("Could not start Rex Desk: {error}")),
        Ok(mut child) => match wait_for_start(runtime, &mut child, for_good) {
            Err(NotOpen::Failed(why)) => (Some(child), why),
            open => {
                owner::collect(child);
                return open.map_err(|error| match error { NotOpen::Held(why) | NotOpen::Failed(why) => why });
            }
        },
    };
    let Some(older) = older_than(runtime) else {
        if let Some(child) = child { owner::collect(child); }
        return Err(why);
    };
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
    go_back(runtime, older, for_good, &why)
}

fn install_folder() -> PathBuf {
    std::env::current_exe().ok().and_then(|exe| exe.parent().map(std::path::Path::to_path_buf)).unwrap_or_default()
}

fn older_than(runtime: &Runtime) -> Option<versions::Version> {
    runtime.installed.as_ref().and_then(|failed| versions::before(&install_folder(), failed))
}

// why: what the version in use ended with.
fn go_back(runtime: &mut Runtime, older: versions::Version, for_good: bool, why: &str) -> Result<(), String> {
    let next = Runtime::of(older, runtime.data.clone());
    let failed = std::mem::replace(runtime, next);
    open_server(runtime, for_good)?;
    if let Some(opened) = &runtime.installed { versions::choose(&install_folder(), opened); }
    let what = format!("Rex Desk {} did not start on this computer, so Rex Desk {} was opened again.", failed.number(), runtime.number());
    // The card about the last update reads its reason here (src/updates.js).
    if let Ok(mut log) = fs::OpenOptions::new().append(true).create(true).open(runtime.data.join("updates").join("install-update.log")) {
        let _ = writeln!(log, " installer: stopped: {what} ({})", why.replace(['\r', '\n'], " "));
    }
    tell(format!("{what} Your chats are kept."));
    Ok(())
}

#[cfg(windows)]
fn tell(text: String) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONINFORMATION, MB_OK, MB_SETFOREGROUND};
    thread::spawn(move || {
        let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        unsafe { MessageBoxW(std::ptr::null_mut(), wide(&text).as_ptr(), wide("Rex Desk").as_ptr(), MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND) };
    });
}
#[cfg(not(windows))]
fn tell(_text: String) {}

// alone: the agents and terminals it started go on.
fn stop_server(runtime: &Runtime, alone: bool) {
    let Ok(text) = fs::read_to_string(runtime.data.join("runtime.lock")) else { return };
    let Ok(pid) = text.trim().parse::<u32>() else { return };
    if !owner::is_server(pid) { return; }
    #[cfg(windows)]
    let mut command = {
        if alone { return installed::end_alone(pid); }
        let mut command = Command::new("taskkill");
        command.args(["/PID", &pid.to_string(), "/T", "/F"]);
        command
    };
    // "kill" never ends more than the one program.
    #[cfg(not(windows))]
    let mut command = { let _ = alone; let mut command = Command::new("kill"); command.args(["-9", &pid.to_string()]); command };
    let _ = hidden(&mut command).status();
}

fn server_outdated(runtime: &Runtime) -> bool {
    runtime.bundled && fs::read_to_string(runtime.data.join("server.version")).map(|text| text.trim() != runtime.number()).unwrap_or(true)
}

fn wait_for_server(seconds: u64) -> bool {
    let deadline = Instant::now() + Duration::from_secs(seconds);
    while Instant::now() < deadline {
        if server_running() {
            return true;
        }
        thread::sleep(Duration::from_millis(250));
    }
    server_running()
}

// after_update: the server that runs is of another version than the one in use.
fn restart(after_update: bool) -> Result<(), String> {
    restart_after(after_update, false)
}

// died: the server ended by itself. A new version whose server answers and then ends before its desk was ever open gives way to the one
// before it: it would do the same at every start.
fn restart_after(after_update: bool, died: bool) -> Result<(), String> {
    if RESTARTING.swap(true, Ordering::SeqCst) {
        return Err("Rex Desk is already restarting.".into());
    }
    opening::waits_anew();
    let result = runtime().and_then(|mut runtime| {
        stop_server(&runtime, after_update);
        let deadline = Instant::now() + Duration::from_secs(5);
        while server_running() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(200));
        }
        if died && runtime.installed.as_ref().is_some_and(|version| versions::never_opened(&install_folder(), version)) {
            if let Some(older) = older_than(&runtime) {
                let why = crash_reason(&runtime);
                return go_back(&mut runtime, older, false, &why);
            }
        }
        open_server(&mut runtime, false)
    });
    RESTARTING.store(false, Ordering::SeqCst);
    set_error(result.as_ref().err().map(String::as_str).unwrap_or(""));
    result
}

// The start page asks this while it has no note. Says whether the server answers.
// anyway: the person chose to open the desk without a proof of the server, and so without a terminal.
#[tauri::command]
async fn open_desk(app: tauri::AppHandle, anyway: bool) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        if anyway { opening::anyway(); }
        let Ok(runtime) = runtime() else { return false };
        if RESTARTING.load(Ordering::SeqCst) || !server_running() { return false; }
        { let mut list = start_pages(); if !list.iter().any(|(label, _)| label == "main") { list.push(("main".into(), None)); } }
        open_desk_again(&app, &runtime);
        true
    }).await.unwrap_or(false)
}
#[tauri::command]
fn not_proven() -> bool { opening::stuck() }

#[tauri::command]
async fn restart_server() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| restart(false)).await.map_err(|error| error.to_string())?
}

fn ensure_browser(runtime: &Runtime) {
    if !runtime.bundled {
        return;
    }
    let Ok(log) = fs::File::create(runtime.data.join("browser-install.log")) else { return };
    let mut command = Command::new(&runtime.node);
    command
        .args(["node_modules/playwright-core/cli.js", "install", "chromium"])
        .current_dir(&runtime.app)
        .stdout(log.try_clone().expect("log handle"))
        .stderr(log);
    let _ = hidden(&mut command).spawn();
}

fn main() {
    #[cfg(windows)]
    if let Some(code) = native::run(&std::env::args().collect::<Vec<_>>()) {
        std::process::exit(code);
    }
    if std::env::args().any(|arg| arg == "--background") {
        if let Ok(runtime) = runtime() {
            if server_running() && server_outdated(&runtime) {
                let _ = restart(true);
            } else if !server_running() && start_server(&runtime).map(drop).is_ok() {
                ensure_browser(&runtime);
            }
        }
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| open_from_args(app, &args)))
        .invoke_handler(tauri::generate_handler![restart_server, startup_error, open_desk, not_proven])
        .setup(|app| {
            let handle = app.handle().clone();
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                // Dropped files go to the page (attach to a message, open in the file window), not to Tauri (L52).
                .disable_drag_drop_handler()
                .additional_browser_args(BROWSER_ARGS)
                .on_new_window(move |url, features| open_link(&handle, "main", url, features))
                .initialization_script(SHELL_SCRIPT)
                .initialization_script(format!("window.__REX_PORT = {};", port()))
        .initialization_script(heal::PAINT_WATCH)
        .on_page_load(|window, load| { heal::loaded(window.label(), load.url()); if load.event() == tauri::webview::PageLoadEvent::Started { desk_loaded(window.label(), load.url()); } if load.event() == tauri::webview::PageLoadEvent::Finished { tell_sight(&window, true) } })
                .background_color(tauri::window::Color(10, 14, 25, 255))
                .title("Rex Desk")
                .inner_size(1440.0, 900.0)
                .min_inner_size(480.0, 480.0)
                .maximized(true);
            #[cfg(target_os = "windows")]
            let builder = builder.decorations(false).shadow(true);
            #[cfg(target_os = "macos")]
            let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true).accept_first_mouse(true);
            let window = builder.build()?;
            thread::spawn(|| door::hold(port()));
            #[cfg(windows)]
            allow_own_microphone(&window);
            #[cfg(windows)]
            watch_sight(app.handle().clone());
            #[cfg(windows)]
            if let Ok(runtime) = runtime() { heal::watch_failures(&window, runtime.data); }
            let open = MenuItem::with_id(app, "open", "Open Rex Desk", true, None::<&str>)?;
            let again = MenuItem::with_id(app, "restart", "Restart Rex Desk server", true, None::<&str>)?;
            let solid = MenuItem::with_id(app, "solid", "Make the window solid", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Rex Desk window", true, None::<&str>)?;
            // The window quit leaves agents working in the background; this one stops them too, so nothing of Rex Desk keeps running.
            let quit_all = MenuItem::with_id(app, "quit-all", "Quit Rex Desk and stop agents", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &solid, &again, &quit, &quit_all])?;
            let mut tray = TrayIconBuilder::with_id("rex-desk")
                .tooltip("Rex Desk")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_window(app),
                    "solid" => { if let Some(window) = app.get_webview_window("main") { make_solid(&window); show_window(app); } }
                    "restart" => {
                        thread::spawn(|| { let _ = restart(false); });
                    }
                    "quit" => {
                        // A data folder move runs when the server starts: with one waiting, quitting stops the server so the next open moves the data.
                        if let Ok(runtime) = runtime() { if runtime.data.join("move-pending.json").is_file() { stop_server(&runtime, false); } }
                        app.exit(0)
                    }
                    "quit-all" => {
                        if let Ok(runtime) = runtime() { stop_server(&runtime, false); }
                        app.exit(0)
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            let hide_on_close = window.clone();
            window.on_window_event(move |event| {
                sight_event(&hide_on_close, event);
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = hide_on_close.hide();
                        tell_sight(&hide_on_close, false);
                    }
                    WindowEvent::Focused(true) => fix_size(&hide_on_close),
                    _ => {}
                }
            });
            if let (Some(target), Ok(mut pending)) = (link::from_args(&std::env::args().collect::<Vec<_>>()), PENDING_LINK.lock()) {
                *pending = Some(target);
            }
            thread::spawn(move || {
                let fail = |message: String| { set_error(&message); let _ = window.eval(&format!("showError({message:?})")); };
                let mut runtime = match runtime_with(true) {
                    Ok(runtime) => runtime,
                    Err(message) => return fail(message),
                };
                if server_running() && server_outdated(&runtime) {
                    if let Err(error) = restart(true) {
                        return fail(error);
                    }
                } else if !server_running() {
                    if let Err(error) = open_server(&mut runtime, true) {
                        return fail(error);
                    }
                    ensure_browser(&runtime);
                }
                { let mut list = start_pages(); if !list.iter().any(|(label, _)| label == "main") { list.push(("main".into(), None)); } }
                open_desk_again(window.app_handle(), &runtime);
                let mut silence = takeover::Silence::default();
                // Its process ended, so the page needs a fresh load once it is back; a server that was only frozen needs none.
                let mut gone = false;
                let mut away = false;
                loop {
                    thread::sleep(Duration::from_secs(2));
                    if server_running() {
                        silence = takeover::Silence::default();
                        let opened = open_desk_again(window.app_handle(), &runtime);
                        if gone {
                            gone = false;
                            away = false;
                            if !opened { to_start_page(&window, "busy=1"); open_desk_again(window.app_handle(), &runtime); }
                        }
                        continue;
                    }
                    let counts = silence.counts();
                    show_start_if_empty(window.app_handle(), "busy=1");
                    if !counts || RESTARTING.load(Ordering::SeqCst) {
                        continue;
                    }
                    let alive = server_process_alive(&runtime);
                    // The window keeps what it shows: the page itself says it is reconnecting (public/boot-watch.js).
                    if alive && !silence.long() {
                        continue;
                    }
                    gone = true;
                    if silence.start(alive) {
                        // It cannot start again by itself: the start page says why (startup_error) and has the Restart button.
                        if restart_after(false, !alive).is_err() && !away {
                            away = true;
                            to_start_page(&window, "down=1");
                        }
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Rex Desk");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wrote(folder: &Path, file: &str) {
        fs::create_dir_all(folder).unwrap();
        fs::write(folder.join(file), "x").unwrap();
    }

    #[test]
    fn the_data_folder_stays_where_it_is_before_and_after_the_first_sign_in() {
        let all = std::env::temp_dir().join(format!("rex-data-folder-{}", std::process::id()));
        let _ = fs::remove_dir_all(&all);
        let usual = all.join("Rex Desk");
        let (inside, deeper) = (usual.join("Rex Desk"), usual.join("Rex Desk").join("Rex Desk"));
        let from = |saved: &Path, ask: bool| data_folder(Some(saved), &usual, ask);
        assert_eq!(data_folder(None, &usual, true), usual);
        wrote(&usual, "server.log");
        for ask in [true, false] {
            for note in [&usual, &inside, &deeper] { assert_eq!(from(note, ask), usual, "before the sign-in, {}", note.display()); }
        }
        wrote(&deeper, "server.log");
        for ask in [true, false] { assert_eq!(from(&deeper, ask), usual, "a server that ran there left no workspace"); }
        wrote(&inside, "accounts.json");
        assert_eq!(from(&deeper, false), inside, "the person signed in there");
        assert_eq!(data_folder(None, &usual, true), inside, "the note is gone");
        fs::remove_file(inside.join("accounts.json")).unwrap();
        wrote(&deeper, "accounts.json");
        for note in [&usual, &inside, &deeper] { assert_eq!(from(note, true), deeper, "signed in two deeper, {}", note.display()); }
        fs::remove_file(deeper.join("accounts.json")).unwrap();
        wrote(&inside, "accounts.json");
        fs::remove_file(inside.join("accounts.json")).unwrap();
        wrote(&usual, "accounts.json");
        for note in [&usual, &inside, &deeper] { assert_eq!(from(note, true), usual, "after the sign-in, {}", note.display()); }
        let _ = fs::remove_dir_all(&all);
    }

    #[test]
    fn a_data_folder_of_the_persons_own_is_followed() {
        let all = std::env::temp_dir().join(format!("rex-own-folder-{}", std::process::id()));
        let _ = fs::remove_dir_all(&all);
        let (usual, own) = (all.join("usual"), all.join("own"));
        assert_eq!(data_folder(Some(&own), &usual, false), own, "its drive can be away for a moment");
        assert_eq!(data_folder(Some(&own), &usual, true), usual);
        wrote(&own, "server.log");
        assert_eq!(data_folder(Some(&own), &usual, true), own);
        wrote(&own.join("Rex Desk"), "desk.sqlite");
        assert_eq!(data_folder(Some(&own), &usual, true), own.join("Rex Desk"));
        let _ = fs::remove_dir_all(&all);
    }

    #[test]
    fn a_window_stays_on_the_list_until_the_desk_has_loaded() {
        let now = Instant::now();
        let mut list = vec![("main".to_string(), None), ("chat-main-".to_string(), None)];
        assert_eq!(due(&mut list, now).len(), 2);
        assert!(due(&mut list, now + Duration::from_secs(4)).is_empty(), "a slow load is not started over");
        assert_eq!(due(&mut list, now + Duration::from_secs(16)).len(), 2, "a load that was lost is asked for again");
        start_pages().push(("chat-test-2".into(), Some(now)));
        desk_loaded("chat-test-2", &start_page("busy=1"));
        assert!(start_pages().iter().any(|(label, _)| label == "chat-test-2"), "the start page itself does not count");
        desk_loaded("chat-test-2", &"http://127.0.0.1:4317/".parse().unwrap());
        assert!(!start_pages().iter().any(|(label, _)| label == "chat-test-2"));
    }
}
