// The window key for "stay signed in". src/window-key.js keeps it in Rex Desk's own folder. A server of an older version keeps it
// beside the desk, and such a one can still be running when this window opens: then both go along, that one first, because an
// older server reads only the first.
use std::{fs, path::Path};

fn read(folder: &Path) -> Option<String> {
    let text = fs::read_to_string(folder.join("window.key")).ok()?;
    let key = text.trim();
    (!key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then(|| key.to_string())
}

pub fn query(desk: &Path, own: &Path) -> String {
    let mut keys: Vec<String> = [desk, own].into_iter().filter_map(read).collect();
    keys.dedup();
    if keys.is_empty() { return String::new(); }
    format!("?window={}", keys.join("&window="))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str, key: Option<&str>) -> std::path::PathBuf {
        let folder = std::env::temp_dir().join(format!("rex-window-key-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        if let Some(key) = key { fs::write(folder.join("window.key"), key).unwrap(); }
        folder
    }

    #[test]
    fn the_key_of_the_own_folder_is_sent() {
        let (desk, own) = (folder("a-desk", None), folder("a-own", Some("own-key_1\n")));
        assert_eq!(query(&desk, &own), "?window=own-key_1");
    }

    #[test]
    fn an_older_server_reads_its_own_key_first() {
        let (desk, own) = (folder("b-desk", Some("desk")), folder("b-own", Some("own")));
        assert_eq!(query(&desk, &own), "?window=desk&window=own");
    }

    #[test]
    fn a_desk_in_the_own_folder_sends_one_key() {
        let own = folder("c-own", Some("own"));
        assert_eq!(query(&own, &own), "?window=own");
    }

    #[test]
    fn no_key_or_a_broken_one_sends_none() {
        let (desk, own) = (folder("d-desk", Some("a b&c")), folder("d-own", Some("  ")));
        assert_eq!(query(&desk, &own), "");
        assert_eq!(query(&folder("e-desk", None), &folder("e-own", None)), "");
    }
}
