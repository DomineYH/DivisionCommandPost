//! The account and what is saved with it (ADR 0002, 1.3 and 2.2-2.3).
use crate::auth::Asked;
use crate::name::Name;
use crate::{Refusal, UNAUTHENTICATED};
use axum::Json;
use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::Value;

pub const NAME_INVALID: Refusal = Refusal(StatusCode::BAD_REQUEST, "name_invalid");
pub const NAME_TAKEN: Refusal = Refusal(StatusCode::CONFLICT, "name_taken");

pub async fn me(Asked { user, mut tx, .. }: Asked) -> Result<Json<Value>, Refusal> {
    let session = user.session(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(session))
}

#[derive(Deserialize)]
pub struct Rename {
    #[serde(rename = "displayName")]
    name: String,
}

pub async fn rename(Asked { user, mut tx, body }: Asked<Rename>) -> Result<Json<Value>, Refusal> {
    let name = Name::read(&body.name)?;
    if !user.lock(&mut tx).await? {
        return Err(UNAUTHENTICATED);
    }
    if !user.rename(&mut tx, &name).await? {
        return Err(NAME_TAKEN);
    }
    let session = user.session(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(session))
}
