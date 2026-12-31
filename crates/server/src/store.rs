//! What the tables of `game` hold for a user. Everything goes through a `User`, and a match through its lock (ADR 0002).
use crate::db::{DbError, Tx};
use rules_core::types::Side;
use serde_json::Value;
use tokio_postgres::types::Type;
use uuid::Uuid;

/// Who asks: the `sub` of a token that has been checked.
#[derive(Clone, Copy)]
pub struct User(pub Uuid);

/// A match that this transaction has locked for one of its players. There is no other way to its rows.
pub struct Match {
    id: Uuid,
    pub side: Side,
}

impl User {
    /// `SavedLoadout[]` of the API, the oldest first.
    pub async fn loadouts(&self, tx: &mut Tx) -> Result<Vec<Value>, DbError> {
        let sql = "select jsonb_build_object('id', id, 'name', name, 'faction', faction, 'units', units)
            from game.loadouts where user_id = $1 order by created_at, id";
        Ok(tx.query(sql, &[(&self.0, Type::UUID)]).await?.iter().map(|r| r.get(0)).collect())
    }

    /// Does nothing if the user has no such loadout.
    pub async fn delete_loadout(&self, tx: &mut Tx, id: Uuid) -> Result<(), DbError> {
        let sql = "delete from game.loadouts where id = $1 and user_id = $2";
        tx.query(sql, &[(&id, Type::UUID), (&self.0, Type::UUID)]).await.map(drop)
    }

    /// `None` if there is no such match or the user does not play in it: the two are not told apart.
    pub async fn lock_match(&self, tx: &mut Tx, id: Uuid) -> Result<Option<Match>, DbError> {
        let sql = "select attacker_user_id is not distinct from $2 from game.matches
            where id = $1 and $2 in (attacker_user_id, defender_user_id) for update";
        let rows = tx.query(sql, &[(&id, Type::UUID), (&self.0, Type::UUID)]).await?;
        Ok(rows.first().map(|r| Match { id, side: if r.get(0) { Side::Attacker } else { Side::Defender } }))
    }
}
