#![allow(dead_code)]
use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, header::AUTHORIZATION};
use serde_json::Value;
use tower::ServiceExt;

/// The status and the body of an answer, `null` if it has none.
pub async fn call(app: &Router, token: Option<&str>, method: &str, path: &str, body: &str) -> (u16, Value) {
    let mut r = Request::builder().method(method).uri(path);
    if let Some(t) = token {
        r = r.header(AUTHORIZATION, format!("Bearer {t}"));
    }
    let r = app.clone().oneshot(r.body(Body::from(body.to_owned())).unwrap()).await.unwrap();
    let status = r.status().as_u16();
    let bytes = to_bytes(r.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}
