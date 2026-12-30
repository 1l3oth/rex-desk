// `--rex-serve <node> <folder> <log> <name>...`: starts the server that takes over from the one that asks, outside the group of
// programs that ends with it. It gets the person's settings as Windows gives them to a new program now, and of the old server's own
// settings only those named.
use std::fs::OpenOptions;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};

const NO_WINDOW: u32 = 0x0800_0000;
const OUTSIDE_THE_GROUP: u32 = 0x0100_0000;

pub fn run(args: &[String]) -> i32 {
    let [node, folder, log, names @ ..] = args else { return 2 };
    let mut command = Command::new(node);
    command.arg("src/server.js").current_dir(folder).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Ok(file) = OpenOptions::new().create(true).append(true).open(log) {
        if let Ok(same) = file.try_clone() { command.stdout(file).stderr(same); }
    }
    let settings = crate::terminals::settings();
    if !settings.is_empty() { command.env_clear().envs(settings); }
    for name in names {
        if let Some(value) = std::env::var_os(name) { command.env(name, value); }
    }
    // Where Windows does not allow leaving the group, it starts in it, as the window does it (start_server in main.rs).
    if command.creation_flags(NO_WINDOW | OUTSIDE_THE_GROUP).spawn().is_ok() || command.creation_flags(NO_WINDOW).spawn().is_ok() { 0 } else { 1 }
}
