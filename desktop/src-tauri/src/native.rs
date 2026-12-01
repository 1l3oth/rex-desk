// Small Windows jobs the Node server asks this signed program to do, so it never starts PowerShell for them. Company
// antivirus (Microsoft Defender for Endpoint) reads PowerShell loading System.Security to call ProtectedData as a program
// stealing saved browser passwords, and PowerShell compiling kernel32 calls (OpenProcess, working set) as process
// tampering. The same Windows calls made by the app itself are what every browser and password manager does.
//   rex-desk.exe --rex-seal | --rex-unseal   the bytes on stdin, sealed or opened with DPAPI for this Windows user, on stdout
//   rex-desk.exe --rex-awake <pid>           keeps the computer from sleeping until that process ends (or this one is ended)
//   rex-desk.exe --rex-memory <pid> <bytes>  gives that process a hard minimum working set, so Windows keeps it in RAM
// Exit codes: 0 done, 2 bad use, 3 Windows refused to open the sealed key (another Windows user, a reset profile).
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

// Some(exit code) when the arguments ask for one of these jobs; None starts the app as usual.
pub fn run(args: &[String]) -> Option<i32> {
    let number = |index: usize| args.get(index).and_then(|value| value.parse::<u64>().ok());
    Some(match args.get(1).map(String::as_str)? {
        "--rex-seal" => seal(false),
        "--rex-unseal" => seal(true),
        "--rex-awake" => match number(2) { Some(pid) => awake(pid as u32), None => 2 },
        "--rex-memory" => match (number(2), number(3)) { (Some(pid), Some(bytes)) => memory(pid as u32, bytes as usize), _ => 2 },
        _ => return None,
    })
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
        Ok(bytes) => if std::io::stdout().write_all(&bytes).and_then(|_| std::io::stdout().flush()).is_ok() { 0 } else { 2 },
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
