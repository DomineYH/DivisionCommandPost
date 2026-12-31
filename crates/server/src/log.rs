//! One line for a request, and nothing that a user sent or that the database said (ADR 0002, decision 9).
use crate::Refusal;
use axum::extract::{MatchedPath, Request};
use axum::http::{HeaderValue, StatusCode, header::CACHE_CONTROL};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use std::time::Instant;

pub fn line(v: Value) {
    println!("{v}");
}

/// A panic message may carry a value, so only its place is written.
pub fn hide_panics() {
    std::panic::set_hook(Box::new(|p| line(json!({ "panic": p.location().map(|l| format!("{}:{}", l.file(), l.line())) }))));
}

pub async fn requests(req: Request, next: Next) -> Response {
    let start = Instant::now();
    let method = req.method().clone();
    let route = req.extensions().get::<MatchedPath>().map(|p| p.as_str().to_owned());
    // The runtime ends an invocation only after an answer, so a panic must become one.
    let r = tokio::spawn(next.run(req)).await;
    let mut r = r.unwrap_or_else(|_| Refusal(StatusCode::SERVICE_UNAVAILABLE, "unavailable").into_response());
    let code = r.extensions().get::<Refusal>().map(|e| e.1);
    line(json!({ "method": method.as_str(), "route": route, "status": r.status().as_u16(), "code": code,
        "ms": start.elapsed().as_millis() as u64, "rule": rules_core::save::RULE_VERSION }));
    r.headers_mut().entry(CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
    r
}
