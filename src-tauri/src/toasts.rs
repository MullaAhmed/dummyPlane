//! The Windows notifications that call the person back: an agent that cannot go on without them.
//!
//! Windows shows a desktop app's notification only under an app id it knows: a packaged app's, one a Start menu
//! shortcut carries, or one registered for the user under `HKCU\Software\Classes\AppUserModelId\<id>`. A loose exe
//! that was never installed has none, and the notification plugin sends it under its identifier anyway (or under
//! PowerShell's id when it runs from `target\debug`): Windows takes the call without an error and shows nothing,
//! records nothing (`D:/temp/round-3/notifications/probe`). So the app registers its own identifier for the user,
//! with its name and icon, each build under its own identifier, and takes it back when the user turns Windows
//! notifications off (`toast_unregister`). What it writes: that one key (DisplayName, IconUri, CreatedBy) and the
//! icon file in the app's local data folder; Windows itself adds its record of the user's choice for the app under
//! `...\CurrentVersion\Notifications\Settings\<id>` the first time one shows, taken back with it.
//!
//! Each notification carries a tag, so the one of a question answered meanwhile is taken away (`toast_remove`), and
//! a click brings the window up and tells the page which (`ACTIVATED`).

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

/// The event a click on one of them sends to the page, with its tag.
pub const ACTIVATED: &str = "toast-activated";
/// Every notification of the app is in this group: a tag is unique within it.
pub const GROUP: &str = "dummyplane";
/// The value that says the app wrote the key: a key without it is never deleted.
pub const MARK: &str = "CreatedBy";
pub const MARK_VALUE: &str = "dummyPlane";
/// The longest a title or a body may be: Windows cuts a notification's lines anyway, and none needs more.
pub const MAX_TITLE: usize = 80;
pub const MAX_BODY: usize = 160;
/// Windows refuses a tag longer than this.
pub const MAX_TAG: usize = 64;

/// What Settings says of them.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToastState {
    /// The app id they go out under: the build's identifier.
    pub app_id: String,
    /// Its key is in the registry (always true off Windows).
    pub registered: bool,
    /// Windows' setting for the app: enabled, disabledForApplication, disabledForUser, disabledByGroupPolicy,
    /// disabledByManifest, notYet (Windows has no record of the app until its first one shows), or unknown.
    pub setting: String,
    /// Why the state could not be read, if it could not.
    pub error: Option<String>,
}

/// `HKCU\Software\Classes\` + this: the app id's registration.
pub fn key_path(app_id: &str) -> String {
    format!(r"Software\Classes\AppUserModelId\{app_id}")
}

/// `HKCU\` + this: Windows' record of the user's choice for the app.
pub fn settings_path(app_id: &str) -> String {
    format!(r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\{app_id}")
}

/// An id Windows and the registry take: letters, digits and `.-_` only (a build's identifier is that already).
pub fn valid_app_id(app_id: &str) -> bool {
    !app_id.is_empty()
        && app_id.len() <= 128
        && app_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// A tag Windows accepts: what the page sends, kept to safe characters and cut to `MAX_TAG`.
pub fn safe_tag(tag: &str) -> String {
    tag.chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_' | '.'))
        .take(MAX_TAG)
        .collect()
}

/// One line of plain text: control characters and line breaks become spaces, runs of space one, cut to `max`
/// characters with an ellipsis.
pub fn clean_line(text: &str, max: usize) -> String {
    let flat: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let words = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if words.chars().count() <= max {
        return words;
    }
    let cut: String = words.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

/// Whether Windows' setting for the app stands in the way of sending one. `notYet` does not: the first one sent is what
/// makes Windows record the app.
pub fn blocks(setting: &str) -> bool {
    setting.starts_with("disabled")
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// The notification's XML: a title and a body, the default sound.
pub fn toast_xml(title: &str, body: &str) -> String {
    format!(
        "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>",
        escape(&clean_line(title, MAX_TITLE)),
        escape(&clean_line(body, MAX_BODY))
    )
}

fn app_id<R: Runtime>(app: &AppHandle<R>) -> String {
    app.config().identifier.clone()
}

/// The name Windows shows above them: the product's.
fn display_name<R: Runtime>(app: &AppHandle<R>) -> String {
    app.config()
        .product_name
        .clone()
        .unwrap_or_else(|| "dummyPlane".to_string())
}

/// Brings the window up for a click and tells the page which notification it was.
fn activated<R: Runtime>(app: &AppHandle<R>, tag: &str) {
    use tauri::Emitter;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit(ACTIVATED, tag.to_string());
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{
        NotificationSetting, ToastNotification, ToastNotificationManager,
    };
    use windows::core::{HRESULT, HSTRING, IInspectable};
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    /// The notifications shown, by tag: Windows reports a click only to the object it was shown with, while it lives.
    fn shown() -> &'static Mutex<HashMap<String, ToastNotification>> {
        static SHOWN: OnceLock<Mutex<HashMap<String, ToastNotification>>> = OnceLock::new();
        SHOWN.get_or_init(Default::default)
    }

    pub fn setting_name(setting: NotificationSetting) -> &'static str {
        match setting {
            NotificationSetting::Enabled => "enabled",
            NotificationSetting::DisabledForApplication => "disabledForApplication",
            NotificationSetting::DisabledForUser => "disabledForUser",
            NotificationSetting::DisabledByGroupPolicy => "disabledByGroupPolicy",
            NotificationSetting::DisabledByManifest => "disabledByManifest",
            _ => "unknown",
        }
    }

    pub fn registered(app_id: &str) -> bool {
        RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(key_path(app_id))
            .is_ok()
    }

    pub fn register(
        app_id: &str,
        name: &str,
        icon: Option<&std::path::Path>,
    ) -> Result<(), String> {
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(key_path(app_id))
            .map_err(|e| e.to_string())?;
        key.set_value("DisplayName", &name.to_string())
            .map_err(|e| e.to_string())?;
        if let Some(icon) = icon {
            key.set_value("IconUri", &icon.display().to_string())
                .map_err(|e| e.to_string())?;
        }
        key.set_value(MARK, &MARK_VALUE.to_string())
            .map_err(|e| e.to_string())
    }

    /// Deletes the key, only if the app wrote it, the notifications still in the centre, and Windows' record.
    pub fn unregister(app_id: &str) -> Result<(), String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) = hkcu.open_subkey(key_path(app_id)) {
            let mark: Option<String> = key.get_value(MARK).ok();
            if mark.as_deref() != Some(MARK_VALUE) {
                return Err("the registration was not written by dummyPlane: left as it is".into());
            }
            drop(key);
            hkcu.delete_subkey_all(key_path(app_id))
                .map_err(|e| e.to_string())?;
        }
        if let Ok(history) = ToastNotificationManager::History() {
            let _ = history.ClearWithId(&HSTRING::from(app_id));
        }
        if hkcu.open_subkey(settings_path(app_id)).is_ok() {
            hkcu.delete_subkey_all(settings_path(app_id))
                .map_err(|e| e.to_string())?;
        }
        shown().lock().map(|mut s| s.clear()).ok();
        Ok(())
    }

    /// "Element not found": what Windows answers of an app none of whose notifications has shown yet.
    pub const NO_RECORD: HRESULT = HRESULT(0x80070490_u32 as i32);

    pub fn setting_of(
        read: windows::core::Result<NotificationSetting>,
    ) -> Result<&'static str, String> {
        match read {
            Ok(setting) => Ok(setting_name(setting)),
            Err(e) if e.code() == NO_RECORD => Ok("notYet"),
            Err(e) => Err(e.message().to_string()),
        }
    }

    pub fn setting(app_id: &str) -> Result<&'static str, String> {
        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))
            .map_err(|e| e.message().to_string())?;
        setting_of(notifier.Setting())
    }

    pub fn show(
        app_id: &str,
        tag: &str,
        xml: &str,
        on_click: impl Fn(&str) + Send + Sync + 'static,
    ) -> Result<(), String> {
        let state = setting(app_id)?;
        if blocks(state) {
            return Err(state.to_string());
        }
        let doc = XmlDocument::new().map_err(|e| e.message().to_string())?;
        doc.LoadXml(&HSTRING::from(xml))
            .map_err(|e| e.message().to_string())?;
        let toast = ToastNotification::CreateToastNotification(&doc)
            .map_err(|e| e.message().to_string())?;
        toast
            .SetTag(&HSTRING::from(tag))
            .map_err(|e| e.message().to_string())?;
        toast
            .SetGroup(&HSTRING::from(GROUP))
            .map_err(|e| e.message().to_string())?;
        let clicked = tag.to_string();
        toast
            .Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(
                move |_, _| {
                    on_click(&clicked);
                    Ok(())
                },
            ))
            .map_err(|e| e.message().to_string())?;
        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))
            .map_err(|e| e.message().to_string())?;
        notifier.Show(&toast).map_err(|e| e.message().to_string())?;
        if let Ok(mut shown) = shown().lock() {
            shown.insert(tag.to_string(), toast);
        }
        Ok(())
    }

    pub fn remove(app_id: &str, tag: &str) -> Result<(), String> {
        if let Ok(mut shown) = shown().lock() {
            shown.remove(tag);
        }
        let history = ToastNotificationManager::History().map_err(|e| e.message().to_string())?;
        history
            .RemoveGroupedTagWithId(
                &HSTRING::from(tag),
                &HSTRING::from(GROUP),
                &HSTRING::from(app_id),
            )
            .map_err(|e| e.message().to_string())
    }
}

/// The icon Windows shows beside them, written once into the app's local data folder (`IconUri` wants a file).
fn icon_file<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?;
    let path = dir.join("notification-icon.png");
    if !path.exists() {
        std::fs::create_dir_all(&dir).ok()?;
        std::fs::write(&path, include_bytes!("../icons/128x128.png")).ok()?;
    }
    Some(path)
}

/// Registers the build's app id for the user (Windows), so its notifications show; at load, while they are on.
#[tauri::command]
pub fn toast_register<R: Runtime>(app: AppHandle<R>) -> Result<ToastState, String> {
    let id = app_id(&app);
    if !valid_app_id(&id) {
        return Err(format!("the app id {id} cannot be registered"));
    }
    #[cfg(windows)]
    win::register(&id, &display_name(&app), icon_file(&app).as_deref())?;
    #[cfg(not(windows))]
    let _ = (display_name(&app), icon_file::<R>);
    Ok(toast_state(app))
}

/// Takes the registration back, with what Windows recorded for it: when the user turns them off.
#[tauri::command]
pub fn toast_unregister<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let id = app_id(&app);
    if !valid_app_id(&id) {
        return Ok(());
    }
    #[cfg(windows)]
    win::unregister(&id)?;
    if let Ok(dir) = app.path().app_local_data_dir() {
        let _ = std::fs::remove_file(dir.join("notification-icon.png"));
    }
    Ok(())
}

#[tauri::command]
pub fn toast_state<R: Runtime>(app: AppHandle<R>) -> ToastState {
    let id = app_id(&app);
    #[cfg(windows)]
    {
        let registered = win::registered(&id);
        match win::setting(&id) {
            Ok(setting) => ToastState {
                app_id: id,
                registered,
                setting: setting.into(),
                error: None,
            },
            Err(error) => ToastState {
                app_id: id,
                registered,
                setting: "unknown".into(),
                error: Some(error),
            },
        }
    }
    #[cfg(not(windows))]
    ToastState {
        app_id: id,
        registered: true,
        setting: "enabled".into(),
        error: None,
    }
}

/// Shows one. Refused, with Windows' setting as its reason, when Windows has them off for the app.
#[tauri::command]
pub fn toast_show<R: Runtime>(
    app: AppHandle<R>,
    tag: String,
    title: String,
    body: String,
) -> Result<(), String> {
    let tag = safe_tag(&tag);
    if tag.is_empty() {
        return Err("no tag".into());
    }
    #[cfg(windows)]
    {
        let handle = app.clone();
        win::show(&app_id(&app), &tag, &toast_xml(&title, &body), move |tag| {
            activated(&handle, tag)
        })
    }
    #[cfg(not(windows))]
    {
        use tauri_plugin_notification::NotificationExt;
        let _ = activated::<R>;
        app.notification()
            .builder()
            .title(clean_line(&title, MAX_TITLE))
            .body(clean_line(&body, MAX_BODY))
            .show()
            .map_err(|e| e.to_string())
    }
}

/// Takes one away: its question was answered.
#[tauri::command]
pub fn toast_remove<R: Runtime>(app: AppHandle<R>, tag: String) -> Result<(), String> {
    let tag = safe_tag(&tag);
    #[cfg(windows)]
    return win::remove(&app_id(&app), &tag);
    #[cfg(not(windows))]
    {
        let _ = (app, tag);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_registration_lives_under_the_app_id_alone() {
        assert_eq!(
            key_path("dev.dummyplane.app"),
            r"Software\Classes\AppUserModelId\dev.dummyplane.app"
        );
        assert_eq!(
            settings_path("dev.dummyplane.app"),
            r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\dev.dummyplane.app"
        );
    }

    #[test]
    fn only_a_plain_identifier_is_registered() {
        assert!(valid_app_id("dev.dummyplane.engine-ui"));
        assert!(!valid_app_id(""));
        assert!(!valid_app_id(r"dev\..\Run"));
        assert!(!valid_app_id("a b"));
    }

    #[test]
    fn only_a_setting_turned_off_holds_one_back() {
        assert!(blocks("disabledForApplication"));
        assert!(blocks("disabledForUser"));
        assert!(!blocks("enabled"));
        assert!(!blocks("notYet"));
        assert!(!blocks("unknown"));
    }

    #[cfg(windows)]
    #[test]
    fn an_app_windows_has_no_record_of_yet_is_not_an_error() {
        use windows::Win32::Foundation::E_ACCESSDENIED;
        use windows::core::Error;
        assert_eq!(
            win::setting_of(Err(Error::from_hresult(win::NO_RECORD))),
            Ok("notYet")
        );
        assert!(win::setting_of(Err(Error::from_hresult(E_ACCESSDENIED))).is_err());
    }

    #[test]
    fn a_tag_keeps_safe_characters_and_its_length() {
        assert_eq!(safe_tag("ask:node-1:3f2a"), "ask:node-1:3f2a");
        assert_eq!(safe_tag("a<b>&\"c\n"), "abc");
        assert_eq!(safe_tag(&"x".repeat(100)).len(), MAX_TAG);
    }

    #[test]
    fn a_line_is_flat_and_cut() {
        assert_eq!(
            clean_line("  Ask\n\tme\u{1b}[31m  now ", 40),
            "Ask me [31m now"
        );
        assert_eq!(clean_line("abcdefghij", 5), "abcd…");
        assert_eq!(clean_line("abc", 5), "abc");
    }

    #[test]
    fn the_xml_escapes_what_an_agent_wrote() {
        let xml = toast_xml("Robin · Waiting", "Use <b> & \"x\"?");
        assert!(xml.contains("<text>Robin · Waiting</text>"));
        assert!(xml.contains("<text>Use &lt;b&gt; &amp; &quot;x&quot;?</text>"));
        assert!(!xml.contains("<b>"));
    }

    #[test]
    fn a_long_body_is_cut_to_its_limit() {
        let xml = toast_xml("t", &"word ".repeat(100));
        let body = xml
            .split("<text>")
            .nth(2)
            .unwrap()
            .split("</text>")
            .next()
            .unwrap();
        assert!(body.chars().count() <= MAX_BODY);
        assert!(body.ends_with('…'));
    }
}
