// What an earlier page can leave in the window and what then runs again without the server: service workers, their stores and the page
// cache. Settings, drafts and sign-ins stay. Called on the window's own thread; done is told on it too.
type Done = Box<dyn FnOnce(bool) + Send>;

#[cfg(windows)]
pub fn clear(page: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2, done: Done) {
    use webview2_com::{ClearBrowsingDataCompletedHandler, Microsoft::Web::WebView2::Win32::{ICoreWebView2Profile2, ICoreWebView2_13, COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE, COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE, COREWEBVIEW2_BROWSING_DATA_KINDS_SERVICE_WORKERS}};
    use windows::core::Interface;
    let done = std::sync::Arc::new(std::sync::Mutex::new(Some(done)));
    let say = |good: bool, to: &std::sync::Mutex<Option<Done>>| { if let Some(done) = to.lock().ok().and_then(|mut done| done.take()) { done(good); } };
    let later = done.clone();
    let asked = unsafe {
        page.cast::<ICoreWebView2_13>().and_then(|page| page.Profile()).and_then(|profile| profile.cast::<ICoreWebView2Profile2>()).and_then(|profile| {
            profile.ClearBrowsingData(COREWEBVIEW2_BROWSING_DATA_KINDS_SERVICE_WORKERS | COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE | COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
                &ClearBrowsingDataCompletedHandler::create(Box::new(move |result| { say(result.is_ok(), &later); Ok(()) })))
        })
    };
    if asked.is_err() { say(false, &done); }
}

// The memory cache holds whole pages for "back" as well.
#[cfg(target_os = "macos")]
pub fn clear(page: &objc2_web_kit::WKWebView, done: Done) {
    use objc2_foundation::{NSDate, NSSet};
    use objc2_web_kit::{WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeFetchCache, WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeServiceWorkerRegistrations};
    let done = std::cell::Cell::new(Some(done));
    let told = block2::RcBlock::new(move || if let Some(done) = done.take() { done(true) });
    unsafe {
        let kinds = NSSet::from_slice(&[WKWebsiteDataTypeServiceWorkerRegistrations, WKWebsiteDataTypeFetchCache, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]);
        page.configuration().websiteDataStore().removeDataOfTypes_modifiedSince_completionHandler(&kinds, &NSDate::distantPast(), &told);
    }
}

#[cfg(target_os = "linux")]
pub fn clear(page: &webkit2gtk::WebView, done: Done) {
    use webkit2gtk::{gio::Cancellable, glib::TimeSpan, WebViewExt, WebsiteDataManagerExtManual, WebsiteDataTypes};
    let Some(kept) = page.website_data_manager() else { return done(false) };
    let kinds = WebsiteDataTypes::SERVICE_WORKER_REGISTRATIONS | WebsiteDataTypes::DOM_CACHE | WebsiteDataTypes::DISK_CACHE | WebsiteDataTypes::MEMORY_CACHE;
    kept.clear(kinds, TimeSpan(0), None::<&Cancellable>, move |result| done(result.is_ok()));
}
