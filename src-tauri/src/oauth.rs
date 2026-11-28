//! Loopback OAuth listener.
//!
//! Spotify only accepts `https://` or loopback-IP (`http://127.0.0.1`) redirect URIs, and the
//! desktop WebView's own origin is neither. So the app opens the Spotify consent page in the
//! user's normal browser and listens on `127.0.0.1:<port>/callback` for the redirect. The
//! query string (authorisation code + state) is forwarded to the UI, which completes the
//! PKCE exchange and validates `state`. Only the loopback interface is bound, the listener
//! handles a single callback and shuts down after five minutes at most.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, State};

const DONE_PAGE: &str = include_str!("../assets/oauth-done.html");
const LISTEN_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Default)]
pub struct OAuthState {
    cancel: Mutex<Option<Arc<AtomicBool>>>,
}

impl OAuthState {
    fn cancel_running(&self) {
        if let Ok(mut guard) = self.cancel.lock() {
            if let Some(flag) = guard.take() {
                flag.store(true, Ordering::SeqCst);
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

/// Start listening for the OAuth redirect. Returns the port that was bound.
#[tauri::command]
pub fn oauth_listen(
    app: AppHandle,
    state: State<'_, OAuthState>,
    port: u16,
) -> Result<u16, String> {
    state.cancel_running();

    let server = tiny_http::Server::http(("127.0.0.1", port)).map_err(|err| {
        format!("Could not open the sign-in listener on 127.0.0.1:{port}. Is another copy of the app signing in? ({err})")
    })?;
    let bound_port = server
        .server_addr()
        .to_ip()
        .map(|addr| addr.port())
        .unwrap_or(port);

    let cancel = Arc::new(AtomicBool::new(false));
    if let Ok(mut guard) = state.cancel.lock() {
        *guard = Some(cancel.clone());
    }

    std::thread::spawn(move || {
        let deadline = Instant::now() + LISTEN_TIMEOUT;
        while Instant::now() < deadline && !cancel.load(Ordering::SeqCst) {
            match server.recv_timeout(Duration::from_millis(250)) {
                Ok(Some(request)) => {
                    let path = request.url().to_string();
                    if path.starts_with("/callback") {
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
                    // Browsers also ask for /favicon.ico etc. Ignore and keep waiting.
                    let _ = request.respond(html_response("Not found", 404));
                }
                Ok(None) => continue,
                Err(_) => break,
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
