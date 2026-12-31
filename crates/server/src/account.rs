//! The account and what is saved with it (ADR 0002, 1.3 and 2.2-2.3).
use crate::Refusal;
use crate::auth::Asked;
use axum::Json;
use serde_json::Value;

pub async fn me(Asked { user, mut tx, .. }: Asked) -> Result<Json<Value>, Refusal> {
    let session = user.session(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(session))
}
