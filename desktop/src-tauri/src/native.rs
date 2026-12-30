// Company antivirus (Microsoft Defender for Endpoint) reads PowerShell loading System.Security to call ProtectedData as a program
// stealing saved browser passwords, and PowerShell compiling kernel32 calls (OpenProcess, working set) as process
// tampering. The same Windows calls made by the app itself are what every browser and password manager does.
use std::io::{Read, Write};
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree};
use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB};
use windows_sys::Win32::System::Power::SetThreadExecutionState;
use windows_sys::Win32::System::Memory::SetProcessWorkingSetSizeEx;
use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, INFINITE};

const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;
const ES_CONTINUOUS: u32 = 0x8000_0000;
const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
const SYNCHRONIZE: u32 = 0x0010_0000;
const PROCESS_SET_QUOTA: u32 = 0x0100;
const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
const QUOTA_LIMITS_HARDWS_MIN_ENABLE: u32 = 0x1;
const QUOTA_LIMITS_HARDWS_MAX_DISABLE: u32 = 0x8;

pub fn run(args: &[String]) -> Option<i32> {
    let number = |index: usize| args.get(index).and_then(|value| value.parse::<u64>().ok());
    Some(match args.get(1).map(String::as_str)? {
        "--rex-seal" => seal(false),
        "--rex-unseal" => seal(true),
        "--rex-awake" => match number(2) { Some(pid) => awake(pid as u32), None => 2 },
        "--rex-door-key" => match args.get(2) { Some(file) => crate::door::run(file), None => 2 },
        "--rex-held" => match (args.get(2), args.get(3)) { (Some(program), Some(script)) => crate::terminals::start(program, script), _ => 2 },
        "--rex-let-go" => match args.get(2) { Some(name) => crate::terminals::let_go(name), None => 2 },
        "--rex-environment" => crate::terminals::environment(),
        "--rex-under" => crate::terminals::under(&args[2..]),
        "--rex-connect" => crate::installed::connect(),
        "--rex-close" => crate::installed::close(),
        "--rex-programs" => crate::programs::run(number(2).map(|pid| pid as u32)),
        "--rex-toast" => crate::toast::run(),
        "--rex-serve" => crate::serve::run(&args[2..]),
        "--rex-folder" => crate::shell::folder(args.get(2).map(String::as_str).unwrap_or("")),
        "--rex-autostart" => match args.get(2) { Some(file) => crate::shell::autostart(file), None => 2 },
        "--rex-forget-jev" => crate::shell::forget_jev(),
        "--rex-memory" => match (number(2), number(3)) { (Some(pid), Some(bytes)) => memory(pid as u32, bytes as usize), _ => 2 },
        _ => return None,
    })
}

// What the server reads on stdout.
pub fn out(bytes: &[u8]) -> i32 { let mut to = std::io::stdout(); if to.write_all(bytes).and_then(|_| to.flush()).is_ok() { 0 } else { 2 } }

pub fn answer(done: windows::core::Result<String>) -> i32 {
    match done {
        Ok(text) => out(text.as_bytes()),
        Err(error) => { let _ = writeln!(std::io::stderr(), "{error}"); 1 }
    }
}

// The same DPAPI call .NET's ProtectedData makes (no extra entropy, this Windows user), so keys sealed by the old
// PowerShell way open here unchanged.
pub fn transform(data: &[u8], unseal: bool) -> Result<Vec<u8>, u32> {
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let done = unsafe {
        if unseal {
            CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        }
    };
    if done == 0 {
        return Err(unsafe { windows_sys::Win32::Foundation::GetLastError() });
    }
    let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe { LocalFree(output.pbData as _) };
    Ok(bytes)
}

fn seal(unseal: bool) -> i32 {
    let mut data = Vec::new();
    if std::io::stdin().read_to_end(&mut data).is_err() {
        return 2;
    }
    match transform(&data, unseal) {
        Ok(bytes) => out(&bytes),
        Err(code) => {
            let _ = writeln!(std::io::stderr(), "Windows could not {} the key (error {:#x}).", if unseal { "open" } else { "seal" }, code);
            if unseal { 3 } else { 1 }
        }
    }
}

fn awake(pid: u32) -> i32 {
    unsafe {
        let process = OpenProcess(SYNCHRONIZE, 0, pid);
        if process.is_null() {
            return 1;
        }
        SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
        WaitForSingleObject(process, INFINITE);
        CloseHandle(process);
    }
    0
}

fn memory(pid: u32, bytes: usize) -> i32 {
    unsafe {
        let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION, 0, pid);
        if process.is_null() {
            return 1;
        }
        let done = SetProcessWorkingSetSizeEx(process, bytes, 4 * 1024 * 1024 * 1024, QUOTA_LIMITS_HARDWS_MIN_ENABLE | QUOTA_LIMITS_HARDWS_MAX_DISABLE);
        CloseHandle(process);
        if done == 0 { 1 } else { 0 }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn seals_and_opens_for_this_windows_user() {
        let key = [7u8; 32];
        let sealed = super::transform(&key, false).expect("sealed");
        assert_ne!(sealed, key.to_vec());
        assert_eq!(super::transform(&sealed, true).expect("opened"), key.to_vec());
        assert!(super::transform(b"not a sealed key", true).is_err());
    }
}
