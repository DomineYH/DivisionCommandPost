//! What the tables of `game` hold for a user. Everything goes through a `User`, and a match through its lock (ADR 0002).
use crate::account::Loadout;
use crate::db::{DbError, Tx, kind};
use crate::name::Name;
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

/// How many loadouts a user may keep.
const LOADOUTS: i64 = 50;

impl User {
    /// The user of a checked token, unless withdrawn. Someone without a row has not chosen a name yet.
    pub async fn enter(tx: &mut Tx, id: Uuid) -> Result<Option<User>, DbError> {
        let sql = "select from game.profiles where user_id = $1 and withdrawn_at is not null";
        Ok(tx.query(sql, &[(&id, Type::UUID)]).await?.is_empty().then_some(User(id)))
    }

    /// Lets one change of this user in at a time, to the end of `tx`. `false` if the user withdrew in the meantime.
    /// Before the lock of a match, never after.
    pub async fn lock(&self, tx: &mut Tx) -> Result<bool, DbError> {
        let sql = "select pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))";
        tx.query(sql, &[(&self.0, Type::UUID)]).await?;
        Ok(User::enter(tx, self.0).await?.is_some())
    }

    /// `Session` of the API.
    pub async fn session(&self, tx: &mut Tx) -> Result<Value, DbError> {
        let sql = "select display_name from game.profiles where user_id = $1";
        let rows = tx.query(sql, &[(&self.0, Type::UUID)]).await?;
        let name: Option<String> = rows.first().and_then(|r| r.get(0));
        Ok(json!({ "userId": self.0.to_string(), "displayName": name }))
    }

    /// `false` if someone else has the name.
    pub async fn rename(&self, tx: &mut Tx, name: &Name) -> Result<bool, DbError> {
        let sql = "insert into game.profiles (user_id, display_name, name_key) values ($1, $2, $3)
            on conflict (user_id) do update set display_name = excluded.display_name, name_key = excluded.name_key";
        let row = [(&self.0 as _, Type::UUID), (&name.shown as _, Type::TEXT), (&name.key as _, Type::TEXT)];
        match tx.query(sql, &row).await {
            Err(e) if e.sqlstate.as_deref() == Some("23505") => Ok(false),
            r => r.map(|_| true),
        }
    }

    /// Ends an unfinished solo match as void and deletes what is the user's alone, the account last. The row of the profile
    /// stays without a name: the records of others point to it.
    pub async fn withdraw(self, tx: &mut Tx) -> Result<(), DbError> {
        let me = [(&self.0 as _, Type::UUID)];
        let sql = "select id from game.matches where kind = 'solo' and phase <> 'ended'
            and $1 in (attacker_user_id, defender_user_id) for update";
        for row in tx.query(sql, &me).await? {
            let id: Uuid = row.get(0);
            for sql in [
                "delete from game.match_events where match_id = $1",
                "update game.matches set phase = 'ended', end_reason = 'void', ended_at = clock_timestamp(), state = null where id = $1",
            ] {
                tx.query(sql, &[(&id, Type::UUID)]).await?;
            }
        }
        for sql in [
            "delete from game.loadouts where user_id = $1",
            "insert into game.profiles (user_id, withdrawn_at) values ($1, now())
                on conflict (user_id) do update set withdrawn_at = now(), display_name = null, name_key = null",
            "select game.delete_account($1)",
        ] {
            tx.query(sql, &me).await?;
        }
        Ok(())
    }

    /// `None` if the user has as many as may be kept. Counted under `lock`.
    pub async fn save_loadout(&self, tx: &mut Tx, l: &Loadout) -> Result<Option<Value>, DbError> {
        let sql = "insert into game.loadouts (user_id, name, faction, units)
            select $1, $2, $3, $4 where (select count(*) from game.loadouts where user_id = $1) < $5
            returning jsonb_build_object('id', id, 'name', name, 'faction', faction, 'units', units)";
        let rows = tx.query(sql, &[
            (&self.0, Type::UUID),
            (&l.name, Type::TEXT),
            (&l.faction, Type::TEXT),
            (&l.units, Type::JSONB),
            (&LOADOUTS, Type::INT8),
        ]).await?;
        Ok(rows.first().map(|r| r.get(0)))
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
