// What the person sees of Windows itself: the folder window, and the shortcut that starts Rex Desk at sign-in.
use windows::core::{Interface, Result, HRESULT, HSTRING};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
use windows::Win32::UI::Shell::{FileOpenDialog, IFileOpenDialog, IShellLinkW, ShellLink, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWMINNOACTIVE;
use windows_sys::Win32::Foundation::ERROR_FILE_NOT_FOUND;
use windows_sys::Win32::System::Registry::{RegDeleteKeyValueW, HKEY_CURRENT_USER};
use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, GetSystemMetrics, SetForegroundWindow, SetLayeredWindowAttributes, LWA_ALPHA, SM_CXSCREEN, SM_CYSCREEN, WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP, WS_VISIBLE};

// ERROR_CANCELLED: the person closed the window without a choice.
const CLOSED: HRESULT = HRESULT(0x8007_04C7_u32 as i32);

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain([0]).collect() }

fn ready() { let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }; }

// `--rex-autostart <file>`: a shortcut to this very program and to nothing else.
pub fn autostart(file: &str) -> i32 {
    ready();
    crate::native::answer(shortcut(file).map(|()| "written".into()))
}

fn shortcut(file: &str) -> Result<()> {
    let own = std::env::current_exe().unwrap_or_default();
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(own.as_path()))?;
        link.SetArguments(&HSTRING::from("--background"))?;
        if let Some(folder) = own.parent() { link.SetWorkingDirectory(&HSTRING::from(folder))?; }
        link.SetShowCmd(SW_SHOWMINNOACTIVE)?;
        link.cast::<IPersistFile>()?.Save(&HSTRING::from(file), true)
    }
}

// `--rex-forget-jev`: the sign-in entry of a feature that is gone. Fine too when it is not there.
pub fn forget_jev() -> i32 {
    let done = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, wide("Software\\Microsoft\\Windows\\CurrentVersion\\Run").as_ptr(), wide("Rex Desk Jev").as_ptr()) };
    if done == 0 || done == ERROR_FILE_NOT_FOUND { crate::native::out(b"gone") } else { 1 }
}

// `--rex-folder <title>`: the path the person picks, or nothing when they close the window.
pub fn folder(title: &str) -> i32 {
    ready();
    crate::native::answer(pick(title))
}

/// The same window, for the start page (folder_window.rs). It runs on a thread of its own.
pub fn ask(title: &str) -> Result<String> {
    ready();
    pick(title)
}

fn pick(title: &str) -> Result<String> {
    unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetOptions(dialog.GetOptions()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)?;
        dialog.SetTitle(&HSTRING::from(title))?;
        if let Err(error) = dialog.Show(Some(front())) {
            return if error.code() == CLOSED { Ok(String::new()) } else { Err(error) };
        }
        let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = String::from_utf16_lossy(name.as_wide());
        CoTaskMemFree(Some(name.0 as *const core::ffi::c_void));
        Ok(path)
    }
}

// The server has no window, so Windows would open the folder window behind the others. What belongs to a window on top of all
// others stands there too; this one cannot be seen.
fn front() -> HWND {
    unsafe {
        let window = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED, wide("STATIC").as_ptr(), std::ptr::null(), WS_POPUP | WS_VISIBLE,
            GetSystemMetrics(SM_CXSCREEN) / 2, GetSystemMetrics(SM_CYSCREEN) / 2, 1, 1, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null());
        SetLayeredWindowAttributes(window, 0, 0, LWA_ALPHA);
        SetForegroundWindow(window);
        HWND(window)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Com::STGM_READ;

    #[test]
    fn the_shortcut_starts_this_program_in_the_background() {
        ready();
        let file = std::env::temp_dir().join(format!("rex-desk-shortcut-{}.lnk", std::process::id()));
        shortcut(&file.to_string_lossy()).expect("written");
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.cast::<IPersistFile>().unwrap().Load(&HSTRING::from(file.as_path()), STGM_READ).unwrap();
            let mut words = [0u16; 64];
            link.GetArguments(&mut words).unwrap();
            assert_eq!(String::from_utf16_lossy(&words).trim_end_matches('\0'), "--background");
            assert_eq!(link.GetShowCmd().unwrap(), SW_SHOWMINNOACTIVE);
        }
        let _ = std::fs::remove_file(file);
    }
}
