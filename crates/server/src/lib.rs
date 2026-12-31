//! The game API as a router. The Vercel function (`api/index.rs`) and the test server only start it.
pub mod config;
pub mod db;
pub mod log;
pub mod store;

use axum::extract::State;
use axum::http::{StatusCode, header::CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, middleware, routing::get};
use db::{Db, DbError};
use std::sync::Arc;

pub fn router(db: Db) -> Router {
    Router::new()
        .route("/api/version", get(version))
        .route("/api/health", get(health))
        .layer(middleware::from_fn(log::requests))
        .with_state(Arc::new(db))
}

/// A refusal: a `code` of `ApiErrorCode` (`src/api/types.ts`), and nothing of what went wrong inside.
#[derive(Clone, Copy)]
pub struct Refusal(pub StatusCode, pub &'static str);

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let mut r = (self.0, Json(serde_json::json!({ "code": self.1 }))).into_response();
        r.extensions_mut().insert(self);
        r
    }
}

impl From<DbError> for Refusal {
    fn from(e: DbError) -> Self {
        log::line(serde_json::json!({ "db": e.kind, "sqlstate": e.sqlstate }));
        Refusal(StatusCode::SERVICE_UNAVAILABLE, "unavailable")
    }
}

async fn version() -> impl IntoResponse {
    ([(CONTENT_TYPE, "application/json")], rules_replay::versions_json())
}

/// Whether a transaction reaches the database. Why not is in the log only.
async fn health(State(db): State<Arc<Db>>) -> Result<StatusCode, Refusal> {
    let mut tx = db.begin().await?;
    tx.query("select 1", &[]).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
