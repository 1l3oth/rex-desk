// The link a Rex Desk notification opens (src/notify.js toastLink): rexdesk://open/<screen>[/<id>].
//
// Any program or web page can start a rexdesk:// link, so a link can only ever move the window to one of these screens.
// Only a fixed list of screen names and an id made of URL-safe characters get through: nothing else reaches the page.
pub const SCHEME: &str = "rexdesk";
const SCREENS: [&str; 7] = ["task", "work", "inbox", "main", "run", "room", "notices"];
const LONGEST_ID: usize = 300;

#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    // Empty: only bring the window to the front.
    pub screen: String,
    // Still URL encoded, as it arrived.
    pub id: String,
}

impl Target {
    // The page's own address of the screen (public/chat.js hashOf), without the leading '#'.
    pub fn fragment(&self) -> Option<String> {
        match (self.screen.as_str(), self.id.as_str()) {
            ("", _) => None,
            (screen, "") => Some(format!("/{screen}")),
            (screen, id) => Some(format!("/{screen}/{id}")),
        }
    }

    // What the page on screen runs: its own way to that screen (public/chat-notices.js), else just the address.
    pub fn script(&self) -> Option<String> {
        let fragment = self.fragment()?;
        Some(format!("window.__rexOpenLink ? window.__rexOpenLink({:?}, {:?}) : (location.hash = {:?})", self.screen, self.id, format!("#{fragment}")))
    }
}

pub fn parse(link: &str) -> Option<Target> {
    let rest = link.strip_prefix(SCHEME)?.strip_prefix("://open")?;
    if !(rest.is_empty() || rest.starts_with('/')) {
        return None;
    }
    let mut parts = rest.trim_matches('/').split('/');
    let screen = parts.next().unwrap_or("");
    let id = parts.next().unwrap_or("");
    if parts.next().is_some() || !(screen.is_empty() || SCREENS.contains(&screen)) {
        return None;
    }
    if id.len() > LONGEST_ID || !id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '%')) {
        return None;
    }
    Some(Target { screen: screen.to_string(), id: id.to_string() })
}

// The link among a start's arguments, if there is one. The first argument is the program itself.
pub fn from_args(args: &[String]) -> Option<Target> {
    args.iter().skip(1).find_map(|arg| parse(arg))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(screen: &str, id: &str) -> Option<Target> {
        Some(Target { screen: screen.into(), id: id.into() })
    }

    #[test]
    fn one_report_opens_its_task() {
        let found = parse("rexdesk://open/task/local%3A6618ac1a-5ca5").unwrap();
        assert_eq!(found, Target { screen: "task".into(), id: "local%3A6618ac1a-5ca5".into() });
        assert_eq!(found.fragment().as_deref(), Some("/task/local%3A6618ac1a-5ca5"));
        assert_eq!(found.script().unwrap(), "window.__rexOpenLink ? window.__rexOpenLink(\"task\", \"local%3A6618ac1a-5ca5\") : (location.hash = \"#/task/local%3A6618ac1a-5ca5\")");
    }

    #[test]
    fn a_grouped_note_opens_work_and_a_question_opens_needs_you() {
        assert_eq!(parse("rexdesk://open/work").unwrap().fragment().as_deref(), Some("/work"));
        assert_eq!(parse("rexdesk://open/inbox/").unwrap().fragment().as_deref(), Some("/inbox"));
    }

    #[test]
    fn a_link_with_no_screen_only_shows_the_window() {
        assert_eq!(parse("rexdesk://open"), target("", ""));
        assert_eq!(parse("rexdesk://open").unwrap().script(), None);
    }

    #[test]
    fn nothing_but_a_listed_screen_and_a_plain_id_gets_through() {
        for bad in ["rexdesk://run/task/1", "rexdesk://openwork", "rexdesk://open/settings", "rexdesk://open/task/a/b", "rexdesk://open/task/\");alert(1);//", "rexdesk://open/task/a b", "rexdesk://open/work?x=1", "https://open/work", "--background", ""] {
            assert_eq!(parse(bad), None, "{bad}");
        }
        assert_eq!(parse(&format!("rexdesk://open/task/{}", "a".repeat(301))), None);
    }

    #[test]
    fn the_link_is_found_among_the_arguments_after_the_program() {
        let args = |list: &[&str]| list.iter().map(|item| item.to_string()).collect::<Vec<_>>();
        assert_eq!(from_args(&args(&["rex-desk.exe", "rexdesk://open/work"])), target("work", ""));
        assert_eq!(from_args(&args(&["rexdesk://open/work"])), None);
        assert_eq!(from_args(&args(&["rex-desk.exe"])), None);
    }
}
