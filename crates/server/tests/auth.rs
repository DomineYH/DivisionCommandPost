//! Whose request it is, without a database: nothing listens on port 1, so `unavailable` means that the token passed.
#[path = "kit/call.rs"]
mod call;
#[path = "kit/issuer.rs"]
mod issuer;

use axum::Router;
use call::call;
use game_server::db::{Db, SUPABASE_ROOT};
use game_server::router;
use issuer::{Issuer, Signer, now};
use serde_json::{Value, json};
use std::time::Duration;

const ID: &str = "6f1c1f0e-3a52-4c53-9b8e-2f5a1f1d7c11";

fn app(issuer: &Issuer) -> Router {
    let db = Db::new("postgresql://u:p@127.0.0.1:1/x".parse().unwrap(), SUPABASE_ROOT).unwrap();
    router(db, issuer.keys())
}

async fn status(app: &Router, token: &str) -> u16 {
    call(app, Some(token), "GET", "/api/me", "").await.0
}

#[tokio::test]
async fn only_a_live_token_of_this_issuer_passes() {
    let (key, other) = (Signer::new("a"), Signer::new("a"));
    let issuer = Issuer::new(&[&key]).await;
    let app = app(&issuer);
    assert_eq!(status(&app, &key.sign(&issuer.claims(ID))).await, 503);
    let with = |k: &str, v: Value| {
        let mut c = issuer.claims(ID);
        c[k] = v;
        key.sign(&c)
    };
    let without = |k: &str| {
        let mut c = issuer.claims(ID);
        c.as_object_mut().unwrap().remove(k);
        key.sign(&c)
    };
    let good = key.sign(&issuer.claims(ID));
    let parts: Vec<&str> = good.split('.').collect();
    let none = format!("eyJhbGciOiJub25lIiwia2lkIjoiYSJ9.{}.", parts[1]);
    let hs = {
        let h = jsonwebtoken::Header { kid: Some("a".into()), ..Default::default() };
        let secret = jsonwebtoken::EncodingKey::from_secret(key.jwk["x"].as_str().unwrap().as_bytes()).unwrap();
        jsonwebtoken::encode(&h, &issuer.claims(ID), &secret).unwrap()
    };
    let cases = [
        ("expired", with("exp", json!(now() - 1))),
        ("another issuer", with("iss", json!("http://127.0.0.1:2/auth/v1"))),
        ("another audience", with("aud", json!("anon"))),
        ("no user", with("sub", json!("hunter2"))),
        ("no exp", without("exp")),
        ("no iss", without("iss")),
        ("no aud", without("aud")),
        ("no sub", without("sub")),
        ("another key", other.sign(&issuer.claims(ID))),
        ("changed", format!("{}.{}.{}", parts[0], parts[1].replace('a', "b"), parts[2])),
        ("unsigned", none),
        ("shared secret", hs),
        ("nothing", String::new()),
        ("noise", "hunter2".into()),
    ];
    for (what, token) in cases {
        assert_eq!(call(&app, Some(&token), "GET", "/api/me", "").await, (401, json!({ "code": "unauthenticated" })), "{what}");
    }
    assert_eq!(issuer.asked(), 1);
}

#[tokio::test]
async fn every_endpoint_of_a_user_asks_for_a_token_first() {
    let issuer = Issuer::new(&[]).await;
    let app = app(&issuer);
    for (method, path) in [("GET", "/api/me"), ("DELETE", "/api/me"), ("PUT", "/api/me/name"), ("GET", "/api/me/record"), ("GET", "/api/loadouts"),
        ("POST", "/api/loadouts"), ("DELETE", "/api/loadouts/x"), ("POST", "/api/matches"), ("POST", "/api/matches/x/loadout"),
        ("POST", "/api/matches/x/deploy"), ("POST", "/api/matches/x/sync"), ("POST", "/api/matches/x/control"),
        ("POST", "/api/matches/x/resign"), ("GET", "/api/matches/x/ai-log"), ("GET", "/api/matches/x/replay")] {
        assert_eq!(call(&app, None, method, path, "").await, (401, json!({ "code": "unauthenticated" })), "{method} {path}");
    }
    assert_eq!(issuer.asked(), 0);
}

#[tokio::test]
async fn a_new_key_is_fetched_once_a_minute_at_most() {
    let (old, new) = (Signer::new("old"), Signer::new("new"));
    let issuer = Issuer::new(&[&old]).await;
    let app = app(&issuer);
    assert_eq!(status(&app, &new.sign(&issuer.claims(ID))).await, 401);
    assert_eq!(status(&app, &old.sign(&issuer.claims(ID))).await, 503);
    issuer.says(200, Issuer::set(&[&old, &new]));
    // Asked a moment ago.
    assert_eq!(status(&app, &new.sign(&issuer.claims(ID))).await, 401);
    assert_eq!(issuer.asked(), 1);
}

#[tokio::test]
async fn requests_at_the_same_time_fetch_the_keys_once() {
    let key = Signer::new("a");
    let issuer = Issuer::new(&[&key]).await;
    issuer.said.lock().unwrap().wait = Duration::from_millis(200);
    let (app, token) = (app(&issuer), key.sign(&issuer.claims(ID)));
    let one = |_| {
        let (app, token) = (app.clone(), token.clone());
        tokio::spawn(async move { status(&app, &token).await })
    };
    for one in (0..20).map(one).collect::<Vec<_>>() {
        assert_eq!(one.await.unwrap(), 503);
    }
    assert_eq!(issuer.asked(), 1);
}

/// `unavailable` stands for the database too here, so what tells the two apart is that a bad token is not called bad.
#[tokio::test]
async fn without_keys_nobody_is_called_a_stranger() {
    let (key, other) = (Signer::new("a"), Signer::new("a"));
    let big = format!("{{\"keys\":[],\"x\":\"{}\"}}", "x".repeat(70_000));
    let (set, stranger) = (&Issuer::set(&[&key]), &other);
    let one = async |said: u16, body: String| {
        let issuer = Issuer::new(&[]).await;
        issuer.says(said, body);
        let app = app(&issuer);
        for _ in 0..3 {
            assert_eq!(status(&app, &stranger.sign(&issuer.claims(ID))).await, 503, "{said}");
        }
        assert_eq!(issuer.asked(), 1, "{said}");
        tokio::time::sleep(Duration::from_millis(1050)).await;
        issuer.says(200, set.clone());
        assert_eq!(status(&app, &stranger.sign(&issuer.claims(ID))).await, 401, "{said}");
    };
    tokio::join!(one(500, String::new()), one(302, set.clone()), one(200, "hunter2".into()), one(200, "{}".into()), one(200, big));
}

#[tokio::test]
async fn a_key_of_an_unknown_kind_spoils_itself_only() {
    let key = Signer::new("a");
    let issuer = Issuer::new(&[]).await;
    let unknown = json!({ "kty": "AKP", "kid": "pq", "alg": "ML-DSA-44", "pub": "x" });
    issuer.says(200, json!({ "keys": [unknown, 7, key.jwk] }).to_string());
    assert_eq!(status(&app(&issuer), &key.sign(&issuer.claims(ID))).await, 503);
}
