//! What the tables of `game` hold for a user. Everything goes through a `User`, and a match through its lock (ADR 0002).
use crate::db::{DbError, Tx, kind};
use rules_core::battle::Battle;
use rules_core::data::SHIPPED;
use rules_core::types::Side;
use serde_json::{Value, json};
use tokio_postgres::types::Type;
use uuid::Uuid;

/// Who asks. Only `enter` makes one.
#[derive(Clone, Copy)]
pub struct User(Uuid);

/// A match that this transaction has locked for one of its players. There is no other way to its rows.
pub struct Match {
    id: Uuid,
    pub side: Side,
}

impl User {
    /// The user of a checked token, unless withdrawn. Someone without a row has not chosen a name yet.
    pub async fn enter(tx: &mut Tx, id: Uuid) -> Result<Option<User>, DbError> {
        let sql = "select from game.profiles where user_id = $1 and withdrawn_at is not null";
        Ok(tx.query(sql, &[(&id, Type::UUID)]).await?.is_empty().then_some(User(id)))
    }

    /// `Session` of the API.
    pub async fn session(&self, tx: &mut Tx) -> Result<Value, DbError> {
        let sql = "select display_name from game.profiles where user_id = $1";
        let rows = tx.query(sql, &[(&self.0, Type::UUID)]).await?;
        let name: Option<String> = rows.first().and_then(|r| r.get(0));
        Ok(json!({ "userId": self.0.to_string(), "displayName": name }))
    }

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

impl Match {
    /// The battle at the stored minute, made again from the seed, the setup and the inputs. `matches.state` is only a copy.
    pub async fn rebuild(&self, tx: &mut Tx) -> Result<Battle, DbError> {
        let sql = "select minute, setup || jsonb_build_object(
                'mapId', map_id, 'seed', seed, 'ruleVersion', rule_version, 'dataVersion', data_version,
                'inputs', (select coalesce(jsonb_agg(input || jsonb_build_object('at', at, 'order', seq)), '[]')
                    from game.match_inputs where match_id = $1))
            from game.matches where id = $1";
        let rows = tx.query(sql, &[(&self.id, Type::UUID)]).await?;
        let row = rows.first().ok_or(kind("record"))?;
        rules_replay::battle(SHIPPED, &row.get(1), row.get(0)).ok_or(kind("record"))
    }
}
