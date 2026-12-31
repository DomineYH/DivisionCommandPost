//! The account and what is saved with it (ADR 0002, 1.3 and 2.2-2.3).
use crate::auth::Asked;
use crate::name::Name;
use crate::{INVALID, Refusal, UNAUTHENTICATED};
use axum::Json;
use axum::extract::Path;
use axum::http::StatusCode;
use rules_core::data::SHIPPED;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

pub const NAME_INVALID: Refusal = Refusal(StatusCode::BAD_REQUEST, "name_invalid", None);
pub const NAME_TAKEN: Refusal = Refusal(StatusCode::CONFLICT, "name_taken", None);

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

pub async fn withdraw(Asked { user, mut tx, .. }: Asked) -> Result<StatusCode, Refusal> {
    // Someone who withdrew a moment ago is where they wanted to be.
    if user.lock(&mut tx).await? {
        user.withdraw(&mut tx).await?;
        tx.commit().await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn loadouts(Asked { user, mut tx, .. }: Asked) -> Result<Json<Vec<Value>>, Refusal> {
    let all = user.loadouts(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(all))
}

pub async fn save_loadout(Asked { user, mut tx, body }: Asked<Given>) -> Result<Json<Value>, Refusal> {
    let loadout = body.check()?;
    if !user.lock(&mut tx).await? {
        return Err(UNAUTHENTICATED);
    }
    let saved = user.save_loadout(&mut tx, &loadout).await?.ok_or(INVALID)?;
    tx.commit().await?;
    Ok(Json(saved))
}

pub async fn delete_loadout(Path(id): Path<String>, Asked { user, mut tx, .. }: Asked) -> Result<StatusCode, Refusal> {
    // What is no id of ours is not there either.
    if let Ok(id) = id.parse::<Uuid>() {
        user.delete_loadout(&mut tx, id).await?;
        tx.commit().await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// `SaveLoadoutRequest`.
#[derive(Deserialize)]
pub struct Given {
    name: String,
    faction: String,
    units: Vec<Line>,
}

#[derive(Deserialize)]
struct Line {
    #[serde(rename = "typeId")]
    id: String,
    count: u8,
}

/// A loadout that may be stored. Caps and credits are a matter of the match, not of a saved list.
pub struct Loadout {
    pub name: String,
    pub faction: String,
    pub units: Value,
}

impl Given {
    fn check(self) -> Result<Loadout, Refusal> {
        let name = self.name.trim();
        if !(1..=30).contains(&name.chars().count()) || name.chars().any(char::is_control) {
            return Err(INVALID);
        }
        let nation = rules_replay::NATIONS.iter().find(|n| n.0 == self.faction).ok_or(INVALID)?.1;
        let items = SHIPPED.nations[nation as usize].items;
        if self.units.len() > items.len() {
            return Err(INVALID);
        }
        let known = |l: &Line| items.iter().any(|it| l.id == format!("{}-{}", self.faction, it.id));
        if !self.units.iter().all(known) {
            return Err(Refusal(StatusCode::BAD_REQUEST, "invalid_loadout", Some("unknown_unit")));
        }
        let units = self.units.iter().map(|l| json!({ "typeId": l.id, "count": l.count })).collect();
        Ok(Loadout { name: name.into(), faction: self.faction, units })
    }
}
