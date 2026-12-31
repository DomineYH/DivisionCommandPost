//! The game API as a router. The Vercel function (`api/index.rs`) and the test server only start it.
pub mod config;
pub mod log;

use axum::http::{StatusCode, header::CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, middleware, routing::get};

pub fn router() -> Router {
    Router::new().route("/api/version", get(version)).layer(middleware::from_fn(log::requests))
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

async fn version() -> impl IntoResponse {
    ([(CONTENT_TYPE, "application/json")], rules_replay::versions_json())
}
