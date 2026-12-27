// Whether other windows hide a window completely. Windows tells nobody, and Rex Desk behind a full browser window went on
// drawing its moving lights, so main.rs asks here a few times a second. One look takes about a millisecond.
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows_sys::Win32::Graphics::Gdi::GetWindowRgnBox;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetLayeredWindowAttributes, GetWindow, GetWindowLongPtrW, IsIconic, IsWindowVisible, GWL_EXSTYLE, GW_HWNDPREV, LWA_ALPHA, LWA_COLORKEY, WS_EX_LAYERED,
    WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Area { left: i32, top: i32, right: i32, bottom: i32 }

impl Area {
    // What another area leaves of this one: a piece above it, one below, one on each side.
    fn without(self, over: Area) -> Vec<Area> {
        let (top, bottom) = (self.top.max(over.top), self.bottom.min(over.bottom));
        if top >= bottom || self.left.max(over.left) >= self.right.min(over.right) { return vec![self]; }
        [
            Area { bottom: top, ..self },
            Area { top: bottom, ..self },
            Area { top, bottom, right: over.left, ..self },
            Area { top, bottom, left: over.right, ..self },
        ].into_iter().filter(|piece| piece.left < piece.right && piece.top < piece.bottom).collect()
    }
}

// The part of the screen a window is drawn on, without the invisible border Windows gives it.
fn frame(window: HWND) -> Option<Area> {
    let mut edge = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    // SAFETY: the answer goes into a RECT of exactly the size told.
    let failed = unsafe { DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS as u32, (&mut edge as *mut RECT).cast(), size_of::<RECT>() as u32) } != 0;
    (!failed && edge.left < edge.right && edge.top < edge.bottom).then_some(Area { left: edge.left, top: edge.top, right: edge.right, bottom: edge.bottom })
}

// On another desktop, or an app Windows keeps ready without showing it.
fn cloaked(window: HWND) -> bool {
    let mut how = 0u32;
    // SAFETY: the answer is one u32.
    unsafe { DwmGetWindowAttribute(window, DWMWA_CLOAKED as u32, (&mut how as *mut u32).cast(), size_of::<u32>() as u32) == 0 && how != 0 }
}

// Windows Terminal can be see-through and nothing about its window says so.
fn terminal(window: HWND) -> bool {
    let mut name = [0u16; 32];
    // SAFETY: the name goes into a buffer of exactly the size told.
    let long = unsafe { GetClassNameW(window, name.as_mut_ptr(), name.len() as i32) } as usize;
    String::from_utf16_lossy(&name[..long]) == "CASCADIA_HOSTING_WINDOW_CLASS"
}

// Nothing of what lies behind shows through this window. In doubt it does: then the lights just go on.
fn hides(window: HWND) -> bool {
    // SAFETY: plain questions about a window; a handle that is gone meanwhile only gives "no".
    unsafe {
        if IsWindowVisible(window) == 0 || IsIconic(window) != 0 || cloaked(window) { return false; }
        let style = GetWindowLongPtrW(window, GWL_EXSTYLE) as u32;
        if style & (WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW) != 0 || terminal(window) { return false; }
        // One that stays on top and paints itself is mostly an overlay with clear parts. A browser paints itself too, but is not on top.
        if style & WS_EX_TOPMOST != 0 && style & WS_EX_NOREDIRECTIONBITMAP != 0 { return false; }
        if style & WS_EX_LAYERED != 0 {
            let (mut key, mut solid, mut set) = (0u32, 0u8, 0u32);
            if GetLayeredWindowAttributes(window, &mut key, &mut solid, &mut set) == 0 || set & LWA_COLORKEY != 0 || (set & LWA_ALPHA != 0 && solid < 255) { return false; }
        }
        let mut shape = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        GetWindowRgnBox(window, &mut shape) == 0
    }
}

pub fn covered(window: HWND) -> bool {
    if cloaked(window) { return true; }
    let Some(own) = frame(window) else { return false };
    let (mut left, mut above) = (vec![own], window);
    // The list can change while it is walked and lead in a circle, so the walk has an end.
    for _ in 0..1000 {
        // SAFETY: GetWindow gives the next window up, or null at the top.
        above = unsafe { GetWindow(above, GW_HWNDPREV) };
        if above.is_null() { return false; }
        if !hides(above) { continue; }
        let Some(over) = frame(above) else { continue };
        left = left.into_iter().flat_map(|piece| piece.without(over)).collect();
        if left.is_empty() { return true; }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, SetLayeredWindowAttributes, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_POPUP, WS_VISIBLE};

    const fn area(left: i32, top: i32, right: i32, bottom: i32) -> Area { Area { left, top, right, bottom } }

    #[test]
    fn what_other_areas_leave_of_one() {
        let own = area(0, 0, 100, 100);
        assert_eq!(own.without(area(200, 0, 300, 100)), [own]);
        assert_eq!(own.without(area(100, 0, 200, 100)), [own], "only touching");
        assert!(own.without(area(-10, -10, 110, 110)).is_empty());
        assert!(own.without(own).is_empty());
        assert_eq!(own.without(area(0, 0, 60, 100)), [area(60, 0, 100, 100)]);
        let ring = own.without(area(40, 40, 60, 60));
        assert_eq!(ring, [area(0, 0, 100, 40), area(0, 60, 100, 100), area(0, 40, 40, 60), area(60, 40, 100, 60)]);
        assert_eq!(ring.iter().map(|piece| (piece.right - piece.left) * (piece.bottom - piece.top)).sum::<i32>(), 100 * 100 - 20 * 20);
        // Two halves together hide it.
        let half: Vec<Area> = own.without(area(0, 0, 100, 50)).into_iter().flat_map(|piece| piece.without(area(-5, 50, 105, 120))).collect();
        assert!(half.is_empty());
    }

    // Small real windows, always on top and never in front of what the person types in.
    fn window(style: u32, at: (i32, i32, i32, i32)) -> HWND {
        let class: Vec<u16> = "Static\0".encode_utf16().collect();
        // SAFETY: a plain window of a class Windows brings along.
        unsafe {
            let made = CreateWindowExW(style, class.as_ptr(), std::ptr::null(), WS_POPUP | WS_VISIBLE, at.0, at.1, at.2, at.3, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null());
            assert!(!made.is_null());
            SetWindowPos(made, HWND_TOPMOST, at.0, at.1, at.2, at.3, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            made
        }
    }

    #[test]
    fn real_windows_over_each_other() {
        let own = window(0, (20, 20, 60, 40));
        assert!(!covered(own), "nothing over it");
        let half = window(0, (10, 10, 40, 80));
        assert!(!covered(own), "one half shows");
        let rest = window(0, (50, 10, 40, 80));
        assert!(covered(own), "two windows together hide it");
        // SAFETY: windows this test made.
        unsafe { DestroyWindow(rest) };
        assert!(!covered(own), "one of them is gone again");
        let glass = window(WS_EX_LAYERED, (0, 0, 120, 100));
        unsafe { SetLayeredWindowAttributes(glass, 0, 200, LWA_ALPHA) };
        assert!(!covered(own), "a see-through window hides nothing");
        unsafe { SetLayeredWindowAttributes(glass, 0, 255, LWA_ALPHA) };
        assert!(covered(own), "the same one, solid");
        for one in [glass, half, own] { unsafe { DestroyWindow(one) }; }
    }
}
