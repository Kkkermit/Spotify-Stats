//! The sign-in listener's commands called through Tauri's IPC layer (mock runtime) with the
//! arguments `desktopOAuthListen()` in `app/lib/platform.ts` sends, and the browser's side
//! played over raw TCP: `oauth_listen` binds the loopback port, the genuine redirect becomes
//! the `oauth-callback` event, and `oauth_cancel` frees the port at once.

mod common;

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::time::Duration;

use common::{invoke_request, open_main, APP_ORIGIN};
use tauri::ipc::InvokeResponse;
use tauri::test::{get_ipc_response, mock_builder, noop_assets, MockRuntime};
use tauri::{Listener, WebviewWindow};

fn app() -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let context: tauri::Context<MockRuntime> =
        tauri::generate_context!(test = true, assets = noop_assets());
    open_main(spotify_stats_lib::with_commands(mock_builder()), context)
}

fn call(
    webview: &WebviewWindow<MockRuntime>,
    cmd: &str,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    get_ipc_response(webview, invoke_request(APP_ORIGIN, cmd, args))
        .map(|body| body.deserialize().unwrap())
        .map_err(|err| err.to_string())
}

/// What `desktopOAuthListen(port, state)` sends; the port it answers with.
fn listen(webview: &WebviewWindow<MockRuntime>, port: u16, state: &str) -> u16 {
    let answer = call(
        webview,
        "oauth_listen",
        serde_json::json!({ "port": port, "expectedState": state }),
    );
    answer.unwrap().as_u64().unwrap() as u16
}

/// A free port, released for the listener to take.
fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// The browser following Spotify's redirect: the response's status code.
fn redirect(port: u16, query: &str) -> u16 {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let request = format!("GET /callback?{query} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n");
    stream.write_all(request.as_bytes()).unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).unwrap();
    response.split(' ').nth(1).unwrap().parse().unwrap()
}

#[test]
fn the_genuine_redirect_reaches_the_ui_as_an_event() {
    let (app, webview) = app();
    let (sender, callbacks) = mpsc::channel();
    app.listen_any("oauth-callback", move |event| {
        let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
        sender
            .send(payload["url"].as_str().unwrap().to_string())
            .unwrap();
    });
    let port = listen(&webview, free_port(), "first");
    // A sign-in started again while one is pending (a reload, say) gets the same listener.
    assert_eq!(listen(&webview, port, "second"), port);
    assert_eq!(redirect(port, "code=old&state=first"), 400);
    assert_eq!(redirect(port, "code=abc&state=second"), 200);
    assert_eq!(
        callbacks.recv_timeout(Duration::from_secs(5)).unwrap(),
        format!("http://127.0.0.1:{port}/callback?code=abc&state=second")
    );
    // Single-use: the port is free again for the next sign-in.
    assert_eq!(listen(&webview, port, "third"), port);
    call(&webview, "oauth_cancel", serde_json::json!({})).unwrap();
}

#[test]
fn cancelling_frees_the_port_at_once() {
    let (_app, webview) = app();
    let port = listen(&webview, free_port(), "s3cret");
    assert_eq!(
        call(&webview, "oauth_cancel", serde_json::json!({})),
        Ok(serde_json::Value::Null)
    );
    // The listener closes its port promptly; a new sign-in binds it again within bind's retry.
    let started = std::time::Instant::now();
    assert_eq!(listen(&webview, port, "again"), port);
    assert!(started.elapsed() < Duration::from_millis(500));
    call(&webview, "oauth_cancel", serde_json::json!({})).unwrap();
    // Cancelling with nothing running is fine.
    call(&webview, "oauth_cancel", serde_json::json!({})).unwrap();
}

#[test]
fn a_port_in_use_is_a_readable_error() {
    let (_app, webview) = app();
    let busy = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = busy.local_addr().unwrap().port();
    let err = call(
        &webview,
        "oauth_listen",
        serde_json::json!({ "port": port, "expectedState": "s" }),
    )
    .unwrap_err();
    assert!(err.contains("Is another app using that port?"), "{err}");
}

#[test]
fn bad_arguments_are_refused() {
    let (_app, webview) = app();
    for args in [
        serde_json::json!({}),
        serde_json::json!({ "port": 70_000, "expectedState": "s" }),
        serde_json::json!({ "port": -1, "expectedState": "s" }),
        serde_json::json!({ "port": "43821", "expectedState": "s" }),
        serde_json::json!({ "port": 0, "expectedState": 5 }),
    ] {
        assert!(
            call(&webview, "oauth_listen", args.clone()).is_err(),
            "{args}"
        );
    }
}

/// In the app, IPC messages arrive on the main thread, where a plain (sync) command would run.
/// Cancelling waits for a sign-in that is still binding its port, so it answers from a worker
/// thread instead of freezing the window meanwhile.
#[test]
fn the_commands_answer_off_the_calling_thread() {
    let (_app, webview) = app();
    let caller = std::thread::current().id();
    let port = free_port();
    for (cmd, args) in [
        (
            "oauth_listen",
            serde_json::json!({ "port": port, "expectedState": "s" }),
        ),
        ("oauth_cancel", serde_json::json!({})),
    ] {
        let (sender, answered) = mpsc::sync_channel(1);
        webview.clone().on_message(
            invoke_request(APP_ORIGIN, cmd, args),
            Box::new(move |_webview, _cmd, response, _callback, _error| {
                let ok = matches!(response, InvokeResponse::Ok(_));
                sender.send((std::thread::current().id(), ok)).unwrap();
            }),
        );
        let (thread, ok) = answered.recv().expect("the command answers");
        assert!(ok, "{cmd} failed");
        assert_ne!(thread, caller, "{cmd} ran on the calling thread");
    }
}
