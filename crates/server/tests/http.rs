#[path = "kit/call.rs"]
mod call;
#[path = "kit/issuer.rs"]
mod issuer;
mod kit;

use axum::{Router, middleware, routing::get};
use game_server::db::{Db, SUPABASE_ROOT};
use game_server::{log, router};
use kit::ask;

/// Nothing listens on port 1.
fn db() -> Db {
    Db::new("postgresql://hunter2:hunter2@127.0.0.1:1/hunter2".parse().unwrap(), SUPABASE_ROOT).unwrap()
}

/// Nobody is asked for keys here.
fn keys() -> game_server::auth::Keys {
    game_server::auth::Keys::new("http://127.0.0.1:1/auth/v1".into()).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn version_answers_what_the_browser_core_says() {
    let got = ask(router(db(), keys()), &["/api/version", "/api/none"]).await;
    assert!(got[0].starts_with("HTTP/1.1 200"), "{}", got[0]);
    assert!(got[0].contains("content-type: application/json\r\n"), "{}", got[0]);
    assert!(got[0].ends_with(&format!("\r\n\r\n{}", rules_replay::versions_json())), "{}", got[0]);
    assert!(got[1].starts_with("HTTP/1.1 404"), "{}", got[1]);
    for r in got {
        assert!(r.contains("cache-control: no-store\r\n"), "{r}");
    }
}

/// What is not a board or a season, and what would only get around the cache, is refused before the database is asked.
#[tokio::test(flavor = "multi_thread")]
async fn a_board_is_asked_for_in_one_way_only() {
    let app = router(db(), keys());
    let ask = async |query: &str| call::call(&app, None, "GET", &format!("/api/leaderboard{query}"), "").await;
    for bad in ["", "?", "?board=", "?board=solo", "?board=%70vp", "?season=2026-4", "?board=pvp&season=", "?board=pvp&season=2026-5",
        "?board=pvp&season=2026-0", "?board=pvp&season=26-4", "?board=pvp&season=x026-4", "?board=pvp&x=1", "?board=pvp&", "?board=pvp&board=pvp"] {
        assert_eq!(ask(bad).await, (400, serde_json::json!({ "code": "invalid_request" })), "{bad}");
    }
    for good in ["?board=pvp", "?board=ai_league&season=2026-4", "?season=0001-1&board=vs_builtin"] {
        assert_eq!(ask(good).await, (503, serde_json::json!({ "code": "unavailable" })), "{good}");
    }
    let refused = kit::ask(app, &["/api/leaderboard?board=x", "/api/leaderboard?board=pvp"]).await;
    assert!(refused.iter().all(|r| r.contains("cache-control: no-store\r\n")), "{refused:?}");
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
        assert!(!text.contains('@'), "{text}");
        assert_eq!(lines.len(), 7, "{text}");
        assert_eq!((&lines[0]["method"], &lines[0]["route"]), (&"GET".into(), &"/ok/{id}".into()));
        assert_eq!((&lines[0]["status"], &lines[0]["rule"]), (&200.into(), &"core-4".into()));
        assert!(lines[0]["ms"].is_u64() && lines[0]["db_ms"] == 0);
        assert!(lines[1]["panic"].as_str().unwrap().contains("http.rs:"), "{text}");
        assert_eq!((&lines[2]["status"], &lines[2]["code"]), (&503.into(), &"unavailable".into()));
        assert_eq!(lines[3], serde_json::json!({ "db": "connection", "sqlstate": null }));
        assert_eq!((&lines[4]["route"], &lines[4]["code"]), (&"/api/health".into(), &"unavailable".into()));
        assert_eq!((&lines[6]["route"], &lines[6]["code"]), (&"/api/me".into(), &"unavailable".into()));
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
    let got = ask(router(db(), keys()), &["/api/health"]).await;
    assert!(got[0].starts_with("HTTP/1.1 503") && got[0].ends_with(r#"{"code":"unavailable"}"#), "{}", got[0]);
    // A token that passes, with an e-mail in it.
    let key = issuer::Signer::new("a");
    let issuer = issuer::Issuer::new(&[&key]).await;
    let mut claims = issuer.claims("6f1c1f0e-3a52-4c53-9b8e-2f5a1f1d7c11");
    claims["email"] = "hunter2@example.com".into();
    let got = call::call(&router(db(), issuer.keys()), Some(&key.sign(&claims)), "GET", "/api/me?hunter2", "").await;
    assert_eq!(got, (503, serde_json::json!({ "code": "unavailable" })));
}
