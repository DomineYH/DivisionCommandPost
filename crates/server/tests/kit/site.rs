//! The whole server with an issuer of its own, for tests that ask as signed-in users.
#![allow(dead_code)]
#[path = "call.rs"]
mod call;
#[path = "issuer.rs"]
mod issuer;
#[path = "pg.rs"]
pub mod pg;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, header::CACHE_CONTROL};
use call::call;
use game_server::router;
use issuer::{Issuer, Signer};
use pg::db;
use serde_json::{Value, json};
use std::task::Poll;
use tokio_postgres::Client;
use tower::ServiceExt;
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

    /// What someone who is not signed in gets, with its `Cache-Control`.
    pub async fn open(&self, path: &str) -> (u16, String, Value) {
        let r = self.app.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        let (status, cache) = (r.status().as_u16(), r.headers()[CACHE_CONTROL].to_str().unwrap().to_owned());
        let body: Value = serde_json::from_slice(&to_bytes(r.into_body(), 1 << 20).await.unwrap()).unwrap_or(Value::Null);
        assert!(!body.to_string().contains('@'), "{path}: {body}");
        (status, cache, body)
    }
}

/// Ended matches of `who` against the built-in AI, an hour apart, the last one first: the points of each, and by how much
/// its score was ahead. The difference is in another part of the score each time.
pub async fn past(admin: &Client, who: Uuid, season: &str, faction: &str, games: &[(i32, i32)]) {
    for (k, (points, diff)) in games.iter().enumerate() {
        let part = ["objectives", "enemyLosses", "bonus"][k % 3];
        let score = |n: i32| {
            let mut s = json!({ "objectives": 7, "enemyLosses": 7, "bonus": 7 });
            s[part] = (7 + n.max(0)).into();
            s
        };
        let score = json!({ "mine": score(*diff), "enemy": score(-diff) });
        let verdict = ["loss", "draw", "", "win"][*points as usize];
        let sql = "with m as (insert into game.matches (kind, map_id, season, credits, attacker_user_id, seed, rule_version, data_version,
                phase, speed, end_reason, end_minute, end_hash, ended_at)
            values ('solo', 'dabu', 'summer', 100, $1, 1, 'r', 'd', 'ended', 1, 'time', 2160, 'x', now() - $2::int * interval '1 hour')
            returning id, ended_at)
            insert into game.results (match_id, side, user_id, board, board_season, ended_at, verdict, points, end_reason, score, losses,
                faction, opponent_faction)
            select id, 'attacker', $1, 'vs_builtin', $3, ended_at, $4, $5, 'time', $6, '{}', $7, 'kpa' from m";
        admin.execute(sql, &[&who, &(k as i32 + 1), &season, &verdict, points, &score, &faction]).await.unwrap();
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
