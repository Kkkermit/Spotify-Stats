//! Loopback OAuth listener.
//!
//! Spotify only accepts `https://` or loopback-IP (`http://127.0.0.1`) redirect URIs, and the
//! desktop WebView's own origin is neither. So the app opens the Spotify consent page in the
//! user's normal browser and listens on `127.0.0.1:<port>/callback` for the redirect.
//!
//! Hardening:
//! - binds the loopback interface only, and times out after five minutes;
//! - only `GET /callback` requests whose `Host` is the loopback address and whose `state`
//!   matches the sign-in the UI started are accepted; anything else gets an error page and the
//!   listener keeps waiting, so a stray or hostile request can't end a sign-in;
//! - starting a new sign-in while one is pending reuses the running listener with the new state.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, State};

const DONE_PAGE: &str = include_str!("../assets/oauth-done.html");
const LISTEN_TIMEOUT: Duration = Duration::from_secs(300);
const BAD_REQUEST_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Spotify Stats</title><p style=\"font-family:system-ui;padding:2rem\">This sign-in link doesn't match the sign-in in progress. Return to Spotify Stats and try again.</p>";

struct Listener {
    port: u16,
    cancel: Arc<AtomicBool>,
    expected_state: Arc<Mutex<String>>,
}

#[derive(Default)]
pub struct OAuthState {
    active: Mutex<Option<Listener>>,
}

impl OAuthState {
    fn cancel_running(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(listener) = guard.take() {
                listener.cancel.store(true, Ordering::SeqCst);
            }
        }
    }
}

#[derive(Clone, serde::Serialize)]
struct CallbackPayload {
    url: String,
}

fn html_response(body: &str, status: u16) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    let header =
        tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"text/html; charset=utf-8"[..])
            .expect("static header is valid");
    tiny_http::Response::from_string(body)
        .with_status_code(status)
        .with_header(header)
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(b) => {
                        out.push(b);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(b'%');
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Value of `name` in the query string of `path` (percent-decoded).
fn query_param(path: &str, name: &str) -> Option<String> {
    let query = path.split_once('?')?.1;
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (percent_decode(key) == name).then(|| percent_decode(value))
    })
}

/// Is this request the genuine redirect for the sign-in in progress?
fn is_expected_callback(request: &tiny_http::Request, port: u16, expected_state: &str) -> bool {
    if *request.method() != tiny_http::Method::Get {
        return false;
    }
    let url = request.url();
    let path_only = url.split('?').next().unwrap_or("");
    if path_only != "/callback" {
        return false;
    }
    // Block DNS-rebinding pages: the browser sends the page's own host name here.
    let host_ok = request.headers().iter().any(|h| {
        h.field.equiv("Host") && {
            let value = h.value.as_str();
            value == format!("127.0.0.1:{port}") || value == format!("[::1]:{port}")
        }
    });
    host_ok
        && !expected_state.is_empty()
        && query_param(url, "state").as_deref() == Some(expected_state)
}

/// Start listening for the OAuth redirect for `expected_state`. Returns the port in use.
#[tauri::command]
pub fn oauth_listen(
    app: AppHandle,
    state: State<'_, OAuthState>,
    port: u16,
    expected_state: String,
) -> Result<u16, String> {
    let mut guard = state
        .active
        .lock()
        .map_err(|_| "Sign-in listener is unavailable".to_string())?;

    // A listener is already running (e.g. the user clicked sign in twice): just retarget it.
    if let Some(listener) = guard.as_ref() {
        if !listener.cancel.load(Ordering::SeqCst) {
            if let Ok(mut expected) = listener.expected_state.lock() {
                *expected = expected_state;
            }
            return Ok(listener.port);
        }
    }

    let server = tiny_http::Server::http(("127.0.0.1", port)).map_err(|err| {
        format!("Could not open the sign-in listener on 127.0.0.1:{port}. Is another app using that port? ({err})")
    })?;
    let bound_port = server
        .server_addr()
        .to_ip()
        .map(|addr| addr.port())
        .unwrap_or(port);

    let cancel = Arc::new(AtomicBool::new(false));
    let expected = Arc::new(Mutex::new(expected_state));
    *guard = Some(Listener {
        port: bound_port,
        cancel: cancel.clone(),
        expected_state: expected.clone(),
    });
    drop(guard);

    std::thread::spawn(move || {
        let deadline = Instant::now() + LISTEN_TIMEOUT;
        while Instant::now() < deadline && !cancel.load(Ordering::SeqCst) {
            match server.recv_timeout(Duration::from_millis(250)) {
                Ok(Some(request)) => {
                    let current = expected.lock().map(|s| s.clone()).unwrap_or_default();
                    if is_expected_callback(&request, bound_port, &current) {
                        let path = request.url().to_string();
                        let _ = request.respond(html_response(DONE_PAGE, 200));
                        let _ = app.emit(
                            "oauth-callback",
                            CallbackPayload {
                                url: format!("http://127.0.0.1:{bound_port}{path}"),
                            },
                        );
                        crate::show_main_window(&app);
                        break;
                    }
                    let status = if request.url().starts_with("/callback") {
                        400
                    } else {
                        404
                    };
                    let _ = request.respond(html_response(BAD_REQUEST_PAGE, status));
                }
                Ok(None) => continue,
                Err(_) => break,
            }
        }
        cancel.store(true, Ordering::SeqCst);
        if let Some(state) = app.try_state::<OAuthState>() {
            if let Ok(mut guard) = state.active.lock() {
                if guard
                    .as_ref()
                    .is_some_and(|l| Arc::ptr_eq(&l.cancel, &cancel))
                {
                    *guard = None;
                }
            }
        }
    });

    Ok(bound_port)
}

/// Stop a pending listener (the user cancelled sign-in).
#[tauri::command]
pub fn oauth_cancel(state: State<'_, OAuthState>) {
    state.cancel_running();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_decodes_query_params() {
        let path = "/callback?code=abc%2Fdef&state=xyz%7E1&empty=";
        assert_eq!(query_param(path, "code").as_deref(), Some("abc/def"));
        assert_eq!(query_param(path, "state").as_deref(), Some("xyz~1"));
        assert_eq!(query_param(path, "empty").as_deref(), Some(""));
        assert_eq!(query_param(path, "missing"), None);
        assert_eq!(query_param("/callback", "state"), None);
    }

    #[test]
    fn percent_decoding_is_lenient() {
        assert_eq!(percent_decode("a%2"), "a%2");
        assert_eq!(percent_decode("%zz"), "%zz");
        assert_eq!(percent_decode("a+b"), "a b");
    }
}
