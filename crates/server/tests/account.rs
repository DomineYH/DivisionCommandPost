//! The account over the router, against a real database: run through `scripts/with-postgres.sh`.
#[path = "kit/call.rs"]
mod call;
#[path = "kit/issuer.rs"]
mod issuer;
#[path = "kit/pg.rs"]
mod pg;

use axum::Router;
use call::call;
use game_server::router;
use issuer::{Issuer, Signer};
use pg::db;
use serde_json::{Value, json};
use std::task::Poll;
use uuid::Uuid;

struct Site {
    app: Router,
    issuer: Issuer,
    key: Signer,
}

impl Site {
    async fn new() -> Site {
        let key = Signer::new("a");
        let issuer = Issuer::new(&[&key]).await;
        Site { app: router(db(), issuer.keys()), issuer, key }
    }

    fn token(&self, id: Uuid) -> String {
        self.key.sign(&self.issuer.claims(&id.to_string()))
    }

    async fn ask(&self, id: Uuid, method: &str, path: &str, body: Value) -> (u16, Value) {
        let body = if body.is_null() { String::new() } else { body.to_string() };
        let answer = call(&self.app, Some(&self.token(id)), method, path, &body).await;
        // The token has an e-mail in it. No answer does.
        assert!(!answer.1.to_string().contains('@'), "{method} {path}: {}", answer.1);
        answer
    }
}

fn new_id() -> Uuid {
    let mut b = [0; 16];
    aws_lc_rs::rand::fill(&mut b).unwrap();
    Uuid::from_bytes(b)
}

fn any_name() -> String {
    new_id().simple().to_string()[..12].into()
}

fn code(status: u16, code: &str) -> (u16, Value) {
    (status, json!({ "code": code }))
}

#[tokio::test]
async fn a_name_is_kept_and_belongs_to_one() {
    let (site, a, b) = (Site::new().await, new_id(), new_id());
    assert_eq!(site.ask(a, "GET", "/api/me", Value::Null).await, (200, json!({ "userId": a.to_string(), "displayName": null })));
    let name = any_name();
    let named = (200, json!({ "userId": a.to_string(), "displayName": name }));
    assert_eq!(site.ask(a, "PUT", "/api/me/name", json!({ "displayName": format!(" {name} ") })).await, named);
    assert_eq!(site.ask(a, "GET", "/api/me", Value::Null).await, named);
    assert_eq!(site.ask(a, "PUT", "/api/me/name", json!({ "displayName": name })).await, named);
    for taken in [name.to_uppercase(), "내장 AI".into(), "탈퇴한 사용자".into()] {
        assert_eq!(site.ask(b, "PUT", "/api/me/name", json!({ "displayName": taken })).await, code(409, "name_taken"));
    }
    assert_eq!(site.ask(b, "PUT", "/api/me/name", json!({ "displayName": "가" })).await, code(400, "name_invalid"));
    for bad in [json!({}), json!({ "displayName": 7 }), json!([]), Value::Null] {
        assert_eq!(site.ask(b, "PUT", "/api/me/name", bad).await, code(400, "invalid_request"));
    }
}

#[tokio::test]
async fn loadouts_are_checked_kept_and_counted() {
    let (site, a, b) = (Site::new().await, new_id(), new_id());
    let line = |id: &str, n: i32| json!({ "typeId": id, "count": n });
    let ask = |name: &str, faction: &str, units: Value| json!({ "name": name, "faction": faction, "units": units });
    let (status, saved) = site.ask(a, "POST", "/api/loadouts", ask(" 기본 ", "rok", json!([line("rok-reg", 2)]))).await;
    assert_eq!((status, &saved["name"], &saved["units"]), (200, &json!("기본"), &json!([line("rok-reg", 2)])));
    assert_eq!(site.ask(a, "GET", "/api/loadouts", Value::Null).await, (200, json!([saved])));
    assert_eq!(site.ask(b, "GET", "/api/loadouts", Value::Null).await, (200, json!([])));
    let none = json!([]);
    let count = |n: Value| ask("a", "rok", json!([{ "typeId": "rok-reg", "count": n }]));
    for bad in [
        ask("", "rok", none.clone()),
        ask(&"가".repeat(31), "rok", none.clone()),
        ask("a\u{0}b", "rok", none.clone()),
        ask("a", "usa", none.clone()),
        ask("a", "rok", json!(vec![line("rok-reg", 1); 40])),
        count(json!(-1)),
        count(json!(256)),
        count(json!(1.5)),
        Value::Null,
    ] {
        assert_eq!(site.ask(a, "POST", "/api/loadouts", bad.clone()).await, code(400, "invalid_request"), "{bad}");
    }
    let other = site.ask(a, "POST", "/api/loadouts", ask("a", "rok", json!([line("kpa-reg", 1)]))).await;
    assert_eq!(other, (400, json!({ "code": "invalid_loadout", "detail": "unknown_unit" })));
    let big = ask(&"x".repeat(70_000), "rok", json!([]));
    assert_eq!(site.ask(a, "POST", "/api/loadouts", big).await, code(400, "invalid_request"));

    let path = format!("/api/loadouts/{}", saved["id"].as_str().unwrap());
    assert_eq!(site.ask(b, "DELETE", &path, Value::Null).await.0, 204);
    assert_eq!(site.ask(a, "GET", "/api/loadouts", Value::Null).await.1, json!([saved]));
    for path in [&path, &path, "/api/loadouts/none"] {
        assert_eq!(site.ask(a, "DELETE", path, Value::Null).await, (204, Value::Null));
    }
    // 60 at once: the count must hold between them too.
    let all = (0..60).map(|_| site.ask(a, "POST", "/api/loadouts", ask("a", "rok", json!([]))));
    let mut kept = 0;
    for r in futures(all).await {
        kept += (r.0 == 200) as usize;
        assert!(r.0 == 200 || r == code(400, "invalid_request"), "{r:?}");
    }
    assert_eq!(kept, 50);
}

/// All of them at the same time.
async fn futures<T>(all: impl Iterator<Item = impl Future<Output = T>>) -> Vec<T> {
    let mut all: Vec<_> = all.map(|f| (Box::pin(f), None)).collect();
    std::future::poll_fn(move |cx| {
        for (f, out) in &mut all {
            if out.is_none() && let Poll::Ready(v) = f.as_mut().poll(cx) {
                *out = Some(v);
            }
        }
        if all.iter().any(|x| x.1.is_none()) { Poll::Pending } else { Poll::Ready(all.iter_mut().filter_map(|x| x.1.take()).collect()) }
    })
    .await
}
