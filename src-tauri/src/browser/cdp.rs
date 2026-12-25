//! The Chrome DevTools Protocol of a view, through WebView2's own calls (no debugging port): one call and its answer,
//! and the events a tab's listener asked for. Both run on the UI thread; the answer comes from a completion handler.

use serde_json::{Value, json};
use std::result::Result; // not webview2_com's one-argument alias, which the glob below brings
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::core::{HSTRING, Interface, PWSTR};

use super::host::{self, Reply};

fn text(p: PWSTR) -> String {
    if p.is_null() {
        String::new()
    } else {
        take_pwstr(p)
    }
}

/// One CDP call. `session`: a frame or worker attached with Target.setAutoAttach (flatten). The answer is the call's
/// result; a protocol error answers with its text (`{"code":…,"message":…}`).
pub fn call(
    tab: &str,
    method: String,
    params: String,
    session: Option<String>,
    reply: Reply<Value>,
) {
    if !super::rules::valid_cdp_method(&method) {
        let _ = reply.send(Err(format!(
            "not a protocol method (Domain.name): {method:?}"
        )));
        return;
    }
    let h = match host::handles(tab) {
        Ok(h) => h,
        Err(err) => {
            let _ = reply.send(Err(err));
            return;
        }
    };
    // A person's tab whose lock is not whole gives an agent nothing; what only sets a tab up reads nothing.
    if host::is_barred(tab) && !super::commands::SETUP.contains(&method.as_str()) {
        let _ = reply.send(Err(host::BARRED.to_string()));
        return;
    }
    // From the start of a tab's lock, frames always wait for the host's passkey layer (`rules::cdp_params`).
    let params = super::rules::cdp_params(&method, &params, host::frames_wait(tab));
    let answer = reply.clone();
    let (of, sets_up) = (
        tab.to_string(),
        super::commands::SETUP.contains(&method.as_str()),
    );
    let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
        move |error, result: String| {
            // On its way when agents lost the tab: its answer is not theirs either.
            if host::is_barred(&of) && !sets_up {
                let _ = answer.send(Err(host::BARRED.to_string()));
                return Ok(());
            }
            let _ = answer.send(match error {
                Ok(()) => {
                    Ok(serde_json::from_str::<Value>(&result).unwrap_or(Value::String(result)))
                }
                Err(err) => Err(format!("{err}: {result}")),
            });
            Ok(())
        },
    ));
    let (method, params) = (HSTRING::from(method), HSTRING::from(params));
    let started = unsafe {
        match session.filter(|session| !session.is_empty()) {
            Some(session) => h.webview.cast::<ICoreWebView2_11>().and_then(|webview| {
                webview.CallDevToolsProtocolMethodForSession(
                    &HSTRING::from(session),
                    &method,
                    &params,
                    &handler,
                )
            }),
            None => h
                .webview
                .CallDevToolsProtocolMethod(&method, &params, &handler),
        }
    };
    if let Err(err) = started {
        let _ = reply.send(Err(format!("the call did not start: {err}")));
    }
}

/// From now on, the tab's events of these methods go to the interface on "browser-native-cdp", with the session they
/// came from. A method already listened to is not listened to twice.
pub fn subscribe(tab: &str, methods: Vec<String>) -> Result<(), String> {
    // Every name is checked before any is listened to: an empty or malformed one refuses the whole call.
    if let Some(bad) = methods.iter().find(|m| !super::rules::valid_cdp_method(m)) {
        return Err(format!("not a protocol event (Domain.name): {bad:?}"));
    }
    let h = host::handles(tab)?;
    let thread_gone = || format!("no tab {tab}");
    for method in methods {
        if !host::note_cdp_event(tab, &method).ok_or_else(thread_gone)? {
            continue;
        }
        let receiver = unsafe {
            h.webview
                .GetDevToolsProtocolEventReceiver(&HSTRING::from(method.as_str()))
        }
        .map_err(|err| format!("{method}: {err}"))?;
        let (tab_id, event) = (tab.to_string(), method.clone());
        let mut token = Default::default();
        unsafe {
            receiver.add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut parameters = PWSTR::null();
                    args.ParameterObjectAsJson(&mut parameters)?;
                    let parameters = text(parameters);
                    let session = args.cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>().ok().and_then(|args| {
                        let mut session = PWSTR::null();
                        args.SessionId(&mut session).ok()?;
                        Some(text(session)).filter(|session| !session.is_empty())
                    });
                    let mut event_json = json!({
                        "tabId": tab_id,
                        "method": event,
                        "params": serde_json::from_str::<Value>(&parameters).unwrap_or(Value::String(parameters)),
                    });
                    if let Some(session) = session {
                        event_json["session"] = json!(session);
                    }
                    host::emit_cdp(event_json);
                    Ok(())
                })),
                &mut token,
            )
        }
        .map_err(|err| format!("{method}: {err}"))?;
    }
    Ok(())
}
