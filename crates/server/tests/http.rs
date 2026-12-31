use axum::{Router, middleware, routing::get};
use game_server::{log, router};
use std::io::{Read, Write};

/// Serves the router as an ordinary program would, asks for each path over TCP and gives the whole answers.
async fn ask(app: Router, paths: &'static [&'static str]) -> Vec<String> {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async { axum::serve(l, app).await });
    let one = move |path: &&str| {
        let mut s = std::net::TcpStream::connect(addr).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nhost: x\r\nauthorization: Bearer hunter2\r\nconnection: close\r\n\r\n").unwrap();
        let mut t = String::new();
        s.read_to_string(&mut t).unwrap();
        t
    };
    tokio::task::spawn_blocking(move || paths.iter().map(one).collect()).await.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn version_answers_what_the_browser_core_says() {
    let got = ask(router(), &["/api/version", "/api/none"]).await;
    assert!(got[0].starts_with("HTTP/1.1 200"), "{}", got[0]);
    assert!(got[0].contains("content-type: application/json\r\n"), "{}", got[0]);
    assert!(got[0].ends_with(&format!("\r\n\r\n{}", rules_replay::versions_json())), "{}", got[0]);
    assert!(got[1].starts_with("HTTP/1.1 404"), "{}", got[1]);
    for r in got {
        assert!(r.contains("cache-control: no-store\r\n"), "{r}");
    }
}

/// Runs itself once more as a child to read what a server writes.
#[tokio::test(flavor = "multi_thread")]
async fn a_request_leaves_one_line_without_what_was_sent_and_a_panic_is_an_answer() {
    const NAME: &str = "a_request_leaves_one_line_without_what_was_sent_and_a_panic_is_an_answer";
    if std::env::var_os("LOG_CHILD").is_none() {
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", NAME, "--nocapture"])
            .env("LOG_CHILD", "1")
            .output()
            .unwrap();
        let text = String::from_utf8([out.stdout, out.stderr].concat()).unwrap();
        assert!(out.status.success(), "{text}");
        assert!(!text.contains("hunter2"), "{text}");
        let lines: Vec<serde_json::Value> = text.lines().filter_map(|l| serde_json::from_str(&l[l.find('{')?..]).ok()).collect();
        assert_eq!(lines.len(), 3, "{text}");
        assert_eq!((&lines[0]["method"], &lines[0]["route"]), (&"GET".into(), &"/ok/{id}".into()));
        assert_eq!((&lines[0]["status"], &lines[0]["rule"]), (&200.into(), &"core-4".into()));
        assert!(lines[0]["ms"].is_u64());
        assert!(lines[1]["panic"].as_str().unwrap().contains("http.rs:"), "{text}");
        assert_eq!((&lines[2]["status"], &lines[2]["code"]), (&503.into(), &"unavailable".into()));
        return;
    }
    log::hide_panics();
    let app = Router::new()
        .route("/ok/{id}", get(async || ()))
        .route("/panic", get(async || if true { panic!("hunter2") }))
        .layer(middleware::from_fn(log::requests));
    let got = ask(app, &["/ok/hunter2?token=hunter2", "/panic"]).await;
    assert!(got[0].starts_with("HTTP/1.1 200"), "{}", got[0]);
    assert!(got[1].starts_with("HTTP/1.1 503") && got[1].ends_with(r#"{"code":"unavailable"}"#), "{}", got[1]);
}
