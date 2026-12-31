//! The whole server with an issuer of its own, for tests that ask as signed-in users.
#![allow(dead_code)]
#[path = "call.rs"]
mod call;
#[path = "issuer.rs"]
mod issuer;
#[path = "pg.rs"]
pub mod pg;

use axum::Router;
use call::call;
use game_server::router;
use issuer::{Issuer, Signer};
use pg::db;
use serde_json::{Value, json};
use std::task::Poll;
use uuid::Uuid;

pub struct Site {
    pub app: Router,
    issuer: Issuer,
    key: Signer,
}

impl Site {
    pub async fn new() -> Site {
        let key = Signer::new("a");
        let issuer = Issuer::new(&[&key]).await;
        Site { app: router(db(), issuer.keys()), issuer, key }
    }

    pub fn token(&self, id: Uuid) -> String {
        self.key.sign(&self.issuer.claims(&id.to_string()))
    }

    pub async fn ask(&self, id: Uuid, method: &str, path: &str, body: Value) -> (u16, Value) {
        let body = if body.is_null() { String::new() } else { body.to_string() };
        let answer = call(&self.app, Some(&self.token(id)), method, path, &body).await;
        // The token has an e-mail in it. No answer does.
        assert!(!answer.1.to_string().contains('@'), "{method} {path}: {}", answer.1);
        answer
    }
}

pub fn new_id() -> Uuid {
    let mut b = [0; 16];
    aws_lc_rs::rand::fill(&mut b).unwrap();
    Uuid::from_bytes(b)
}

pub fn any_name() -> String {
    new_id().simple().to_string()[..12].into()
}

pub fn code(status: u16, code: &str) -> (u16, Value) {
    (status, json!({ "code": code }))
}

/// All of them at the same time.
pub async fn futures<T>(all: impl Iterator<Item = impl Future<Output = T>>) -> Vec<T> {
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
