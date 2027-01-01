//! The game API as a router. The Vercel function (`api/index.rs`) and the test server only start it.
mod account;
mod ask;
pub mod auth;
pub mod config;
pub mod db;
mod game;
pub mod log;
mod name;
mod play;
mod standings;
pub mod store;

use axum::extract::{DefaultBodyLimit, State};
use axum::http::{StatusCode, header::CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router, middleware};
use db::{Db, DbError};
use std::sync::Arc;

/// What the requests share.
pub struct App {
    pub db: Db,
    pub keys: auth::Keys,
}

pub fn router(db: Db, keys: auth::Keys) -> Router {
    Router::new()
        .route("/api/version", get(version))
        .route("/api/health", get(health))
        .route("/api/me", get(account::me).delete(account::withdraw))
        .route("/api/me/name", put(account::rename))
        .route("/api/me/record", get(standings::record))
        .route("/api/loadouts", get(account::loadouts).post(account::save_loadout))
        .route("/api/loadouts/{id}", delete(account::delete_loadout))
        .route("/api/leaderboard", get(standings::leaderboard))
        .route("/api/matches", post(play::create))
        .route("/api/matches/{id}/loadout", post(play::loadout))
        .route("/api/matches/{id}/deploy", post(play::deploy))
        .route("/api/matches/{id}/sync", post(play::sync))
        .route("/api/matches/{id}/control", post(play::control))
        .route("/api/matches/{id}/resign", post(play::resign))
        .route("/api/matches/{id}/ai-log", get(play::ai_log))
        .route("/api/matches/{id}/replay", get(play::replay))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(middleware::from_fn(log::requests))
        .with_state(Arc::new(App { db, keys }))
}

/// A refusal: a `code` of `ApiErrorCode` (`src/api/types.ts`), a fixed word on it if there is one, and nothing of what
/// went wrong inside.
#[derive(Clone, Copy)]
pub struct Refusal(pub StatusCode, pub &'static str, pub Option<&'static str>);

pub const UNAUTHENTICATED: Refusal = Refusal(StatusCode::UNAUTHORIZED, "unauthenticated", None);
pub const UNAVAILABLE: Refusal = Refusal(StatusCode::SERVICE_UNAVAILABLE, "unavailable", None);
pub const INVALID: Refusal = Refusal(StatusCode::BAD_REQUEST, "invalid_request", None);
pub const FORBIDDEN: Refusal = Refusal(StatusCode::FORBIDDEN, "forbidden", None);

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let mut body = serde_json::json!({ "code": self.1 });
        if let Some(detail) = self.2 {
            body["detail"] = detail.into();
        }
        let mut r = (self.0, Json(body)).into_response();
        r.extensions_mut().insert(self);
        r
    }
}

impl From<DbError> for Refusal {
    fn from(e: DbError) -> Self {
        log::line(serde_json::json!({ "db": e.kind, "sqlstate": e.sqlstate }));
        UNAVAILABLE
    }
}

async fn version() -> impl IntoResponse {
    ([(CONTENT_TYPE, "application/json")], rules_replay::versions_json())
}

/// Whether a transaction reaches the database. Why not is in the log only.
async fn health(State(app): State<Arc<App>>) -> Result<StatusCode, Refusal> {
    let mut tx = app.db.begin().await?;
    tx.query("select 1", &[]).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
