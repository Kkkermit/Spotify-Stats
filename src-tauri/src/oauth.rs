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
//! - single-use: the listener closes after the first genuine callback;
//! - starting a new sign-in while one is pending reuses the running listener with the new state,
//!   and the new sign-in gets the full five minutes.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime, State};

const DONE_PAGE: &str = include_str!("../assets/oauth-done.html");
const LISTEN_TIMEOUT: Duration = Duration::from_secs(300);
/// How often the listener checks whether it was cancelled or timed out.
const POLL: Duration = Duration::from_millis(250);
/// A cancelled listener lets go of its port within about one `POLL`, so a sign-in started right
/// after a cancel retries the bind for this long before reporting the port as taken.
const BIND_RETRY: Duration = Duration::from_secs(1);
const BAD_REQUEST_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Statsify</title><p style=\"font-family:system-ui;padding:2rem\">This sign-in link doesn't match the sign-in in progress. Return to Statsify and try again.</p>";

/// The sign-in a listener waits for: its `state`, and when the wait ends. A new sign-in while one
/// is pending replaces both, so the listener lasts as long as the sign-in the UI is waiting for.
struct Target {
    state: String,
    deadline: Instant,
}

impl Target {
    fn new(state: String) -> Self {
        Self {
            state,
            deadline: Instant::now() + LISTEN_TIMEOUT,
        }
    }
}

struct Listener {
    port: u16,
    cancel: Arc<AtomicBool>,
    target: Arc<Mutex<Target>>,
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

fn hex_digit(byte: Option<&u8>) -> Option<u8> {
    byte.and_then(|b| char::from(*b).to_digit(16))
        .map(|d| d as u8)
}

/// Decode `%XX` escapes and `+` (a space in query strings). Malformed escapes are kept as-is.
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match (
            bytes[i],
            hex_digit(bytes.get(i + 1)),
            hex_digit(bytes.get(i + 2)),
        ) {
            (b'%', Some(high), Some(low)) => {
                out.push(high << 4 | low);
                i += 3;
            }
            (b'+', ..) => {
                out.push(b' ');
                i += 1;
            }
            (b, ..) => {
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

fn bind(port: u16) -> Result<tiny_http::Server, String> {
    let deadline = Instant::now() + BIND_RETRY;
    loop {
        match tiny_http::Server::http(("127.0.0.1", port)) {
            Ok(server) => return Ok(server),
            Err(_) if Instant::now() < deadline => std::thread::sleep(POLL / 5),
            Err(err) => {
                return Err(format!(
                    "Could not open the sign-in listener on 127.0.0.1:{port}. Is another app using that port? ({err})"
                ))
            }
        }
    }
}

/// Answer requests until the genuine callback arrives (its URL is returned), the listener is
/// cancelled, or the target's deadline passes.
fn serve(
    server: &tiny_http::Server,
    port: u16,
    cancel: &AtomicBool,
    target: &Mutex<Target>,
) -> Option<String> {
    // A poisoned lock means no sign-in can match: the listener stops.
    let deadline = || {
        target
            .lock()
            .map(|t| t.deadline)
            .unwrap_or_else(|_| Instant::now())
    };
    while Instant::now() < deadline() && !cancel.load(Ordering::SeqCst) {
        let request = match server.recv_timeout(POLL) {
            Ok(Some(request)) => request,
            Ok(None) => continue,
            Err(_) => return None,
        };
        let current = target.lock().map(|t| t.state.clone()).unwrap_or_default();
        if is_expected_callback(&request, port, &current) {
            let url = format!("http://127.0.0.1:{port}{}", request.url());
            let _ = request.respond(html_response(DONE_PAGE, 200));
            return Some(url);
        }
        let status = if request.url().starts_with("/callback") {
            400
        } else {
            404
        };
        let _ = request.respond(html_response(BAD_REQUEST_PAGE, status));
    }
    None
}

/// Point the running listener, if any, at a new sign-in, with a full five minutes for it (as long
/// as the UI waits): its port, or None when no listener is still running.
fn retarget(active: &Option<Listener>, expected_state: &str) -> Option<u16> {
    let listener = active
        .as_ref()
        .filter(|l| !l.cancel.load(Ordering::SeqCst))?;
    if let Ok(mut target) = listener.target.lock() {
        *target = Target::new(expected_state.to_string());
    }
    Some(listener.port)
}

fn listen<R: Runtime>(app: AppHandle<R>, port: u16, expected_state: String) -> Result<u16, String> {
    let state = app.state::<OAuthState>();
    // Held until the new listener is registered, so two quick sign-ins can't both bind.
    let mut guard = state
        .active
        .lock()
        .map_err(|_| "Sign-in listener is unavailable".to_string())?;

    // A listener is already running (the window reloaded during a sign-in, say): retarget it.
    if let Some(port) = retarget(&guard, &expected_state) {
        return Ok(port);
    }

    let server = bind(port)?;
    let bound_port = server
        .server_addr()
        .to_ip()
        .map(|addr| addr.port())
        .unwrap_or(port);

    let cancel = Arc::new(AtomicBool::new(false));
    let target = Arc::new(Mutex::new(Target::new(expected_state)));
    *guard = Some(Listener {
        port: bound_port,
        cancel: cancel.clone(),
        target: target.clone(),
    });
    drop(guard);

    std::thread::spawn(move || {
        let callback = serve(&server, bound_port, &cancel, &target);
        cancel.store(true, Ordering::SeqCst);
        // Free the port before taking the lock: a new sign-in may hold it while it binds.
        drop(server);
        if let Some(url) = callback {
            let _ = app.emit("oauth-callback", CallbackPayload { url });
            crate::show_main_window(&app);
        }
        let state = app.state::<OAuthState>();
        if let Ok(mut guard) = state.active.lock() {
            if guard
                .as_ref()
                .is_some_and(|l| Arc::ptr_eq(&l.cancel, &cancel))
            {
                *guard = None;
            }
        };
    });

    Ok(bound_port)
}

/// Start listening for the OAuth redirect for `expected_state`. Returns the port in use.
/// Runs on a worker thread: binding may wait briefly for a just-cancelled listener.
#[tauri::command]
pub async fn oauth_listen<R: Runtime>(
    app: AppHandle<R>,
    port: u16,
    expected_state: String,
) -> Result<u16, String> {
    tauri::async_runtime::spawn_blocking(move || listen(app, port, expected_state))
        .await
        .map_err(|e| format!("Sign-in listener failed: {e}"))?
}

/// Stop a pending listener (the user cancelled sign-in).
#[tauri::command]
pub fn oauth_cancel(state: State<'_, OAuthState>) {
    state.cancel_running();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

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
        assert_eq!(percent_decode("%41%62"), "Ab");
    }

    #[test]
    fn percent_decoding_only_takes_hex_digits() {
        // `u8::from_str_radix` would accept a sign ("+5" parses as 5) and decode this to 0x05;
        // the `%` stays and the `+` is a space, as anywhere else in a query string.
        assert_eq!(percent_decode("%+5"), "% 5");
        assert_eq!(percent_decode("%-1x"), "%-1x");
        assert_eq!(percent_decode("%é"), "%é");
    }

    struct Running {
        port: u16,
        cancel: Arc<AtomicBool>,
        target: Arc<Mutex<Target>>,
        handle: std::thread::JoinHandle<Option<String>>,
    }

    /// A listener on a free port, serving on its own thread like `listen` does.
    fn start(expected_state: &str, timeout: Duration) -> Running {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let cancel = Arc::new(AtomicBool::new(false));
        let target = Arc::new(Mutex::new(Target {
            state: expected_state.to_string(),
            deadline: Instant::now() + timeout,
        }));
        let (flag, shared) = (cancel.clone(), target.clone());
        let handle = std::thread::spawn(move || serve(&server, port, &flag, &shared));
        Running {
            port,
            cancel,
            target,
            handle,
        }
    }

    /// Send a raw request and return the response's status code.
    fn status_of(port: u16, request: &str) -> u16 {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream.write_all(request.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
            .split(' ')
            .nth(1)
            .and_then(|code| code.parse().ok())
            .expect("the listener's response starts with a status line")
    }

    fn get(port: u16, path: &str, host: &str) -> u16 {
        status_of(
            port,
            &format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"),
        )
    }

    #[test]
    fn only_the_genuine_callback_completes_sign_in() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let host = format!("127.0.0.1:{port}");
        // Wrong state, another path, a rebinding page's Host, a POST: refused, still waiting.
        assert_eq!(get(port, "/callback?code=c&state=guess", &host), 400);
        assert_eq!(get(port, "/callback?code=c", &host), 400);
        assert_eq!(get(port, "/favicon.ico", &host), 404);
        assert_eq!(
            get(
                port,
                "/callback?code=c&state=s3cret",
                &format!("evil.example:{port}")
            ),
            400
        );
        assert_eq!(
            status_of(
                port,
                &format!(
                    "POST /callback?code=c&state=s3cret HTTP/1.1\r\nHost: {host}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                ),
            ),
            400
        );
        assert!(!running.handle.is_finished(), "a bad request ended sign-in");

        assert_eq!(get(port, "/callback?code=abc&state=s3cret", &host), 200);
        let url = running.handle.join().unwrap();
        assert_eq!(
            url.as_deref(),
            Some(format!("http://127.0.0.1:{port}/callback?code=abc&state=s3cret").as_str())
        );
    }

    #[test]
    fn a_cancelled_listener_stops_and_its_port_can_be_bound_again() {
        let running = start("s3cret", Duration::from_secs(30));
        let started = Instant::now();
        running.cancel.store(true, Ordering::SeqCst);
        assert_eq!(running.handle.join().unwrap(), None);
        assert!(started.elapsed() < Duration::from_secs(2));
        // tiny_http releases the socket a moment after the server is dropped; bind waits for it.
        let again = bind(running.port).expect("the port is free again");
        drop(again);
    }

    #[test]
    fn a_listener_gives_up_at_its_deadline() {
        let running = start("s3cret", Duration::from_millis(300));
        assert_eq!(running.handle.join().unwrap(), None);
    }

    #[test]
    fn a_retargeted_listener_waits_the_full_time_for_the_new_sign_in() {
        let running = start("first", Duration::from_millis(300));
        let active = Some(Listener {
            port: running.port,
            cancel: running.cancel.clone(),
            target: running.target.clone(),
        });
        assert_eq!(retarget(&active, "second"), Some(running.port));
        // Past the first sign-in's deadline, the listener still waits, now for the second one.
        std::thread::sleep(Duration::from_millis(600));
        assert!(
            !running.handle.is_finished(),
            "the new sign-in got the old one's time"
        );
        let host = format!("127.0.0.1:{}", running.port);
        assert_eq!(
            get(running.port, "/callback?code=c&state=first", &host),
            400
        );
        assert_eq!(
            get(running.port, "/callback?code=c&state=second", &host),
            200
        );
        assert!(running.handle.join().unwrap().is_some());

        // A cancelled listener isn't retargeted: a new one is started instead.
        let stopped = start("s3cret", Duration::from_secs(30));
        stopped.cancel.store(true, Ordering::SeqCst);
        let active = Some(Listener {
            port: stopped.port,
            cancel: stopped.cancel.clone(),
            target: stopped.target.clone(),
        });
        assert_eq!(retarget(&active, "next"), None);
        assert_eq!(retarget(&None, "next"), None);
        stopped.handle.join().unwrap();
    }

    #[test]
    fn a_port_in_use_is_a_readable_error() {
        let busy = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = busy.server_addr().to_ip().unwrap().port();
        let started = Instant::now();
        let err = bind(port).err().expect("the port is taken");
        assert!(err.contains("Is another app using that port?"), "{err}");
        assert!(started.elapsed() >= BIND_RETRY);
    }
}
