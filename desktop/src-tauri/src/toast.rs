// A notification of Windows. The whole text comes through stdin, ready as the XML Windows reads (src/notify.js makes it), so the
// words of a chat never stand on a command line.
use std::io::Read;
use windows::core::HSTRING;
use windows::Data::Xml::Dom::XmlDocument;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

// The Start menu entry with this id gives the notification its name and its picture.
const APP: &str = "com.rexdesk.desktop";

fn show(text: &str) -> windows::core::Result<()> {
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(text))?;
    let notice = ToastNotification::CreateToastNotification(&xml)?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP))?.Show(&notice)
}

pub fn run() -> i32 {
    let mut text = String::new();
    if std::io::stdin().read_to_string(&mut text).is_err() {
        return 2;
    }
    crate::native::answer(show(&text).map(|()| "shown".into()))
}
