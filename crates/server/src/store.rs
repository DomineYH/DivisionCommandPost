//! What the tables of `game` hold for a user. Everything goes through a `User`, and a match through its lock (ADR 0002).
use crate::account::Loadout;
use crate::db::{DbError, Tx, kind};
use crate::name::Name;
use rules_core::types::Side;
use serde_json::{Value, json};
use tokio_postgres::Row;
use tokio_postgres::types::Type;
use uuid::Uuid;

/// Who asks. Only `enter` makes one.
#[derive(Clone, Copy)]
pub struct User(Uuid);

/// A match that this transaction has locked for one of its players. There is no other way to its rows, and while it is
/// held the transaction does nothing else.
pub struct Match<'t> {
    pub(crate) tx: &'t mut Tx,
    pub(crate) id: Uuid,
    pub side: Side,
    /// The columns of `matches`, times in milliseconds.
    pub(crate) row: Row,
}

/// SQL for what `rules_replay::battle` makes the battle of any minute from, out of the row `m` of `matches`.
const RECORD: &str = "m.setup || jsonb_build_object(
        'mapId', m.map_id, 'seed', m.seed, 'ruleVersion', m.rule_version, 'dataVersion', m.data_version,
        'inputs', (select coalesce(jsonb_agg(input || jsonb_build_object('at', at, 'order', seq) order by seq), '[]')
            from game.match_inputs where match_id = m.id))";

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

    pub async fn unfinished_solo(&self, tx: &mut Tx) -> Result<Option<Uuid>, DbError> {
        let sql = "select id from game.matches
            where kind = 'solo' and phase <> 'ended' and coalesce(attacker_user_id, defender_user_id) = $1";
        Ok(tx.query(sql, &[(&self.0, Type::UUID)]).await?.first().map(|r| r.get(0)))
    }

    /// Under `lock`, with no other unfinished. The seed is told to nobody before the match is over.
    pub async fn create_solo(&self, tx: &mut Tx, [map, season, sides]: [&str; 3], credits: i32, speed: i32) -> Result<Uuid, DbError> {
        let sql = "insert into game.matches (kind, map_id, season, credits, speed, seed, attacker_user_id, defender_user_id)
            select 'solo', $2, $3, $4, $5, ('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint,
                case when attacks then $1 end, case when not attacks then $1 end
            from (select case $6 when 'random' then random() < 0.5 else $6 = 'host_attacker' end as attacks) as x
            returning id";
        let row = [(&self.0 as _, Type::UUID), (&map as _, Type::TEXT), (&season as _, Type::TEXT),
            (&credits as _, Type::INT4), (&speed as _, Type::INT4), (&sides as _, Type::TEXT)];
        Ok(tx.query(sql, &row).await?[0].get(0))
    }

    /// What the built-in AI ordered on the user's side, without the first `after`: `AiLog.entries` with codes for reasons.
    /// The target of an attack stays here, it is the enemy unit itself. `None` as in `lock_match`.
    pub async fn ai_orders(&self, tx: &mut Tx, id: Uuid, after: i64) -> Result<Option<Value>, DbError> {
        let sql = "select (select coalesce(jsonb_agg(jsonb_build_object('at', at, 'commander', 'builtin', 'unitId', unit_id,
                    'command', command->>'type', 'hex', hex, 'reason', reason) order by seq), '[]')
                from (select * from game.match_orders where match_id = m.id and issuer = 'builtin_ai'
                    and side = case when m.attacker_user_id = $2 then 'attacker' else 'defender' end order by seq offset $3) as o)
            from game.matches m where id = $1 and $2 in (attacker_user_id, defender_user_id)";
        let rows = tx.query(sql, &[(&id, Type::UUID), (&self.0, Type::UUID), (&after, Type::INT8)]).await?;
        Ok(rows.first().map(|r| r.get(0)))
    }

    /// `Replay`. `None` if the user has no such match, or one without an end to play to: it goes on or is void.
    pub async fn replay(&self, tx: &mut Tx, id: Uuid) -> Result<Option<Value>, DbError> {
        let name = |side: &str| format!("case when {side}_user_id is null then '내장 AI' else coalesce(
            (select display_name from game.profiles where user_id = {side}_user_id), '탈퇴한 사용자') end");
        let (attacker, defender) = (name("attacker"), name("defender"));
        let sql = format!("select {attacker} as attacker, {defender} as defender, {RECORD} || jsonb_build_object(
                'matchId', id, 'season', season, 'duration', end_minute, 'endHash', end_hash,
                'end', jsonb_build_object('reason', end_reason, 'by', end_side),
                'commands', (select coalesce(jsonb_agg(jsonb_build_object('at', at, 'order', seq, 'side', side, 'unitId', unit_id,
                    'issuer', issuer, 'command', command) order by seq), '[]') from game.match_orders where match_id = m.id)) as replay
            from game.matches m where id = $1 and $2 in (attacker_user_id, defender_user_id) and end_hash is not null");
        let rows = tx.query(&sql, &[(&id, Type::UUID), (&self.0, Type::UUID)]).await?;
        Ok(rows.first().map(|row| {
            let mut replay: Value = row.get("replay");
            for side in ["attacker", "defender"] {
                replay["sides"][side]["displayName"] = row.get::<_, &str>(side).into();
            }
            replay
        }))
    }

    /// The ranks before and after the result of an ended match.
    pub async fn ranks(&self, tx: &mut Tx, id: Uuid) -> Result<[Value; 2], DbError> {
        let sql = "select rank_before, rank_after from game.results where match_id = $1 and user_id = $2";
        let rows = tx.query(sql, &[(&id, Type::UUID), (&self.0, Type::UUID)]).await?;
        let row = rows.first().ok_or(kind("record"))?;
        Ok([0, 1].map(|i| row.get::<_, Option<i32>>(i).into()))
    }

    /// `MyRecord`: the boards of this season, the one of the built-in AI always, and the last fifty matches of any.
    /// `standings` is SQL for the users of the board `b.board` in `season`.
    pub async fn played(&self, tx: &mut Tx, standings: &str) -> Result<Value, DbError> {
        let sql = format!("select jsonb_build_object(
                'boards', (select jsonb_agg(jsonb_build_object('board', b.board, 'season', season, 'points', coalesce(points, 0),
                        'wins', coalesce(wins, 0), 'draws', coalesce(draws, 0), 'losses', coalesce(losses, 0), 'rank', rank) order by n)
                    from unnest(array['pvp', 'ai_league', 'vs_builtin']) with ordinality as b(board, n)
                        left join lateral (select * from ({standings}) as t where user_id = $1) as mine on true
                    where b.board = 'vs_builtin' or user_id is not null),
                'matches', (select coalesce(jsonb_agg(jsonb_build_object('matchId', match_id, 'kind', kind,
                        'endedAt', to_char(ended_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'),
                        'opponentName', case when opponent_user_id is null then '내장 AI' else coalesce(display_name, '탈퇴한 사용자') end,
                        'mySide', side, 'myFaction', faction, 'opponentFaction', opponent_faction, 'verdict', verdict)
                        order by ended_at desc, match_id), '[]')
                    from (select r.*, kind, display_name from game.results r join game.matches m on m.id = r.match_id
                        left join game.profiles p on p.user_id = opponent_user_id
                        where r.user_id = $1 order by r.ended_at desc, match_id limit 50) as last))
            from (select to_char(now() at time zone 'Asia/Seoul', 'YYYY-Q') as season) as s");
        Ok(tx.query(&sql, &[(&self.0, Type::UUID)]).await?[0].get(0))
    }

    /// `None` if there is no such match or the user does not play in it: the two are not told apart.
    pub async fn lock_match<'t>(&self, tx: &'t mut Tx, id: Uuid) -> Result<Option<Match<'t>>, DbError> {
        let sql = "select attacker_user_id is not distinct from $2 as attacks, map_id, credits, seed, rule_version, data_version,
                phase, setup, modes, deploy_turn, (extract(epoch from deploy_since) * 1000)::bigint as deploy_since,
                (extract(epoch from anchor_at) * 1000)::bigint as anchor_at, anchor_milli, speed, paused, minute, state, links,
                rev, command_count
            from game.matches where id = $1 and $2 in (attacker_user_id, defender_user_id) for update";
        let row = tx.query(sql, &[(&id, Type::UUID), (&self.0, Type::UUID)]).await?.pop();
        Ok(row.map(|row| Match { tx, id, side: if row.get("attacks") { Side::Attacker } else { Side::Defender }, row }))
    }
}

impl Match<'_> {
    /// The battle as it was played. `matches.state` is only a copy.
    pub async fn record(&mut self) -> Result<Value, DbError> {
        let sql = format!("select {RECORD} from game.matches m where id = $1");
        let rows = self.tx.query(&sql, &[(&self.id, Type::UUID)]).await?;
        Ok(rows.first().ok_or(kind("record"))?.get(0))
    }
}
