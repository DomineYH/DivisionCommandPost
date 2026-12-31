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
